import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { readdir, readFile, rename, stat, statfs, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { appSecret, env, NotFoundError, ValidationError } from '@aft/config';
import {
  checkLatestRelease,
  compareVersions,
  deleteStatistics,
  JOB_SCHEDULE,
  loadLatestRelease,
} from '@aft/db';
import type { AppDeps } from '../deps.js';
import { requireAdmin, requireUser } from '../auth/plugin.js';
import { audit } from '../audit.js';
import { isLoopback } from './domains.js';

/** Maintenance → Status (docs/AFT-UI-spec.md §8.11, docs/build/09 §6) and a Prometheus /metrics. */

/** Bytes and files under a folder, giving up after `limit` entries. */
async function dirSize(
  dir: string,
  limit = 200_000,
): Promise<{ bytes: number; files: number; partial: boolean }> {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (files >= limit) return { bytes, files, partial: true };
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        files++;
        bytes += await stat(p)
          .then((s) => s.size)
          .catch(() => 0);
      }
    }
  }
  return { bytes, files, partial: false };
}

/** CPU times from /proc/stat (Linux); steal is time the hypervisor gave to other guests. */
async function cpuTimes(): Promise<{ total: number; steal: number; idle: number } | null> {
  try {
    const line = (await readFile('/proc/stat', 'utf8')).split('\n')[0]!;
    const v = line.trim().split(/\s+/).slice(1).map(Number);
    return { total: v.reduce((a, b) => a + b, 0), idle: (v[3] ?? 0) + (v[4] ?? 0), steal: v[7] ?? 0 };
  } catch {
    return null;
  }
}
let lastCpu: { at: number; t: { total: number; steal: number; idle: number } } | null = null;
async function cpuUsage(): Promise<{ busy_pct: number; steal_pct: number } | null> {
  let a = lastCpu;
  if (!a || Date.now() - a.at > 60_000) {
    const t = await cpuTimes();
    if (!t) return null;
    a = { at: Date.now(), t };
    await new Promise((r) => setTimeout(r, 250));
  }
  const b = await cpuTimes();
  if (!b) return null;
  lastCpu = { at: Date.now(), t: b };
  const dt = b.total - a.t.total;
  if (dt <= 0) return null;
  return {
    busy_pct: Math.round((1 - (b.idle - a.t.idle) / dt) * 1000) / 10,
    steal_pct: Math.round(((b.steal - a.t.steal) / dt) * 1000) / 10,
  };
}

async function memory(): Promise<{ total: number; available: number }> {
  try {
    const m = await readFile('/proc/meminfo', 'utf8');
    const kb = (k: string) => Number(m.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1] ?? 0) * 1024;
    return { total: kb('MemTotal'), available: kb('MemAvailable') };
  } catch {
    return { total: os.totalmem(), available: os.freemem() };
  }
}

async function spillBacklog(dataDir: string): Promise<{ files: number; bytes: number }> {
  const s = await dirSize(path.join(dataDir, 'spill'), 50_000);
  return { files: s.files, bytes: s.bytes };
}

