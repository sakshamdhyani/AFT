import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ValidationError } from '@aft/config';
import { ENUMS, PARAM_KEYS } from '@aft/shared';
import type { EntityDef, Queryable } from './defs.js';

const idStr = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);
const money = z.union([z.number().min(0), z.string().regex(/^\d+(\.\d+)?$/)]).transform(String);

/** Paths the router answers itself; a campaign alias cannot take them (docs/build/03 §4). */
export const RESERVED_ALIASES = new Set([
  'admin',
  'lp',
  'lander',
  'offer',
  'click_api',
  'js',
  'robots.txt',
  'favicon.ico',
  '.well-known',
  '_caddy',
  'postback',
  'api',
  'health',
]);
export const ALIAS_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';
export function randomAlias(len = 6): string {
  const b = randomBytes(len);
  return Array.from(b, (x) => ALPHA[x % ALPHA.length]).join('');
}

/** Free alias? `exceptId` skips the campaign being edited. */
export async function aliasTaken(pool: Queryable, alias: string, exceptId?: string): Promise<boolean> {
  const r = await pool.query(
    'select 1 from campaigns where lower(alias) = lower($1) and deleted_at is null and ($2::bigint is null or id <> $2::bigint)',
    [alias, exceptId ?? null],
  );
  return !!r.rowCount;
}

export function aliasProblem(alias: string): string | null {
  if (!ALIAS_RE.test(alias)) return 'Letters, digits, - and _ only (up to 64)';
  if (RESERVED_ALIASES.has(alias.toLowerCase())) return 'This alias is reserved';
  return null;
}

const paramDef = z.object({
  name: z.string().max(100),
  placeholder: z.string().max(500).optional(),
  label: z.string().max(100).optional(),
});

const search = (n: number) =>
  `(strpos(lower(e.name), lower($${n}::text)) > 0 or e.id::text = $${n}::text or lower(e.alias) = lower($${n}::text))`;

/** Flows with their landing and offer shares, ordered for display. */
export async function loadFlows(pool: Queryable, campaignId: string) {
  const flows = await pool.query(
    `select f.*, f.id::text as id,
       coalesce((select json_agg(json_build_object('landing_id', fl.landing_id::text, 'share', fl.share, 'state', fl.state, 'name', l.name) order by fl.share desc, l.id)
         from flow_landings fl join landings l on l.id = fl.landing_id where fl.flow_id = f.id), '[]') as landings,
       coalesce((select json_agg(json_build_object('offer_id', fo.offer_id::text, 'share', fo.share, 'state', fo.state, 'name', o.name) order by fo.share desc, o.id)
         from flow_offers fo join offers o on o.id = fo.offer_id where fo.flow_id = f.id), '[]') as offers
     from flows f where f.campaign_id = $1 and f.deleted_at is null
     order by case f.type when 'forced' then 0 when 'regular' then 1 else 2 end, f.position, f.id`,
    [campaignId],
  );
  return flows.rows;
}

/** Copies flows (with shares) from one campaign to another. */
export async function copyFlows(
  pool: Queryable,
  fromCampaign: string,
  toCampaign: string,
  onlyIds?: string[],
): Promise<string[]> {
  const src = await pool.query<{ id: string }>(
    `select id::text from flows where campaign_id = $1 and deleted_at is null ${onlyIds ? 'and id = any($2::bigint[])' : ''} order by position, id`,
    onlyIds ? [fromCampaign, onlyIds] : [fromCampaign],
  );
  const out: string[] = [];
  for (const { id } of src.rows) {
    const n = await pool.query<{ id: string }>(
      `insert into flows (campaign_id, name, type, position, weight, collect_clicks, schema, offer_select, redirect_url, redirect_type,
         action, action_payload, filter_mode, filters, state, direct_share)
       select $2, case when $3 then name || ' (copy)' else name end, type, position, weight, collect_clicks, schema, offer_select, redirect_url, redirect_type,
         action, action_payload, filter_mode, filters, state, direct_share from flows where id = $1 returning id::text`,
      [id, toCampaign, fromCampaign === toCampaign],
    );
    const nid = n.rows[0]!.id;
    await pool.query(
      'insert into flow_landings (flow_id, landing_id, share, state) select $2, landing_id, share, state from flow_landings where flow_id = $1',
      [id, nid],
    );
    await pool.query(
      'insert into flow_offers (flow_id, offer_id, share, state) select $2, offer_id, share, state from flow_offers where flow_id = $1',
      [id, nid],
    );
    out.push(nid);
  }
  return out;
}

