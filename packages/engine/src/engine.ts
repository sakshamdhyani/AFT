import { createHash } from 'node:crypto';
import { flowFilters, wallTime, type FilterInput } from './filters.js';
import { signLpToken } from './lptoken.js';
import { appendQuery, renderMacros, type MacroData } from './macros.js';
import { redirectResponse } from './redirect.js';
import { newSubid, newVisitorCode } from './subid.js';
import type {
  ActionType,
  Binding,
  ClickInput,
  ClickRecord,
  ClickStore,
  CompiledCampaign,
  CompiledFlow,
  CompiledOffer,
  Enrichment,
  PageTarget,
  RouterResponse,
} from './types.js';

export const CANONICAL_FIELDS = [
  'keyword',
  'cost',
  'currency',
  'external_id',
  'creative_id',
  'ad_campaign_id',
  'source',
  ...Array.from({ length: 30 }, (_, i) => `sub_id_${i + 1}`),
];

export interface EngineSettings {
  /** query name → canonical field, e.g. utm_term → keyword (Settings → Main aliases). */
  paramAliases: Record<string, string>;
  trackingCookies: boolean;
  gdpr: boolean;
  skipBotCost: boolean;
  globalUniqTtlH: number;
  lpTokenTtlMin: number;
  /** Base currency and base units per 1 unit of other currencies (campaign cost in another currency). */
  baseCurrency?: string;
  rates?: Record<string, number>;
}

/** Converts a campaign-currency amount to the base currency; unknown rates leave it as is. */
export function costToBase(amount: number, currency: string, s: EngineSettings): number {
  const cur = currency.trim().toUpperCase();
  if (!amount || !s.baseCurrency || cur === s.baseCurrency) return amount;
  const rate = s.rates?.[cur];
  return rate ? amount * rate : amount;
}

export interface EngineDeps {
  store: ClickStore;
  settings: EngineSettings;
  secret: string;
  rng?: () => number;
  now?: () => Date;
  /** For send_to_campaign. */
  loadCampaign?: (id: string) => Promise<CompiledCampaign | null>;
  fromFile?: (name: string) => string | null;
}

export interface ClickResult {
  response: RouterResponse;
  /** Null when the flow does not collect clicks. */
  click: ClickRecord | null;
  log: string[];
  /** Visitor code to (re)set in the `_aftv` cookie. */
  visitorCode: string | null;
  /** Macro data for rendering a local landing (`kind: 'local'`). */
  macros: MacroData;
  /** Saved for the LP click so the offer URL can render the same macros. */
  lpContext: Record<string, string> | null;
}

interface Ctx {
  c: CompiledCampaign;
  input: ClickInput;
  enr: Enrichment;
  deps: EngineDeps;
  rng: () => number;
  now: Date;
  log: string[];
  click: ClickRecord;
  params: Record<string, string>;
  visitorKey: string;
  visitorCode: string | null;
  flowUniq: Map<string, boolean>;
  depth: number;
}

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 20);

/** Stage 2: query → canonical fields + remaining params (docs/build/04 §3). */
export function parseParams(
  c: CompiledCampaign,
  query: Record<string, string>,
  aliases: Record<string, string>,
) {
  const fields: Record<string, string> = {};
  const used = new Set<string>();
  for (const f of CANONICAL_FIELDS) {
    const name = c.params[f]?.name;
    if (name && query[name] !== undefined) {
      fields[f] = query[name]!;
      used.add(name);
    }
  }
  for (const [name, field] of Object.entries(aliases)) {
    if (query[name] !== undefined && fields[field] === undefined && CANONICAL_FIELDS.includes(field)) {
      fields[field] = query[name]!;
      used.add(name);
    }
  }
  const rest: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (!used.has(k)) rest[k] = v;
  return { fields, rest };
}

/** Weighted pick; entries with weight ≤ 0 are never picked. */
export function weightedPick<T extends { weight?: number; share?: number }>(
  items: T[],
  rng: () => number,
): T | null {
  const w = (x: T) => Math.max(0, x.weight ?? x.share ?? 0);
  const total = items.reduce((s, x) => s + w(x), 0);
  if (total <= 0) return null;
  let r = rng() * total;
  for (const x of items) {
    r -= w(x);
    if (r < 0 && w(x) > 0) return x;
  }
  return items.filter((x) => w(x) > 0).at(-1) ?? null;
}

