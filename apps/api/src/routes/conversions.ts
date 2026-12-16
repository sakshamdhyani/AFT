import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, NotFoundError, ValidationError } from '@aft/config';
import { loadConvContext, processPostback, type PostbackOutcome } from '@aft/db';
import { CPC_KEY, MetricRegistry, parseFormula, type ConversionTypeInfo, type MetricDef } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth } from '../auth/plugin.js';
import { invalidateRegistry, loadRegistry } from '../grid/registry.js';
import { getSetting, trackerOrigin } from './catalogue.js';
import { idParam, okOut } from './schemas.js';

/**
 * Conversion settings (docs/build/03 §Settings, 05): conversion types, postback URL and
 * aliases, custom metrics, conversion import and the postback / S2S logs. Admin only.
 */

const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
const BUCKETS = ['confirmed', 'hold', 'rejected', 'trash', 'registration', 'deposit', 'custom'] as const;
const CAPACITY = ['increase', 'decrease', 'none'] as const;
/** Fields a postback alias may point at (05 §2). */
export const POSTBACK_FIELDS = [
  'subid',
  'status',
  'payout',
  'currency',
  'tid',
  'cost',
  'date',
  'keyword',
  'external_id',
  'creative_id',
  'ad_campaign_id',
  ...Array.from({ length: 30 }, (_, i) => `sub_id_${i + 1}`),
];

const typeBody = z.object({
  name: z.string().trim().min(1, 'Required').max(60),
  key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(KEY_RE, 'Lower-case letters, digits and _ ; starts with a letter'),
  match_values: z.array(z.string().trim().min(1).max(100)).max(50),
  in_conversions: z.boolean(),
  in_revenue: z.boolean(),
  revenue_bucket: z.enum(BUCKETS),
  send_s2s: z.boolean(),
  cap_capacity: z.enum(CAPACITY),
  next_types: z.array(z.string().max(32)).max(50),
  state: z.enum(['active', 'disabled']),
});
type TypeBody = z.infer<typeof typeBody>;

interface TypeRow extends TypeBody {
  id: string;
  is_builtin: boolean;
  position: number;
}

const TYPE_SQL = `select id::text, key, name, is_builtin, match_values, in_conversions, in_revenue, revenue_bucket, send_s2s,
  cap_capacity::text as cap_capacity, next_types, position, state::text as state from conversion_types`;

const metricBody = z.object({
  name: z.string().trim().min(1, 'Required').max(60),
  formula: z.string().trim().min(1, 'Required').max(500),
  format: z.enum(['number', 'percent', 'money']),
  decimals: z.number().int().min(0).max(6),
});

