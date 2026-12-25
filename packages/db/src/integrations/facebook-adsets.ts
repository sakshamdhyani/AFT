import { ProviderError, type ProviderCtx } from './types.js';
import { GRAPH, account, auth, ver } from './facebook.js';

/**
 * Facebook Marketing API calls for ad set rules: spend per ad set, ad set status and pausing.
 * Every answer's usage headers are checked; above USAGE_LIMIT percent the run stops for the account.
 */

export const USAGE_LIMIT = 75;
/** Graph error codes that mean "too many calls, wait". */
const THROTTLE_CODES = new Set([4, 17, 32, 613, 80000, 80004]);

/** Facebook asked us to slow down; `waitMin` is how long before calling the account again. */
export class FacebookThrottled extends ProviderError {
  constructor(
    message: string,
    readonly waitMin: number,
  ) {
    super(message);
  }
}

/** The access token expired or was revoked: nothing works until a new one is saved. */
export class FacebookTokenExpired extends ProviderError {}
/** Graph error code for an access token that is no longer valid. */
const TOKEN_EXPIRED_CODE = 190;

interface Usage {
  call_count?: number;
  total_cputime?: number;
  total_time?: number;
  estimated_time_to_regain_access?: number;
}

/** Highest usage percent and the wait Facebook gives (minutes), from the usage headers. */
export function readUsage(headers: Headers): { pct: number; waitMin: number } {
  let pct = 0;
  let waitMin = 0;
  const take = (u: Usage) => {
    pct = Math.max(pct, u.call_count ?? 0, u.total_cputime ?? 0, u.total_time ?? 0);
    waitMin = Math.max(waitMin, u.estimated_time_to_regain_access ?? 0);
  };
  for (const name of ['x-business-use-case-usage', 'x-ad-account-usage', 'x-app-usage']) {
    const raw = headers.get(name);
    if (!raw) continue;
    try {
      const v = JSON.parse(raw) as unknown;
      if (name === 'x-business-use-case-usage' && v && typeof v === 'object') {
        for (const list of Object.values(v as Record<string, Usage[]>))
          for (const u of Array.isArray(list) ? list : []) take(u);
      } else if (v && typeof v === 'object') {
        const u = v as Usage & { acc_id_util_pct?: number; reset_time_duration?: number };
        take(u);
        pct = Math.max(pct, u.acc_id_util_pct ?? 0);
        if (u.reset_time_duration) waitMin = Math.max(waitMin, Math.ceil(u.reset_time_duration / 60));
      }
    } catch {
      // not JSON
    }
  }
  return { pct, waitMin };
}

async function graph<T>(ctx: ProviderCtx, url: string, what: string, init?: RequestInit): Promise<T> {
  const res = await ctx.fetch(url, { ...init, headers: { ...auth(ctx), ...(init?.headers ?? {}) } });
  const text = await res.text();
  let body: { error?: { message?: string; code?: number; error_subcode?: number } } & Record<
    string,
    unknown
  > = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    // not JSON
  }
  const usage = readUsage(res.headers);
  if (!res.ok || body.error) {
    const code = body.error?.code;
    const msg = body.error?.message ?? text.slice(0, 300);
    if (code !== undefined && THROTTLE_CODES.has(code))
      throw new FacebookThrottled(
        `${what}: Facebook rate limit (${code}): ${msg}`,
        Math.max(usage.waitMin, 15),
      );
    if (code === TOKEN_EXPIRED_CODE)
      throw new FacebookTokenExpired(`${what}: the access token expired: ${msg}`, true);
    throw new ProviderError(
      `${what}: ${res.status} ${msg}`,
      res.status === 400 || res.status === 401 || res.status === 403,
    );
  }
  // A write that went through is never reported as failed; the next read stops the run instead.
  if (usage.pct >= USAGE_LIMIT && (init?.method ?? 'GET') === 'GET')
    throw new FacebookThrottled(
      `${what}: Facebook usage is at ${usage.pct}%, waiting before the next call`,
      Math.max(usage.waitMin, 15),
    );
  return body as T;
}

export interface FbAccountInfo {
  currency: string;
  timezone: string;
}

export async function fbAccountInfo(ctx: ProviderCtx): Promise<FbAccountInfo> {
  const a = await graph<{ currency?: string; timezone_name?: string }>(
    ctx,
    `${GRAPH}/${ver(ctx)}/${account(ctx)}?fields=currency,timezone_name`,
    'Facebook account',
  );
  return { currency: a.currency ?? 'USD', timezone: a.timezone_name || 'UTC' };
}

export interface FbAdsetSpend {
  adset_id: string;
  adset_name: string;
  campaign_id: string;
  spend: number;
}

/** Spend per ad set over whole days `since`..`until` (YYYY-MM-DD, account timezone). */
export async function fbAdsetSpend(ctx: ProviderCtx, since: string, until: string): Promise<FbAdsetSpend[]> {
  const params = new URLSearchParams({
    level: 'adset',
    fields: 'adset_id,adset_name,campaign_id,spend',
    time_range: JSON.stringify({ since, until }),
    limit: '500',
  });
  const out: FbAdsetSpend[] = [];
  let url: string | null = `${GRAPH}/${ver(ctx)}/${account(ctx)}/insights?${params}`;
  for (let page = 0; url && page < 100; page++) {
    const r: {
      data?: { adset_id: string; adset_name?: string; campaign_id?: string; spend?: string }[];
      paging?: { next?: string };
    } = await graph(ctx, url, 'Facebook ad set insights');
    for (const x of r.data ?? [])
      out.push({
        adset_id: String(x.adset_id),
        adset_name: x.adset_name ?? '',
        campaign_id: String(x.campaign_id ?? ''),
        spend: Number(x.spend) || 0,
      });
    url = r.paging?.next ?? null;
  }
  return out;
}

export interface FbAdsetStatus {
  id: string;
  name: string;
  campaign_id: string;
  effective_status: string;
  status: string;
}

/** Current status of ad sets, 50 per call. */
export async function fbAdsetStatuses(ctx: ProviderCtx, ids: string[]): Promise<Map<string, FbAdsetStatus>> {
  const out = new Map<string, FbAdsetStatus>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).filter((id) => /^\d+$/.test(id));
    if (!chunk.length) continue;
    const r = await graph<Record<string, Partial<FbAdsetStatus>>>(
      ctx,
      `${GRAPH}/${ver(ctx)}/?ids=${chunk.join(',')}&fields=id,name,campaign_id,effective_status,status`,
      'Facebook ad sets',
    );
    for (const [id, a] of Object.entries(r))
      out.set(id, {
        id,
        name: a.name ?? '',
        campaign_id: String(a.campaign_id ?? ''),
        effective_status: a.effective_status ?? '',
        status: a.status ?? '',
      });
  }
  return out;
}

/** Pauses or turns on one ad set. Needs a token with ads_management. */
export async function fbSetAdsetStatus(
  ctx: ProviderCtx,
  adsetId: string,
  status: 'PAUSED' | 'ACTIVE',
): Promise<void> {
  if (!/^\d+$/.test(adsetId)) throw new ProviderError(`Ad set ID "${adsetId}" is not a Facebook ID`, true);
  const r = await graph<{ success?: boolean }>(
    ctx,
    `${GRAPH}/${ver(ctx)}/${adsetId}`,
    `Facebook ad set ${adsetId}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ status }).toString(),
    },
  );
  if (r.success === false) throw new ProviderError(`Facebook did not change ad set ${adsetId}`);
}
