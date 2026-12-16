import type pg from 'pg';
import {
  DIM_OPS,
  DIMENSION_MAP,
  formulaToSql,
  METRIC_OPS,
  MetricRegistry,
  type ConversionTypeInfo,
  type DimOp,
  type MetricDef,
  type MetricOp,
} from '@aft/shared';

/**
 * Report builder engine (docs/build/06 §4). Answers from the hourly rollups when every grouping
 * and filter is a rollup dimension, otherwise from raw clicks plus conversions shaped like rollup
 * rows, so one set of metric formulas serves both.
 */

export interface DimFilter {
  field: string;
  op: DimOp;
  value?: string | string[];
}
export interface MetricFilter {
  metric: string;
  op: MetricOp;
  value: number;
}
export type ReportFilter = DimFilter | MetricFilter;

export interface ReportRange {
  /** YYYY-MM-DD (whole day) or YYYY-MM-DDTHH:mm(:ss) */
  from: string;
  to: string;
  tz: string;
}

export interface ReportDefinition {
  range: ReportRange | null;
  groupings: string[];
  metrics: string[];
  filters: ReportFilter[];
  conversion_date: 'conversion' | 'click';
  sort?: { column: string; dir: 'asc' | 'desc' } | null;
}

export interface ReportScope {
  /** Campaign ids the user may see, or 'all'. */
  campaigns: 'all' | string[];
  /** Metric keys hidden for the user (already expanded to dependents). */
  hidden: Set<string>;
}

export interface ReportOptions {
  page?: number;
  perPage?: number;
  /** statement_timeout for this report, ms. */
  timeoutMs?: number;
  /** Skip the totals query. */
  noTotals?: boolean;
}

export interface ReportResult {
  rows: Record<string, unknown>[];
  totals: Record<string, unknown>;
  total: number;
  source: 'rollup' | 'raw';
}

export class ReportError extends Error {}

export const MAX_GROUPINGS = 5;
const TEXT_ONLY = /^[\s\S]{0,500}$/;
const ident = (k: string) => `"${k.replace(/"/g, '')}"`;

/** Active conversion types and custom metrics → registry (callers may cache it). */
export async function loadMetricRegistry(pool: pg.Pool): Promise<MetricRegistry> {
  const types = await pool.query<ConversionTypeInfo>(
    `select key, name, in_conversions, in_revenue, revenue_bucket, is_builtin
       from conversion_types where state = 'active' order by position, id`,
  );
  const custom = await pool.query<{
    key: string;
    name: string;
    formula: string;
    format: string;
    decimals: number;
  }>('select key, name, formula, format, decimals from custom_metrics order by id');
  const customDefs: MetricDef[] = custom.rows.map((c) => ({
    key: c.key,
    label: c.name,
    kind: 'custom',
    formula: c.formula,
    format: c.format as MetricDef['format'],
    decimals: c.decimals,
  }));
  try {
    return new MetricRegistry(types.rows.length ? types.rows : undefined, customDefs);
  } catch {
    // A broken custom formula must not take every report down.
    return new MetricRegistry(types.rows.length ? types.rows : undefined);
  }
}

const ROLLUP_ID: Record<string, string> = {
  campaign: 's.campaign_id',
  flow: 'nullif(s.flow_id, 0)',
  landing: 'nullif(s.landing_id, 0)',
  offer: 'nullif(s.offer_id, 0)',
  source: 'nullif(s.source_id, 0)',
  affiliate_network: 'nullif(s.affiliate_network_id, 0)',
};
const TRACKING_COL: Record<string, string> = {
  campaign: 'campaign_id',
  flow: 'flow_id',
  landing: 'landing_id',
  offer: 'offer_id',
  source: 'source_id',
  affiliate_network: 'affiliate_network_id',
};

function timeSql(key: string, t: string, tz: string): string | null {
  const local = `(${t} at time zone ${tz})`;
  switch (key) {
    case 'date':
      return `to_char(${local}, 'YYYY-MM-DD')`;
    case 'hour':
      return `to_char(${local}, 'YYYY-MM-DD HH24:00')`;
    case 'hour_of_day':
      return `extract(hour from ${local})::int`;
    case 'weekday':
      return `extract(isodow from ${local})::int`;
    case 'month':
      return `to_char(${local}, 'YYYY-MM')`;
  }
  return null;
}

/** Dimension SQL over a rollup row `s`. */
function rollupDim(key: string, tz: string): string {
  if (ROLLUP_ID[key]) return ROLLUP_ID[key];
  if (key === 'country') return `nullif(trim(s.country), '')`;
  const t = timeSql(key, 's.hour', tz);
  if (t) return t;
  throw new ReportError(`"${key}" is not a rollup dimension`);
}

