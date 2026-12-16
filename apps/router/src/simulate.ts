import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  MemoryStore,
  runClick,
  type CompiledCampaign,
  type EngineDeps,
  type RouterResponse,
} from '@aft/engine';
import type { GeoDb } from '@aft/geo';
import type { RouterConfig } from './config.js';
import { clickInput, enrich } from './enrich.js';

/**
 * Maintenance → Simulate traffic (docs/build/09 §9): runs the real engine on the campaign's
 * current compiled config with made-up visitors. A fresh in-memory store per run, no click is
 * stored, no cap or binding changes. Called by the api on loopback, signed with APP_SECRET.
 */
export interface SimulateRequest {
  campaign_id: string;
  count: number;
  host?: string;
  lists: {
    ips?: string[];
    referrers?: string[];
    keywords?: string[];
    user_agents?: string[];
    languages?: string[];
    sources?: string[];
    sub_ids?: Record<string, string[]>;
    params?: string[];
  };
}

export interface SimulatedClick {
  n: number;
  visitor: {
    ip: string;
    user_agent: string;
    referrer: string;
    language: string;
    country: string;
    region: string;
    city: string;
    isp: string;
    device_type: string;
    os: string;
    browser: string;
    is_bot: boolean;
    bot_reason: string | null;
    is_proxy: boolean;
  };
  query: Record<string, string>;
  campaign: string;
  flow: string | null;
  landing: string | null;
  offer: string | null;
  result: string;
  url: string | null;
  log: string[];
}

export function signSimulate(secret: string, body: string): string {
  return createHmac('sha256', secret).update(`aft-simulate:${body}`).digest('hex');
}

export function verifySimulate(secret: string, body: string, sig: string): boolean {
  const want = Buffer.from(signSimulate(secret, body));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

const pick = <T>(list: T[] | undefined, i: number): T | undefined =>
  list?.length ? list[i % list.length] : undefined;

function describe(res: RouterResponse): { result: string; url: string | null } {
  switch (res.kind) {
    case 'redirect':
      return { result: `Redirect ${res.status ?? 302}`, url: res.url };
    case 'html':
      return {
        result: 'HTML page (meta, JS or frame redirect)',
        url: res.body.match(/https?:\/\/[^"'\s<>]+/)?.[0] ?? null,
      };
    case 'text':
      return { result: 'Text answer', url: null };
    case 'not_found':
      return { result: '404 Not Found', url: null };
    case 'empty':
      return { result: 'Empty answer (200)', url: null };
    case 'fetch':
      return { result: `Server-side ${res.mode}`, url: res.url };
    case 'local':
      return { result: `Local ${res.root === 'offers' ? 'offer' : 'landing'} page`, url: null };
  }
}

export async function simulate(
  cfg: RouterConfig,
  geo: GeoDb | null,
  secret: string,
  req: SimulateRequest,
): Promise<{ campaign: string; clicks: SimulatedClick[] } | null> {
  const campaign = await cfg.campaignById(req.campaign_id);
  if (!campaign) return null;
  const store = new MemoryStore();
  const deps: EngineDeps = {
    store,
    settings: cfg.settings.engine,
    secret,
    loadCampaign: (id) => cfg.campaignById(id),
  };
  const host = (req.host || 'localhost').toLowerCase();
  const origin = `https://${host}`;
  const L = req.lists;
  const name = (c: CompiledCampaign, field: string) => c.params[field]?.name || field;
  const out: SimulatedClick[] = [];
  for (let i = 0; i < Math.min(Math.max(req.count, 1), 500); i++) {
    const ip = pick(L.ips, i) ?? `203.0.113.${(i % 250) + 1}`;
    const ua =
      pick(L.user_agents, i) ??
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
    const referrer = pick(L.referrers, i) ?? '';
    const language = pick(L.languages, i) ?? 'en-US,en;q=0.9';
    const query: Record<string, string> = {};
    const kw = pick(L.keywords, i);
    if (kw) query[name(campaign, 'keyword')] = kw;
    const src = pick(L.sources, i);
    if (src) query[name(campaign, 'source')] = src;
    for (const [n, values] of Object.entries(L.sub_ids ?? {})) {
      const v = pick(values, i);
      if (v && /^([1-9]|[12]\d|30)$/.test(n)) query[name(campaign, `sub_id_${n}`)] = v;
    }
    const p = pick(L.params, i);
    if (p)
      for (const pair of p.split('&')) {
        const [k, v = ''] = pair.split('=');
        if (k) query[decodeURIComponent(k.trim())] = decodeURIComponent(v.trim());
      }
    const headers = { 'user-agent': ua, referer: referrer, 'accept-language': language };
    const input = clickInput(ip, headers, query, host, origin, {});
    const enr = enrich(input, headers, cfg, geo);
    const r = await runClick(campaign, input, enr, deps);
    const c = r.click;
    const target =
      c?.campaign_id && c.campaign_id !== campaign.id ? await cfg.campaignById(c.campaign_id) : campaign;
    const { result, url } = describe(r.response);
    out.push({
      n: i + 1,
      visitor: {
        ip,
        user_agent: ua,
        referrer,
        language: enr.language,
        country: enr.country,
        region: enr.region,
        city: enr.city,
        isp: enr.isp,
        device_type: enr.deviceType,
        os: enr.os,
        browser: enr.browser,
        is_bot: enr.isBot,
        bot_reason: enr.botReason,
        is_proxy: enr.isProxy,
      },
      query,
      campaign: target?.name ?? campaign.name,
      flow: c?.flow_id ? (target?.flowsById.get(c.flow_id)?.name ?? `#${c.flow_id}`) : null,
      landing: c?.landing_id ? (target?.landings.get(c.landing_id)?.name ?? `#${c.landing_id}`) : null,
      offer: c?.offer_id ? (target?.offers.get(c.offer_id)?.name ?? `#${c.offer_id}`) : null,
      result,
      url,
      log: r.log,
    });
  }
  return { campaign: campaign.name, clicks: out };
}
