import type pg from 'pg';
import { decryptText, encryptText } from '@aft/config';
import { loadRates, toBase } from '../currency.js';
import { Rollup } from '../ingest.js';
import { facebookCapi, facebookCosts } from './facebook.js';
import { googleAds } from './google.js';
import { tiktok } from './tiktok.js';
import { cloudflare, namecheap } from './dns.js';
import { integrationFetch } from './http.js';
import {
  ProviderError,
  type CostRow,
  type ProviderCtx,
  type ProviderDef,
  type ProviderKey,
} from './types.js';

export * from './types.js';
export { integrationFetch, zonedHourToUtc } from './http.js';

export const PROVIDERS: Record<ProviderKey, ProviderDef> = {
  facebook_costs: facebookCosts,
  facebook_capi: facebookCapi,
  google_ads: googleAds,
  tiktok,
  cloudflare,
  namecheap,
};
export const PROVIDER_KEYS = Object.keys(PROVIDERS) as ProviderKey[];

/** Days re-read on every cost sync: platforms revise recent spend (docs/build/05 §8). */
export const COST_LOOKBACK_DAYS = 3;
export const INTEGRATION_BACKOFF_S = [60, 300, 1800, 7200, 21600];
export const INTEGRATION_MAX_ATTEMPTS = 5;

export interface IntegrationAccountRow {
  id: string;
  provider: ProviderKey;
  name: string;
  credentials: string;
  campaign_ids: string[];
  settings: Record<string, unknown>;
  use_proxy: boolean;
  state: string;
  status: string;
  last_error: string | null;
  last_run_at: Date | null;
  last_success_at: Date | null;
  next_update_at: Date | null;
  created_at: Date;
}

/** Splits submitted values into encrypted credentials and plain settings. Secrets left empty keep `previous`. */
export function packValues(
  def: ProviderDef,
  values: Record<string, unknown>,
  key: Buffer,
  previous?: string,
): { credentials: string; settings: Record<string, unknown> } {
  const old = previous ? JSON.parse(decryptText(previous, key) ?? '{}') : {};
  const secrets: Record<string, unknown> = {};
  const settings: Record<string, unknown> = {};
  for (const f of def.fields) {
    const v = values[f.key];
    if (f.secret) {
      secrets[f.key] = v === undefined || v === '' ? (old[f.key] ?? '') : String(v).trim();
    } else {
      settings[f.key] = v === undefined ? f.default : typeof v === 'string' ? v.trim() : v;
    }
  }
  return { credentials: encryptText(JSON.stringify(secrets), key), settings };
}

/** Required fields that are missing, by label. */
export function missingFields(def: ProviderDef, values: Record<string, unknown>): string[] {
  return def.fields
    .filter((f) => f.required && (values[f.key] === undefined || values[f.key] === ''))
    .map((f) => f.label);
}

export function accountValues(
  a: Pick<IntegrationAccountRow, 'credentials' | 'settings'>,
  key: Buffer,
): Record<string, unknown> {
  const plain = decryptText(a.credentials, key);
  if (plain === null)
    throw new ProviderError(
      'The saved credentials cannot be read (ENCRYPTION_KEY changed?); enter them again',
      true,
    );
  return { ...a.settings, ...JSON.parse(plain) };
}

export async function proxyUrl(pool: pg.Pool | pg.PoolClient): Promise<string | null> {
  const r = await pool.query<{ value: string }>(
    `select value from settings where key = 'integrations.proxy_url'`,
  );
  const v = r.rows[0]?.value;
  return typeof v === 'string' && /^https?:\/\//.test(v) ? v : null;
}

export interface RunOptions {
  key: Buffer;
  fetch?: typeof fetch;
  now?: Date;
}

export async function providerCtx(
  pool: pg.Pool,
  a: Pick<IntegrationAccountRow, 'credentials' | 'settings' | 'use_proxy'>,
  opts: RunOptions,
): Promise<ProviderCtx> {
  const proxy = a.use_proxy ? await proxyUrl(pool) : null;
  if (a.use_proxy && !proxy)
    throw new ProviderError('"Use proxy" is on but no proxy is set on the Integrations page', true);
  return { values: accountValues(a, opts.key), fetch: integrationFetch(proxy, 30_000, opts.fetch) };
}