/** Click cost by model (docs/build/04 §9.2). */
export function clickCost(
  c: CompiledCampaign,
  fields: Record<string, string>,
  uniqueCampaign: boolean,
): number {
  const fromParam =
    fields.cost !== undefined && Number.isFinite(Number(fields.cost)) ? Number(fields.cost) : null;
  const lossFactor = c.cost.loss > 0 && c.cost.loss < 100 ? 1 - c.cost.loss / 100 : 1;
  if (c.cost.model === 'auto') return fromParam ?? 0;
  if (c.cost.fromParam && fromParam !== null && ['cpc', 'cpuc'].includes(c.cost.model))
    return fromParam / lossFactor;
  switch (c.cost.model) {
    case 'cpc':
      return c.cost.value / lossFactor;
    case 'cpuc':
      return uniqueCampaign ? c.cost.value / lossFactor : 0;
    case 'cpm':
      return c.cost.value / 1000;
    default:
      return 0;
  }
}

function filterInput(ctx: Ctx): FilterInput {
  const { click, enr, input } = ctx;
  return {
    ip: input.ip,
    userAgent: input.userAgent,
    referrer: input.referrer,
    xRequestedWith: input.xRequestedWith,
    query: input.query,
    keyword: click.keyword,
    adCampaignId: click.ad_campaign_id,
    creativeId: click.creative_id,
    subIds: click.sub_ids,
    country: enr.country,
    region: enr.region,
    city: enr.city,
    isp: enr.isp,
    operator: enr.operator,
    connectionType: enr.connectionType,
    isProxy: enr.isProxy,
    isIpv6: enr.isIpv6,
    isBot: enr.isBot,
    isEmptyReferrer: enr.isEmptyReferrer,
    site: enr.site,
    searchEngine: enr.searchEngine,
    deviceType: enr.deviceType,
    deviceModel: enr.deviceModel,
    os: enr.os,
    osVersion: enr.osVersion,
    browser: enr.browser,
    browserVersion: enr.browserVersion,
    language: enr.language,
    now: ctx.now,
    unique: {
      campaign: click.is_unique_campaign,
      global: click.is_unique_global,
      flow: (id) => ctx.flowUniq.get(id) ?? true,
    },
  };
}

async function limitOk(ctx: Ctx, flow: CompiledFlow, limits: ReturnType<typeof flowFilters>['limits']) {
  const slots = limits.map((f) => {
    const period = f.def.period ?? 'day';
    const { day, hour } = wallTime(ctx.now, 'UTC');
    const bucket = period === 'total' ? 'all' : period === 'hour' ? `${day}T${hour}` : day;
    return {
      key: `lim:${flow.id}:${bucket}`,
      ttl: period === 'total' ? null : period === 'hour' ? 7200 : 172800,
      max: f.def.max ?? 0,
      period,
    };
  });
  // Look first, count after: a click that one limit turns away must not use up the others.
  for (const l of slots) {
    const used = await ctx.deps.store.get(l.key);
    if (used >= l.max) {
      ctx.log.push(`  Limit ${l.max} per ${l.period} reached (${used})`);
      return false;
    }
  }
  for (const l of slots) {
    const n = await ctx.deps.store.incr(l.key, l.ttl);
    if (n > l.max) {
      // Another click took the last place between the look and the count.
      ctx.log.push(`  Limit ${l.max} per ${l.period} reached (${n - 1})`);
      return false;
    }
  }
  return true;
}

async function tryFlow(ctx: Ctx, flow: CompiledFlow, x: FilterInput): Promise<boolean> {
  const r = flowFilters(flow, x);
  const head = `Flow #${flow.id} "${flow.name}" (${flow.type})`;
  const detail = r.lines.length ? `: ${r.lines.join(', ')}` : '';
  if (!r.pass) {
    ctx.log.push(`${head}${detail} -> skipped`);
    return false;
  }
  if (r.limits.length && !(await limitOk(ctx, flow, r.limits))) {
    ctx.log.push(`${head}${detail} -> skipped (limit)`);
    return false;
  }
  ctx.log.push(`${head}${detail}${r.lines.length ? ` (${flow.filterMode.toUpperCase()})` : ''} -> selected`);
  return true;
}

