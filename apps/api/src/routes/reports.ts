import { createReadStream } from 'node:fs';
import { stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import {
  clickDimSql,
  dimCondition,
  exportsDir,
  ReportError,
  runReport,
  validateReport,
  type DimFilter,
  type ReportDefinition,
  type ReportScope,
} from '@aft/db';
import { subidTime } from '@aft/engine';
import { GEO_DB_BY_CODE } from '@aft/geo';
import {
  DIM_OPS,
  DIMENSIONS,
  DIMENSION_MAP,
  expandHiddenMetrics,
  METRIC_OPS,
  scope,
  sectionPermission,
} from '@aft/shared';
import type { AppDeps } from '../deps.js';
import type { AuthUser } from '../auth/user.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { loadRegistry } from '../grid/registry.js';
import { scopeSql } from '../grid/scope-sql.js';
import { idParam, okOut } from './schemas.js';

/** What the clicks log shows for a code in clicks.geo_sources: the file's name for the user's own files. */
function geoSourceName(code: string | undefined): string {
  if (!code) return '';
  const db = GEO_DB_BY_CODE.get(code);
  return db?.folderPath?.split('/').at(-1) ?? db?.name ?? code;
}

/**
 * Reports (docs/build/06 §3–§7): report builder, dashboard, clicks and conversions logs,
 * saved reports, exports and notifications. Members see only the campaigns they can see.
 */

const day = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
const rangeSchema = z.object({
  from: z.string().regex(day),
  to: z.string().regex(day),
  tz: z.string().max(64).default('UTC'),
});
const dimFilterSchema = z.object({
  field: z.string().max(40),
  op: z.enum(DIM_OPS),
  value: z.union([z.string().max(500), z.array(z.string().max(500)).max(200)]).optional(),
});
const metricFilterSchema = z.object({
  metric: z.string().max(60),
  op: z.enum(METRIC_OPS),
  value: z.number(),
});
export const reportDefinitionSchema = z.object({
  range: rangeSchema.nullable().default(null),
  groupings: z.array(z.string().max(40)).min(1).max(5),
  metrics: z.array(z.string().max(60)).min(1).max(80),
  filters: z
    .array(z.union([dimFilterSchema, metricFilterSchema]))
    .max(30)
    .default([]),
  conversion_date: z.enum(['conversion', 'click']).default('conversion'),
  sort: z
    .object({ column: z.string().max(60), dir: z.enum(['asc', 'desc']) })
    .nullable()
    .optional(),
  display: z.enum(['tree', 'table']).optional(),
  /** The date preset the UI shows for a saved report ("last 7 days" stays relative). */
  range_state: z
    .object({
      preset: z.string().max(20),
      from: z.string().max(10).optional(),
      to: z.string().max(10).optional(),
    })
    .optional(),
});

const tags = ['reports'];

function requireReports(user: AuthUser): void {
  if (user.role !== 'admin' && sectionPermission(user, 'reports').level === 'none')
    throw new ForbiddenError('You have no access to reports');
}

/** Campaign ids the user may report on, plus hidden metrics. */
async function reportScope(deps: AppDeps, user: AuthUser): Promise<ReportScope> {
  const reg = await loadRegistry(deps);
  const hidden = user.role === 'admin' ? new Set<string>() : expandHiddenMetrics(user.hidden_metrics, reg);
  const s = scope(user, 'campaigns');
  if (s.kind === 'all') return { campaigns: 'all', hidden };
  if (s.kind === 'none') return { campaigns: [], hidden };
  const params: unknown[] = [];
  const where = scopeSql(s, params, { hasGroup: true, hasCreatedBy: true });
  const ids = await deps.pool.query<{ id: string }>(
    `select id::text from campaigns e where ${where}`,
    params,
  );
  return { campaigns: ids.rows.map((r) => r.id), hidden };
}

const asValidation = (e: unknown): never => {
  if (e instanceof ReportError) throw new ValidationError(e.message);
  throw e;
};

export const reportRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get('/reports/dimensions', { preValidation: requireAuth, schema: { tags } }, async () => ({
    items: DIMENSIONS,
  }));

  // ---- report builder
  r.post(
    '/reports/run',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        body: z.object({
          definition: reportDefinitionSchema,
          page: z.number().int().min(1).default(1),
          per_page: z.number().int().min(1).max(1000).default(100),
          totals: z.boolean().default(true),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      requireReports(user);
      const reg = await loadRegistry(deps);
      const sc = await reportScope(deps, user);
      return runReport(deps.reportPool ?? deps.pool, reg, req.body.definition as ReportDefinition, sc, {
        page: req.body.page,
        perPage: req.body.per_page,
        noTotals: !req.body.totals,
        timeoutMs: 60_000,
      }).catch(asValidation);
    },
  );

  // ---- dashboard (06 §3)
  r.post(
    '/dashboard',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        body: z.object({
          range: rangeSchema,
          campaign_ids: z.array(z.string().regex(/^\d+$/)).max(200).default([]),
          metrics: z.array(z.string().max(60)).min(1).max(12),
          widgets: z
            .array(z.enum(['campaign', 'landing', 'offer', 'source', 'country', 'affiliate_network']))
            .max(6)
            .default(['campaign', 'landing', 'offer', 'source', 'country']),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      requireReports(user);
      const reg = await loadRegistry(deps);
      const sc = await reportScope(deps, user);
      const b = req.body;
      const filters: DimFilter[] = b.campaign_ids.length
        ? [{ field: 'campaign', op: 'in', value: b.campaign_ids }]
        : [];
      const days =
        (new Date(`${b.range.to.slice(0, 10)}T00:00:00Z`).getTime() -
          new Date(`${b.range.from.slice(0, 10)}T00:00:00Z`).getTime()) /
        86_400_000;
      const granularity = days <= 1 ? 'hour' : 'date';
      const base = { range: b.range, filters, conversion_date: 'conversion' as const };
      const metrics = b.metrics.filter((m) => !sc.hidden.has(m));
      if (!metrics.length) throw new ValidationError('Pick at least one metric');
      const series = await runReport(
        deps.reportPool ?? deps.pool,
        reg,
        { ...base, groupings: [granularity], metrics },
        sc,
        {
          perPage: 1000,
        },
      ).catch(asValidation);
      const widgetMetrics = ['clicks', 'uc_campaign', 'conversions'].filter((m) => !sc.hidden.has(m));
      const widgets: Record<string, unknown> = {};
      for (const w of b.widgets) {
        const res = await runReport(
          deps.reportPool ?? deps.pool,
          reg,
          { ...base, groupings: [w], metrics: widgetMetrics, sort: { column: 'clicks', dir: 'desc' } },
          sc,
          { perPage: 10 },
        );
        widgets[w] = { rows: res.rows, totals: res.totals };
      }
      return { tiles: series.totals, granularity, series: series.rows, widgets };
    },
  );

  // ---- clicks log (06 §5)
  const logBody = z.object({
    range: rangeSchema,
    campaign_id: z.string().regex(/^\d+$/).nullable().optional(),
    search: z.string().trim().max(64).optional(),
    filters: z.array(dimFilterSchema).max(20).default([]),
    per_page: z.number().int().min(1).max(500).default(100),
    cursor: z
      .object({ at: z.string().max(40), key: z.string().max(64) })
      .nullable()
      .optional(),
  });

  const logWhere = async (
    user: AuthUser,
    b: z.infer<typeof logBody>,
    alias: 'c' | 'cv',
    timeCol: string,
    params: unknown[],
  ): Promise<string[]> => {
    const p = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    const sc = await reportScope(deps, user);
    const tz = p(b.range.tz);
    const from = b.range.from.length === 10 ? `${b.range.from}T00:00:00` : b.range.from;
    const to = b.range.to.length === 10 ? `${b.range.to}T23:59:59.999` : b.range.to;
    const where = [
      `${timeCol} >= (${p(from)}::timestamp at time zone ${tz})`,
      `${timeCol} <= (${p(to)}::timestamp at time zone ${tz})`,
    ];
    if (sc.campaigns !== 'all') where.push(`${alias}.campaign_id = any(${p(sc.campaigns)}::bigint[])`);
    if (b.campaign_id) where.push(`${alias}.campaign_id = ${p(b.campaign_id)}`);
    if (b.search) {
      const s = b.search.toUpperCase();
      const t = /^[0-9A-Z]{16}$/.test(s) ? subidTime(s) : null;
      if (t && alias === 'c') {
        where.push(`c.subid = ${p(s)}`, `c.created_at >= ${p(t.toISOString())}::timestamptz`);
        where.push(`c.created_at < ${p(new Date(t.getTime() + 1000).toISOString())}::timestamptz`);
      } else where.push(`${alias}.subid like ${p(`${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)}`);
    }
    for (const f of b.filters) {
      const dim = DIMENSION_MAP.get(f.field);
      if (!dim || dim.time) throw new ValidationError(`Cannot filter by "${f.field}"`);
      where.push(dimCondition(clickDimSql(f.field), f as DimFilter, p));
    }
    return where;
  };

  r.post(
    '/reports/clicks-log',
    { preValidation: requireAuth, schema: { tags, body: logBody } },
    async (req) => {
      const user = requireUser(req);
      requireReports(user);
      const b = req.body;
      const params: unknown[] = [];
      const where = await logWhere(user, b, 'c', 'c.created_at', params);
      if (b.cursor) {
        params.push(b.cursor.at, b.cursor.key);
        where.push(`(c.created_at, c.subid) < ($${params.length - 1}::timestamptz, $${params.length})`);
      }
      const rows = await (deps.reportPool ?? deps.pool).query(
        `select c.subid, c.created_at, host(c.ip) as ip, c.country, c.region, c.city, c.isp, c.asn, c.operator, c.connection_type, c.geo_sources,
                c.campaign_id::text, cp.name as campaign, c.flow_id::text, fl.name as flow,
                c.landing_id::text, l.name as landing, c.offer_id::text, o.name as offer,
                c.source_id::text, ts.name as source, c.affiliate_network_id::text, an.name as affiliate_network,
                c.user_agent, c.device_type, c.device_brand, c.device_model, c.os, c.os_version, c.browser, c.browser_version,
                c.language, c.referrer, c.site, c.search_engine, c.keyword, c.external_id, c.creative_id, c.ad_campaign_id,
                c.sub_ids, c.is_bot, c.bot_reason, c.is_proxy, c.is_unique_campaign, c.is_unique_global,
                c.lp_viewed, c.lp_clicked_at, c.cost
           from clicks c
           left join campaigns cp on cp.id = c.campaign_id
           left join flows fl on fl.id = c.flow_id
           left join landings l on l.id = c.landing_id
           left join offers o on o.id = c.offer_id
           left join traffic_sources ts on ts.id = c.source_id
           left join affiliate_networks an on an.id = c.affiliate_network_id
          where ${where.join(' and ')}
          order by c.created_at desc, c.subid desc
          limit ${b.per_page + 1}`,
        params,
      );
      const more = rows.rows.length > b.per_page;
      const items = rows.rows.slice(0, b.per_page).map(({ geo_sources, ...c }) => {
        const from = (geo_sources ?? {}) as Record<string, string | undefined>;
        return {
          ...c,
          geo_source: geoSourceName(from.country),
          isp_source: geoSourceName(from.isp),
          asn_source: geoSourceName(from.asn),
          operator_source: geoSourceName(from.operator),
          bot_source: geoSourceName(from.bot),
        };
      });
      const last = items.at(-1);
      return {
        items,
        next: more && last ? { at: new Date(last.created_at).toISOString(), key: last.subid } : null,
      };
    },
  );

  r.post(
    '/reports/conversions-log',
    {
      preValidation: requireAuth,
      schema: { tags, body: logBody.extend({ status: z.string().max(40).optional() }) },
    },
    async (req) => {
      const user = requireUser(req);
      requireReports(user);
      const b = req.body;
      const params: unknown[] = [];
      const where = await logWhere(user, { ...b, filters: [] }, 'cv', 'cv.created_at', params);
      for (const f of b.filters) {
        const dim = DIMENSION_MAP.get(f.field);
        if (!dim || dim.time) throw new ValidationError(`Cannot filter by "${f.field}"`);
        where.push(
          dimCondition(clickDimSql(f.field), f as DimFilter, (v) => {
            params.push(v);
            return `$${params.length}`;
          }),
        );
      }
      if (b.status) {
        params.push(b.status);
        where.push(`cv.type_key = $${params.length}`);
      }
      if (b.cursor) {
        params.push(b.cursor.at, b.cursor.key);
        where.push(
          `(cv.created_at, cv.id) < ($${params.length - 1}::timestamptz, $${params.length}::bigint)`,
        );
      }
      const reg = await loadRegistry(deps);
      const hidden =
        user.role === 'admin' ? new Set<string>() : expandHiddenMetrics(user.hidden_metrics, reg);
      // Any hidden revenue metric hides the amounts in the log too.
      const hideRevenue = [...hidden].some((k) => k.startsWith('revenue_') || k.startsWith('rev_'));
      const rows = await (deps.reportPool ?? deps.pool).query(
        `select cv.id::text, cv.subid, cv.tid, cv.created_at, cv.click_created_at, cv.type_key, ct.name as status_name,
                ct.revenue_bucket, cv.original_status, cv.revenue, cv.revenue_original, cv.currency_original, cv.cost_override,
                cv.campaign_id::text, cp.name as campaign, cv.landing_id::text, l.name as landing, cv.offer_id::text, o.name as offer,
                cv.source_id::text, ts.name as source, cv.affiliate_network_id::text, an.name as affiliate_network,
                cv.country, cv.source as origin, cv.params,
                host(c.ip) as ip, c.os, c.browser, c.device_type, c.city, c.isp, c.sub_ids, c.external_id, c.keyword
           from conversions cv
           join conversion_types ct on ct.key = cv.type_key
           left join clicks c on c.created_at = cv.click_created_at and c.subid = cv.subid
           left join campaigns cp on cp.id = cv.campaign_id
           left join landings l on l.id = cv.landing_id
           left join offers o on o.id = cv.offer_id
           left join traffic_sources ts on ts.id = cv.source_id
           left join affiliate_networks an on an.id = cv.affiliate_network_id
          where ${where.join(' and ')}
          order by cv.created_at desc, cv.id desc
          limit ${b.per_page + 1}`,
        params,
      );
      const more = rows.rows.length > b.per_page;
      const items = rows.rows.slice(0, b.per_page).map((x) => {
        if (hideRevenue) {
          delete x.revenue;
          delete x.revenue_original;
        }
        return x;
      });
      const last = items.at(-1);
      return {
        items,
        next: more && last ? { at: new Date(last.created_at).toISOString(), key: last.id } : null,
      };
    },
  );

  // ---- saved reports
  const savedBody = z.object({
    name: z.string().trim().min(1).max(100),
    definition: reportDefinitionSchema,
    in_sidebar: z.boolean().default(true),
  });

  r.get('/saved-reports', { preValidation: requireAuth, schema: { tags } }, async (req) => {
    const user = requireUser(req);
    const rows = await deps.pool.query(
      'select id::text, name, definition, in_sidebar, created_at, updated_at from saved_reports where user_id = $1 order by lower(name), id',
      [user.id],
    );
    return { items: rows.rows };
  });

  const checkDefinition = async (user: AuthUser, d: z.infer<typeof reportDefinitionSchema>) => {
    const reg = await loadRegistry(deps);
    const sc = await reportScope(deps, user);
    try {
      validateReport(reg, d as ReportDefinition, sc.hidden);
    } catch (e) {
      asValidation(e);
    }
    return sc;
  };

  r.post(
    '/saved-reports',
    { preValidation: requireAuth, schema: { tags, body: savedBody } },
    async (req, reply) => {
      const user = requireUser(req);
      requireReports(user);
      await checkDefinition(user, req.body.definition);
      const n = await deps.pool.query('select count(*)::int as n from saved_reports where user_id = $1', [
        user.id,
      ]);
      if (n.rows[0].n >= 200) throw new ConflictError('You can keep up to 200 saved reports');
      const row = await deps.pool.query(
        `insert into saved_reports (user_id, name, definition, in_sidebar) values ($1, $2, $3, $4)
       returning id::text, name, definition, in_sidebar, created_at, updated_at`,
        [user.id, req.body.name, req.body.definition, req.body.in_sidebar],
      );
      return reply.status(201).send(row.rows[0]);
    },
  );

  r.patch(
    '/saved-reports/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, body: savedBody.partial() } },
    async (req) => {
      const user = requireUser(req);
      if (req.body.definition) await checkDefinition(user, req.body.definition);
      const row = await deps.pool.query(
        `update saved_reports set name = coalesce($3, name), definition = coalesce($4, definition),
                in_sidebar = coalesce($5, in_sidebar), updated_at = now()
          where id = $1 and user_id = $2
          returning id::text, name, definition, in_sidebar, created_at, updated_at`,
        [
          req.params.id,
          user.id,
          req.body.name ?? null,
          req.body.definition ? JSON.stringify(req.body.definition) : null,
          req.body.in_sidebar ?? null,
        ],
      );
      if (!row.rows[0]) throw new NotFoundError('Saved report');
      return row.rows[0];
    },
  );

  r.delete(
    '/saved-reports/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const user = requireUser(req);
      const d = await deps.pool.query('delete from saved_reports where id = $1 and user_id = $2', [
        req.params.id,
        user.id,
      ]);
      if (!d.rowCount) throw new NotFoundError('Saved report');
      return { ok: true as const };
    },
  );

  // ---- exports (06 §7)
  r.get('/exports', { preValidation: requireAuth, schema: { tags } }, async (req) => {
    const user = requireUser(req);
    const rows = await deps.pool.query(
      `select id::text, name, format, status, rows, error, created_at, finished_at
         from exports where user_id = $1 order by id desc limit 200`,
      [user.id],
    );
    return { items: rows.rows };
  });

  r.post(
    '/exports',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        body: z.object({
          name: z.string().trim().min(1).max(100),
          format: z.enum(['csv', 'xlsx', 'html']),
          definition: reportDefinitionSchema,
        }),
      },
    },
    async (req, reply) => {
      const user = requireUser(req);
      requireReports(user);
      const sc = await checkDefinition(user, req.body.definition);
      const busy = await deps.pool.query(
        `select count(*)::int as n from exports where user_id = $1 and status in ('queued', 'running')`,
        [user.id],
      );
      if (busy.rows[0].n >= 5) throw new ConflictError('Wait for your running exports to finish first');
      const row = await deps.pool.query(
        `insert into exports (user_id, name, format, definition) values ($1, $2, $3, $4)
         returning id::text, name, format, status, rows, error, created_at, finished_at`,
        [
          user.id,
          req.body.name,
          req.body.format,
          { report: req.body.definition, campaigns: sc.campaigns, hidden: [...sc.hidden] },
        ],
      );
      return reply.status(202).send(row.rows[0]);
    },
  );

  const exportFile = async (user: AuthUser, id: string) => {
    const row = await deps.pool.query<{
      name: string;
      format: string;
      status: string;
      file_path: string | null;
    }>('select name, format, status, file_path from exports where id = $1 and user_id = $2', [id, user.id]);
    const x = row.rows[0];
    if (!x) throw new NotFoundError('Export');
    return x;
  };

  r.get(
    '/exports/:id/download',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req, reply) => {
      const user = requireUser(req);
      const x = await exportFile(user, req.params.id);
      if (x.status !== 'done' || !x.file_path || !/^\d+\.(csv|xlsx|html)$/.test(x.file_path))
        throw new ConflictError('The export is not ready');
      const path = join(exportsDir(deps.dataDir), x.file_path);
      const s = await stat(path).catch(() => null);
      if (!s) throw new NotFoundError('Export file');
      const type =
        x.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : x.format === 'html'
            ? 'text/html; charset=utf-8'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const safe = x.name.replace(/[^\w .-]+/g, '_').slice(0, 80) || 'report';
      return reply
        .header('content-type', type)
        .header('content-length', s.size)
        .header('content-disposition', `attachment; filename="${safe}.${x.format}"`)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
        .send(createReadStream(path));
    },
  );

  r.delete(
    '/exports/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const user = requireUser(req);
      const x = await exportFile(user, req.params.id);
      await deps.pool.query('delete from exports where id = $1', [req.params.id]);
      if (x.file_path && /^\d+\.(csv|xlsx|html)$/.test(x.file_path))
        await unlink(join(exportsDir(deps.dataDir), x.file_path)).catch(() => undefined);
      return { ok: true as const };
    },
  );

  // ---- notifications (top bar bell)
  const mine = `(user_id = $1 or (user_id is null and $2::boolean))`;
  r.get(
    '/notifications',
    { preValidation: requireAuth, schema: { tags: ['notifications'] } },
    async (req) => {
      const user = requireUser(req);
      const admin = user.role === 'admin';
      const rows = await deps.pool.query(
        `select id::text, level, title, body, link, read_at, created_at from notifications
        where ${mine} order by id desc limit 30`,
        [user.id, admin],
      );
      const unread = await deps.pool.query(
        `select count(*)::int as n from notifications where ${mine} and read_at is null`,
        [user.id, admin],
      );
      return { items: rows.rows, unread: unread.rows[0].n };
    },
  );

  r.post(
    '/notifications/read',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['notifications'],
        body: z.object({ ids: z.array(z.string().regex(/^\d+$/)).max(100).optional() }),
        response: { 200: okOut },
      },
    },
    async (req) => {
      const user = requireUser(req);
      const ids = req.body.ids;
      await deps.pool.query(
        `update notifications set read_at = now() where ${mine} and read_at is null ${ids ? 'and id = any($3::bigint[])' : ''}`,
        ids ? [user.id, user.role === 'admin', ids] : [user.id, user.role === 'admin'],
      );
      return { ok: true as const };
    },
  );
};