const interval = (a: Pick<IntegrationAccountRow, 'settings'>) =>
  Math.min(1440, Math.max(10, Number(a.settings.interval_min) || 20));

async function setStatus(
  pool: pg.Pool,
  id: string,
  ok: boolean,
  error: string | null,
  nextMin: number | null,
) {
  await pool.query(
    `update integration_accounts set status = $2, last_error = $3, last_run_at = now(),
       last_success_at = case when $2 = 'success' then now() else last_success_at end,
       next_update_at = case when $4::int is null then null else now() + make_interval(mins => $4::int) end,
       updated_at = now()
     where id = $1`,
    [id, ok ? 'success' : 'error', error, nextMin],
  );
}

// ---------------------------------------------------------------------------------------------
// Cost import

export interface CostSyncResult {
  rows: number;
  clicks: number;
  matched: number;
  unmatched: number;
  from: string;
  to: string;
}

const hourFloor = (d: Date) => {
  const h = new Date(d);
  h.setUTCMinutes(0, 0, 0);
  return h;
};

/**
 * Writes the platform's spend into cost_imports and spreads each (ad campaign, hour) amount over
 * the matching clicks of the linked campaigns; the rollups get the exact cost change.
 */
export async function applyImportedCosts(
  pool: pg.Pool,
  accountId: string,
  campaignIds: string[],
  rows: CostRow[],
  since: Date,
  until: Date,
): Promise<CostSyncResult> {
  const rates = await loadRates(pool);
  const merged = new Map<string, { id: string; hour: Date; amount: number }>();
  for (const r of rows) {
    const amount = toBase(rates, r.amount, r.currency);
    if (amount === null) throw new ProviderError(`No exchange rate for ${r.currency} to ${rates.base} yet`);
    const hour = hourFloor(r.hour);
    const k = `${r.ad_campaign_id}|${hour.toISOString()}`;
    const m = merged.get(k) ?? { id: r.ad_campaign_id, hour, amount: 0 };
    m.amount += amount;
    merged.set(k, m);
  }
  const list = [...merged.values()];
  let from = hourFloor(since);
  for (const r of list) if (r.hour < from) from = r.hour;
  const to = new Date(hourFloor(until).getTime() + 3_600_000);

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(`select pg_advisory_xact_lock(hashtext('aft-costs'), $1::int)`, [Number(accountId)]);
    const prev = await client.query<{ ids: string[] }>(
      `select coalesce(array_agg(distinct ad_campaign_id), '{}') as ids from cost_imports
       where integration_account_id = $1 and hour >= $2 and hour < $3`,
      [accountId, from, to],
    );
    const allIds = [...new Set([...list.map((r) => r.id), ...prev.rows[0]!.ids])].filter(Boolean);

    // New click costs: amount / n, the last click takes the rounding remainder.
    const changed = await client.query<{
      hour: Date;
      campaign_id: string;
      flow_id: string | null;
      landing_id: string | null;
      offer_id: string | null;
      source_id: string | null;
      affiliate_network_id: string | null;
      country: string | null;
      delta: string;
      n: string;
    }>(
      `with imp as (
         select ad_campaign_id, hour, amount
         from unnest($4::text[], $5::timestamptz[], $6::numeric[]) as t(ad_campaign_id, hour, amount)
       ),
       c as (
         select c.subid, c.created_at, c.cost, c.campaign_id, c.flow_id, c.landing_id, c.offer_id, c.source_id,
           c.affiliate_network_id, c.country, c.ad_campaign_id, date_trunc('hour', c.created_at, 'UTC') as h,
           row_number() over w as rn,
           count(*) over (partition by date_trunc('hour', c.created_at, 'UTC'), c.ad_campaign_id) as n
         from clicks c
         where c.created_at >= $1 and c.created_at < $2 and c.ad_campaign_id = any($3::text[])
           and (cardinality($7::bigint[]) = 0 or c.campaign_id = any($7::bigint[]))
         window w as (partition by date_trunc('hour', c.created_at, 'UTC'), c.ad_campaign_id order by c.created_at, c.subid)
       ),
       nc as (
         select c.*, coalesce(case when c.rn < c.n then round(imp.amount / c.n, 6)
                                   else imp.amount - round(imp.amount / c.n, 6) * (c.n - 1) end, 0)::numeric(18,6) as new_cost
         from c left join imp on imp.hour = c.h and imp.ad_campaign_id = c.ad_campaign_id
       ),
       upd as (
         update clicks k set cost = nc.new_cost from nc
         where k.created_at = nc.created_at and k.subid = nc.subid and k.cost is distinct from nc.new_cost
         returning nc.*
       )
       select h as hour, campaign_id::text, flow_id::text, landing_id::text, offer_id::text, source_id::text,
         affiliate_network_id::text, country, sum(new_cost - cost)::text as delta, count(*)::text as n
       from upd group by 1, 2, 3, 4, 5, 6, 7, 8`,
      [
        from,
        to,
        allIds,
        list.map((r) => r.id),
        list.map((r) => r.hour),
        list.map((r) => r.amount.toFixed(6)),
        campaignIds,
      ],
    );
    const rollup = new Rollup();
    let clicks = 0;
    for (const r of changed.rows) {
      clicks += Number(r.n);
      rollup.addCost(r.hour, r as never, Number(r.delta));
    }
    await rollup.flush(client);

    // cost_imports: per AFT campaign that received the spend; spend with no clicks goes to campaign 0.
    await client.query(
      `delete from cost_imports where integration_account_id = $1 and hour >= $2 and hour < $3`,
      [accountId, from, to],
    );
    const ins = await client.query<{ matched: boolean }>(
      `with imp as (
         select ad_campaign_id, hour, amount
         from unnest($4::text[], $5::timestamptz[], $6::numeric[]) as t(ad_campaign_id, hour, amount)
       ),
       spread as (
         select imp.ad_campaign_id, imp.hour, c.campaign_id, count(*) as n,
           sum(count(*)) over (partition by imp.ad_campaign_id, imp.hour) as total, imp.amount
         from imp join clicks c on c.created_at >= imp.hour and c.created_at < imp.hour + interval '1 hour'
           and c.ad_campaign_id = imp.ad_campaign_id
           and (cardinality($3::bigint[]) = 0 or c.campaign_id = any($3::bigint[]))
         where c.created_at >= $1 and c.created_at < $2
         group by imp.ad_campaign_id, imp.hour, c.campaign_id, imp.amount
       )
       insert into cost_imports (campaign_id, hour, ad_campaign_id, amount, integration_account_id)
       select campaign_id, hour, ad_campaign_id, amount * n / total, $7::bigint from spread
       union all
       select 0, imp.hour, imp.ad_campaign_id, imp.amount, $7::bigint from imp
       where not exists (select 1 from spread s where s.ad_campaign_id = imp.ad_campaign_id and s.hour = imp.hour)
       returning campaign_id <> 0 as matched`,
      [
        from,
        to,
        campaignIds,
        list.map((r) => r.id),
        list.map((r) => r.hour),
        list.map((r) => r.amount.toFixed(6)),
        accountId,
      ],
    );
    await client.query('commit');
    const matched = ins.rows.filter((r) => r.matched).length;
    return {
      rows: list.length,
      clicks,
      matched,
      unmatched: ins.rows.length - matched,
      from: from.toISOString(),
      to: to.toISOString(),
    };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** One cost sync of one account; records status and schedules the next run. */
export async function syncAccountCosts(
  pool: pg.Pool,
  a: IntegrationAccountRow,
  opts: RunOptions,
): Promise<CostSyncResult> {
  const def = PROVIDERS[a.provider];
  try {
    if (!def.syncCosts) throw new ProviderError(`${def.label} does not import costs`, true);
    const now = opts.now ?? new Date();
    const since = new Date(now.getTime() - COST_LOOKBACK_DAYS * 86_400_000);
    const ctx = await providerCtx(pool, a, opts);
    const rows = await def.syncCosts(ctx, since, now);
    // null: the account is not set up to import costs (e.g. Google Ads without a developer token).
    const r = rows
      ? await applyImportedCosts(pool, a.id, a.campaign_ids, rows, since, now)
      : { rows: 0, clicks: 0, matched: 0, unmatched: 0, from: since.toISOString(), to: now.toISOString() };
    await setStatus(pool, a.id, true, null, interval(a));
    return r;
  } catch (e) {
    await setStatus(pool, a.id, false, e instanceof Error ? e.message : String(e), interval(a));
    throw e;
  }
}

/** Accounts whose next cost sync is due (or that were never synced). */
export async function runDueCostSyncs(
  pool: pg.Pool,
  opts: RunOptions,
): Promise<{ synced: number; failed: { id: string; error: string }[] }> {
  const due = await pool.query<IntegrationAccountRow>(
    `select id::text, provider, name, credentials, campaign_ids::text[], settings, use_proxy, state::text, status,
       last_error, last_run_at, last_success_at, next_update_at, created_at
     from integration_accounts
     where state = 'active' and provider in ('facebook_costs', 'google_ads', 'tiktok')
       and coalesce((settings->>'import_costs')::boolean, true)
       and (next_update_at is null or next_update_at <= now())
     order by next_update_at nulls first limit 10`,
  );
  const out = { synced: 0, failed: [] as { id: string; error: string }[] };
  for (const a of due.rows) {
    try {
      await syncAccountCosts(pool, a, opts);
      out.synced++;
    } catch (e) {
      out.failed.push({ id: a.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Conversions to ad platforms

/** Queues a conversion for every matching conversion integration; call inside the conversion's transaction. */
export async function enqueueIntegrationConversions(
  client: pg.PoolClient,
  c: { convId: string; convAt: Date; subid: string; typeKey: string; campaignId: string | number },
): Promise<number> {
  const r = await client.query(
    `insert into integration_jobs (dedup_key, account_id, conversion_id, conversion_created_at, subid, type_key)
     select $1 || ':integration:' || a.id || ':' || $5, a.id, $1::bigint, $2, $3, $5
     from integration_accounts a
     where a.state = 'active' and a.provider in ('facebook_capi', 'google_ads', 'tiktok')
       and (cardinality(a.campaign_ids) = 0 or $4::bigint = any(a.campaign_ids))
       and coalesce(a.settings->'event_map'->>$5, '') <> ''
       and (a.provider <> 'tiktok' or coalesce(a.settings->>'pixel_code', '') <> '')
     on conflict (dedup_key) do nothing`,
    [c.convId, c.convAt, c.subid, String(c.campaignId), c.typeKey],
  );
  return r.rowCount ?? 0;
}

interface IntegrationJob {
  id: string;
  account_id: string;
  conversion_id: string;
  conversion_created_at: Date;
  subid: string;
  type_key: string;
  attempt: number;
}

export interface IntegrationSendResult {
  sent: number;
  retry: number;
  failed: number;
}

/** Sends due conversion jobs; every attempt goes to s2s_postback_log with target `integration:<id>`. */
export async function sendDueIntegrations(
  pool: pg.Pool,
  opts: RunOptions & { limit?: number },
): Promise<IntegrationSendResult> {
  const res: IntegrationSendResult = { sent: 0, retry: 0, failed: 0 };
  const jobs = await pool.query<IntegrationJob>(
    `update integration_jobs set attempt = attempt + 1, locked_until = now() + interval '2 minutes', updated_at = now()
     where id in (
       select id from integration_jobs where status = 'pending' and next_at <= now()
         and (locked_until is null or locked_until < now())
       order by next_at, id limit $1 for update skip locked)
     returning id::text, account_id::text, conversion_id::text, conversion_created_at, subid, type_key, attempt`,
    [opts.limit ?? 20],
  );
  for (const j of jobs.rows) await sendJob(pool, j, opts, res);
  return res;
}

async function sendJob(pool: pg.Pool, j: IntegrationJob, opts: RunOptions, res: IntegrationSendResult) {
  const started = Date.now();
  let ok = false;
  let permanent: boolean;
  let status: number | null = null;
  let body = '';
  let error: string | null = null;
  let url = '';
  try {
    const a = (
      await pool.query<IntegrationAccountRow>(
        `select id::text, provider, name, credentials, settings, use_proxy, state::text from integration_accounts where id = $1`,
        [j.account_id],
      )
    ).rows[0];
    if (!a || a.state !== 'active')
      throw new ProviderError('The integration account was removed or disabled', true);
    const def = PROVIDERS[a.provider];
    url = def.label;
    const conv = (
      await pool.query<{ revenue: string; created_at: Date; click_created_at: Date }>(
        `select revenue::text, created_at, click_created_at from conversions where created_at = $1 and id = $2`,
        [j.conversion_created_at, j.conversion_id],
      )
    ).rows[0];
    if (!conv) throw new ProviderError('The conversion no longer exists', true);
    const click = (
      await pool.query<{
        ip: string | null;
        user_agent: string | null;
        referrer: string | null;
        external_id: string | null;
        params: Record<string, string> | null;
        created_at: Date;
      }>(
        `select host(ip) as ip, user_agent, referrer, external_id, params, created_at from clicks
         where subid = $1 and created_at = $2`,
        [j.subid, conv.click_created_at],
      )
    ).rows[0];
    const rates = await loadRates(pool);
    const event = String((a.settings.event_map as Record<string, string> | undefined)?.[j.type_key] ?? '');
    if (!event) throw new ProviderError(`No event is mapped for "${j.type_key}" any more`, true);
    const ctx = await providerCtx(pool, a, opts);
    const r = await def.sendConversion!(ctx, {
      id: j.conversion_id,
      subid: j.subid,
      type_key: j.type_key,
      event,
      created_at: conv.created_at,
      revenue: Number(conv.revenue),
      currency: rates.base,
      ip: click?.ip ?? null,
      user_agent: click?.user_agent ?? null,
      referrer: click?.referrer ?? null,
      external_id: click?.external_id ?? null,
      params: click?.params ?? {},
      click_at: click?.created_at ?? conv.click_created_at,
    });
    ok = r.ok;
    permanent = !!r.permanent;
    status = r.status;
    body = r.body;
    url = r.url;
    if (!ok && status === null) error = r.body;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    permanent = e instanceof ProviderError && e.permanent;
  }
  const giveUp = !ok && (permanent || j.attempt >= INTEGRATION_MAX_ATTEMPTS);
  await pool.query(
    `insert into s2s_postback_log (conversion_id, subid, target, url, method, attempt, http_status, response, duration_ms, error)
     values ($1, $2, $3, $4, 'POST', $5, $6, $7, $8, $9)`,
    [
      j.conversion_id,
      j.subid,
      `integration:${j.account_id}`,
      url,
      j.attempt,
      status,
      body || null,
      Date.now() - started,
      error,
    ],
  );
  if (ok) {
    await pool.query(
      `update integration_jobs set status = 'sent', locked_until = null, updated_at = now() where id = $1`,
      [j.id],
    );
    res.sent++;
  } else if (giveUp) {
    await pool.query(
      `update integration_jobs set status = 'failed', locked_until = null, updated_at = now() where id = $1`,
      [j.id],
    );
    res.failed++;
  } else {
    const delay = INTEGRATION_BACKOFF_S[Math.min(j.attempt - 1, INTEGRATION_BACKOFF_S.length - 1)]!;
    await pool.query(
      `update integration_jobs set next_at = now() + make_interval(secs => $2), locked_until = null, updated_at = now() where id = $1`,
      [j.id, delay],
    );
    res.retry++;
  }
  // The account shows the last delivery result.
  await pool
    .query(
      `update integration_accounts set status = $2, last_error = $3, last_run_at = now(),
         last_success_at = case when $2 = 'success' then now() else last_success_at end where id = $1
         and provider = 'facebook_capi'`,
      [
        j.account_id,
        ok ? 'success' : 'error',
        ok ? null : (error ?? `HTTP ${status}: ${body.slice(0, 200)}`),
      ],
    )
    .catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------
// DNS helpers

export async function upsertDnsRecord(
  pool: pg.Pool,
  accountId: string,
  name: string,
  ip: string,
  opts: RunOptions,
): Promise<string> {
  const a = (
    await pool.query<IntegrationAccountRow>(
      `select id::text, provider, name, credentials, settings, use_proxy, state::text from integration_accounts
       where id = $1 and provider in ('cloudflare', 'namecheap')`,
      [accountId],
    )
  ).rows[0];
  if (!a) throw new ProviderError('No such DNS account', true);
  const def = PROVIDERS[a.provider];
  try {
    const msg = await def.upsertARecord!(await providerCtx(pool, a, opts), name, ip);
    await setStatus(pool, a.id, true, null, null);
    return msg;
  } catch (e) {
    await setStatus(pool, a.id, false, e instanceof Error ? e.message : String(e), null);
    throw e;
  }
}
