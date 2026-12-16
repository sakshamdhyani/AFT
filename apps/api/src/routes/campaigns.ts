import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import { validateFilter, type FilterDef } from '@aft/engine';
import { ENUMS, PARAM_KEYS, can, type ResourceRef } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import type { AuthUser } from '../auth/user.js';
import { loadEntity } from '../entities/crud.js';
import { aliasProblem, aliasTaken, campaigns, copyFlows, loadFlows } from '../entities/campaign-def.js';
import { idParam, okOut } from './schemas.js';
import { trackerOrigin } from './catalogue.js';

type Row = Record<string, unknown> & { id: string };
const ref = (r: Row): ResourceRef => ({
  id: r.id,
  group_id: (r.group_id as string | null) ?? null,
  created_by: (r.created_by as string | null) ?? null,
});

const idStr = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);
const share = z.number().min(0).max(10000);

const filterSchema = z
  .object({
    type: z.string().max(40),
    negate: z.boolean().optional(),
    values: z.array(z.string().max(2000)).max(5000).optional(),
    lists: z.array(idStr).max(50).optional(),
    geo_profile_ids: z.array(idStr).max(50).optional(),
    name: z.string().max(100).optional(),
    index: z.number().int().optional(),
    scope: z.enum(['flow', 'campaign', 'global']).optional(),
    op: z.enum(['>', '>=', '<', '<=', '=']).optional(),
    version: z.string().max(40).optional(),
    from: z.string().max(20).optional(),
    to: z.string().max(20).optional(),
    tz: z.string().max(64).optional(),
    schedule: z
      .record(
        z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']),
        z.array(z.tuple([z.number().int().min(0).max(24), z.number().int().min(0).max(24)])).max(24),
      )
      .optional(),
    period: z.enum(['hour', 'day', 'total']).optional(),
    max: z.number().int().positive().optional(),
  })
  .strict();

export const flowBody = z
  .object({
    name: z.string().trim().min(1, 'Required').max(200),
    type: z.enum(ENUMS.flow_type),
    position: z.number().int().min(0).max(100000),
    weight: z.number().min(0).max(10000),
    collect_clicks: z.boolean(),
    schema: z.enum(ENUMS.flow_schema),
    offer_select: z.enum(ENUMS.offer_select),
    redirect_url: z.string().max(4000).nullable(),
    redirect_type: z.enum(ENUMS.redirect_type).nullable(),
    action: z.enum(ENUMS.action_type).nullable(),
    action_payload: z.string().max(200_000).nullable(),
    filter_mode: z.enum(['and', 'or']),
    filters: z.array(filterSchema).max(100),
    direct_share: share,
    state: z.enum(ENUMS.entity_state),
    landings: z
      .array(z.object({ landing_id: idStr, share, state: z.enum(ENUMS.entity_state).default('active') }))
      .max(200),
    offers: z
      .array(z.object({ offer_id: idStr, share, state: z.enum(ENUMS.entity_state).default('active') }))
      .max(200),
  })
  .partial();
type FlowBody = z.infer<typeof flowBody>;

const FLOW_COLS = [
  'name',
  'type',
  'position',
  'weight',
  'collect_clicks',
  'schema',
  'offer_select',
  'redirect_url',
  'redirect_type',
  'action',
  'action_payload',
  'filter_mode',
  'filters',
  'direct_share',
  'state',
] as const;

async function campaignFor(
  deps: AppDeps,
  id: string,
  user: AuthUser,
  perm: 'read' | 'update' = 'update',
): Promise<Row> {
  const c = (await loadEntity(deps, campaigns, id, user)) as Row;
  if (perm === 'update' && !can(user, 'update', 'campaigns', ref(c))) throw new ForbiddenError();
  return c;
}