export const campaigns: EntityDef = {
  path: 'campaigns',
  resource: 'campaign',
  label: 'Campaign',
  section: 'campaigns',
  table: 'campaigns',
  groupKind: 'campaign',
  json: ['parameters', 'code_settings'],
  refs: [
    { field: 'source_id', table: 'traffic_sources', label: 'Traffic source' },
    { field: 'domain_id', table: 'domains', label: 'Domain' },
  ],
  body: z
    .object({
      name: z.string().trim().min(1, 'Required').max(200),
      alias: z.string().trim().max(64).nullable(),
      domain_id: idStr.nullable(),
      group_id: idStr.nullable(),
      source_id: idStr.nullable(),
      rotation: z.enum(ENUMS.rotation_mode),
      bind_mode: z.enum(ENUMS.bind_mode),
      cost_model: z.enum(ENUMS.cost_model),
      cost_value: money,
      cost_currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/)
        .transform((c) => c.toUpperCase()),
      cost_from_param: z.boolean(),
      traffic_loss: z.number().min(0).max(99.99),
      uniq_method: z.enum(ENUMS.uniq_method),
      uniq_param: z.string().max(100).nullable(),
      uniq_use_cookies: z.boolean(),
      uniq_ttl_hours: z.number().int().min(1).max(8760),
      tracking_method: z.enum(ENUMS.tracking_method),
      code_settings: z.object({
        send_se_referrer: z.boolean(),
        title_as_keyword: z.boolean(),
        send_query: z.boolean(),
      }),
      parameters: z.partialRecord(z.enum(PARAM_KEYS as [string, ...string[]]), paramDef),
      notes: z.string().max(10_000).nullable(),
      state: z.enum(ENUMS.entity_state),
    })
    .partial(),
  validate(rec) {
    if (rec.uniq_method === 'param' && !rec.uniq_param) {
      throw new ValidationError('Choose the parameter used for uniqueness', { uniq_param: 'Required' });
    }
    if (rec.bind_mode && rec.bind_mode !== 'off' && rec.rotation !== 'weight') {
      throw new ValidationError('Binding visitors works with weight-based rotation only', {
        bind_mode: 'Needs weight-based rotation',
      });
    }
  },
  async prepare(pool, data, before) {
    if (data.alias === undefined && before) return;
    let alias = typeof data.alias === 'string' ? data.alias : '';
    if (!alias) {
      do alias = randomAlias();
      while (await aliasTaken(pool, alias));
    } else {
      const problem = aliasProblem(alias);
      if (problem) throw new ValidationError(problem, { alias: problem });
      if (await aliasTaken(pool, alias, before?.id as string | undefined)) {
        throw new ValidationError('This alias is already used by another campaign', {
          alias: 'Already in use',
        });
      }
    }
    data.alias = alias;
    if (before && alias !== before.alias) data.config_version = Number(before.config_version ?? 1) + 1;
  },
  async expand(pool, row) {
    const [flows, postbacks] = await Promise.all([
      loadFlows(pool, String(row.id)),
      pool.query(
        'select id::text, url, method, statuses, status_map, state from campaign_postbacks where campaign_id = $1 order by id',
        [row.id],
      ),
    ]);
    return { flows, postbacks: postbacks.rows };
  },
  async afterClone(pool, src, row) {
    await copyFlows(pool, String(src.id), String(row.id));
    await pool.query(
      `insert into campaign_postbacks (campaign_id, url, method, statuses, status_map, state)
       select $2, url, method, statuses, status_map, state from campaign_postbacks where campaign_id = $1`,
      [src.id, row.id],
    );
  },
  grid: {
    section: 'campaigns',
    table: 'campaigns',
    statsKey: 'campaign_id',
    joins:
      'left join groups g on g.id = e.group_id left join traffic_sources ts on ts.id = e.source_id left join domains d on d.id = e.domain_id',
    hasGroup: true,
    hasCreatedBy: true,
    attributes: {
      alias: { label: 'Alias', sql: 'e.alias' },
      group: { label: 'Group', sql: 'g.name' },
      group_id: { label: 'Group ID', sql: 'e.group_id::text' },
      source: { label: 'Traffic source', sql: 'ts.name' },
      source_id: { label: 'Traffic source ID', sql: 'e.source_id::text' },
      domain: { label: 'Domain', sql: 'd.name::text' },
      rotation: { label: 'Flow rotation', sql: 'e.rotation::text' },
      cost_model: { label: 'Cost model', sql: 'e.cost_model::text' },
      cost_value: { label: 'Cost value', sql: 'e.cost_value' },
      tracking_method: { label: 'Tracking method', sql: 'e.tracking_method::text' },
      flows_count: {
        label: 'Flows',
        sql: '(select count(*) from flows f where f.campaign_id = e.id and f.deleted_at is null)::int',
      },
      created_at: { label: 'Created', sql: 'e.created_at' },
      updated_at: { label: 'Updated', sql: 'e.updated_at' },
      notes: { label: 'Notes', sql: 'e.notes' },
    },
    filters: {
      group_id: { sql: (n) => `e.group_id = $${n}::bigint`, schema: idStr },
      source_id: { sql: (n) => `e.source_id = $${n}::bigint`, schema: idStr },
    },
    searchSql: search,
  },
};