/** Stage 5 (docs/build/04 §6). */
async function selectFlow(ctx: Ctx, binding: Binding | null): Promise<CompiledFlow | null> {
  const { c } = ctx;
  // Flow uniqueness is looked up up-front for flows that filter on it.
  const scoped = [...c.forced, ...c.regular, ...(c.default ? [c.default] : [])].filter((f) =>
    f.filters.some((x) => x.def.type === 'uniqueness' && x.def.scope === 'flow'),
  );
  for (const f of scoped)
    ctx.flowUniq.set(f.id, (await ctx.deps.store.get(`u:f:${f.id}:${ctx.visitorKey}`)) === 0);

  const x = filterInput(ctx);
  for (const f of c.forced) if (await tryFlow(ctx, f, x)) return f;
  if (c.rotation === 'position') {
    for (const f of c.regular) if (await tryFlow(ctx, f, x)) return f;
  } else {
    const bound =
      c.bindMode !== 'off' && binding?.flow ? c.regular.find((f) => f.id === binding.flow) : undefined;
    if (bound) {
      ctx.log.push(`Bound to flow #${bound.id}`);
      if (await tryFlow(ctx, bound, x)) return bound;
    }
    let pool = c.regular.filter((f) => f !== bound);
    while (pool.length) {
      const f = weightedPick(pool, ctx.rng);
      if (!f) break;
      if (await tryFlow(ctx, f, x)) return f;
      pool = pool.filter((p) => p !== f);
    }
  }
  if (c.default && (await tryFlow(ctx, c.default, x))) return c.default;
  return null;
}

/** Every incoming query param, including those mapped to a field (`campaign_id` → ad_campaign_id). */
function allParams(ctx: Ctx): Record<string, string> {
  return { ...ctx.input.query, ...ctx.click.params };
}

/**
 * Keitaro behaviour: a parameter name set in the traffic source or campaign is usable as a macro and
 * wins over a built-in of the same name. Facebook names Ad campaign ID `campaign_id`, so on its
 * landings `{campaign_id}` is the value from the link, not the AFT campaign ID. `{subid}` is kept.
 */
function namedParams(ctx: Ctx): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of CANONICAL_FIELDS) {
    const name = ctx.c.params[f]?.name?.trim().toLowerCase();
    if (!name || name === f || name === 'subid') continue;
    out[name] = ctx.params[f] ?? '';
  }
  return out;
}

function macroData(
  ctx: Ctx,
  extra: Record<string, string | number | boolean | null> = {},
  offerValues?: Record<string, string>,
): MacroData {
  const { click, c, input } = ctx;
  const values: MacroData['values'] = {
    subid: click.subid,
    visitor_code: click.visitor_code,
    campaign_id: c.id,
    campaign_name: c.name,
    campaign_alias: c.alias,
    parent_campaign_id: click.parent_campaign_id,
    stream_id: click.flow_id,
    flow_id: click.flow_id,
    landing_id: click.landing_id,
    offer_id: click.offer_id,
    external_id: click.external_id,
    creative_id: click.creative_id,
    ad_campaign_id: click.ad_campaign_id,
    source: ctx.params.source ?? '',
    traffic_source_name: c.source?.name ?? '',
    ts_id: c.source?.id ?? '',
    ip: click.ip,
    country: click.country,
    region: click.region,
    city: click.city,
    isp: click.isp,
    operator: click.operator,
    connection_type: click.connection_type,
    device_type: click.device_type,
    device_model: click.device_model,
    os: click.os,
    os_version: click.os_version,
    browser: click.browser,
    browser_version: click.browser_version,
    language: click.language,
    user_agent: click.user_agent,
    referrer: click.referrer,
    search_engine: click.search_engine,
    keyword: click.keyword,
    is_bot: click.is_bot,
    is_using_proxy: click.is_proxy,
    cost: click.cost,
    current_domain: input.host,
    ...Object.fromEntries(click.sub_ids.map((v, i) => [`sub_id_${i + 1}`, v])),
    ...namedParams(ctx),
    ...extra,
  };
  return {
    values,
    params: allParams(ctx),
    offerValues,
    rng: ctx.rng,
    now: ctx.now,
    fromFile: ctx.deps.fromFile,
  };
}

