import { createWriteStream } from 'node:fs';
import { mkdir, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import type pg from 'pg';
import ExcelJS from 'exceljs';
import { DIMENSION_MAP, WEEKDAYS, type MetricRegistry } from '@aft/shared';
import { loadMetricRegistry, runReport, type ReportDefinition } from './reports.js';

/** Report export jobs (docs/build/06 §7): CSV, XLSX or HTML files kept for 7 days. */

export type ExportFormat = 'csv' | 'xlsx' | 'html';

export interface ExportDefinition {
  report: ReportDefinition;
  /** Campaign scope frozen when the export was requested. */
  campaigns: 'all' | string[];
  hidden: string[];
}

export const EXPORT_MAX_ROWS = 1_000_000;
export const EXPORT_KEEP_DAYS = 7;

export function exportsDir(dataDir: string): string {
  return join(dataDir, 'exports');
}

/** Text shown for a dimension value in tables and files. */
export function dimText(key: string, value: unknown, label?: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'weekday') return WEEKDAYS[Number(value) - 1] ?? String(value);
  if (key === 'hour_of_day') return `${String(value).padStart(2, '0')}:00`;
  return String(label ?? value);
}

/** Leading = + - @ would run as a formula in spreadsheet apps. */
function safeCell(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
}

const csvCell = (v: unknown) => {
  const s = safeCell(v === null || v === undefined ? '' : String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const html = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

export interface ExportTable {
  header: string[];
  rows: (string | number | null)[][];
  totals: (string | number | null)[];
}

export function reportTable(
  reg: MetricRegistry,
  def: ReportDefinition,
  rows: Record<string, unknown>[],
  totals: Record<string, unknown>,
): ExportTable {
  const header = [
    ...def.groupings.map((g) => DIMENSION_MAP.get(g)?.label ?? g),
    ...def.metrics.map((m) => reg.get(m)?.label ?? m),
  ];
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    header,
    rows: rows.map((r) => [
      ...def.groupings.map((g) => dimText(g, r[g], r[`${g}__label`])),
      ...def.metrics.map((m) => num(r[m])),
    ]),
    totals: [
      ...def.groupings.map((_, i) => (i === 0 ? 'Total' : '')),
      ...def.metrics.map((m) => num(totals[m])),
    ],
  };
}

export async function writeExportFile(path: string, format: ExportFormat, t: ExportTable, title: string) {
  if (format === 'csv') {
    const out = createWriteStream(path, { encoding: 'utf8' });
    out.write('﻿' + t.header.map(csvCell).join(',') + '\n');
    for (const r of [...t.rows, t.totals]) {
      if (!out.write(r.map(csvCell).join(',') + '\n')) await once(out, 'drain');
    }
    out.end();
    await once(out, 'finish');
  } else if (format === 'xlsx') {
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: path, useStyles: true });
    const ws = wb.addWorksheet('Report');
    ws.addRow(t.header).font = { bold: true };
    ws.getRow(1).commit();
    for (const r of t.rows) ws.addRow(r.map((v) => (typeof v === 'string' ? safeCell(v) : v))).commit();
    const tr = ws.addRow(t.totals);
    tr.font = { bold: true };
    tr.commit();
    ws.commit();
    await wb.commit();
  } else {
    const parts = [
      `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${html(title)}</title>`,
      '<style>body{font:13px system-ui,sans-serif}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}td.n{text-align:right}tfoot td{font-weight:bold}</style>',
      `</head><body><h1>${html(title)}</h1><table><thead><tr>${t.header.map((h) => `<th>${html(h)}</th>`).join('')}</tr></thead><tbody>`,
    ];
    const cell = (v: unknown) => `<td${typeof v === 'number' ? ' class="n"' : ''}>${html(v ?? '')}</td>`;
    for (const r of t.rows) parts.push(`<tr>${r.map(cell).join('')}</tr>`);
    parts.push(`</tbody><tfoot><tr>${t.totals.map(cell).join('')}</tr></tfoot></table></body></html>`);
    await writeFile(path, parts.join('\n'), 'utf8');
  }
}

