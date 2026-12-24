import type pg from 'pg';
import { z } from 'zod';
import { ForbiddenError, ValidationError } from '@aft/config';
import {
  expandHiddenMetrics,
  formulaToSql,
  scope,
  type MetricRegistry,
  type PermissionSection,
} from '@aft/shared';
import type { AuthUser } from '../auth/user.js';
import { scopeSql } from './scope-sql.js';

/** An attribute column of an entity grid: SQL over alias `e` (entity) and any joins. */
export interface AttrColumn {
  label: string;
  sql: string;
}

export interface GridEntity {
  section: PermissionSection;
  table: string;
  /** Column in stats_hourly that holds this entity's id. */
  statsKey: string;
  joins?: string;
  attributes: Record<string, AttrColumn>;
  hasGroup: boolean;
  hasCreatedBy: boolean;
  /** Extra filters: filter key → SQL using the next placeholder `$n`. */
  filters: Record<string, { sql: (n: number) => string; schema: z.ZodType }>;
  searchSql: (n: number) => string;
}

/** True for an IANA zone name this runtime knows. */
function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const gridRequestSchema = z.object({
  range: z
    .object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/),
      tz: z.string().default('UTC').refine(validTimeZone, 'Unknown time zone'),
    })
    .optional(),
  columns: z.array(z.string()).max(120).default([]),
  filters: z.record(z.string(), z.unknown()).default({}),
  sort: z
    .array(z.object({ column: z.string(), dir: z.enum(['asc', 'desc']) }))
    .max(3)
    .default([]),
  page: z.number().int().min(1).default(1),
  per_page: z.number().int().min(1).max(1000).default(50),
});
export type GridRequest = z.infer<typeof gridRequestSchema>;

export interface GridResponse {
  rows: Record<string, unknown>[];
  totals: Record<string, unknown>;
  total: number;
}

const ident = (k: string) => `"${k.replace(/"/g, '')}"`;