/** Offer pick with daily caps and alternatives (docs/build/04 §7.2). */
async function pickOffer(
  ctx: Ctx,
  flow: CompiledFlow,
  bound: string | undefined,
): Promise<CompiledOffer | null> {
  const { c } = ctx;
  let pool = flow.offers.slice();
  if (bound && pool.some((o) => o.id === bound)) {
    const o = await capChain(ctx, c.offers.get(bound)!);
    if (o) return o;
  }
  while (pool.length) {
    const pick = weightedPick(pool, ctx.rng);
    if (!pick) break;
    const o = await capChain(ctx, c.offers.get(pick.id)!);
    if (o) return o;
    pool = pool.filter((p) => p !== pick);
  }
  return null;
}

async function capChain(ctx: Ctx, offer: CompiledOffer): Promise<CompiledOffer | null> {
  let o: CompiledOffer | undefined = offer;
  const seen = new Set<string>();
  for (let hop = 0; o && hop < 6; hop++) {
    if (seen.has(o.id)) return null;
    seen.add(o.id);
    if (!o.cap) return o;
    const day = wallTime(ctx.now, o.cap.tz).day;
    const used = await ctx.deps.store.get(`cap:${o.id}:${day}`);
    if (used < o.cap.daily) return o;
    ctx.log.push(`Offer #${o.id} "${o.name}" is over its daily cap (${used}/${o.cap.daily})`);
    o = o.cap.altId ? ctx.c.offers.get(o.cap.altId) : undefined;
  }
  return null;
}

async function runAction(
  ctx: Ctx,
  action: ActionType | null,
  payload: string | null,
): Promise<RouterResponse & { sendTo?: CompiledCampaign }> {
  switch (action) {
    case 'not_found':
      ctx.log.push('Action: 404 Not Found');
      return { kind: 'not_found' };
    case 'show_text':
      ctx.log.push('Action: show text');
      return { kind: 'text', body: renderMacros(payload ?? '', macroData(ctx), 'text') };
    case 'show_html':
      ctx.log.push('Action: show HTML');
      return { kind: 'html', body: renderMacros(payload ?? '', macroData(ctx), 'html') };
    case 'send_to_campaign': {
      const target = payload?.trim();
      if (!target || !ctx.deps.loadCampaign || ctx.depth >= 3) {
        ctx.log.push('Action: send to campaign skipped (no target or depth 3 reached)');
        return { kind: 'empty' };
      }
      const next = await ctx.deps.loadCampaign(target);
      if (!next || next.state !== 'active') {
        ctx.log.push(`Action: campaign #${target} not found or disabled`);
        return { kind: 'empty' };
      }
      ctx.log.push(`Action: send to campaign #${next.id} "${next.name}"`);
      return { kind: 'empty', sendTo: next };
    }
    case 'do_nothing':
    default:
      ctx.log.push('Action: do nothing');
      return { kind: 'empty' };
  }
}

/** Response for a landing or offer page target. */
async function servePage(
  ctx: Ctx,
  p: PageTarget,
  root: 'landers' | 'offers',
  url: string | null,
): Promise<RouterResponse & { sendTo?: CompiledCampaign }> {
  switch (p.type) {
    case 'local':
      return p.folder ? { kind: 'local', root, folder: p.folder } : { kind: 'not_found' };
    case 'preload':
      return url ? { kind: 'fetch', mode: 'preload', url } : { kind: 'not_found' };
    case 'action':
      return runAction(ctx, p.action, p.actionPayload);
    default:
      return url ? redirectResponse(p.redirectType, url) : { kind: 'not_found' };
  }
}

/** Final offer URL: offer URL + network offer params, macros rendered for a URL. */
export function offerUrl(o: CompiledOffer, data: MacroData): string | null {
  if (!o.url) return null;
  return renderMacros(appendQuery(o.url, o.offerParams), data, 'url');
}