export async function collectStatus(deps: AppDeps, version: string) {
  const cfg = env();
  const dataDir = deps.dataDir;
  const [db, counts, queues, jobs, spill, disk, mem, cpu, router] = await Promise.all([
    deps.pool.query<{ size: string; version: string; connections: number }>(
      `select pg_database_size(current_database())::text as size, current_setting('server_version') as version,
              (select count(*)::int from pg_stat_activity where datname = current_database()) as connections`,
    ),
    deps.pool.query<{ clicks_est: string; conv_est: string; clicks_today: string; conv_today: string }>(
      `select
         (select coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint::text from pg_inherits i join pg_class c on c.oid = i.inhrelid
            join pg_class p on p.oid = i.inhparent where p.relname = 'clicks') as clicks_est,
         (select coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint::text from pg_inherits i join pg_class c on c.oid = i.inhrelid
            join pg_class p on p.oid = i.inhparent where p.relname = 'conversions') as conv_est,
         (select coalesce(sum(clicks), 0)::text from stats_hourly where hour >= date_trunc('day', now())) as clicks_today,
         (select count(*)::text from conversions where created_at >= date_trunc('day', now())) as conv_today`,
    ),
    deps.pool.query<{ s2s: number; retries: number; exports: number; geo: number; domains: number }>(
      `select (select count(*)::int from s2s_jobs where status = 'pending') as s2s,
              (select count(*)::int from postback_retry) as retries,
              (select count(*)::int from exports where status in ('queued', 'running')) as exports,
              (select count(*)::int from geo_dbs where status = 'downloading' or update_requested_at is not null) as geo,
              (select count(*)::int from domains where deleted_at is null and next_check_at <= now()) as domains`,
    ),
    deps.pool.query<{
      name: string;
      last_run_at: Date;
      last_ok_at: Date | null;
      last_error: string | null;
      last_error_at: Date | null;
      last_ms: number;
      runs: string;
      failures: string;
    }>('select * from job_runs order by name'),
    spillBacklog(dataDir),
    statfs(dataDir).catch(() => null),
    memory(),
    cpuUsage(),
    fetch(`http://${cfg.ROUTER_HOST}:${cfg.ROUTER_PORT}/readyz`, { signal: AbortSignal.timeout(1500) })
      .then((r) => r.ok)
      .catch(() => false),
  ]);
  const redisOk = deps.redis
    ? await deps.redis
        .ping()
        .then(() => true)
        .catch(() => false)
    : null;
  const sizes = Object.fromEntries(
    await Promise.all(
      (['exports', 'landers', 'offers', 'geo', 'logs'] as const).map(
        async (d) => [d, await dirSize(path.join(dataDir, d))] as const,
      ),
    ),
  );

  const now = Date.now();
  const byName = new Map(jobs.rows.map((j) => [j.name, j]));
  const jobList = Object.entries(JOB_SCHEDULE).map(([name, sched]) => {
    const j = byName.get(name);
    const age = j ? (now - new Date(j.last_run_at).getTime()) / 1000 : null;
    // Jobs that run hourly or slower get 25 % slack; fast loops get 3 runs plus the 30 s flush.
    const limit = sched.every >= 3600 ? sched.every * 1.25 : sched.every * 3 + 60;
    return {
      name,
      label: sched.label,
      every_s: sched.every,
      last_run_at: j?.last_run_at ?? null,
      last_ok_at: j?.last_ok_at ?? null,
      last_error: j?.last_error ?? null,
      last_error_at: j?.last_error_at ?? null,
      last_ms: j?.last_ms ?? null,
      runs: Number(j?.runs ?? 0),
      failures: Number(j?.failures ?? 0),
      state: !j
        ? 'never'
        : age! > limit
          ? 'stale'
          : j.last_error_at && j.last_error_at >= j.last_run_at
            ? 'error'
            : 'ok',
    };
  });
  const c = counts.rows[0]!;
  const q = queues.rows[0]!;
  return {
    version,
    node: process.versions.node,
    postgres: db.rows[0]!.version,
    services: {
      api: true,
      router: router,
      worker: jobList.find((j) => j.name === 'heartbeat')?.state === 'ok',
      redis: redisOk,
    },
    totals: {
      clicks: Number(c.clicks_est),
      conversions: Number(c.conv_est),
      clicks_today: Number(c.clicks_today),
      conversions_today: Number(c.conv_today),
    },
    queues: {
      processing: spill.files,
      processing_bytes: spill.bytes,
      s2s_pending: q.s2s,
      postback_retries: q.retries,
      exports: q.exports,
      geo_downloads: q.geo,
      domains_due: q.domains,
    },
    jobs: jobList,
    storage: {
      data_dir: dataDir,
      disk_total: disk ? disk.blocks * disk.bsize : null,
      disk_free: disk ? disk.bavail * disk.bsize : null,
      db_size: Number(db.rows[0]!.size),
      db_connections: db.rows[0]!.connections,
      dirs: sizes,
    },
    system: {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      cpus: os.cpus().length,
      load: os.loadavg(),
      cpu_busy_pct: cpu?.busy_pct ?? null,
      cpu_steal_pct: cpu?.steal_pct ?? null,
      mem_total: mem.total,
      mem_available: mem.available,
      uptime_s: Math.round(os.uptime()),
      api_uptime_s: Math.round(process.uptime()),
    },
    checked_at: new Date().toISOString(),
  };
}