async function flowFor(deps: AppDeps, id: string, user: AuthUser): Promise<{ flow: Row; campaign: Row }> {
  const f = await deps.pool.query<Row>(
    'select *, id::text as id, campaign_id::text as campaign_id from flows where id = $1 and deleted_at is null',
    [id],
  );
  if (!f.rows[0]) throw new NotFoundError('Flow');
  const campaign = await campaignFor(deps, String(f.rows[0].campaign_id), user);
  return { flow: f.rows[0], campaign };
}

/** Save-time checks for a flow (merged with its current values). */
async function validateFlow(
  deps: AppDeps,
  campaignId: string,
  rec: FlowBody,
  flowId?: string,
): Promise<void> {
  const schema = rec.schema ?? 'landings_offers';
  if (schema === 'redirect') {
    if (!rec.redirect_url)
      throw new ValidationError('Redirect URL is required', { redirect_url: 'Required' });
    if (!/^https?:\/\//i.test(rec.redirect_url) && !rec.redirect_url.startsWith('{')) {
      throw new ValidationError('URL must start with http:// or https://', { redirect_url: 'Invalid URL' });
    }
  }
  if (schema === 'action') {
    if (!rec.action) throw new ValidationError('Choose an action', { action: 'Required' });
    if (rec.action === 'send_to_campaign') {
      const target = (rec.action_payload ?? '').trim();
      if (!/^\d+$/.test(target))
        throw new ValidationError('Choose a campaign', { action_payload: 'Required' });
      if (target === campaignId)
        throw new ValidationError('A campaign cannot send traffic to itself', { action_payload: 'Invalid' });
      const t = await deps.pool.query('select 1 from campaigns where id = $1 and deleted_at is null', [
        target,
      ]);
      if (!t.rowCount) throw new ValidationError('Campaign not found', { action_payload: 'Not found' });
    }
  }
  for (const f of rec.filters ?? []) {
    const err = validateFilter(f as FilterDef);
    if (err) throw new ValidationError(err, { filters: err });
  }
  if (rec.type === 'default') {
    const other = await deps.pool.query(
      `select 1 from flows where campaign_id = $1 and type = 'default' and deleted_at is null and ($2::bigint is null or id <> $2::bigint)`,
      [campaignId, flowId ?? null],
    );
    if (other.rowCount)
      throw new ValidationError('This campaign already has a default flow', {
        type: 'Only one default flow',
      });
  }
  const lids = (rec.landings ?? []).map((l) => l.landing_id);
  if (lids.length) {
    const n = await deps.pool.query(
      'select count(*)::int as n from landings where id = any($1::bigint[]) and deleted_at is null',
      [lids],
    );
    if ((n.rows[0] as { n: number }).n !== new Set(lids).size)
      throw new ValidationError('Landing page not found', { landings: 'Not found' });
  }
  const oids = (rec.offers ?? []).map((o) => o.offer_id);
  if (oids.length) {
    const n = await deps.pool.query(
      'select count(*)::int as n from offers where id = any($1::bigint[]) and deleted_at is null',
      [oids],
    );
    if ((n.rows[0] as { n: number }).n !== new Set(oids).size)
      throw new ValidationError('Offer not found', { offers: 'Not found' });
  }
}

async function writeShares(deps: AppDeps, flowId: string, body: FlowBody): Promise<void> {
  if (body.landings) {
    await deps.pool.query('delete from flow_landings where flow_id = $1', [flowId]);
    for (const l of dedupe(body.landings, 'landing_id')) {
      await deps.pool.query(
        'insert into flow_landings (flow_id, landing_id, share, state) values ($1, $2, $3, $4)',
        [flowId, l.landing_id, l.share, l.state],
      );
    }
  }
  if (body.offers) {
    await deps.pool.query('delete from flow_offers where flow_id = $1', [flowId]);
    for (const o of dedupe(body.offers, 'offer_id')) {
      await deps.pool.query(
        'insert into flow_offers (flow_id, offer_id, share, state) values ($1, $2, $3, $4)',
        [flowId, o.offer_id, o.share, o.state],
      );
    }
  }
}