interface ExportRow {
  id: string;
  user_id: string;
  name: string;
  format: ExportFormat;
  definition: ExportDefinition;
}

/** Runs queued export jobs one at a time; returns how many finished. */
/** `readPool`: a read replica for the report itself (REPORTS_DATABASE_URL). */
export async function processExports(
  pool: pg.Pool,
  dataDir: string,
  limit = 2,
  readPool: pg.Pool = pool,
): Promise<number> {
  let done = 0;
  for (let i = 0; i < limit; i++) {
    const claimed = await pool.query<ExportRow>(
      `update exports set status = 'running', locked_until = now() + interval '20 minutes'
        where id = (select id from exports
                     where status = 'queued' or (status = 'running' and locked_until < now())
                     order by id limit 1 for update skip locked)
        returning id::text, user_id::text, name, format, definition`,
    );
    const job = claimed.rows[0];
    if (!job) break;
    const dir = exportsDir(dataDir);
    const file = `${job.id}.${job.format}`;
    try {
      await mkdir(dir, { recursive: true });
      const reg = await loadMetricRegistry(pool);
      const def = job.definition;
      const res = await runReport(
        readPool,
        reg,
        def.report,
        { campaigns: def.campaigns, hidden: new Set(def.hidden) },
        { perPage: EXPORT_MAX_ROWS, timeoutMs: 15 * 60_000 },
      );
      await writeExportFile(
        join(dir, file),
        job.format,
        reportTable(reg, def.report, res.rows, res.totals),
        job.name,
      );
      await pool.query(
        `update exports set status = 'done', file_path = $2, rows = $3, finished_at = now(), locked_until = null where id = $1`,
        [job.id, file, res.rows.length],
      );
      await notify(
        pool,
        job.user_id,
        'success',
        'Export ready',
        `${job.name} (${res.rows.length} rows)`,
        '/reports/exports',
      );
    } catch (e) {
      const msg = (e as Error).message.slice(0, 500);
      await pool.query(
        `update exports set status = 'failed', error = $2, finished_at = now(), locked_until = null where id = $1`,
        [job.id, msg],
      );
      await notify(pool, job.user_id, 'error', 'Export failed', `${job.name}: ${msg}`, '/reports/exports');
    }
    done++;
  }
  return done;
}

export async function notify(
  pool: pg.Pool,
  userId: string | null,
  level: 'info' | 'success' | 'warning' | 'error',
  title: string,
  body: string | null,
  link: string | null,
): Promise<void> {
  await pool.query(
    'insert into notifications (user_id, level, title, body, link) values ($1, $2, $3, $4, $5)',
    [userId, level, title, body, link],
  );
}

/** Deletes exports and their files after 7 days, plus stray files; trims old notifications. */
export async function cleanupExports(pool: pg.Pool, dataDir: string, now = new Date()): Promise<number> {
  const old = await pool.query<{ file_path: string | null }>(
    `delete from exports where created_at < $1::timestamptz - interval '${EXPORT_KEEP_DAYS} days' returning file_path`,
    [now],
  );
  const dir = exportsDir(dataDir);
  for (const r of old.rows) if (r.file_path) await unlink(join(dir, r.file_path)).catch(() => undefined);
  const files = await readdir(dir).catch(() => [] as string[]);
  const cutoff = now.getTime() - (EXPORT_KEEP_DAYS + 1) * 86_400_000;
  for (const f of files) {
    const s = await stat(join(dir, f)).catch(() => null);
    if (s && s.mtimeMs < cutoff) await unlink(join(dir, f)).catch(() => undefined);
  }
  await pool.query(`delete from notifications where created_at < $1::timestamptz - interval '30 days'`, [
    now,
  ]);
  return old.rowCount ?? 0;
}