export const conversionRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['settings'];

  const allTypes = async () => (await deps.pool.query<TypeRow>(`${TYPE_SQL} order by position, id`)).rows;

  async function checkType(data: TypeBody, selfId: string | null): Promise<void> {
    const types = await allTypes();
    const others = types.filter((t) => t.id !== selfId);
    const errors: Record<string, string> = {};
    if (!selfId) {
      if (data.key === CPC_KEY || others.some((t) => t.key === data.key))
        errors.key = 'This key is already used';
    }
    const seen = new Map<string, string>();
    for (const t of others) for (const v of t.match_values) seen.set(v.toLowerCase(), t.name);
    const own = new Set<string>();
    for (const v of data.match_values) {
      const lv = v.toLowerCase();
      if (own.has(lv)) errors.match_values = `"${v}" is listed twice`;
      own.add(lv);
      const clash = seen.get(lv);
      if (clash) errors.match_values = `"${v}" already belongs to ${clash}`;
    }
    const keys = new Set(types.map((t) => t.key).concat(data.key));
    const unknown = data.next_types.find((k) => !keys.has(k));
    if (unknown) errors.next_types = `Unknown status "${unknown}"`;
    if (Object.keys(errors).length) throw new ValidationError(Object.values(errors)[0], { fields: errors });
  }

  // Status names for S2S pickers (traffic sources, campaign postbacks); any signed-in user.
  r.get('/conversion-types/options', { preValidation: requireAuth, schema: { tags } }, async () => ({
    items: (
      await deps.pool.query<{ key: string; name: string }>(
        `select key, name from conversion_types where state = 'active' order by position, id`,
      )
    ).rows,
  }));

  r.get('/conversion-types', { preValidation: requireAdmin, schema: { tags } }, async () => {
    const [types, used] = await Promise.all([
      allTypes(),
      deps.pool.query<{ type_key: string; n: string }>(
        `select type_key, count(*)::text as n from conversions group by type_key`,
      ),
    ]);
    const count = new Map(used.rows.map((u) => [u.type_key, Number(u.n)]));
    return { items: types.map((t) => ({ ...t, conversions: count.get(t.key) ?? 0 })) };
  });

  r.post(
    '/conversion-types',
    { preValidation: requireAdmin, schema: { tags, body: typeBody } },
    async (req, reply) => {
      const b = req.body;
      await checkType(b, null);
      const row = await deps.pool.query<TypeRow>(
        `insert into conversion_types (key, name, match_values, in_conversions, in_revenue, revenue_bucket, send_s2s, cap_capacity,
         next_types, state, is_builtin, position)
       values ($1,$2,$3,$4,$5,$6,$7,$8::cap_capacity,$9,$10::entity_state,false,(select coalesce(max(position),0)+1 from conversion_types))
       returning id::text`,
        [
          b.key,
          b.name,
          b.match_values,
          b.in_conversions,
          b.in_revenue,
          b.revenue_bucket,
          b.send_s2s,
          b.cap_capacity,
          b.next_types,
          b.state,
        ],
      );
      invalidateRegistry();
      const id = row.rows[0]!.id;
      await audit(deps, req, { action: 'create', resource: 'conversion_type', resource_id: id, after: b });
      return reply.status(201).send((await deps.pool.query(`${TYPE_SQL} where id = $1`, [id])).rows[0]);
    },
  );

  r.patch(
    '/conversion-types/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, body: typeBody.partial() } },
    async (req) => {
      const before = (await deps.pool.query<TypeRow>(`${TYPE_SQL} where id = $1`, [req.params.id])).rows[0];
      if (!before) throw new NotFoundError('Conversion type not found');
      const b = { ...req.body };
      delete b.key; // fixed after creation
      if (before.is_builtin) {
        delete b.name;
        if (b.state === 'disabled') throw new ValidationError('Built-in types cannot be disabled');
      }
      const merged = { ...before, ...b } as TypeBody;
      await checkType(merged, before.id);
      await deps.pool.query(
        `update conversion_types set name = $2, match_values = $3, in_conversions = $4, in_revenue = $5, revenue_bucket = $6,
           send_s2s = $7, cap_capacity = $8::cap_capacity, next_types = $9, state = $10::entity_state where id = $1`,
        [
          before.id,
          merged.name,
          merged.match_values,
          merged.in_conversions,
          merged.in_revenue,
          merged.revenue_bucket,
          merged.send_s2s,
          merged.cap_capacity,
          merged.next_types,
          merged.state,
        ],
      );
      invalidateRegistry();
      const after = (await deps.pool.query(`${TYPE_SQL} where id = $1`, [before.id])).rows[0];
      await audit(deps, req, {
        action: 'update',
        resource: 'conversion_type',
        resource_id: before.id,
        before,
        after,
      });
      return after;
    },
  );

  r.delete(
    '/conversion-types/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const t = (await deps.pool.query<TypeRow>(`${TYPE_SQL} where id = $1`, [req.params.id])).rows[0];
      if (!t) throw new NotFoundError('Conversion type not found');
      if (t.is_builtin) throw new ConflictError('Built-in conversion types cannot be deleted');
      const used = await deps.pool.query('select 1 from conversions where type_key = $1 limit 1', [t.key]);
      if (used.rowCount) throw new ConflictError('Conversions use this type; disable it instead');
      await deps.pool.query(`update conversion_types set next_types = array_remove(next_types, $1)`, [t.key]);
      await deps.pool.query('delete from conversion_types where id = $1', [t.id]);
      invalidateRegistry();
      await audit(deps, req, { action: 'delete', resource: 'conversion_type', resource_id: t.id, before: t });
      return { ok: true as const };
    },
  );

  // ---- postback URL settings

  const postbackInfo = async (req: Parameters<typeof trackerOrigin>[1]) => {
    const key = await getSetting(deps, 'postback.key', '');
    const aliases = await getSetting<Record<string, string[]>>(deps, 'postback.aliases', {});
    const base = `${trackerOrigin(deps, req)}/${key}/postback`;
    const custom = (await allTypes()).filter((t) => !t.is_builtin).map((t) => `${t.key}_status`);
    return {
      key,
      base,
      url: `${base}?subid={subid}&status={status}&payout={payout}&tid={tid}`,
      pixel: `<img src="${base}?subid={subid}&status=lead" width="1" height="1" alt="">`,
      aliases,
      fields: POSTBACK_FIELDS,
      training_params: [
        'lead_status',
        'sale_status',
        'rejected_status',
        'registration_status',
        'deposit_status',
        'trash_status',
        ...custom,
      ],
    };
  };

  r.get('/settings/postback', { preValidation: requireAdmin, schema: { tags } }, async (req) =>
    postbackInfo(req),
  );

  r.patch(
    '/settings/postback',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          aliases: z.partialRecord(
            z.enum(POSTBACK_FIELDS as [string, ...string[]]),
            z
              .array(
                z
                  .string()
                  .trim()
                  .min(1)
                  .max(64)
                  .regex(/^[A-Za-z0-9_.\-[\]]+$/, 'Letters, digits and _ . - [ ] only'),
              )
              .max(20),
          ),
        }),
      },
    },
    async (req) => {
      const seen = new Map<string, string>();
      for (const [field, names] of Object.entries(req.body.aliases)) {
        for (const n of names ?? []) {
          const ln = n.toLowerCase();
          if (POSTBACK_FIELDS.includes(ln) && ln !== field)
            throw new ValidationError(`"${n}" is itself a postback field`, {
              fields: { [field]: `"${n}" is a field name` },
            });
          const other = seen.get(ln);
          if (other && other !== field)
            throw new ValidationError(`"${n}" is used for both ${other} and ${field}`, {
              fields: { [field]: 'Used twice' },
            });
          seen.set(ln, field);
        }
      }
      const cleaned = Object.fromEntries(Object.entries(req.body.aliases).filter(([, v]) => v?.length));
      const before = await getSetting(deps, 'postback.aliases', {});
      await deps.pool.query(
        `insert into settings (key, value) values ('postback.aliases', $1::jsonb) on conflict (key) do update set value = excluded.value`,
        [JSON.stringify(cleaned)],
      );
      await audit(deps, req, {
        action: 'update',
        resource: 'settings',
        before: { 'postback.aliases': before },
        after: { 'postback.aliases': cleaned },
      });
      return postbackInfo(req);
    },
  );

  r.post('/settings/postback/rotate-key', { preValidation: requireAdmin, schema: { tags } }, async (req) => {
    const key = randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').slice(0, 8);
    await deps.pool.query(
      `insert into settings (key, value) values ('postback.key', to_jsonb($1::text)) on conflict (key) do update set value = excluded.value`,
      [key],
    );
    await audit(deps, req, {
      action: 'rotate_postback_key',
      resource: 'settings',
      after: { key: 'postback.key' },
    });
    return postbackInfo(req);
  });

  // ---- custom metrics

  async function checkMetric(key: string, b: z.infer<typeof metricBody>): Promise<void> {
    try {
      parseFormula(b.formula);
    } catch (e) {
      throw new ValidationError(`Formula: ${(e as Error).message}`, {
        fields: { formula: (e as Error).message },
      });
    }
    const [types, custom] = await Promise.all([
      deps.pool.query<ConversionTypeInfo>(
        `select key, name, in_conversions, in_revenue, revenue_bucket, is_builtin from conversion_types where state = 'active' order by position, id`,
      ),
      deps.pool.query<{ key: string; name: string; formula: string; format: string; decimals: number }>(
        'select key, name, formula, format, decimals from custom_metrics where key <> $1',
        [key],
      ),
    ]);
    const defs: MetricDef[] = custom.rows.map((c) => ({
      key: c.key,
      label: c.name,
      kind: 'custom',
      formula: c.formula,
      format: c.format as MetricDef['format'],
      decimals: c.decimals,
    }));
    defs.push({
      key,
      label: b.name,
      kind: 'custom',
      formula: b.formula,
      format: b.format,
      decimals: b.decimals,
    });
    try {
      new MetricRegistry(types.rows, defs).baseDeps([key]);
    } catch (e) {
      throw new ValidationError(`Formula: ${(e as Error).message}`, {
        fields: { formula: (e as Error).message },
      });
    }
  }

  r.get('/custom-metrics', { preValidation: requireAdmin, schema: { tags } }, async () => ({
    items: (
      await deps.pool.query(
        'select id::text, key, name, formula, format, decimals from custom_metrics order by id',
      )
    ).rows,
  }));

  r.post(
    '/custom-metrics/validate',
    { preValidation: requireAdmin, schema: { tags, body: z.object({ formula: z.string().max(500) }) } },
    async (req) => {
      try {
        await checkMetric('cm_check', {
          name: 'check',
          formula: req.body.formula,
          format: 'number',
          decimals: 2,
        });
        const reg = await loadRegistry(deps);
        return { ok: true, metrics: reg.list.filter((m) => m.kind !== 'custom' || m.sql).length };
      } catch (e) {
        return { ok: false, error: (e as Error).message.replace(/^Formula: /, '') };
      }
    },
  );

  r.post(
    '/custom-metrics',
    { preValidation: requireAdmin, schema: { tags, body: metricBody } },
    async (req, reply) => {
      const next = await deps.pool.query<{ n: string }>(
        `select coalesce(max(id), 0) + 1 as n from custom_metrics`,
      );
      const key = `cm_${next.rows[0]!.n}`;
      await checkMetric(key, req.body);
      const row = await deps.pool.query(
        `insert into custom_metrics (key, name, formula, format, decimals) values ($1,$2,$3,$4,$5)
       returning id::text, key, name, formula, format, decimals`,
        [key, req.body.name, req.body.formula, req.body.format, req.body.decimals],
      );
      invalidateRegistry();
      await audit(deps, req, {
        action: 'create',
        resource: 'custom_metric',
        resource_id: row.rows[0].id,
        after: row.rows[0],
      });
      return reply.status(201).send(row.rows[0]);
    },
  );

  r.patch(
    '/custom-metrics/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, body: metricBody } },
    async (req) => {
      const before = (
        await deps.pool.query(
          'select id::text, key, name, formula, format, decimals from custom_metrics where id = $1',
          [req.params.id],
        )
      ).rows[0];
      if (!before) throw new NotFoundError('Custom metric not found');
      await checkMetric(before.key, req.body);
      const row = await deps.pool.query(
        `update custom_metrics set name = $2, formula = $3, format = $4, decimals = $5 where id = $1
         returning id::text, key, name, formula, format, decimals`,
        [before.id, req.body.name, req.body.formula, req.body.format, req.body.decimals],
      );
      invalidateRegistry();
      await audit(deps, req, {
        action: 'update',
        resource: 'custom_metric',
        resource_id: before.id,
        before,
        after: row.rows[0],
      });
      return row.rows[0];
    },
  );

  r.delete(
    '/custom-metrics/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const m = (
        await deps.pool.query<{ id: string; key: string }>(
          'select id::text, key from custom_metrics where id = $1',
          [req.params.id],
        )
      ).rows[0];
      if (!m) throw new NotFoundError('Custom metric not found');
      const users = await deps.pool.query<{ key: string }>(
        `select key from custom_metrics where id <> $1 and formula ~ ('\\m' || $2 || '\\M')`,
        [m.id, m.key],
      );
      if (users.rowCount) throw new ConflictError(`Used by ${users.rows.map((u) => u.key).join(', ')}`);
      await deps.pool.query('delete from custom_metrics where id = $1', [m.id]);
      invalidateRegistry();
      await audit(deps, req, { action: 'delete', resource: 'custom_metric', resource_id: m.id, before: m });
      return { ok: true as const };
    },
  );

  // ---- import conversions (05 §10)

  r.post(
    '/maintenance/import-conversions',
    {
      preValidation: requireAdmin,
      bodyLimit: 6 * 1024 * 1024,
      schema: { tags: ['maintenance'], body: z.object({ csv: z.string().max(5 * 1024 * 1024) }) },
    },
    async (req) => {
      const lines = req.body.csv.split(/\r?\n/).map((l) => l.trim());
      const rows = lines
        .map((l, i) => ({ line: i + 1, cells: splitCsv(l) }))
        .filter((x) => x.cells.some(Boolean));
      if (rows[0] && rows[0].cells[0]?.toLowerCase() === 'subid') rows.shift();
      if (rows.length > 10_000) throw new ValidationError('Import at most 10,000 rows at a time');
      const ctx = await loadConvContext(deps.pool);
      const results: { line: number; subid: string; result: PostbackOutcome['result']; message: string }[] =
        [];
      const now = new Date().toISOString();
      for (const { line, cells } of rows) {
        const [subid = '', status = '', payout = '', tid = '', date = ''] = cells;
        const params: Record<string, string> = { subid, status };
        if (payout) params.payout = payout;
        if (tid) params.tid = tid;
        if (date) params.date = date;
        const out = await processPostback(deps.pool, ctx, {
          params,
          receivedAt: now,
          source: 'import',
          method: 'IMPORT',
        });
        results.push({ line, subid, result: out.result, message: out.message });
      }
      const summary: Record<string, number> = {};
      for (const x of results) summary[x.result] = (summary[x.result] ?? 0) + 1;
      await audit(deps, req, {
        action: 'import_conversions',
        resource: 'conversions',
        after: { rows: results.length, summary },
      });
      return { summary, results };
    },
  );

  // ---- logs (postbacks, S2S)

  const logQuery = z.object({
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce.number().int().min(10).max(500).default(50),
    search: z.string().max(200).optional(),
    result: z.string().max(40).optional(),
  });

  r.get(
    '/maintenance/logs/:kind',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['maintenance'],
        params: z.object({ kind: z.enum(['postbacks', 's2s', 'ssl']) }),
        querystring: logQuery,
      },
    },
    async (req) => {
      const { page, per_page, search, result } = req.query;
      const where: string[] = [];
      const params: unknown[] = [];
      if (search) {
        params.push(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
        where.push(
          req.params.kind === 'ssl'
            ? `(domain ilike $${params.length} or message ilike $${params.length})`
            : req.params.kind === 'postbacks'
              ? `(subid ilike $${params.length} or query ilike $${params.length} or message ilike $${params.length})`
              : `(subid ilike $${params.length} or url ilike $${params.length} or target ilike $${params.length})`,
        );
      }
      if (result) {
        params.push(result);
        where.push(
          req.params.kind === 'postbacks' || req.params.kind === 'ssl'
            ? `${req.params.kind === 'ssl' ? 'event' : 'result'} = $${params.length}`
            : result === 'ok'
              ? 'http_status between 200 and 399'
              : `(http_status is null or http_status >= 400)`,
        );
        if (req.params.kind === 's2s') params.pop();
      }
      const w = where.length ? `where ${where.join(' and ')}` : '';
      const table =
        req.params.kind === 'postbacks'
          ? 'postback_log'
          : req.params.kind === 'ssl'
            ? 'ssl_log'
            : 's2s_postback_log';
      const cols =
        req.params.kind === 'ssl'
          ? `id::text, created_at as at, domain_id::text, domain, event, message`
          : req.params.kind === 'postbacks'
            ? `id::text, received_at as at, host(ip) as ip, method, query, body, result, message, subid, conversion_id::text, source`
            : `id::text, created_at as at, conversion_id::text, subid, target, url, method, attempt, http_status, response, duration_ms, error`;
      const [items, total] = await Promise.all([
        deps.pool.query(
          `select ${cols} from ${table} ${w} order by id desc limit ${per_page} offset ${(page - 1) * per_page}`,
          params,
        ),
        deps.pool.query<{ n: string }>(`select count(*)::text as n from ${table} ${w}`, params),
      ]);
      return { items: items.rows, total: Number(total.rows[0]?.n ?? 0), page, per_page };
    },
  );
};

/** One CSV line: commas or semicolons, double quotes for values with separators. */
export function splitCsv(line: string): string[] {
  const sep =
    !line.includes(',') && line.includes(';') ? ';' : line.includes('\t') && !line.includes(',') ? '\t' : ',';
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}