export const maintenanceRoutes: FastifyPluginAsync<{ deps: AppDeps; version: string }> = async (
  app,
  { deps, version },
) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/maintenance/status', { preValidation: requireAdmin, schema: { tags: ['maintenance'] } }, async () =>
    collectStatus(deps, version),
  );
};

/**
 * Prometheus text format at /metrics. The api listens on 127.0.0.1 and Caddy forwards only /admin,
 * so this is reachable from the server itself; other callers get 404 as well.
 */
export const metricsRoute: FastifyPluginAsync<{ deps: AppDeps; version: string }> = async (
  app,
  { deps, version },
) => {
  app.get('/metrics', { schema: { hide: true } }, async (req, reply) => {
    const ip = req.socket.remoteAddress ?? '';
    if (!isLoopback(ip.replace(/^::ffff:/, '')) || req.headers['x-forwarded-for'])
      return reply.status(404).type('text/plain').send('Not Found');
    const s = await collectStatus(deps, version);
    const lines: string[] = [];
    const g = (name: string, help: string, value: number | null | boolean, labels = '') => {
      if (value === null) return;
      if (!lines.some((l) => l.startsWith(`# HELP ${name} `)))
        lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      lines.push(`${name}${labels} ${typeof value === 'boolean' ? (value ? 1 : 0) : value}`);
    };
    g('aft_info', 'AFT version', 1, `{version="${version}",node="${s.node}",postgres="${s.postgres}"}`);
    for (const [k, v] of Object.entries(s.services))
      g('aft_service_up', 'Service answers its health check', v, `{service="${k}"}`);
    g('aft_clicks_today', 'Clicks since midnight (server time)', s.totals.clicks_today);
    g('aft_conversions_today', 'Conversions since midnight (server time)', s.totals.conversions_today);
    g('aft_clicks_total_estimate', 'Stored clicks (planner estimate)', s.totals.clicks);
    for (const [k, v] of Object.entries(s.queues))
      g('aft_queue', 'Items waiting in a queue', v, `{queue="${k}"}`);
    for (const j of s.jobs) {
      if (j.last_run_at)
        g(
          'aft_job_last_run_seconds',
          'Seconds since a worker job last ran',
          Math.round((Date.now() - new Date(j.last_run_at).getTime()) / 1000),
          `{job="${j.name}"}`,
        );
      g(
        'aft_job_failures_total',
        'Failed runs since the job table was created',
        j.failures,
        `{job="${j.name}"}`,
      );
    }
    g('aft_db_size_bytes', 'PostgreSQL database size', s.storage.db_size);
    g('aft_disk_free_bytes', 'Free disk where DATA_DIR lives', s.storage.disk_free);
    g('aft_mem_available_bytes', 'Available memory', s.system.mem_available);
    g('aft_cpu_steal_percent', 'CPU time stolen by the hypervisor', s.system.cpu_steal_pct);
    return reply.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });
};

// ---- Logs: Traffic, Audit, System (docs/AFT-UI-spec.md §8.11, docs/build/09 §9) ----------------

const execFileP = promisify(execFile);
const LEVELS: Record<number, string> = {
  10: 'trace',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};
const LEVEL_NUM: Record<string, number> = { trace: 10, debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };

export interface SystemLogLine {
  at: string;
  service: string;
  level: string;
  msg: string;
  extra: string | null;
}

/** One pino JSON line → a log row; plain text lines are kept as info. */
function parsePino(text: string, service: string, fallbackAt: string): SystemLogLine {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    const { level, time, msg, name, pid, hostname, ...rest } = j;
    void pid;
    void hostname;
    const extra = Object.keys(rest).length ? JSON.stringify(rest).slice(0, 2000) : null;
    return {
      at: typeof time === 'number' ? new Date(time).toISOString() : fallbackAt,
      service: typeof name === 'string' ? name : service,
      level: LEVELS[Number(level)] ?? 'info',
      msg: String(msg ?? ''),
      extra,
    };
  } catch {
    return { at: fallbackAt, service, level: 'info', msg: text.slice(0, 2000), extra: null };
  }
}

/**
 * The api, router and worker log to stdout; under systemd that is the journal. Reads the last
 * lines with journalctl (the installer adds the aft user to systemd-journal), else from
 * DATA_DIR/logs/<service>.log when a log file is used.
 */