function lpContext(ctx: Ctx): Record<string, string> {
  const v = macroData(ctx).values;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (val !== null && val !== undefined) out[k] = String(val);
  for (const [k, val] of Object.entries(allParams(ctx))) out[`param:${k}`] = val;
  return out;
}

/**
 * Runs one click through the pipeline (docs/build/04 §1, stages 2 and 4–8).
 * `enr` is stage 3 output, computed by the router (geo, UA, bot flag).
 */
export async function runClick(
  c: CompiledCampaign,
  input: ClickInput,
  enr: Enrichment,
  deps: EngineDeps,
  parent?: { id: string; depth: number; subid: string; visitorCode: string | null },
): Promise<ClickResult> {
  const now = deps.now?.() ?? new Date();
  const rng = deps.rng ?? Math.random;
  const { fields, rest } = parseParams(c, input.query, deps.settings.paramAliases);
  const cookiesOn = c.uniq.cookies && deps.settings.trackingCookies && !deps.settings.gdpr;
  const existingCode = cookiesOn
    ? (input.cookies._aftv ?? '').replace(/[^0-9A-Z]/g, '').slice(0, 16) || null
    : null;
  const visitorCode = parent?.visitorCode ?? (cookiesOn ? (existingCode ?? newVisitorCode()) : null);

  const keyBase =
    c.uniq.method === 'ip'
      ? input.ip
      : c.uniq.method === 'param'
        ? (input.query[c.uniq.param ?? ''] ?? `${input.ip}|${input.userAgent}`)
        : `${input.ip}|${input.userAgent}`;
  const visitorKey = sha1(keyBase);

  const keyword = fields.keyword ?? (enr.seKeyword || '');
  const click: ClickRecord = {
    subid: parent?.subid ?? newSubid(now.getTime()),
    created_at: now.toISOString(),
    campaign_id: c.id,
    flow_id: null,
    landing_id: null,
    offer_id: null,
    source_id: c.source?.id ?? null,
    affiliate_network_id: null,
    parent_campaign_id: parent?.id ?? null,
    visitor_code: visitorCode,
    ip: input.ip,
    country: enr.country,
    region: enr.region,
    city: enr.city,
    isp: enr.isp,
    asn: enr.asn,
    operator: enr.operator,
    connection_type: enr.connectionType,
    device_type: enr.deviceType,
    device_brand: enr.deviceBrand,
    device_model: enr.deviceModel,
    os: enr.os,
    os_version: enr.osVersion,
    browser: enr.browser,
    browser_version: enr.browserVersion,
    language: enr.language,
    user_agent: input.userAgent.slice(0, 1024),
    referrer: input.referrer.slice(0, 2048),
    search_engine: enr.searchEngine,
    keyword,
    site: enr.site,
    external_id: fields.external_id ?? '',
    creative_id: fields.creative_id ?? '',
    ad_campaign_id: fields.ad_campaign_id ?? '',
    sub_ids: Array.from({ length: 30 }, (_, i) => fields[`sub_id_${i + 1}`] ?? ''),
    params: rest,
    is_bot: enr.isBot,
    bot_reason: enr.botReason,
    geo_sources: enr.geoSources ?? null,
    is_proxy: enr.isProxy,
    is_unique_campaign: false,
    is_unique_flow: false,
    is_unique_global: false,
    is_empty_referrer: enr.isEmptyReferrer,
    lp_viewed: false,
    cost: 0,
  };
  const log: string[] = [];
  if (!parent) {
    log.push(`Click ${click.subid} ip=${input.ip} ua="${input.userAgent.slice(0, 120)}"`);
    log.push(
      `  bot: ${enr.isBot ? `yes (${enr.botReason})` : 'no'}; country=${enr.country || '?'} device=${enr.deviceType || '?'}`,
    );
  }

  // Stage 4: uniqueness, one store round trip (docs/build/04 §5.2).
  const ttl = c.uniq.ttlH * 3600;
  const keys = [`u:c:${c.id}:${visitorKey}`, `u:g:${visitorKey}`];
  if (existingCode) keys.push(`u:c:${c.id}:v:${existingCode}`, `u:g:v:${existingCode}`);
  const fresh = await deps.store.firstSeen(keys, ttl);
  click.is_unique_campaign = fresh[0]! && (existingCode ? fresh[2]! : true);
  click.is_unique_global = fresh[1]! && (existingCode ? fresh[3]! : true);

  const ctx: Ctx = {
    c,
    input,
    enr,
    deps,
    rng,
    now,
    log,
    click,
    params: fields,
    visitorKey,
    visitorCode,
    flowUniq: new Map(),
    depth: parent?.depth ?? 0,
  };
  const binding = c.bindMode !== 'off' ? await deps.store.getBinding(c.id, visitorKey) : null;

  // Stage 5.
  const flow = await selectFlow(ctx, binding);
  let response: RouterResponse & { sendTo?: CompiledCampaign };
  let collect = true;
  let lpCtx: Record<string, string> | null = null;
  const newBinding: Binding = {};

  if (!flow) {
    log.push('No flow matched: do nothing');
    response = { kind: 'empty' };
  } else {
    click.flow_id = flow.id;
    collect = flow.collect;
    newBinding.flow = flow.id;
    const [flowFresh] = await deps.store.firstSeen([`u:f:${flow.id}:${visitorKey}`], ttl);
    click.is_unique_flow = flowFresh!;

    // Stage 6.
    if (flow.schema === 'redirect') {
      const url = flow.redirectUrl ? renderMacros(flow.redirectUrl, macroData(ctx), 'url') : '';
      log.push(`Redirect (${flow.redirectType})`);
      response = url ? redirectResponse(flow.redirectType, url) : { kind: 'not_found' };
    } else if (flow.schema === 'action') {
      response = await runAction(ctx, flow.action, flow.actionPayload);
    } else {
      // Landings & offers.
      const bindL = c.bindMode === 'flows_landings' || c.bindMode === 'flows_landings_offers';
      const bindO = c.bindMode === 'flows_landings_offers';
      let landing: PageTarget | null = null;
      if (bindL && binding?.landing && flow.landings.some((l) => l.id === binding.landing))
        landing = c.landings.get(binding.landing) ?? null;
      if (!landing && flow.landings.length) {
        const direct = { id: '', share: flow.directShare };
        const pick = weightedPick([...flow.landings, ...(flow.directShare > 0 ? [direct] : [])], rng);
        landing = pick && pick.id ? (c.landings.get(pick.id) ?? null) : null;
      }

      if (!landing) {
        const offer = await pickOffer(ctx, flow, bindO ? binding?.offer : undefined);
        if (!offer) {
          log.push('No offer available: do nothing');
          response = { kind: 'empty' };
        } else {
          click.offer_id = offer.id;
          click.affiliate_network_id = offer.networkId;
          newBinding.offer = offer.id;
          log.push(`Offer #${offer.id} "${offer.name}" (no landing)`);
          const data = macroData(ctx, { offer_name: offer.name }, offer.values);
          response = await servePage(ctx, offer, 'offers', offerUrl(offer, data));
        }
      } else {
        click.landing_id = landing.id;
        click.lp_viewed = true;
        newBinding.landing = landing.id;
        let preOffer: CompiledOffer | null = null;
        if (flow.offerSelect === 'before_click') {
          preOffer = await pickOffer(ctx, flow, bindO ? binding?.offer : undefined);
          if (preOffer) {
            click.offer_id = preOffer.id;
            click.affiliate_network_id = preOffer.networkId;
            newBinding.offer = preOffer.id;
          }
        }
        const token = signLpToken(
          {
            subid: click.subid,
            campaign: c.id,
            flow: flow.id,
            landing: landing.id,
            ...(preOffer ? { offer: preOffer.id } : {}),
            exp: Math.floor(now.getTime() / 1000) + deps.settings.lpTokenTtlMin * 60,
          },
          deps.secret,
        );
        const offerLink = `${input.origin}/lp/${token}`;
        log.push(
          `Landing #${landing.id} "${landing.name}"${preOffer ? `, offer #${preOffer.id} picked before click` : ', offer picked after click'}`,
        );
        const data = macroData(
          ctx,
          { offer: offerLink, offer_name: preOffer?.name ?? '', destination: offerLink },
          preOffer?.values,
        );
        // External landings read `_token` for the JS/PHP offer-link snippets.
        const url = landing.url
          ? appendQuery(renderMacros(landing.url, data, 'url'), `_token=${encodeURIComponent(token)}`)
          : null;
        lpCtx = lpContext(ctx);
        response = await servePage(ctx, landing, 'landers', url);
        if (!response.sendTo) return finish(ctx, response, collect, newBinding, lpCtx, data);
      }
    }
  }

  // send_to_campaign re-enters the pipeline with the same visitor.
  const sendTo = response.sendTo;
  if (sendTo) {
    const sub = await runClick(sendTo, input, enr, deps, {
      id: c.id,
      depth: ctx.depth + 1,
      subid: click.subid,
      visitorCode,
    });
    sub.log.unshift(...log);
    return sub;
  }
  const { sendTo: _drop, ...plain } = response;
  void _drop;
  return finish(ctx, plain as RouterResponse, collect, newBinding, lpCtx, macroData(ctx));
}