/**
 * Dimension SQL over a raw row: click `c`, plus conversion `cv` on conversion rows.
 * Tracking ids and country come from the conversion there, as in the rollups.
 */
function rawDim(key: string, tz: string, conv: boolean, t: string): string {
  if (TRACKING_COL[key]) return `${conv ? 'cv' : 'c'}.${TRACKING_COL[key]}`;
  if (key === 'country') return `nullif(trim(${conv ? 'cv' : 'c'}.country), '')`;
  const ts = timeSql(key, t, tz);
  if (ts) return ts;
  if (key === 'ip') return 'host(c.ip)';
  if (key === 'is_bot') return `case when c.is_bot then 'yes' when c.is_bot is not null then 'no' end`;
  if (key === 'is_unique')
    return `case when c.is_unique_campaign then 'yes' when c.is_unique_campaign is not null then 'no' end`;
  const sub = /^sub_id_(\d+)$/.exec(key);
  if (sub) return `c.sub_ids[${Number(sub[1])}]`;
  if (DIMENSION_MAP.has(key)) return `c.${key}`;
  throw new ReportError(`Unknown dimension "${key}"`);
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

function isMetricFilter(f: ReportFilter): f is MetricFilter {
  return 'metric' in f;
}

/** Checks a definition against the registry and the user's hidden metrics. */
export function validateReport(reg: MetricRegistry, def: ReportDefinition, hidden: Set<string>): void {
  if (!def.groupings.length) throw new ReportError('Pick at least one grouping');
  if (def.groupings.length > MAX_GROUPINGS) throw new ReportError(`At most ${MAX_GROUPINGS} groupings`);
  if (new Set(def.groupings).size !== def.groupings.length) throw new ReportError('A grouping is used twice');
  for (const g of def.groupings) if (!DIMENSION_MAP.has(g)) throw new ReportError(`Unknown dimension "${g}"`);
  if (!def.metrics.length) throw new ReportError('Pick at least one metric');
  for (const m of def.metrics) {
    if (!reg.has(m)) throw new ReportError(`Unknown metric "${m}"`);
    if (hidden.has(m)) throw new ReportError(`Metric "${m}" is hidden for your account`);
  }
  for (const f of def.filters) {
    if (isMetricFilter(f)) {
      if (!reg.has(f.metric)) throw new ReportError(`Unknown metric "${f.metric}"`);
      if (hidden.has(f.metric)) throw new ReportError(`Metric "${f.metric}" is hidden for your account`);
      if (!METRIC_OPS.includes(f.op)) throw new ReportError(`Bad operator "${f.op}"`);
      if (!Number.isFinite(f.value)) throw new ReportError('Metric filters need a number');
    } else {
      const dim = DIMENSION_MAP.get(f.field);
      if (!dim) throw new ReportError(`Unknown dimension "${f.field}"`);
      if (dim.time && !['equals', 'not_equals', 'in', 'not_in'].includes(f.op))
        throw new ReportError(`"${dim.label}" can only be filtered with equals or is one of`);
      if (!DIM_OPS.includes(f.op)) throw new ReportError(`Bad operator "${f.op}"`);
      const vals = filterValues(f);
      if (f.op !== 'is_empty' && f.op !== 'is_not_empty' && !vals.length)
        throw new ReportError(`Filter "${dim.label}" needs a value`);
      for (const v of vals) {
        if (!TEXT_ONLY.test(v)) throw new ReportError('Filter values are limited to 500 characters');
        if (f.op === 'regex' || f.op === 'not_regex') {
          if (v.length > 200) throw new ReportError('Regular expressions are limited to 200 characters');
          try {
            new RegExp(v);
          } catch {
            throw new ReportError(`Invalid regular expression: ${v}`);
          }
        }
      }
    }
  }
  if (def.sort) {
    const ok = def.groupings.includes(def.sort.column) || def.metrics.includes(def.sort.column);
    if (!ok) throw new ReportError(`Cannot sort by "${def.sort.column}"`);
  }
  try {
    reg.baseDeps([...def.metrics, ...def.filters.filter(isMetricFilter).map((f) => f.metric)]);
  } catch (e) {
    throw new ReportError((e as Error).message);
  }
}

function filterValues(f: DimFilter): string[] {
  const v = f.value;
  if (v === undefined || v === null) return [];
  return (Array.isArray(v) ? v : [v]).map(String).filter((x) => x !== '');
}

/** True when the report can be answered from the hourly rollups. */
export function usesRollup(def: ReportDefinition): boolean {
  return [
    ...def.groupings,
    ...def.filters.filter((f) => !isMetricFilter(f)).map((f) => (f as DimFilter).field),
  ].every((k) => DIMENSION_MAP.get(k)?.rollup);
}

function rangeBounds(r: ReportRange): { from: string; to: string } {
  const from = r.from.length === 10 ? `${r.from}T00:00:00` : r.from;
  let to: string;
  if (r.to.length === 10) {
    const d = new Date(`${r.to}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    to = `${d.toISOString().slice(0, 10)}T00:00:00`;
  } else to = r.to;
  return { from, to };
}

/** SQL condition for a dimension filter on `expr`; values are pushed through `p`. */
export function dimCondition(expr: string, f: DimFilter, p: (v: unknown) => string): string {
  const e = `(${expr})::text`;
  const vals = filterValues(f);
  const pats = (fn: (v: string) => string) => vals.map((v) => p(fn(likeEscape(v))));
  switch (f.op) {
    case 'equals':
    case 'in':
      return `${e} = any(${p(vals)}::text[])`;
    case 'not_equals':
    case 'not_in':
      return `(${e} is null or not (${e} = any(${p(vals)}::text[])))`;
    case 'contains':
      return `(${pats((v) => `%${v}%`)
        .map((x) => `${e} ilike ${x}`)
        .join(' or ')})`;
    case 'not_contains':
      return `(${e} is null or not (${pats((v) => `%${v}%`)
        .map((x) => `${e} ilike ${x}`)
        .join(' or ')}))`;
    case 'starts_with':
      return `(${pats((v) => `${v}%`)
        .map((x) => `${e} ilike ${x}`)
        .join(' or ')})`;
    case 'ends_with':
      return `(${pats((v) => `%${v}`)
        .map((x) => `${e} ilike ${x}`)
        .join(' or ')})`;
    case 'regex':
      return `(${vals.map((v) => `${e} ~* ${p(v)}`).join(' or ')})`;
    case 'not_regex':
      return `(${e} is null or not (${vals.map((v) => `${e} ~* ${p(v)}`).join(' or ')}))`;
    case 'is_empty':
      return `(${e} is null or ${e} = '')`;
    case 'is_not_empty':
      return `(${e} is not null and ${e} <> '')`;
  }
}

/** Dimension SQL over a raw click row `c` (not time dimensions). */
export function clickDimSql(key: string): string {
  return rawDim(key, "'UTC'", false, 'c.created_at');
}

/** Builds and runs a report (06 §4). */
export async function runReport(
  pool: pg.Pool,
  reg: MetricRegistry,
  def: ReportDefinition,
  scope: ReportScope,
  opts: ReportOptions = {},
): Promise<ReportResult> {
  validateReport(reg, def, scope.hidden);
  const q = buildReportSql(reg, def, scope, opts);
  const client = await pool.connect();
  try {
    await client.query('begin read only');
    await client.query(
      `set local statement_timeout = ${Math.max(1000, Math.floor(opts.timeoutMs ?? 60_000))}`,
    );
    const withTotals = !!q.totals && !opts.noTotals;
    const res = await client.query(withTotals ? q.combined : q.list, q.params);
    await client.query('commit');
    const pageRows = res.rows.filter(
      (r: Record<string, unknown>) => r.__total !== null && r.__total !== undefined,
    );
    const total = Number(pageRows[0]?.__total ?? 0);
    const rows = pageRows.map((r: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      def.groupings.forEach((g, i) => {
        out[g] = r[`g${i}`] ?? null;
        out[`${g}__label`] = r[`g${i}_label`] ?? r[`g${i}`] ?? null;
      });
      for (const m of def.metrics) out[m] = r[`m_${m}`] ?? null;
      return out;
    });
    const t = (withTotals ? (res.rows[0] ?? {}) : {}) as Record<string, unknown>;
    const tot: Record<string, unknown> = {};
    for (const m of def.metrics) tot[m] = t[`t_m_${m}`] ?? null;
    return { rows, totals: tot, total, source: q.source };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    if ((e as { code?: string }).code === '57014')
      throw new ReportError('The report took too long. Narrow the date range or export it instead.');
    throw e;
  } finally {
    client.release();
  }
}

export interface BuiltReport {
  list: string;
  totals: string | null;
  /** list and totals in one query. */
  combined: string;
  params: unknown[];
  source: 'rollup' | 'raw';
}

export function buildReportSql(
  reg: MetricRegistry,
  def: ReportDefinition,
  scope: ReportScope,
  opts: ReportOptions = {},
): BuiltReport {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const tz = p(def.range?.tz || 'UTC');
  const metricFilters = def.filters.filter(isMetricFilter);
  const dimFilters = def.filters.filter((f): f is DimFilter => !isMetricFilter(f));
  const allMetrics = [...new Set([...def.metrics, ...metricFilters.map((f) => f.metric)])];
  const bases = [...reg.baseDeps(allMetrics)];
  if (!bases.length) bases.push('clicks');
  const rollup = usesRollup(def);
  const bounds = def.range ? rangeBounds(def.range) : null;
  const fromP = bounds ? p(bounds.from) : null;
  const toP = bounds ? p(bounds.to) : null;
  const scopeP = scope.campaigns === 'all' ? null : p(scope.campaigns);

  const dimCond = (expr: string, f: DimFilter) => dimCondition(expr, f, p);

  const METRIC_COLS =
    'clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost, conv, revenue';

  let src: string;
  if (rollup) {
    const table = def.conversion_date === 'click' ? 'stats_hourly_by_click_date' : 'stats_hourly';
    const where = ['true'];
    if (bounds)
      where.push(
        `s.hour >= (${fromP}::timestamp at time zone ${tz})`,
        `s.hour < (${toP}::timestamp at time zone ${tz})`,
      );
    if (scopeP) where.push(`s.campaign_id = any(${scopeP}::bigint[])`);
    for (const f of dimFilters) where.push(dimCond(rollupDim(f.field, tz), f));
    const dims = def.groupings.map((g, i) => `${rollupDim(g, tz)} as g${i}`);
    src = `select ${dims.join(', ')}, ${METRIC_COLS} from ${table} s where ${where.join(' and ')}`;
  } else {
    // Click rows.
    const cWhere = ['true'];
    if (bounds)
      cWhere.push(
        `c.created_at >= (${fromP}::timestamp at time zone ${tz})`,
        `c.created_at < (${toP}::timestamp at time zone ${tz})`,
      );
    if (scopeP) cWhere.push(`c.campaign_id = any(${scopeP}::bigint[])`);
    for (const f of dimFilters) cWhere.push(dimCond(rawDim(f.field, tz, false, 'c.created_at'), f));
    const cDims = def.groupings.map((g, i) => `${rawDim(g, tz, false, 'c.created_at')} as g${i}`);
    const gList = def.groupings.map((_, i) => `g${i}`).join(', ');
    // Clicks are summed per group before the union: plain sums run in parallel and the jsonb
    // metric maps are built once per group instead of once per click.
    const clickRows = `select ${gList}, count(*)::bigint as clicks, sum(uc)::bigint as uniq_campaign,
        sum(uf)::bigint as uniq_flow, sum(ug)::bigint as uniq_global, sum(bot)::bigint as bots,
        sum(px)::bigint as proxies, sum(er0)::bigint as empty_referrers, sum(lv)::bigint as lp_views,
        sum(lc)::bigint as lp_clicks, sum(cost) as cost, '{}'::jsonb as conv,
        case when count(cpc) = 0 then '{}'::jsonb else jsonb_build_object('cpc', sum(cpc)) end as revenue
      from (select ${cDims.join(', ')},
        c.is_unique_campaign::int as uc, c.is_unique_flow::int as uf, c.is_unique_global::int as ug,
        c.is_bot::int as bot, c.is_proxy::int as px, c.is_empty_referrer::int as er0, c.lp_viewed::int as lv,
        (c.lp_clicked_at is not null)::int as lc, c.cost,
        o.payout * case when upper(o.currency) = coalesce((select upper(value #>> '{}') from settings where key = 'main.currency'), 'USD')
                        then 1 else coalesce(er.rate_to_base, 0) end as cpc
      from clicks c
      left join offers o on o.id = c.offer_id and o.payout_type = 'cpc' and o.payout <> 0
      left join exchange_rates er on er.currency = upper(o.currency)
      where ${cWhere.join(' and ')}) x
      group by ${gList}`;
    // Conversion rows, at the conversion time or the click time.
    const tCol = def.conversion_date === 'click' ? 'cv.click_created_at' : 'cv.created_at';
    const vWhere = ['true'];
    if (bounds)
      vWhere.push(
        `${tCol} >= (${fromP}::timestamp at time zone ${tz})`,
        `${tCol} < (${toP}::timestamp at time zone ${tz})`,
      );
    if (scopeP) vWhere.push(`cv.campaign_id = any(${scopeP}::bigint[])`);
    for (const f of dimFilters) vWhere.push(dimCond(rawDim(f.field, tz, true, tCol), f));
    const vDims = def.groupings.map((g, i) => `${rawDim(g, tz, true, tCol)} as g${i}`);
    const convRows = `select ${gList}, 0::bigint, 0, 0, 0, 0, 0, 0, 0, 0, 0::numeric,
        jsonb_build_object(k, count(*)), jsonb_build_object(k, sum(r))
      from (select ${vDims.join(', ')}, cv.type_key as k, cv.revenue as r
      from conversions cv
      left join clicks c on c.created_at = cv.click_created_at and c.subid = cv.subid
      where ${vWhere.join(' and ')}) y
      group by ${gList}, k`;
    src = `${clickRows} union all ${convRows}`;
  }

  const gCols = def.groupings.map((_, i) => `g${i}`);
  const aggSql = `select ${gCols.join(', ')}, ${bases.map((b) => `${reg.get(b)!.sql} as ${ident(`b_${b}`)}`).join(', ')}
    from src group by ${gCols.join(', ')}`;
  const aggTotals = `select ${bases.map((b) => `sum(coalesce(${ident(`b_${b}`)}, 0)) as ${ident(`b_${b}`)}`).join(', ')} from f`;

  const metricSql = (key: string, a: string): string => {
    const m = reg.get(key)!;
    if (m.sql) return `coalesce(${a}.${ident(`b_${key}`)}, 0)`;
    return formulaToSql(reg.expr(key)!, (k) => metricSql(k, a));
  };

  const joins: string[] = [];
  const labels: string[] = [];
  def.groupings.forEach((g, i) => {
    const dim = DIMENSION_MAP.get(g)!;
    if (dim.entity) {
      joins.push(`left join ${dim.entity} e${i} on e${i}.id = agg.g${i}`);
      labels.push(
        `case when agg.g${i} is null then null else coalesce(e${i}.name, '#' || agg.g${i}) end as g${i}_label`,
      );
    }
  });
  const res = `select ${gCols.map((g) => `agg.${g}${DIMENSION_MAP.get(def.groupings[Number(g.slice(1))]!)!.entity ? '::text' : ''} as ${g}`).join(', ')}
      ${labels.length ? `, ${labels.join(', ')}` : ''},
      ${bases.map((b) => `agg.${ident(`b_${b}`)}`).join(', ')},
      ${allMetrics.map((m) => `${metricSql(m, 'agg')} as ${ident(`m_${m}`)}`).join(', ')}
    from agg ${joins.join(' ')}`;

  const mWhere = metricFilters.length
    ? metricFilters.map((f) => `${ident(`m_${f.metric}`)} ${f.op} ${p(f.value)}`).join(' and ')
    : 'true';

  const order: string[] = [];
  const sortCol = (col: string) => {
    const gi = def.groupings.indexOf(col);
    if (gi >= 0) return DIMENSION_MAP.get(col)!.entity ? `lower(g${gi}_label)` : `g${gi}`;
    return ident(`m_${col}`);
  };
  if (def.sort) order.push(`${sortCol(def.sort.column)} ${def.sort.dir} nulls last`);
  else if (DIMENSION_MAP.get(def.groupings[0]!)!.time) order.push('g0 asc');
  else order.push(`${ident(`m_${def.metrics[0]}`)} desc nulls last`);
  order.push(...gCols.map((g) => `${g} asc nulls last`));

  const perPage = Math.min(Math.max(1, Math.floor(opts.perPage ?? 100)), 1_000_000);
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const cte = `with src as (${src}), agg as (${aggSql}), res as (${res}), f as (select * from res where ${mWhere})`;
  const list = `${cte} select *, count(*) over() as __total from f order by ${order.join(', ')} limit ${perPage} offset ${(page - 1) * perPage}`;
  const totals = `${cte}, t as (${aggTotals}) select ${allMetrics.map((m) => `${metricSql(m, 't')} as ${ident(`m_${m}`)}`).join(', ')} from t`;
  // Page and totals from one pass over the data (f is materialized once). No page rows still
  // returns the totals, with __total null.
  const combined = `${cte}, t as (${aggTotals}),
    tm as (select ${allMetrics.map((m) => `${metricSql(m, 't')} as ${ident(`t_m_${m}`)}`).join(', ')} from t),
    pg as (select *, count(*) over() as __total from f order by ${order.join(', ')} limit ${perPage} offset ${(page - 1) * perPage})
    select pg.*, tm.* from tm left join pg on true order by ${order.join(', ')}`;
  return { list, totals, combined, params, source: rollup ? 'rollup' : 'raw' };
}