export async function readSystemLogs(
  dataDir: string,
  opts: { service?: string; level?: string; limit: number },
): Promise<{ source: 'journal' | 'files' | 'none'; lines: SystemLogLine[] }> {
  const services = opts.service ? [opts.service] : ['api', 'router', 'worker'];
  const min = LEVEL_NUM[opts.level ?? 'trace'] ?? 10;
  const keep = (l: SystemLogLine) => (LEVEL_NUM[l.level] ?? 30) >= min;
  try {
    const { stdout } = await execFileP(
      'journalctl',
      [
        ...services.flatMap((s) => ['-u', `aft-${s}`]),
        '-n',
        String(opts.limit * 3),
        '-o',
        'json',
        '--no-pager',
      ],
      { timeout: 5000, maxBuffer: 50 * 1024 * 1024 },
    );
    const lines = stdout
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const j = JSON.parse(l) as {
          MESSAGE?: string | number[];
          __REALTIME_TIMESTAMP?: string;
          _SYSTEMD_UNIT?: string;
        };
        const msg = Array.isArray(j.MESSAGE)
          ? Buffer.from(j.MESSAGE).toString('utf8')
          : String(j.MESSAGE ?? '');
        const at = new Date(Number(j.__REALTIME_TIMESTAMP ?? 0) / 1000).toISOString();
        return parsePino(msg, (j._SYSTEMD_UNIT ?? '').replace(/^aft-|\.service$/g, ''), at);
      })
      .filter(keep);
    if (lines.length || stdout.length)
      return { source: 'journal', lines: lines.reverse().slice(0, opts.limit) };
  } catch {
    // no journalctl here, or no permission
  }
  const out: SystemLogLine[] = [];
  let found = false;
  for (const s of services) {
    const file = path.join(dataDir, 'logs', `${s}.log`);
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text === null) continue;
    found = true;
    const tail = text
      .slice(-2_000_000)
      .split('\n')
      .filter(Boolean)
      .slice(-opts.limit * 3);
    for (const l of tail) out.push(parsePino(l, s, new Date(0).toISOString()));
  }
  out.sort((a, b) => (a.at < b.at ? 1 : -1));
  return { source: found ? 'files' : 'none', lines: out.filter(keep).slice(0, opts.limit) };
}

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // formula injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const logRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['maintenance'];
  const paging = {
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce.number().int().min(10).max(500).default(50),
  };

  r.get(
    '/maintenance/logs/traffic',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        querystring: z.object({
          ...paging,
          campaign_id: z.string().regex(/^\d+$/).optional(),
          search: z.string().max(200).optional(),
        }),
      },
    },
    async (req) => {
      const { page, per_page, campaign_id, search } = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (campaign_id) {
        params.push(campaign_id);
        where.push(`t.campaign_id = $${params.length}`);
      }
      if (search) {
        params.push(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        where.push(
          `(t.subid ilike $${params.length} or array_to_string(t.lines, ' ') ilike $${params.length})`,
        );
      }
      const w = where.length ? `where ${where.join(' and ')}` : '';
      const [items, total, watch] = await Promise.all([
        deps.pool.query(
          `select t.id::text, t.created_at as at, t.campaign_id::text, c.name as campaign, t.subid, t.lines
           from traffic_log t left join campaigns c on c.id = t.campaign_id ${w}
           order by t.id desc limit ${per_page} offset ${(page - 1) * per_page}`,
          params,
        ),
        deps.pool.query<{ n: string }>(`select count(*)::text as n from traffic_log t ${w}`, params),
        deps.pool.query<{ until: Date }>(
          `select until from traffic_log_watch where campaign_id = 0 and until > now()`,
        ),
      ]);
      return {
        items: items.rows,
        total: Number(total.rows[0]?.n ?? 0),
        page,
        per_page,
        watching_until: watch.rows[0]?.until ?? null,
      };
    },
  );

  r.post(
    '/maintenance/logs/traffic/watch',
    { preValidation: requireAdmin, schema: { tags, body: z.object({ on: z.boolean() }) } },
    async (req) => {
      if (req.body.on)
        await deps.pool.query(
          `insert into traffic_log_watch (campaign_id, until) values (0, now() + interval '10 minutes')
           on conflict (campaign_id) do update set until = excluded.until`,
        );
      else await deps.pool.query('delete from traffic_log_watch where campaign_id = 0');
      const w = await deps.pool.query<{ until: Date }>(
        'select until from traffic_log_watch where campaign_id = 0 and until > now()',
      );
      return { watching_until: w.rows[0]?.until ?? null };
    },
  );

  const auditQuery = z.object({
    ...paging,
    user_id: z.string().regex(/^\d+$/).optional(),
    resource: z.string().max(60).optional(),
    action: z.string().max(60).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    search: z.string().max(200).optional(),
    format: z.enum(['json', 'csv']).default('json'),
  });

  r.get(
    '/maintenance/logs/audit',
    { preValidation: requireAdmin, schema: { tags, querystring: auditQuery } },
    async (req, reply) => {
      const q = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, v: unknown) => {
        params.push(v);
        where.push(sql.replace('?', `$${params.length}`));
      };
      if (q.user_id) add('a.user_id = ?', q.user_id);
      if (q.resource) add('a.resource = ?', q.resource);
      if (q.action) add('a.action = ?', q.action);
      if (q.from) add('a.created_at >= ?', q.from);
      if (q.to) add('a.created_at < ?', q.to);
      if (q.search) add(`a.diff::text ilike ?`, `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      const w = where.length ? `where ${where.join(' and ')}` : '';
      const select = `select a.id::text, a.created_at as at, a.user_id::text, u.login as user_login, a.api_key_id::text,
                             a.action, a.resource, a.resource_id::text, a.diff, host(a.ip) as ip
                      from audit_log a left join users u on u.id = a.user_id ${w} order by a.id desc`;
      if (q.format === 'csv') {
        const rows = await deps.pool.query(`${select} limit 100000`, params);
        const head = ['time', 'user', 'action', 'resource', 'resource_id', 'ip', 'before', 'after'];
        const body = rows.rows.map((x: Record<string, unknown>) => {
          const d = (x.diff ?? {}) as { before?: unknown; after?: unknown };
          return [
            new Date(x.at as string).toISOString(),
            x.user_login ?? (x.api_key_id ? `api key ${String(x.api_key_id)}` : ''),
            x.action,
            x.resource,
            x.resource_id,
            x.ip,
            d.before,
            d.after,
          ]
            .map(csvCell)
            .join(',');
        });
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header(
            'content-disposition',
            `attachment; filename="aft-audit-${new Date().toISOString().slice(0, 10)}.csv"`,
          )
          .send([head.join(','), ...body].join('\r\n') + '\r\n');
      }
      const [items, total, facets] = await Promise.all([
        deps.pool.query(`${select} limit ${q.per_page} offset ${(q.page - 1) * q.per_page}`, params),
        deps.pool.query<{ n: string }>(`select count(*)::text as n from audit_log a ${w}`, params),
        deps.pool.query<{ resources: string[]; actions: string[] }>(
          `select coalesce(array_agg(distinct resource order by resource), '{}') as resources,
                  coalesce(array_agg(distinct action order by action), '{}') as actions from audit_log`,
        ),
      ]);
      return {
        items: items.rows,
        total: Number(total.rows[0]?.n ?? 0),
        page: q.page,
        per_page: q.per_page,
        resources: facets.rows[0]?.resources ?? [],
        actions: facets.rows[0]?.actions ?? [],
      };
    },
  );

  r.get(
    '/maintenance/logs/system',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        querystring: z.object({
          service: z.enum(['api', 'router', 'worker']).optional(),
          level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
          limit: z.coerce.number().int().min(10).max(1000).default(500),
        }),
      },
    },
    async (req) => readSystemLogs(deps.dataDir, req.query),
  );
};

// ---- Simulate traffic (docs/build/09 §9) -----------------------------------------------------

const lines = z.array(z.string().trim().max(2048)).max(1000).default([]);
const simulateBody = z.object({
  campaign_id: z.string().regex(/^\d+$/),
  count: z.number().int().min(1).max(500).default(10),
  host: z.string().trim().max(253).optional(),
  lists: z
    .object({
      ips: lines,
      referrers: lines,
      keywords: lines,
      user_agents: lines,
      languages: lines,
      sources: lines,
      sub_ids: z.record(z.string().regex(/^([1-9]|[12]\d|30)$/), lines).default({}),
      params: lines,
    })
    .prefault({}),
});

export const simulateRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.post(
    '/maintenance/simulate',
    { preValidation: requireAdmin, schema: { tags: ['maintenance'], body: simulateBody } },
    async (req) => {
      const b = req.body;
      const clean = (l: string[]) => l.filter(Boolean);
      const bad = clean(b.lists.ips).filter((ip) => !isIP(ip));
      if (bad.length)
        throw new ValidationError(`Not an IP address: ${bad.slice(0, 3).join(', ')}`, {
          fields: { ips: 'Not an IP' },
        });
      const campaign = await deps.pool.query<{ name: string }>(
        'select name from campaigns where id = $1 and deleted_at is null',
        [b.campaign_id],
      );
      if (!campaign.rowCount) throw new NotFoundError('Campaign');
      const payload = JSON.stringify({
        campaign_id: b.campaign_id,
        count: b.count,
        host: b.host,
        lists: {
          ips: clean(b.lists.ips),
          referrers: clean(b.lists.referrers),
          keywords: clean(b.lists.keywords),
          user_agents: clean(b.lists.user_agents),
          languages: clean(b.lists.languages),
          sources: clean(b.lists.sources),
          sub_ids: Object.fromEntries(Object.entries(b.lists.sub_ids).map(([k, v]) => [k, clean(v)])),
          params: clean(b.lists.params),
        },
      });
      const cfg = env();
      const secret = appSecret(deps.dataDir, cfg.APP_SECRET);
      const res = await fetch(`http://${cfg.ROUTER_HOST}:${cfg.ROUTER_PORT}/_aft/simulate`, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'x-aft-signature': signSimulate(secret, payload) },
        body: payload,
        signal: AbortSignal.timeout(30_000),
      }).catch(() => null);
      if (!res) throw new ValidationError('The click router is not running; start it and try again');
      if (res.status === 404)
        throw new NotFoundError('Campaign (the router does not see it yet; try again in a few seconds)');
      if (!res.ok) throw new ValidationError(`The router answered ${res.status}`);
      return res.json();
    },
  );
};