function dedupe<T extends Record<K, string>, K extends string>(rows: T[], key: K): T[] {
  const seen = new Map<string, T>();
  for (const r of rows) seen.set(r[key], r);
  return [...seen.values()];
}

async function loadFlow(deps: AppDeps, id: string): Promise<Row> {
  const f = await deps.pool.query<Row>('select id from flows where id = $1', [id]);
  const campaignRow = await deps.pool.query<{ campaign_id: string }>(
    'select campaign_id::text from flows where id = $1',
    [id],
  );
  if (!f.rows[0] || !campaignRow.rows[0]) throw new NotFoundError('Flow');
  const all = await loadFlows(deps.pool, campaignRow.rows[0].campaign_id);
  return (all.find((x) => String(x.id) === id) ?? f.rows[0]) as Row;
}

async function insertFlow(deps: AppDeps, campaignId: string, body: FlowBody): Promise<string> {
  const cols = FLOW_COLS.filter((k) => body[k] !== undefined);
  const vals = cols.map((k) => (k === 'filters' ? JSON.stringify(body[k]) : body[k]));
  if (body.position === undefined) {
    const p = await deps.pool.query<{ p: number }>(
      'select coalesce(max(position), 0)::int + 1 as p from flows where campaign_id = $1 and deleted_at is null',
      [campaignId],
    );
    cols.push('position');
    vals.push(p.rows[0]!.p);
  }
  const r = await deps.pool.query<{ id: string }>(
    `insert into flows (campaign_id, ${cols.join(', ')}) values ($1, ${cols.map((c, i) => `$${i + 2}${c === 'filters' ? '::jsonb' : ''}`).join(', ')}) returning id::text`,
    [campaignId, ...vals],
  );
  const id = r.rows[0]!.id;
  await writeShares(deps, id, body);
  return id;
}

/** Bumps the campaign's config version (routing changed). */
const bump = (deps: AppDeps, campaignId: string) =>
  deps.pool.query(
    'update campaigns set config_version = config_version + 1, updated_at = now() where id = $1',
    [campaignId],
  );

const rangeQuery = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

export function campaignLinks(
  base: string,
  c: Row,
  sourceParams: Record<string, { name?: string; placeholder?: string }>,
) {
  const params = {
    ...sourceParams,
    ...((c.parameters as Record<string, { name?: string; placeholder?: string }>) ?? {}),
  };
  // Canonical field order (jsonb does not keep insertion order).
  const query = PARAM_KEYS.map((k) => params[k])
    .filter((p): p is { name: string; placeholder: string } => !!p?.name && !!p.placeholder)
    .map((p) => `${encodeURIComponent(p.name)}=${p.placeholder}`)
    .join('&');
  const url = `${base}/${c.alias as string}`;
  return {
    campaign_url: url,
    campaign_url_with_params: query ? `${url}?${query}` : url,
    url_query: query,
    js_script: `<script src="${base}/js/aft.js" data-campaign="${c.alias as string}" async></script>`,
    click_api: `${base}/click_api/v3?token=${c.api_token as string}&ip={visitor_ip}&user_agent={visitor_user_agent}&referrer={visitor_referrer}&language={accept_language}`,
    node_client: [
      `import { AftClient } from './aft-client.mjs'; // clients/node in the AFT repository`,
      `const aft = new AftClient('${base}', '${c.api_token as string}');`,
      ``,
      `// In your request handler:`,
      `const click = await aft.click(req);`,
      `if (!aft.execute(click, res)) res.end(yourOwnPage());`,
    ].join('\n'),
    php_client: [
      `<?php`,
      `require __DIR__ . '/AftClient.php'; // clients/php in the AFT repository`,
      `$aft = new AftClient('${base}', '${c.api_token as string}');`,
      `if ($aft->execute($aft->click())) exit;`,
      `?>`,
      `<!-- your own page below -->`,
    ].join('\n'),
  };
}

