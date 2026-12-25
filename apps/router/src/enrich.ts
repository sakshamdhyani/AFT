import type { IncomingHttpHeaders } from 'node:http';
import { ipToBigInt, type ClickInput, type Enrichment } from '@aft/engine';
import {
  createBotChecker,
  isSpamReferrer,
  parseReferrer,
  parseUa,
  primaryLanguage,
  proxyFromHeaders,
  type BotChecker,
  type GeoDb,
} from '@aft/geo';
import type { RouterConfig } from './config.js';

const header = (h: IncomingHttpHeaders, k: string) => {
  const v = h[k];
  return (Array.isArray(v) ? v[0] : v) ?? '';
};

/** Visitor IP: CF-Connecting-IP only on Cloudflare-proxied domains, else the trusted proxy chain. */
export function clientIp(reqIp: string, headers: IncomingHttpHeaders, cloudflare: boolean): string {
  const cf = header(headers, 'cf-connecting-ip').trim();
  const ip = cloudflare && cf ? cf : reqIp;
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

export function clickInput(
  ip: string,
  headers: IncomingHttpHeaders,
  query: Record<string, unknown>,
  host: string,
  origin: string,
  cookies: Record<string, string>,
): ClickInput {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (k.length > 100) continue;
    const s = Array.isArray(v) ? v[0] : v;
    if (typeof s === 'string') q[k] = s.slice(0, 2000);
  }
  return {
    ip,
    userAgent: header(headers, 'user-agent').slice(0, 1024),
    referrer: (q.se_referrer || header(headers, 'referer')).slice(0, 2048),
    acceptLanguage: header(headers, 'accept-language').slice(0, 200),
    xRequestedWith: header(headers, 'x-requested-with').slice(0, 200),
    query: q,
    host,
    origin,
    cookies,
  };
}

/** Cached bot checker, rebuilt when the config epoch changes. */
let checker: { epoch: number; c: BotChecker } | null = null;

/** Stage 3 of the pipeline (docs/build/04 §4) plus the bot flag (§5.1). */
export function enrich(
  input: ClickInput,
  headers: IncomingHttpHeaders,
  cfg: RouterConfig,
  geo: GeoDb | null,
): Enrichment {
  if (!checker || checker.epoch !== cfg.epoch) {
    checker = {
      epoch: cfg.epoch,
      c: createBotChecker({
        userSignatures: cfg.botSignatures,
        emptyUaIsBot: cfg.settings.emptyUaIsBot,
        additionalList: cfg.settings.botUaList,
      }),
    };
  }
  const g = geo?.lookup(input.ip) ?? null;
  const ua = parseUa(input.userAgent, {
    platformVersion: header(headers, 'sec-ch-ua-platform-version'),
    model: header(headers, 'sec-ch-ua-model'),
  });
  const ref = parseReferrer(input.referrer);
  // The user's own bot files are asked first, then the built-in checks.
  let botReason: Enrichment['botReason'] = cfg.settings.botIpFiles && g?.bot ? 'ip_file' : null;
  if (!botReason) botReason = checker.c.check(input.userAgent);
  if (!botReason && cfg.settings.botIpList && cfg.botRanges.size && cfg.botRanges.has(ipToBigInt(input.ip)))
    botReason = 'ip_list';
  if (!botReason && cfg.settings.spamReferrers && ref.host && isSpamReferrer(ref.host))
    botReason = 'spam_referrer';
  return {
    country: g?.country ?? '',
    region: g?.region ?? '',
    city: g?.city ?? '',
    isp: g?.isp ?? '',
    asn: g?.asn ?? null,
    operator: g?.operator ?? '',
    connectionType: g?.connectionType ?? '',
    isProxy: g?.proxy === true || proxyFromHeaders(headers),
    deviceType: ua.deviceType,
    deviceBrand: ua.deviceBrand,
    deviceModel: ua.deviceModel,
    os: ua.os,
    osVersion: ua.osVersion,
    browser: ua.browser,
    browserVersion: ua.browserVersion,
    language: primaryLanguage(input.acceptLanguage),
    searchEngine: ref.searchEngine,
    seKeyword: ref.keyword,
    site: ref.host || input.query.utm_source || '',
    isEmptyReferrer: !input.referrer,
    isIpv6: input.ip.includes(':'),
    isBot: !!botReason,
    botReason,
    geoSources: g?.from ?? null,
  };
}