/** Same signature as the router's (apps/router/src/simulate.ts). */
export function signSimulate(secret: string, body: string): string {
  return createHmac('sha256', secret).update(`aft-simulate:${body}`).digest('hex');
}

// ---- Delete statistics (docs/build/09 §9) ----------------------------------------------------

export const deleteStatsRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const body = z.object({
    campaign_ids: z.array(z.string().regex(/^\d+$/)).min(1).max(5000),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    /** The number of campaigns, typed by the user to confirm. */
    confirm: z.number().int(),
  });
  r.post(
    '/maintenance/delete-stats/preview',
    { preValidation: requireAdmin, schema: { tags: ['maintenance'], body: body.omit({ confirm: true }) } },
    async (req) => {
      const { from, to } = hourRange(req.body.from, req.body.to);
      const [clicks, convs] = await Promise.all([
        deps.pool.query<{ n: string }>(
          'select count(*)::text as n from clicks where campaign_id = any($1::bigint[]) and created_at >= $2 and created_at < $3',
          [req.body.campaign_ids, from, to],
        ),
        deps.pool.query<{ n: string }>(
          `select count(*)::text as n from conversions where campaign_id = any($1::bigint[])
             and ((created_at >= $2 and created_at < $3) or (click_created_at >= $2 and click_created_at < $3))`,
          [req.body.campaign_ids, from, to],
        ),
      ]);
      return {
        from: from.toISOString(),
        to: to.toISOString(),
        clicks: Number(clicks.rows[0]?.n ?? 0),
        conversions: Number(convs.rows[0]?.n ?? 0),
      };
    },
  );
  r.post(
    '/maintenance/delete-stats',
    { preValidation: requireAdmin, schema: { tags: ['maintenance'], body } },
    async (req) => {
      const b = req.body;
      const ids = [...new Set(b.campaign_ids)];
      if (b.confirm !== ids.length)
        throw new ValidationError(`Type the number of campaigns (${ids.length}) to confirm`, {
          fields: { confirm: 'Does not match' },
        });
      const { from, to } = hourRange(b.from, b.to);
      const res = await deleteStatistics(deps.pool, { campaignIds: ids, from, to });
      await audit(deps, req, {
        action: 'delete_stats',
        resource: 'statistics',
        after: { campaign_ids: ids, from: from.toISOString(), to: to.toISOString(), ...res },
      });
      return { ...res, from: from.toISOString(), to: to.toISOString() };
    },
  );
};