async function baseFor(deps: AppDeps, req: FastifyRequest, c: Row): Promise<string> {
  if (c.domain_id) {
    const d = await deps.pool.query<{ name: string; https_only: boolean }>(
      'select name::text, https_only from domains where id = $1',
      [c.domain_id],
    );
    if (d.rows[0]) return `${d.rows[0].https_only ? 'https' : 'http'}://${d.rows[0].name}`;
  }
  return trackerOrigin(deps, req);
}

/** Campaign extras (links, history, traffic log, stats reset) and flow management (docs/build/03 §3). */
export const campaignRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['campaigns'];

  r.get(
    '/campaigns/check-alias',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        querystring: z.object({ alias: z.string().max(100), id: z.string().regex(/^\d+$/).optional() }),
      },
    },
    async (req) => {
      const problem = aliasProblem(req.query.alias);
      if (problem) return { available: false, reason: problem };
      const taken = await aliasTaken(deps.pool, req.query.alias, req.query.id);
      return { available: !taken, reason: taken ? 'Already in use' : null };
    },
  );

  r.get(
    '/campaigns/:id/links',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req), 'read');
      const src = c.source_id
        ? await deps.pool.query<{ parameters: Record<string, { name?: string; placeholder?: string }> }>(
            'select parameters from traffic_sources where id = $1',
            [c.source_id],
          )
        : null;
      return campaignLinks(await baseFor(deps, req, c), c, src?.rows[0]?.parameters ?? {});
    },
  );

  r.post(
    '/campaigns/:id/regenerate-token',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const token = randomBytes(16).toString('hex');
      await deps.pool.query('update campaigns set api_token = $2, updated_at = now() where id = $1', [
        c.id,
        token,
      ]);
      await audit(deps, req, { action: 'regenerate_token', resource: 'campaign', resource_id: c.id });
      return { api_token: token };
    },
  );

  r.get(
    '/campaigns/:id/history',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req), 'read');
      const rows = await deps.pool.query(
        `select a.id::text, a.created_at, a.action, a.resource, a.resource_id::text, u.login as user_login, a.diff
       from audit_log a left join users u on u.id = a.user_id
       where (a.resource = 'campaign' and a.resource_id = $1)
          or (a.resource = 'flow' and (a.diff->'after'->>'campaign_id' = $1::text or a.diff->'before'->>'campaign_id' = $1::text))
       order by a.created_at desc, a.id desc limit 200`,
        [c.id],
      );
      return { items: rows.rows };
    },
  );

  r.get(
    '/campaigns/:id/traffic-log',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        params: idParam,
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) }),
      },
    },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req), 'read');
      // While the Log panel polls, the router writes every click's explanation (10 min window).
      await deps.pool.query(
        `insert into traffic_log_watch (campaign_id, until) values ($1, now() + interval '10 minutes')
         on conflict (campaign_id) do update set until = excluded.until`,
        [c.id],
      );
      const rows = await deps.pool.query(
        'select id::text, created_at, subid, lines from traffic_log where campaign_id = $1 order by id desc limit $2',
        [c.id, req.query.limit],
      );
      return { items: rows.rows };
    },
  );

  r.post(
    '/campaigns/:id/reset-stats',
    { preValidation: requireAuth, schema: { tags, params: idParam, body: rangeQuery } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const from = req.body.from ?? '1970-01-01T00:00:00Z';
      const to = req.body.to ?? '9999-01-01T00:00:00Z';
      const s = await deps.pool.query(
        'delete from stats_hourly where campaign_id = $1 and hour >= $2 and hour < $3',
        [c.id, from, to],
      );
      await deps.pool.query(
        'delete from stats_hourly_by_click_date where campaign_id = $1 and hour >= $2 and hour < $3',
        [c.id, from, to],
      );
      const k = await deps.pool.query(
        'delete from clicks where campaign_id = $1 and created_at >= $2 and created_at < $3',
        [c.id, from, to],
      );
      await audit(deps, req, {
        action: 'reset_stats',
        resource: 'campaign',
        resource_id: c.id,
        after: { from, to },
      });
      return { ok: true as const, rollup_rows: s.rowCount, clicks: k.rowCount };
    },
  );

  // ---- flows

  r.get(
    '/campaigns/:id/flows',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam, querystring: rangeQuery } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req), 'read');
      const flows = await loadFlows(deps.pool, c.id);
      const stats = await deps.pool.query<{ flow_id: string; clicks: string; uniq: string; bots: string }>(
        `select flow_id::text, sum(clicks)::text as clicks, sum(uniq_flow)::text as uniq, sum(bots)::text as bots
         from stats_hourly where campaign_id = $1 and ($2::timestamptz is null or hour >= $2) and ($3::timestamptz is null or hour < $3)
         group by flow_id`,
        [c.id, req.query.from ?? null, req.query.to ?? null],
      );
      const by = new Map(stats.rows.map((s) => [s.flow_id, s]));
      return {
        items: flows.map((f) => {
          const s = by.get(String(f.id));
          return {
            ...f,
            stats: { clicks: Number(s?.clicks ?? 0), uniq: Number(s?.uniq ?? 0), bots: Number(s?.bots ?? 0) },
          };
        }),
      };
    },
  );

  r.post(
    '/campaigns/:id/flows',
    {
      preValidation: requireAuth,
      schema: { tags: ['flows'], params: idParam, body: flowBody.required({ name: true }) },
    },
    async (req, reply) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      await validateFlow(deps, c.id, req.body);
      const id = await insertFlow(deps, c.id, req.body);
      await bump(deps, c.id);
      const flow = await loadFlow(deps, id);
      await audit(deps, req, {
        action: 'create',
        resource: 'flow',
        resource_id: id,
        after: { ...flow, campaign_id: c.id },
      });
      return reply.status(201).send(flow);
    },
  );

  r.patch(
    '/flows/:id',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam, body: flowBody } },
    async (req) => {
      const { flow, campaign } = await flowFor(deps, req.params.id, requireUser(req));
      const before = await loadFlow(deps, flow.id);
      const merged = { ...(before as FlowBody), ...req.body };
      await validateFlow(deps, campaign.id, merged, flow.id);
      const cols = FLOW_COLS.filter((k) => req.body[k] !== undefined);
      if (cols.length) {
        await deps.pool.query(
          `update flows set ${cols.map((k, i) => `${k} = $${i + 2}${k === 'filters' ? '::jsonb' : ''}`).join(', ')}, updated_at = now() where id = $1`,
          [flow.id, ...cols.map((k) => (k === 'filters' ? JSON.stringify(req.body[k]) : req.body[k]))],
        );
      }
      await writeShares(deps, flow.id, req.body);
      await bump(deps, campaign.id);
      const after = await loadFlow(deps, flow.id);
      await audit(deps, req, { action: 'update', resource: 'flow', resource_id: flow.id, before, after });
      return after;
    },
  );

  r.delete(
    '/flows/:id',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const { flow, campaign } = await flowFor(deps, req.params.id, requireUser(req));
      await deps.pool.query('update flows set deleted_at = now() where id = $1', [flow.id]);
      await bump(deps, campaign.id);
      await audit(deps, req, { action: 'delete', resource: 'flow', resource_id: flow.id, before: flow });
      return { ok: true as const };
    },
  );

  r.put(
    '/campaigns/:id/flows/order',
    {
      preValidation: requireAuth,
      schema: { tags: ['flows'], params: idParam, body: z.object({ ids: z.array(idStr).max(1000) }) },
    },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const own = await deps.pool.query<{ id: string }>(
        'select id::text from flows where campaign_id = $1 and deleted_at is null',
        [c.id],
      );
      const ownIds = new Set(own.rows.map((x) => x.id));
      if (req.body.ids.some((id) => !ownIds.has(id)))
        throw new ValidationError('Unknown flow in the order list');
      await deps.pool.query(
        'update flows f set position = x.pos from unnest($2::bigint[]) with ordinality as x(id, pos) where f.id = x.id and f.campaign_id = $1',
        [c.id, req.body.ids],
      );
      await bump(deps, c.id);
      await audit(deps, req, {
        action: 'reorder_flows',
        resource: 'campaign',
        resource_id: c.id,
        after: { ids: req.body.ids },
      });
      return { ok: true as const };
    },
  );

  r.post(
    '/campaigns/:id/flows/equalize',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const res = await deps.pool.query(
        `update flows set weight = round((100.0 / greatest(1, (select count(*) from flows where campaign_id = $1 and type = 'regular' and deleted_at is null)))::numeric, 2), updated_at = now()
       where campaign_id = $1 and type = 'regular' and deleted_at is null`,
        [c.id],
      );
      await bump(deps, c.id);
      await audit(deps, req, { action: 'equalize_flows', resource: 'campaign', resource_id: c.id });
      return { ok: true as const, affected: res.rowCount };
    },
  );

  r.post(
    '/flows/bulk',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['flows'],
        body: z.object({
          ids: z.array(idStr).min(1).max(500),
          action: z.enum(['clone', 'delete', 'enable', 'disable', 'replace_url']),
          find: z.string().max(2000).optional(),
          replace: z.string().max(2000).optional(),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      const rows = await deps.pool.query<{ id: string; campaign_id: string }>(
        'select id::text, campaign_id::text from flows where id = any($1::bigint[]) and deleted_at is null',
        [req.body.ids],
      );
      if (rows.rows.length !== new Set(req.body.ids).size) throw new NotFoundError('Flow');
      const camps = [...new Set(rows.rows.map((x) => x.campaign_id))];
      for (const cid of camps) await campaignFor(deps, cid, user);
      const ids = rows.rows.map((x) => x.id);
      let affected = ids.length;
      switch (req.body.action) {
        case 'clone':
          for (const cid of camps) {
            await copyFlows(
              deps.pool,
              cid,
              cid,
              rows.rows.filter((x) => x.campaign_id === cid).map((x) => x.id),
            );
          }
          break;
        case 'delete':
          await deps.pool.query('update flows set deleted_at = now() where id = any($1::bigint[])', [ids]);
          break;
        case 'enable':
        case 'disable':
          await deps.pool.query(
            'update flows set state = $2, updated_at = now() where id = any($1::bigint[])',
            [ids, req.body.action === 'enable' ? 'active' : 'disabled'],
          );
          break;
        case 'replace_url': {
          if (!req.body.find) throw new ValidationError('Enter the text to find', { find: 'Required' });
          const res = await deps.pool.query(
            `update flows set redirect_url = replace(redirect_url, $2, $3), updated_at = now()
             where id = any($1::bigint[]) and redirect_url is not null and strpos(redirect_url, $2) > 0`,
            [ids, req.body.find, req.body.replace ?? ''],
          );
          affected = res.rowCount ?? 0;
          break;
        }
      }
      for (const cid of camps) await bump(deps, cid);
      await audit(deps, req, {
        action: `bulk_${req.body.action}`,
        resource: 'flow',
        after: { ids, find: req.body.find, replace: req.body.replace },
      });
      return { ok: true as const, affected };
    },
  );

  r.get(
    '/campaigns/:id/flows/export',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam } },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req), 'read');
      const flows = await loadFlows(deps.pool, c.id);
      return { version: 1, flows: flows.map(exportFlow) };
    },
  );

  r.post(
    '/campaigns/:id/flows/import',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['flows'],
        params: idParam,
        body: z.object({
          flows: z
            .array(flowBody.required({ name: true }))
            .min(1)
            .max(200),
        }),
      },
    },
    async (req) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const ids: string[] = [];
      for (const f of req.body.flows) {
        const body = { ...f, type: f.type === 'default' ? 'regular' : f.type } as FlowBody;
        await validateFlow(deps, c.id, body);
        ids.push(await insertFlow(deps, c.id, body));
      }
      await bump(deps, c.id);
      await audit(deps, req, {
        action: 'import_flows',
        resource: 'campaign',
        resource_id: c.id,
        after: { ids },
      });
      return { ok: true as const, ids };
    },
  );

  // ---- favourite flows (shared across campaigns)

  r.post(
    '/flows/:id/favourite',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam } },
    async (req, reply) => {
      const user = requireUser(req);
      const { flow } = await flowFor(deps, req.params.id, user);
      const full = await loadFlow(deps, flow.id);
      const r2 = await deps.pool.query<{ id: string }>(
        'insert into favourite_flows (name, definition, created_by) values ($1, $2::jsonb, $3) returning id::text',
        [String(full.name), JSON.stringify(exportFlow(full)), user.id],
      );
      await audit(deps, req, { action: 'favourite', resource: 'flow', resource_id: flow.id });
      return reply.status(201).send({ id: r2.rows[0]!.id });
    },
  );

  r.get('/favourite-flows', { preValidation: requireAuth, schema: { tags: ['flows'] } }, async (req) => {
    const user = requireUser(req);
    if (!can(user, 'read', 'campaigns')) throw new ForbiddenError();
    const rows = await deps.pool.query(
      'select id::text, name, definition, created_at from favourite_flows order by lower(name), id',
    );
    return { items: rows.rows };
  });

  r.delete(
    '/favourite-flows/:id',
    { preValidation: requireAuth, schema: { tags: ['flows'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const user = requireUser(req);
      if (!can(user, 'update', 'campaigns')) throw new ForbiddenError();
      const d = await deps.pool.query('delete from favourite_flows where id = $1', [req.params.id]);
      if (!d.rowCount) throw new NotFoundError('Favourite flow');
      await audit(deps, req, { action: 'delete', resource: 'favourite_flow', resource_id: req.params.id });
      return { ok: true as const };
    },
  );

  r.post(
    '/campaigns/:id/flows/from-favourite/:favId',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['flows'],
        params: z.object({ id: z.string().regex(/^\d+$/), favId: z.string().regex(/^\d+$/) }),
      },
    },
    async (req, reply) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const fav = await deps.pool.query<{ definition: FlowBody }>(
        'select definition from favourite_flows where id = $1',
        [req.params.favId],
      );
      if (!fav.rows[0]) throw new NotFoundError('Favourite flow');
      const parsed = flowBody.safeParse(fav.rows[0].definition);
      if (!parsed.success) throw new ConflictError('This favourite flow can no longer be used');
      const body = {
        ...parsed.data,
        type: parsed.data.type === 'default' ? 'regular' : parsed.data.type,
        position: undefined,
      } as FlowBody;
      // Landings/offers archived since the favourite was saved are dropped.
      const okL = await deps.pool.query<{ id: string }>(
        'select id::text from landings where id = any($1::bigint[]) and deleted_at is null',
        [(body.landings ?? []).map((l) => l.landing_id)],
      );
      const okO = await deps.pool.query<{ id: string }>(
        'select id::text from offers where id = any($1::bigint[]) and deleted_at is null',
        [(body.offers ?? []).map((o) => o.offer_id)],
      );
      body.landings = body.landings?.filter((l) => okL.rows.some((x) => x.id === l.landing_id));
      body.offers = body.offers?.filter((o) => okO.rows.some((x) => x.id === o.offer_id));
      await validateFlow(deps, c.id, body);
      const id = await insertFlow(deps, c.id, body);
      await bump(deps, c.id);
      await audit(deps, req, {
        action: 'create',
        resource: 'flow',
        resource_id: id,
        after: { campaign_id: c.id, from_favourite: req.params.favId },
      });
      return reply.status(201).send(await loadFlow(deps, id));
    },
  );

  // ---- S2S postbacks of a campaign

  const postbackBody = z.object({
    url: z.string().trim().url().max(4000),
    method: z.enum(ENUMS.http_method).default('GET'),
    statuses: z.array(z.string().max(40)).min(1).max(20).default(['sale']),
    status_map: z.record(z.string().max(40), z.string().max(100)).default({}),
    state: z.enum(ENUMS.entity_state).default('active'),
  });

  r.post(
    '/campaigns/:id/postbacks',
    { preValidation: requireAuth, schema: { tags, params: idParam, body: postbackBody } },
    async (req, reply) => {
      const c = await campaignFor(deps, req.params.id, requireUser(req));
      const row = await deps.pool.query(
        `insert into campaign_postbacks (campaign_id, url, method, statuses, status_map, state) values ($1, $2, $3, $4, $5, $6)
         returning id::text, url, method, statuses, status_map, state`,
        [
          c.id,
          req.body.url,
          req.body.method,
          req.body.statuses,
          JSON.stringify(req.body.status_map),
          req.body.state,
        ],
      );
      await audit(deps, req, {
        action: 'create',
        resource: 'campaign_postback',
        resource_id: String(row.rows[0]!.id),
        after: { ...row.rows[0], campaign_id: c.id },
      });
      return reply.status(201).send(row.rows[0]);
    },
  );

  r.patch(
    '/campaign-postbacks/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, body: postbackBody.partial() } },
    async (req) => {
      const pb = await deps.pool.query<{ campaign_id: string }>(
        'select campaign_id::text from campaign_postbacks where id = $1',
        [req.params.id],
      );
      if (!pb.rows[0]) throw new NotFoundError('Postback');
      await campaignFor(deps, pb.rows[0].campaign_id, requireUser(req));
      const b = req.body;
      const row = await deps.pool.query(
        `update campaign_postbacks set url = coalesce($2, url), method = coalesce($3, method), statuses = coalesce($4, statuses), state = coalesce($5, state),
         status_map = coalesce($6::jsonb, status_map)
       where id = $1 returning id::text, url, method, statuses, status_map, state`,
        [
          req.params.id,
          b.url ?? null,
          b.method ?? null,
          b.statuses ?? null,
          b.state ?? null,
          b.status_map ? JSON.stringify(b.status_map) : null,
        ],
      );
      await audit(deps, req, {
        action: 'update',
        resource: 'campaign_postback',
        resource_id: req.params.id,
        after: row.rows[0],
      });
      return row.rows[0];
    },
  );

  r.delete(
    '/campaign-postbacks/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const pb = await deps.pool.query<{ campaign_id: string }>(
        'select campaign_id::text from campaign_postbacks where id = $1',
        [req.params.id],
      );
      if (!pb.rows[0]) throw new NotFoundError('Postback');
      await campaignFor(deps, pb.rows[0].campaign_id, requireUser(req));
      await deps.pool.query('delete from campaign_postbacks where id = $1', [req.params.id]);
      await audit(deps, req, { action: 'delete', resource: 'campaign_postback', resource_id: req.params.id });
      return { ok: true as const };
    },
  );
};

/** Portable flow definition (export, favourites). */
function exportFlow(f: Record<string, unknown>) {
  const num = (v: unknown) => Number(v);
  return {
    name: f.name,
    type: f.type,
    position: num(f.position),
    weight: num(f.weight),
    collect_clicks: f.collect_clicks,
    schema: f.schema,
    offer_select: f.offer_select,
    redirect_url: f.redirect_url,
    redirect_type: f.redirect_type,
    action: f.action,
    action_payload: f.action_payload,
    filter_mode: f.filter_mode,
    filters: f.filters,
    direct_share: num(f.direct_share),
    state: f.state,
    landings: ((f.landings as { landing_id: string; share: unknown; state: string }[]) ?? []).map((l) => ({
      landing_id: l.landing_id,
      share: num(l.share),
      state: l.state,
    })),
    offers: ((f.offers as { offer_id: string; share: unknown; state: string }[]) ?? []).map((o) => ({
      offer_id: o.offer_id,
      share: num(o.share),
      state: o.state,
    })),
  };
}
