import { RangeSet, parseIpRule, type Range } from './ip.js';
import { compileMatcher, unsafeRegex } from './match.js';
import type {
  ActionType,
  CompiledCampaign,
  CompiledFilter,
  CompiledFlow,
  CompiledOffer,
  FilterDef,
  PageTarget,
  PageType,
  ParamName,
  RedirectType,
} from './types.js';

/** Raw rows the compiler reads (loaded by the router from PostgreSQL). */
export interface RawCampaign {
  campaign: Record<string, unknown>;
  flows: (Record<string, unknown> & {
    landings: { landing_id: string; share: string | number; state: string }[];
    offers: { offer_id: string; share: string | number; state: string }[];
  })[];
  landings: Record<string, unknown>[];
  offers: (Record<string, unknown> & {
    network_name?: string | null;
    network_offer_params?: string | null;
  })[];
  source: { id: string; name: string; parameters: Record<string, ParamName> } | null;
  /** bw_lists id → items */
  lists: Record<string, string[]>;
  /** geo_profiles id → country codes */
  geoProfiles: Record<string, string[]>;
}

const num = (v: unknown, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

/** Matching rules per filter type (docs/build/04 §6.1). */
const MATCH_KIND: Record<string, { masks: boolean; regex: boolean } | 'set' | 'none' | 'special'> = {
  parameter: { masks: false, regex: false },
  referrer: { masks: true, regex: true },
  x_requested_with: { masks: false, regex: false },
  site: { masks: true, regex: false },
  keyword: { masks: true, regex: true },
  search_engine: { masks: false, regex: false },
  ad_campaign_id: { masks: true, regex: true },
  creative_id: { masks: true, regex: true },
  region: { masks: false, regex: false },
  city: { masks: false, regex: false },
  operator: { masks: true, regex: false },
  isp: { masks: true, regex: false },
  connection_type: { masks: true, regex: false },
  browser: { masks: false, regex: false },
  os: { masks: false, regex: false },
  device_type: { masks: false, regex: false },
  user_agent: { masks: false, regex: true },
  language: { masks: false, regex: false },
  sub_id: { masks: true, regex: true },
  device_model: 'special',
  country: 'set',
  ip: 'special',
  empty_referrer: 'none',
  proxy: 'none',
  ipv6: 'none',
  bot: 'none',
  uniqueness: 'none',
  browser_version: 'special',
  os_version: 'special',
  date_between: 'special',
  timetable: 'special',
  limit: 'special',
};

export const FILTER_TYPES = Object.keys(MATCH_KIND);

/** Save-time check of one filter; returns an error message or null. */
export function validateFilter(f: FilterDef): string | null {
  if (!MATCH_KIND[f.type]) return `Unknown filter type "${f.type}"`;
  for (const v of f.values ?? []) {
    if (v.length > 2 && v.startsWith('/') && v.endsWith('/')) {
      const err = unsafeRegex(v.slice(1, -1));
      if (err) return `${f.type}: ${err}`;
    }
  }
  if (f.type === 'ip') {
    for (const v of f.values ?? []) {
      if (!(v.startsWith('/') && v.endsWith('/')) && v.trim() && !parseIpRule(v))
        return `IP: cannot read "${v}"`;
    }
  }
  if (f.type === 'sub_id' && !(Number.isInteger(f.index) && f.index! >= 1 && f.index! <= 30))
    return 'Sub ID: index must be 1–30';
  if (f.type === 'parameter' && !f.name) return 'Parameter: name is required';
  if (f.type === 'limit' && !(Number.isInteger(f.max) && f.max! > 0))
    return 'Limit clicks: max must be a positive number';
  if (f.type === 'timetable' && f.tz && !validTz(f.tz)) return 'Timetable: unknown time zone';
  if (f.type === 'date_between' && f.tz && !validTz(f.tz)) return 'Date between: unknown time zone';
  return null;
}

function validTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function filterLabel(f: FilterDef): string {
  const name =
    f.type === 'sub_id' ? `Sub ID ${f.index}` : f.type === 'parameter' ? `Parameter "${f.name}"` : f.type;
  const vals = f.values?.length
    ? ` ${f.values
        .slice(0, 5)
        .map((v) => `"${v}"`)
        .join(', ')}`
    : '';
  return `${name}${f.negate ? ' is not' : ' is'}${vals}`;
}

export function compileFilter(f: FilterDef, raw: Pick<RawCampaign, 'lists' | 'geoProfiles'>): CompiledFilter {
  const kind = MATCH_KIND[f.type];
  const out: CompiledFilter = { def: f, negate: !!f.negate && f.type !== 'limit', label: filterLabel(f) };
  const values = (f.values ?? []).map(String);
  if (kind && typeof kind === 'object') {
    // Value lists (Black and White lists) add their lines to the filter's own values.
    const listed = (f.lists ?? []).flatMap((id) => raw.lists[String(id)] ?? []);
    out.matcher = compileMatcher([...values, ...listed], kind);
  } else if (kind === 'set') {
    const codes = values
      .flatMap((v) => v.split(/[\s,]+/))
      .filter(Boolean)
      .map((c) => c.toUpperCase());
    for (const id of f.geo_profile_ids ?? []) codes.push(...(raw.geoProfiles[String(id)] ?? []));
    out.set = new Set(codes);
  } else if (f.type === 'device_model') {
    out.set = new Set(values.map((v) => v.toLowerCase()).filter(Boolean));
  } else if (f.type === 'ip') {
    const ranges: Range[] = [];
    const regexValues: string[] = [];
    const all = [...values, ...(f.lists ?? []).flatMap((id) => raw.lists[String(id)] ?? [])];
    for (const v of all) {
      if (v.startsWith('/') && v.endsWith('/')) regexValues.push(v);
      else {
        const r = parseIpRule(v);
        if (r) ranges.push(r);
      }
    }
    out.ranges = new RangeSet(ranges);
    out.matcher = compileMatcher(regexValues, { masks: false, regex: true });
  }
  return out;
}

function page(row: Record<string, unknown>): PageTarget {
  return {
    id: String(row.id),
    name: String(row.name),
    type: (row.type as PageType) ?? 'redirect',
    url: str(row.url),
    redirectType: (row.redirect_type as RedirectType) ?? 'http302',
    action: (row.action as ActionType) ?? null,
    actionPayload: str(row.action_payload),
    folder: str(row.folder),
  };
}

/** Turns DB rows into the snapshot the click path runs on (docs/build/04 §6.2). */
export function compileCampaign(raw: RawCampaign): CompiledCampaign {
  const c = raw.campaign;
  const landings = new Map<string, PageTarget>();
  for (const l of raw.landings)
    if (l.state === 'active' && !l.deleted_at) landings.set(String(l.id), page(l));
  const offers = new Map<string, CompiledOffer>();
  for (const o of raw.offers) {
    if (o.state !== 'active' || o.deleted_at) continue;
    offers.set(String(o.id), {
      ...page(o),
      networkId: str(o.affiliate_network_id),
      networkName: o.network_name ?? null,
      offerParams: o.network_offer_params ?? null,
      payout: num(o.payout),
      payoutType: (o.payout_type as 'cpa' | 'cpc') ?? 'cpa',
      currency: String(o.currency ?? 'USD').trim(),
      values: (o.values as Record<string, string>) ?? {},
      cap:
        o.cap_enabled && o.cap_daily
          ? { daily: num(o.cap_daily), tz: String(o.cap_timezone ?? 'UTC'), altId: str(o.cap_alt_offer_id) }
          : null,
    });
  }

  const flows: CompiledFlow[] = raw.flows
    .filter((f) => f.state === 'active' && !f.deleted_at)
    .map((f) => ({
      id: String(f.id),
      name: String(f.name),
      type: f.type as CompiledFlow['type'],
      position: num(f.position),
      weight: num(f.weight, 100),
      collect: f.collect_clicks !== false,
      schema: f.schema as CompiledFlow['schema'],
      offerSelect: (f.offer_select as CompiledFlow['offerSelect']) ?? 'after_click',
      redirectUrl: str(f.redirect_url),
      redirectType: (f.redirect_type as RedirectType) ?? 'http302',
      action: (f.action as ActionType) ?? null,
      actionPayload: str(f.action_payload),
      filterMode: (f.filter_mode === 'or' ? 'or' : 'and') as CompiledFlow['filterMode'],
      filters: ((f.filters as FilterDef[]) ?? [])
        .filter((x) => MATCH_KIND[x.type])
        .map((x) => compileFilter(x, raw)),
      landings: f.landings
        .filter((x) => x.state === 'active' && landings.has(String(x.landing_id)))
        .map((x) => ({ id: String(x.landing_id), share: num(x.share) })),
      directShare: num(f.direct_share),
      offers: f.offers
        .filter((x) => x.state === 'active' && offers.has(String(x.offer_id)))
        .map((x) => ({ id: String(x.offer_id), share: num(x.share) })),
    }))
    .sort((a, b) => a.position - b.position || Number(a.id) - Number(b.id));

  const params: Record<string, ParamName> = { ...(raw.source?.parameters ?? {}) };
  for (const [k, v] of Object.entries((c.parameters as Record<string, ParamName>) ?? {})) {
    if (v && (v.name || v.label)) params[k] = { ...params[k], ...v };
  }

  return {
    id: String(c.id),
    v: num(c.config_version, 1),
    alias: String(c.alias),
    name: String(c.name),
    state: c.state === 'disabled' ? 'disabled' : 'active',
    rotation: c.rotation === 'weight' ? 'weight' : 'position',
    bindMode: (c.bind_mode as CompiledCampaign['bindMode']) ?? 'off',
    uniq: {
      method: (c.uniq_method as CompiledCampaign['uniq']['method']) ?? 'ip_ua',
      param: str(c.uniq_param),
      cookies: c.uniq_use_cookies !== false,
      ttlH: num(c.uniq_ttl_hours, 24),
    },
    cost: {
      model: String(c.cost_model ?? 'none'),
      value: num(c.cost_value),
      currency: String(c.cost_currency ?? 'USD').trim(),
      fromParam: !!c.cost_from_param,
      loss: num(c.traffic_loss),
    },
    apiToken: String(c.api_token ?? ''),
    tracking: {
      method: (c.tracking_method as CompiledCampaign['tracking']['method']) ?? 'redirect',
      sendSeReferrer: (c.code_settings as Record<string, boolean> | null)?.send_se_referrer !== false,
      titleAsKeyword: (c.code_settings as Record<string, boolean> | null)?.title_as_keyword === true,
      sendQuery: (c.code_settings as Record<string, boolean> | null)?.send_query !== false,
    },
    params,
    source: raw.source ? { id: raw.source.id, name: raw.source.name } : null,
    forced: flows.filter((f) => f.type === 'forced'),
    regular: flows.filter((f) => f.type === 'regular'),
    default: flows.find((f) => f.type === 'default') ?? null,
    flowsById: new Map(flows.map((f) => [f.id, f])),
    landings,
    offers,
  };
}