/** Widens a range to whole UTC hours (rollups are hourly). */
function hourRange(fromIso: string, toIso: string): { from: Date; to: Date } {
  const H = 3_600_000;
  const from = new Date(Math.floor(Date.parse(fromIso) / H) * H);
  const to = new Date(Math.ceil(Date.parse(toIso) / H) * H);
  if (to <= from)
    throw new ValidationError('The end of the range must be after its start', {
      fields: { to: 'Before start' },
    });
  return { from, to };
}

// ---- Update AFT (docs/build/09 §4) ----------------------------------------------------------

/**
 * The api runs unprivileged (NoNewPrivileges), so it cannot run `aft update` itself. It writes
 * DATA_DIR/update/request; the root `aft-update.path` unit sees it and starts `aft update
 * --requested`, which reports progress in DATA_DIR/update/status.json.
 */
export interface UpdateStatus {
  state: 'running' | 'ok' | 'failed' | 'rolled_back';
  from?: string;
  to?: string;
  started_at?: string;
  finished_at?: string;
  message?: string;
  log?: string[];
}

export async function readUpdateStatus(dataDir: string): Promise<UpdateStatus | null> {
  const text = await readFile(path.join(dataDir, 'update', 'status.json'), 'utf8').catch(() => null);
  if (!text) return null;
  try {
    return JSON.parse(text) as UpdateStatus;
  } catch {
    return null;
  }
}

