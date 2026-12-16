import { z } from 'zod';
import { ValidationError } from '@aft/config';
import { ENUMS, PARAM_KEYS, type GroupKind, type PermissionSection } from '@aft/shared';
import type { GridEntity } from '../grid/grid.js';
import { campaigns } from './campaign-def.js';

/** One catalogue entity served by the generic CRUD + grid routes (docs/build/03 §3). */
export interface EntityDef {
  /** URL segment: /traffic-sources, /offers, ... */
  path: string;
  /** audit_log.resource */
  resource: string;
  label: string;
  section: PermissionSection;
  table: string;
  groupKind?: GroupKind;
  grid: GridEntity;
  /** Writable fields. Every field is optional here; `name` is required on create. */
  body: z.ZodObject<z.ZodRawShape>;
  /** jsonb columns (serialised before insert). */
  json: string[];
  /** Checks a merged record (existing row + changes) before it is written. */
  validate?: (rec: Record<string, unknown>) => void;
  /** Referenced rows that must exist (and not be archived). */
  refs?: { field: string; table: string; label: string }[];
  /** Async step before insert/update (e.g. generate and check a campaign alias). */
  prepare?: (
    pool: Queryable,
    data: Record<string, unknown>,
    before?: Record<string, unknown>,
  ) => Promise<void>;
  /** Extra data merged into GET /:id. */
  expand?: (pool: Queryable, row: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Runs after a clone is inserted (copies child rows). */
  afterClone?: (pool: Queryable, src: Record<string, unknown>, row: Record<string, unknown>) => Promise<void>;
}

export interface Queryable {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

const idStr = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);
const nullableText = (max = 10_000) => z.string().max(max).nullable();
const name = z.string().trim().min(1, 'Required').max(200);
const state = z.enum(ENUMS.entity_state);

const search = (n: number) => `(strpos(lower(e.name), lower($${n}::text)) > 0 or e.id::text = $${n}::text)`;
const idFilter = (col: string) => ({ sql: (n: number) => `${col} = $${n}::bigint`, schema: idStr });
const groupJoin = 'left join groups g on g.id = e.group_id';
const common = {
  created_at: { label: 'Created', sql: 'e.created_at' },
  updated_at: { label: 'Updated', sql: 'e.updated_at' },
  notes: { label: 'Notes', sql: 'e.notes' },
};

/** Local/redirect/preload/action page rules shared by landings and offers. */
function validatePage(rec: Record<string, unknown>): void {
  const type = rec.type ?? 'redirect';
  if ((type === 'redirect' || type === 'preload') && !rec.url) {
    throw new ValidationError('URL is required for this type', { url: 'Required' });
  }
  if (rec.url && typeof rec.url === 'string' && !/^https?:\/\//i.test(rec.url) && !rec.url.startsWith('{')) {
    throw new ValidationError('URL must start with http:// or https://', { url: 'Invalid URL' });
  }
  if (type === 'action' && !rec.action) {
    throw new ValidationError('Choose an action', { action: 'Required' });
  }
}

const pageFields = {
  type: z.enum(ENUMS.page_type),
  url: nullableText(4000),
  redirect_type: z.enum(ENUMS.redirect_type).nullable(),
  action: z.enum(ENUMS.action_type).nullable(),
  action_payload: nullableText(200_000),
};

const paramDef = z.object({
  name: z.string().max(100),
  placeholder: z.string().max(500),
  label: z.string().max(100).optional(),
});

export const trafficSources: EntityDef = {
  path: 'traffic-sources',
  resource: 'traffic_source',
  label: 'Traffic source',
  section: 'sources',
  table: 'traffic_sources',
  json: ['parameters', 's2s_status_map'],
  body: z
    .object({
      name,
      template: nullableText(100),
      traffic_loss: z.number().min(0).max(100),
      s2s_postback_url: nullableText(4000),
      s2s_method: z.enum(ENUMS.http_method),
      s2s_statuses: z.array(z.string().max(50)).max(50),
      s2s_status_map: z.record(z.string().max(50), z.string().max(100)),
      parameters: z
        .record(z.string(), paramDef)
        .refine((p) => Object.keys(p).every((k) => PARAM_KEYS.includes(k)), 'Unknown parameter key'),
      notes: nullableText(),
      state,
    })
    .partial(),
  validate(rec) {
    const u = rec.s2s_postback_url;
    if (typeof u === 'string' && u && !/^https?:\/\//i.test(u)) {
      throw new ValidationError('Postback URL must start with http:// or https://', {
        s2s_postback_url: 'Invalid URL',
      });
    }
  },
  grid: {
    section: 'sources',
    table: 'traffic_sources',
    statsKey: 'source_id',
    hasGroup: false,
    hasCreatedBy: true,
    attributes: {
      template: { label: 'Template', sql: 'e.template' },
      traffic_loss: { label: 'Traffic loss, %', sql: 'e.traffic_loss' },
      s2s_postback: {
        label: 'S2S postback',
        sql: "(e.s2s_postback_url is not null and e.s2s_postback_url <> '')",
      },
      ...common,
    },
    filters: {},
    searchSql: search,
  },
};

export const affiliateNetworks: EntityDef = {
  path: 'affiliate-networks',
  resource: 'affiliate_network',
  label: 'Affiliate network',
  section: 'networks',
  table: 'affiliate_networks',
  json: [],
  body: z
    .object({
      name,
      template: nullableText(100),
      offer_params: nullableText(2000),
      notes: nullableText(),
      state,
    })
    .partial(),
  grid: {
    section: 'networks',
    table: 'affiliate_networks',
    statsKey: 'affiliate_network_id',
    hasGroup: false,
    hasCreatedBy: true,
    attributes: {
      template: { label: 'Template', sql: 'e.template' },
      offer_params: { label: 'Offer parameters', sql: 'e.offer_params' },
      offers_count: {
        label: 'Offers',
        sql: '(select count(*) from offers o where o.affiliate_network_id = e.id and o.deleted_at is null)::int',
      },
      ...common,
    },
    filters: {},
    searchSql: search,
  },
};

export const landings: EntityDef = {
  path: 'landings',
  resource: 'landing',
  label: 'Landing page',
  section: 'landings',
  table: 'landings',
  groupKind: 'landing',
  json: [],
  body: z.object({ name, group_id: idStr.nullable(), ...pageFields, notes: nullableText(), state }).partial(),
  validate: validatePage,
  grid: {
    section: 'landings',
    table: 'landings',
    statsKey: 'landing_id',
    joins: groupJoin,
    hasGroup: true,
    hasCreatedBy: true,
    attributes: {
      group: { label: 'Group', sql: 'g.name' },
      group_id: { label: 'Group ID', sql: 'e.group_id::text' },
      type: { label: 'Type', sql: 'e.type' },
      url: { label: 'URL', sql: 'e.url' },
      folder: { label: 'Folder', sql: 'e.folder' },
      ...common,
    },
    filters: {
      group_id: idFilter('e.group_id'),
      type: { sql: (n) => `e.type = $${n}::page_type`, schema: z.enum(ENUMS.page_type) },
    },
    searchSql: search,
  },
};

export const offers: EntityDef = {
  refs: [
    { field: 'affiliate_network_id', table: 'affiliate_networks', label: 'Affiliate network' },
    { field: 'cap_alt_offer_id', table: 'offers', label: 'Offer' },
  ],
  path: 'offers',
  resource: 'offer',
  label: 'Offer',
  section: 'offers',
  table: 'offers',
  groupKind: 'offer',
  json: ['values'],
  body: z
    .object({
      name,
      group_id: idStr.nullable(),
      affiliate_network_id: idStr.nullable(),
      ...pageFields,
      countries: z
        .array(
          z
            .string()
            .regex(/^[A-Za-z]{2}$/)
            .transform((c) => c.toUpperCase()),
        )
        .max(250)
        .transform((a) => [...new Set(a)]),
      payout_type: z.enum(ENUMS.payout_type),
      payout: z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).transform(String),
      currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/)
        .transform((c) => c.toUpperCase()),
      payout_from_param: z.boolean(),
      cap_enabled: z.boolean(),
      cap_daily: z.number().int().min(1).nullable(),
      cap_timezone: z.string().max(64).nullable(),
      cap_alt_offer_id: idStr.nullable(),
      values: z
        .record(z.string().regex(/^[A-Za-z0-9_]{1,40}$/, 'Letters, digits and _ only'), z.string().max(2000))
        .refine((v) => Object.keys(v).length <= 10, 'At most 10 values'),
      notes: nullableText(),
      state,
    })
    .partial(),
  validate(rec) {
    validatePage(rec);
    if (rec.cap_enabled && !rec.cap_daily) {
      throw new ValidationError('Daily cap is required when the cap is on', { cap_daily: 'Required' });
    }
  },
  grid: {
    section: 'offers',
    table: 'offers',
    statsKey: 'offer_id',
    joins: `${groupJoin} left join affiliate_networks n on n.id = e.affiliate_network_id`,
    hasGroup: true,
    hasCreatedBy: true,
    attributes: {
      group: { label: 'Group', sql: 'g.name' },
      group_id: { label: 'Group ID', sql: 'e.group_id::text' },
      affiliate_network: { label: 'Affiliate network', sql: 'n.name' },
      affiliate_network_id: { label: 'Affiliate network ID', sql: 'e.affiliate_network_id::text' },
      type: { label: 'Type', sql: 'e.type' },
      url: { label: 'URL', sql: 'e.url' },
      countries: { label: 'Countries', sql: "array_to_string(e.countries, ', ')" },
      payout: { label: 'Payout', sql: 'e.payout' },
      payout_type: { label: 'Payout type', sql: 'e.payout_type' },
      currency: { label: 'Currency', sql: 'e.currency' },
      cap_daily: { label: 'Daily cap', sql: 'case when e.cap_enabled then e.cap_daily end' },
      ...common,
    },
    filters: {
      group_id: idFilter('e.group_id'),
      affiliate_network_id: idFilter('e.affiliate_network_id'),
      country: {
        sql: (n) => `$${n}::char(2) = any(e.countries)`,
        schema: z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .transform((c) => c.toUpperCase()),
      },
      type: { sql: (n) => `e.type = $${n}::page_type`, schema: z.enum(ENUMS.page_type) },
    },
    searchSql: search,
  },
};

export const ENTITIES: EntityDef[] = [trafficSources, affiliateNetworks, landings, offers, campaigns];