/** Builds and runs one grid query: rollup CTE + entity attributes, permission filtered (docs/build/06 §2). */
export async function runGrid(
  pool: pg.Pool,
  reg: MetricRegistry,
  entity: GridEntity,
  user: AuthUser,
  req: GridRequest,
): Promise<GridResponse> {
  const hidden = user.role === 'admin' ? new Set<string>() : expandHiddenMetrics(user.hidden_metrics, reg);
  const attrKeys: string[] = [];
  const metricKeys: string[] = [];
  for (const c of req.columns) {
    if (c === 'id' || c === 'name' || c === 'state') continue;
    if (c in entity.attributes) attrKeys.push(c);
    else if (reg.has(c)) {
      if (hidden.has(c)) throw new ForbiddenError(`Metric "${c}" is hidden for your account`);
      metricKeys.push(c);
    } else if (c !== 'profitability') {
      throw new ValidationError(`Unknown column "${c}"`);
    }
  }
  const wantProfit = req.columns.includes('profitability') && !hidden.has('profit_confirmed');
  const allMetrics =
    wantProfit && !metricKeys.includes('profit_confirmed') ? [...metricKeys, 'profit_confirmed'] : metricKeys;

  let bases: Set<string>;
  try {
    bases = reg.baseDeps(allMetrics);
  } catch (e) {
    throw new ValidationError((e as Error).message);
  }

  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };

  // --- stats CTE
  const statsWhere = [`${entity.statsKey} <> 0`];
  if (req.range && bases.size) {
    const tz = p(req.range.tz);
    statsWhere.push(
      `hour >= (${p(req.range.from.length === 10 ? `${req.range.from}T00:00:00` : req.range.from)}::timestamp at time zone ${tz})`,
    );
    const to = req.range.to.length === 10 ? `${req.range.to}T23:59:59` : req.range.to;
    statsWhere.push(`hour <= (${p(to)}::timestamp at time zone ${tz})`);
  }
  const baseSelect = [...bases].map((k) => `${reg.get(k)!.sql} as ${ident(k)}`);
  const cte = bases.size
    ? `with s as (select ${entity.statsKey} as eid, ${baseSelect.join(', ')} from stats_hourly where ${statsWhere.join(' and ')} group by ${entity.statsKey})`
    : '';

  const metricSql = (key: string, src: string): string => {
    const m = reg.get(key)!;
    if (m.sql) return `coalesce(${src}.${ident(key)}, 0)`;
    return formulaToSql(reg.expr(key)!, (k) => metricSql(k, src));
  };

  // --- entity filters
  const where = ['e.deleted_at is null', scopeSql(scope(user, entity.section), params, entity)];
  for (const [k, v] of Object.entries(req.filters)) {
    if (v === undefined || v === null || v === '') continue;
    if (k === 'search') {
      where.push(entity.searchSql(params.length + 1));
      params.push(String(v));
    } else if (k === 'state') {
      if (v !== 'active' && v !== 'disabled') throw new ValidationError('Bad state filter');
      where.push(`e.state = ${p(v)}`);
    } else if (entity.filters[k]) {
      const parsed = entity.filters[k].schema.safeParse(v);
      if (!parsed.success) throw new ValidationError(`Bad filter "${k}"`);
      where.push(entity.filters[k].sql(params.length + 1));
      params.push(parsed.data);
    } else {
      throw new ValidationError(`Unknown filter "${k}"`);
    }
  }

  const join = `${bases.size ? 'left join s on s.eid = e.id' : ''} ${entity.joins ?? ''}`;
  const from = `from ${entity.table} e ${join} where ${where.join(' and ')}`;

  const select = [
    'e.id::text as id',
    'e.name',
    'e.state',
    ...attrKeys.map((k) => `${entity.attributes[k]!.sql} as ${ident(k)}`),
    ...allMetrics.map((k) => `${metricSql(k, 's')} as ${ident(k)}`),
  ];

  const sortable = new Set(['id', 'name', 'state', ...attrKeys, ...allMetrics]);
  const order: string[] = [];
  for (const s of req.sort) {
    if (!sortable.has(s.column)) throw new ValidationError(`Cannot sort by "${s.column}"`);
    order.push(
      `${s.column === 'id' ? 'e.id' : s.column === 'name' ? 'lower(e.name)' : ident(s.column)} ${s.dir} nulls last`,
    );
  }
  order.push('e.id desc');

  const offset = (req.page - 1) * req.per_page;
  const listSql = `${cte} select ${select.join(', ')}, count(*) over() as __total ${from} order by ${order.join(', ')} limit ${req.per_page} offset ${offset}`;
  const totalsSql = `${cte}, t as (select ${[...bases].map((k) => `sum(coalesce(s.${ident(k)}, 0)) as ${ident(k)}`).join(', ') || '1 as one'} ${from})
    select ${allMetrics.map((k) => `${metricSql(k, 't')} as ${ident(k)}`).join(', ') || '1 as one'} from t`;

  const [list, totals] = await Promise.all([
    pool.query(listSql, params),
    bases.size ? pool.query(totalsSql, params) : Promise.resolve({ rows: [{}] }),
  ]);

  let total = Number(list.rows[0]?.__total ?? 0);
  if (list.rows.length === 0 && req.page > 1) {
    const c = await pool.query(`${cte} select count(*) as n ${from}`, params);
    total = Number(c.rows[0]?.n ?? 0);
  }
  const rows = list.rows.map((r) => {
    const { __total: _t, ...rest } = r as Record<string, unknown>;
    if (wantProfit) {
      const pv = Number(rest.profit_confirmed ?? 0);
      rest.profitability = pv > 0 ? 1 : pv < 0 ? -1 : 0;
      if (!metricKeys.includes('profit_confirmed')) delete rest.profit_confirmed;
    }
    return rest;
  });
  const tot = { ...(totals.rows[0] ?? {}) } as Record<string, unknown>;
  delete tot.one;
  if (wantProfit && !metricKeys.includes('profit_confirmed')) delete tot.profit_confirmed;
  return { rows, totals: tot, total };
}