async function finish(
  ctx: Ctx,
  response: RouterResponse,
  collect: boolean,
  b: Binding,
  lpCtx: Record<string, string> | null,
  data: MacroData,
): Promise<ClickResult> {
  const { c, click, deps } = ctx;
  click.cost =
    click.is_bot && deps.settings.skipBotCost
      ? 0
      : Math.round(
          costToBase(clickCost(c, ctx.params, click.is_unique_campaign), c.cost.currency, deps.settings) *
            1e6,
        ) / 1e6;
  if (c.bindMode !== 'off' && b.flow)
    await deps.store.setBinding(c.id, ctx.visitorKey, b, c.uniq.ttlH * 3600);
  if (!collect) ctx.log.push('Collect clicks is off: click not recorded');
  return {
    response,
    click: collect ? click : null,
    log: ctx.log,
    visitorCode: ctx.visitorCode,
    macros: data,
    lpContext: lpCtx,
  };
}

/** LP click: offer for a verified token (docs/build/04 §7.1). */
export async function runLpClick(
  c: CompiledCampaign,
  token: { subid: string; flow: string; landing: string; offer?: string },
  saved: Record<string, string>,
  deps: EngineDeps,
): Promise<{ response: RouterResponse; offer: CompiledOffer | null; log: string[] }> {
  const log: string[] = [];
  const flow = c.flowsById.get(token.flow);
  const rng = deps.rng ?? Math.random;
  const now = deps.now?.() ?? new Date();
  const params: Record<string, string> = {};
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(saved)) {
    if (k.startsWith('param:')) params[k.slice(6)] = v;
    else values[k] = v;
  }
  const ctx = { c, deps, rng, now, log } as unknown as Ctx;
  let offer = token.offer ? (c.offers.get(token.offer) ?? null) : null;
  if (!offer && flow) offer = await pickOffer(ctx, flow, undefined);
  if (!offer) {
    log.push('LP click: no offer available');
    return { response: { kind: 'empty' }, offer: null, log };
  }
  log.push(`LP click -> offer #${offer.id} "${offer.name}"`);
  const data: MacroData = {
    values: { ...values, offer_id: offer.id, offer_name: offer.name, landing_id: token.landing },
    params,
    offerValues: offer.values,
    rng,
    now,
    fromFile: deps.fromFile,
  };
  const url = offerUrl(offer, data);
  const page = offer.type;
  let response: RouterResponse;
  if (page === 'local')
    response = offer.folder ? { kind: 'local', root: 'offers', folder: offer.folder } : { kind: 'not_found' };
  else if (page === 'preload')
    response = url ? { kind: 'fetch', mode: 'preload', url } : { kind: 'not_found' };
  else if (page === 'action')
    response = offer.action === 'not_found' ? { kind: 'not_found' } : { kind: 'empty' };
  else response = url ? redirectResponse(offer.redirectType, url) : { kind: 'not_found' };
  return { response, offer, log };
}