export const updateRoutes: FastifyPluginAsync<{ deps: AppDeps; version: string }> = async (
  app,
  { deps, version },
) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['maintenance'];
  const dir = path.join(deps.dataDir, 'update');

  const state = async () => {
    const [latest, status, pending, managed] = await Promise.all([
      loadLatestRelease(deps.pool),
      readUpdateStatus(deps.dataDir),
      stat(path.join(dir, 'request')).then(
        () => true,
        () => false,
      ),
      // install.sh creates the folder next to the aft-update.path unit; a source checkout has neither.
      stat(dir).then(
        (s) => s.isDirectory(),
        () => false,
      ),
    ]);
    const job = await deps.pool.query<{
      last_error: string | null;
      last_error_at: Date | null;
      last_ok_at: Date | null;
    }>(`select last_error, last_error_at, last_ok_at from job_runs where name = 'version_check'`);
    const j = job.rows[0];
    return {
      current: version,
      latest,
      update_available: !!latest && version !== 'dev' && compareVersions(latest.version, version) > 0,
      check_enabled: env().UPDATE_CHECK,
      check_error:
        j?.last_error && (!j.last_ok_at || (j.last_error_at && j.last_error_at > j.last_ok_at))
          ? j.last_error
          : null,
      repo: env().AFT_RELEASE_REPO,
      can_update: managed && env().NODE_ENV === 'production',
      pending,
      status,
    };
  };

  r.get('/maintenance/update', { preValidation: requireAdmin, schema: { tags } }, state);

  r.post('/maintenance/update/check', { preValidation: requireAdmin, schema: { tags } }, async () => {
    try {
      await checkLatestRelease(deps.pool, env().AFT_RELEASE_REPO);
    } catch (e) {
      throw new ValidationError(`Could not check for updates: ${e instanceof Error ? e.message : String(e)}`);
    }
    return state();
  });

  r.post(
    '/maintenance/update',
    {
      preValidation: requireAdmin,
      schema: { tags, body: z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/) }) },
    },
    async (req, reply) => {
      const s = await state();
      if (!s.can_update)
        throw new ValidationError(
          'This server was not installed with install.sh; update it with `sudo aft update`',
        );
      if (s.pending || s.status?.state === 'running')
        throw new ValidationError('An update is already running');
      await writeFile(
        path.join(dir, 'request.tmp'),
        JSON.stringify({
          version: req.body.version,
          requested_by: requireUser(req).login,
          at: new Date().toISOString(),
        }),
        { mode: 0o640 },
      );
      await rename(path.join(dir, 'request.tmp'), path.join(dir, 'request'));
      await audit(deps, req, {
        action: 'update',
        resource: 'aft',
        before: { version },
        after: { version: req.body.version },
      });
      return reply.status(202).send(await state());
    },
  );
};
