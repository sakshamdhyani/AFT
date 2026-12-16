import { ipToBigInt } from './ip.js';
import { compareVersions, matches } from './match.js';
import type { CompiledFilter, CompiledFlow } from './types.js';

/** Everything a filter can look at. */
export interface FilterInput {
  ip: string;
  userAgent: string;
  referrer: string;
  xRequestedWith: string;
  query: Record<string, string>;
  keyword: string;
  adCampaignId: string;
  creativeId: string;
  subIds: string[];
  country: string;
  region: string;
  city: string;
  isp: string;
  operator: string;
  connectionType: string;
  isProxy: boolean;
  isIpv6: boolean;
  isBot: boolean;
  isEmptyReferrer: boolean;
  site: string;
  searchEngine: string;
  deviceType: string;
  deviceModel: string;
  os: string;
  osVersion: string;
  browser: string;
  browserVersion: string;
  language: string;
  now: Date;
  unique: { campaign: boolean; global: boolean; flow: (flowId: string) => boolean };
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Wall-clock time in a zone: `YYYY-MM-DD HH:mm`, weekday (mon..sun) and hour. */
export function wallTime(
  now: Date,
  tz = 'UTC',
): { stamp: string; weekday: string; hour: number; day: string } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = formatter(tz).formatToParts(now);
  } catch {
    parts = formatter('UTC').formatToParts(now);
  }
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return {
    stamp: `${day} ${p.hour}:${p.minute}`,
    weekday: String(p.weekday).toLowerCase().slice(0, 3),
    hour: Number(p.hour),
    day,
  };
}

function versionOk(actual: string, op: string | undefined, want: string | undefined): boolean {
  if (!actual || !want) return false;
  const c = compareVersions(actual, want);
  switch (op) {
    case '>':
      return c > 0;
    case '<':
      return c < 0;
    case '<=':
      return c <= 0;
    case '=':
      return c === 0;
    default:
      return c >= 0;
  }
}

/** Raw match of one filter (before negation). Limit filters are handled by the caller. */
export function evalFilter(f: CompiledFilter, x: FilterInput, flowId: string): boolean {
  const d = f.def;
  const m = f.matcher!;
  switch (d.type) {
    case 'parameter':
      return matches(m, x.query[d.name ?? ''], false);
    case 'referrer':
      return matches(m, x.referrer);
    case 'x_requested_with':
      return matches(m, x.xRequestedWith);
    case 'site':
      return matches(m, x.site);
    case 'keyword':
      return matches(m, x.keyword);
    case 'search_engine':
      return matches(m, x.searchEngine);
    case 'ad_campaign_id':
      return matches(m, x.adCampaignId);
    case 'creative_id':
      return matches(m, x.creativeId);
    case 'empty_referrer':
      return x.isEmptyReferrer;
    case 'proxy':
      return x.isProxy;
    case 'country':
      return !!x.country && f.set!.has(x.country.toUpperCase());
    case 'region':
      return matches(m, x.region);
    case 'city':
      return matches(m, x.city);
    case 'ip':
      return f.ranges!.has(ipToBigInt(x.ip)) || matches(m, x.ip);
    case 'ipv6':
      return x.isIpv6;
    case 'operator':
      return matches(m, x.operator);
    case 'isp':
      return matches(m, x.isp);
    case 'connection_type':
      return matches(m, x.connectionType);
    case 'uniqueness':
      return d.scope === 'flow'
        ? x.unique.flow(flowId)
        : d.scope === 'global'
          ? x.unique.global
          : x.unique.campaign;
    case 'bot':
      return x.isBot;
    case 'browser':
      return matches(m, x.browser);
    case 'os':
      return matches(m, x.os);
    case 'browser_version':
      return versionOk(x.browserVersion, d.op, d.version);
    case 'os_version':
      return versionOk(x.osVersion, d.op, d.version);
    case 'device_model': {
      const model = x.deviceModel.toLowerCase();
      if (!model) return false;
      for (const v of f.set!) if (model.includes(v)) return true;
      return false;
    }
    case 'device_type':
      return matches(m, x.deviceType);
    case 'user_agent':
      return matches(m, x.userAgent, false);
    case 'language':
      return matches(m, x.language);
    case 'sub_id':
      return matches(m, x.subIds[(d.index ?? 1) - 1]);
    case 'date_between': {
      const { stamp } = wallTime(x.now, d.tz);
      const from = (d.from ?? '').replace('T', ' ');
      const to = (d.to ?? '').replace('T', ' ');
      return (!from || stamp >= from) && (!to || stamp <= (to.length <= 10 ? `${to} 23:59` : to));
    }
    case 'timetable': {
      const { weekday, hour } = wallTime(x.now, d.tz);
      return (d.schedule?.[weekday] ?? []).some(([a, b]) => hour >= a && hour < b);
    }
    default:
      return false;
  }
}

export interface PassResult {
  pass: boolean;
  lines: string[];
  /** Limit filters to count once the flow is chosen. */
  limits: CompiledFilter[];
}

/** Applies the flow's filters (AND / OR) without touching limit counters. */
export function flowFilters(flow: CompiledFlow, x: FilterInput): PassResult {
  const limits = flow.filters.filter((f) => f.def.type === 'limit');
  const rest = flow.filters.filter((f) => f.def.type !== 'limit');
  const lines: string[] = [];
  if (!rest.length) return { pass: true, lines, limits };
  let pass = flow.filterMode === 'and';
  for (const f of rest) {
    const ok = evalFilter(f, x, flow.id) !== f.negate;
    lines.push(`${f.label} ${ok ? 'passed' : 'failed'}`);
    if (flow.filterMode === 'and' && !ok) {
      pass = false;
      break;
    }
    if (flow.filterMode === 'or' && ok) {
      pass = true;
      break;
    }
  }
  return { pass, lines, limits };
}
