import type pg from 'pg';
import { decryptText } from '@aft/config';
import {
  FacebookThrottled,
  FacebookTokenExpired,
  fbAccountInfo,
  fbAdsetSpend,
  fbAdsetStatuses,
  fbSetAdsetStatus,
  type FbAdsetSpend,
} from './integrations/facebook-adsets.js';
import { dayInZone, integrationFetch, zonedHourToUtc } from './integrations/http.js';
import { loadRates, toBase } from './currency.js';
import { providerCtx, type IntegrationAccountRow, type RunOptions } from './integrations/index.js';
import type { ProviderCtx } from './integrations/types.js';

/**
 * Ad set rules: every few minutes, read spend per Facebook ad set, count AFT leads per ad set,
 * and pause the ad sets whose spend and cost per lead both reach the campaign's limits.
 * A paused ad set stays paused until an admin turns it on; one Telegram bot sends the alerts.
 */

export const RULE_WINDOWS = ['today', 'yesterday', 'last_3d', 'last_7d'] as const;
export type RuleWindow = (typeof RULE_WINDOWS)[number];
export const RULE_WINDOW_LABELS: Record<RuleWindow, string> = {
  today: 'today',
  yesterday: 'yesterday',
  last_3d: 'last 3 days',
  last_7d: 'last 7 days',
};
/** Click fields that can hold the Facebook ad set ID. */
export const ADSET_PARAMS = [
  ...Array.from({ length: 30 }, (_, i) => `sub_id_${i + 1}`),
  'external_id',
  'creative_id',
] as const;
export const RULES_DEFAULT_INTERVAL = 20;
export const ALERT_MAX_ATTEMPTS = 3;
const LOCK_NS = 781_204;

export interface AdsetRuleRow {
  id: string;
  campaign_id: string;
  campaign_name: string;
  integration_account_id: string | null;
  cpl_limit: string | null;
  cost_limit: string | null;
  time_window: RuleWindow;
  lead_types: string[];
  adset_param: string;
  enabled: boolean;
  last_run_at: Date | null;
  last_error: string | null;
}

export const RULE_SELECT = `select r.id::text, r.campaign_id::text, coalesce(c.name, '#' || r.campaign_id) as campaign_name,
  r.integration_account_id::text, r.cpl_limit::text, r.cost_limit::text, r.time_window, r.lead_types, r.adset_param,
  r.enabled, r.last_run_at, r.last_error
  from adset_rules r left join campaigns c on c.id = r.campaign_id`;

// ---------------------------------------------------------------------------------------------
// Pure parts

export interface RuleDecision {
  pause: boolean;
  /** null when there are no leads (cost per lead is then infinite). */
  cpl: number | null;
  costReached: boolean | null;
  cplReached: boolean | null;
}

/**
 * Pause only when every limit that is set is reached: spend ≥ COST_LIMIT and CPL ≥ CPL_LIMIT.
 * No leads means an infinite CPL, so CPL_LIMIT is reached as soon as there is any spend.
 * An ad set with no spend is never paused.
 */
export function evaluateRule(
  spend: number,
  leads: number,
  cplLimit: number | null,
  costLimit: number | null,
): RuleDecision {
  const cpl = leads > 0 ? spend / leads : null;
  const costReached = costLimit == null ? null : spend >= costLimit;
  const cplReached = cplLimit == null ? null : cpl == null ? spend > 0 : cpl >= cplLimit;
  const pause =
    spend > 0 &&
    (costReached !== null || cplReached !== null) &&
    costReached !== false &&
    cplReached !== false;
  return { pause, cpl, costReached, cplReached };
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Whole days of a window, in the account's calendar; `today` is YYYY-MM-DD. */
export function windowDays(w: RuleWindow, today: string): { from: string; to: string } {
  switch (w) {
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'last_3d':
      return { from: addDays(today, -2), to: today };
    case 'last_7d':
      return { from: addDays(today, -6), to: today };
    default:
      return { from: today, to: today };
  }
}

/** SQL for the click field that holds the ad set ID (whitelisted, never user text). */
export function adsetColumn(param: string, alias = 'k'): string {
  const m = /^sub_id_(\d{1,2})$/.exec(param);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 30) return `coalesce(${alias}.sub_ids[${Number(m[1])}], '')`;
  if (param === 'external_id' || param === 'creative_id') return `coalesce(${alias}.${param}, '')`;
  throw new Error(`Unknown ad set field ${param}`);
}

/** 3.85 USD; whole units for currencies like VND whose amounts run large. */
export function money(n: number, currency: string | null): string {
  const digits = Math.abs(n) >= 1000 ? 0 : 2;
  const s = n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${s} ${currency ?? ''}`.trim();
}

export interface AlertInput {
  status: 'paused' | 'failed';
  campaign_name: string;
  adset_id: string;
  adset_name: string;
  /** In the ad account's currency. */
  spend: number;
  /** In AFT's base currency, like cpl and the limits. */
  spend_base: number;
  leads: number;
  cpl: number | null;
  cpl_limit: number | null;
  cost_limit: number | null;
  currency: string | null;
  base_currency: string | null;
  time_window: RuleWindow;
  error?: string | null;
}

export function formatAlert(a: AlertInput): string {
  const name = a.adset_name ? `"${a.adset_name}" (${a.adset_id})` : a.adset_id;
  const base = a.base_currency ?? a.currency;
  const other = a.currency && base && a.currency !== base;
  // Spend in the base currency, with the ad account's own amount when it differs.
  const spend = `${money(a.spend_base, base)}${other ? ` (${money(a.spend, a.currency)})` : ''}`;
  const why: string[] = [];
  if (a.cost_limit != null) why.push(`spend ${spend} reached the ${money(a.cost_limit, base)} limit`);
  if (a.cpl_limit != null)
    why.push(
      a.cpl == null
        ? `no leads, so CPL reached the ${money(a.cpl_limit, base)} limit`
        : `CPL ${money(a.cpl, base)} reached the ${money(a.cpl_limit, base)} limit`,
    );
  const facts = `Spend ${spend}, ${a.leads} lead${a.leads === 1 ? '' : 's'}, ${RULE_WINDOW_LABELS[a.time_window]}.`;
  if (a.status === 'failed')
    return `AFT could not pause ad set ${name} in campaign ${a.campaign_name}: ${a.error ?? 'unknown error'}\nIt crossed its limits: ${why.join(' and ')}. ${facts}`;
  return `AFT paused ad set ${name} in campaign ${a.campaign_name}.\n${why.join(' and ').replace(/^./, (c) => c.toUpperCase())}. ${facts}\nIt stays paused until an admin turns it back on.`;
}

// ---------------------------------------------------------------------------------------------
// Settings

export interface RulesSettings {
  enabled: boolean;
  interval_min: number;
  next_run_at: Date | null;
  telegram_chat_id: string;
  /** Encrypted text, or ''. */
  telegram_bot_token: string;
}

export async function loadRulesSettings(pool: pg.Pool | pg.PoolClient): Promise<RulesSettings> {
  const r = await pool.query<{ key: string; value: unknown }>(
    `select key, value from settings where key in ('rules.enabled', 'rules.interval_min', 'rules.next_run_at',
       'telegram.chat_id', 'telegram.bot_token')`,
  );
  const v = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  const n = Number(v['rules.interval_min']);
  return {
    enabled: v['rules.enabled'] !== false,
    interval_min:
      Number.isFinite(n) && n > 0 ? Math.min(1440, Math.max(5, Math.round(n))) : RULES_DEFAULT_INTERVAL,
    next_run_at: typeof v['rules.next_run_at'] === 'string' ? new Date(v['rules.next_run_at']) : null,
    telegram_chat_id: typeof v['telegram.chat_id'] === 'string' ? v['telegram.chat_id'] : '',
    telegram_bot_token: typeof v['telegram.bot_token'] === 'string' ? v['telegram.bot_token'] : '',
  };
}

export async function setSetting(pool: pg.Pool | pg.PoolClient, key: string, value: unknown): Promise<void> {
  await pool.query(
    `insert into settings (key, value, updated_at) values ($1, $2::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

// ---------------------------------------------------------------------------------------------
// Telegram

export interface TelegramTarget {
  token: string;
  chatId: string;
}

export function telegramTarget(s: RulesSettings, key: Buffer): TelegramTarget | null {
  if (!s.telegram_bot_token || !s.telegram_chat_id) return null;
  const token = decryptText(s.telegram_bot_token, key);
  return token ? { token, chatId: s.telegram_chat_id } : null;
}

export async function sendTelegram(
  t: TelegramTarget,
  text: string,
  fetchFn: typeof fetch = fetch,
): Promise<void> {
  const f = integrationFetch(null, 15_000, fetchFn);
  const res = await f(`https://api.telegram.org/bot${t.token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: t.chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    let msg = body;
    try {
      msg = (JSON.parse(body) as { description?: string }).description ?? body;
    } catch {
      // not JSON
    }
    throw new Error(`Telegram: ${res.status} ${msg}`);
  }
}

/** Sends alerts still waiting (new actions, or earlier sends that failed). */
export async function sendPendingAlerts(
  pool: pg.Pool,
  opts: RunOptions,
): Promise<{ sent: number; failed: number }> {
  const rows = await pool.query<{
    id: string;
    status: 'paused' | 'failed';
    campaign_name: string;
    adset_id: string;
    adset_name: string;
    spend: string;
    spend_base: string;
    leads: number;
    cpl: string | null;
    cpl_limit: string | null;
    cost_limit: string | null;
    currency: string | null;
    base_currency: string | null;
    time_window: RuleWindow;
    error: string | null;
    alert_attempts: number;
  }>(
    `select a.id::text, a.status, coalesce(c.name, '#' || a.campaign_id) as campaign_name, a.adset_id, a.adset_name,
       a.spend::text, a.spend_base::text, a.leads, a.cpl::text, a.cpl_limit::text, a.cost_limit::text, a.currency,
       a.base_currency, a.time_window, a.error,
       a.alert_attempts
     from adset_rule_actions a left join campaigns c on c.id = a.campaign_id
     where a.alert_status = 'pending' and a.created_at > now() - interval '1 day'
     order by a.id limit 50`,
  );
  const out = { sent: 0, failed: 0 };
  if (!rows.rows.length) return out;
  const target = telegramTarget(await loadRulesSettings(pool), opts.key);
  if (!target) {
    await pool.query(`update adset_rule_actions set alert_status = 'off' where id = any($1::bigint[])`, [
      rows.rows.map((r) => r.id),
    ]);
    return out;
  }
  for (const r of rows.rows) {
    const num = (s: string | null) => (s == null ? null : Number(s));
    try {
      await sendTelegram(
        target,
        formatAlert({
          ...r,
          spend: Number(r.spend),
          spend_base: Number(r.spend_base),
          cpl: num(r.cpl),
          cpl_limit: num(r.cpl_limit),
          cost_limit: num(r.cost_limit),
        }),
        opts.fetch,
      );
      await pool.query(
        `update adset_rule_actions set alert_status = 'sent', alert_attempts = alert_attempts + 1,
         alert_error = null where id = $1`,
        [r.id],
      );
      out.sent++;
    } catch (e) {
      const last = r.alert_attempts + 1 >= ALERT_MAX_ATTEMPTS;
      await pool.query(
        `update adset_rule_actions set alert_attempts = alert_attempts + 1, alert_error = $2,
           alert_status = case when $3 then 'failed' else 'pending' end where id = $1`,
        [r.id, e instanceof Error ? e.message : String(e), last],
      );
      out.failed++;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Checking rules

export interface RuleRunResult {
  rule_id: string;
  campaign_id: string;
  adsets: number;
  paused: number;
  failed: number;
  error: string | null;
  /** The account's Facebook token no longer works. */
  token_expired: boolean;
}

export function formatTokenAlert(account: string, campaigns: string[]): string {
  const shown = campaigns.slice(0, 20).join(', ');
  const more = campaigns.length > 20 ? ` and ${campaigns.length - 20} more` : '';
  return `Facebook token expired: AFT cannot check the account "${account}".
Ad set rules are not working for: ${shown}${more}. Ads keep spending and nothing is paused.
Add a new token in Integrations → Facebook costs. This message repeats on every check until then.`;
}

/** One message per account whose token expired, on every run; a failed send is made up by the next run. */
async function sendTokenAlerts(
  pool: pg.Pool,
  results: RuleRunResult[],
  opts: RunOptions,
): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  const ids = results.filter((r) => r.token_expired).map((r) => r.rule_id);
  if (!ids.length) return out;
  const target = telegramTarget(await loadRulesSettings(pool), opts.key);
  if (!target) return out;
  const accounts = await pool.query<{ name: string; campaigns: string[] }>(
    `select a.name, array_agg(coalesce(c.name, '#' || r.campaign_id) order by r.id) as campaigns
     from adset_rules r join integration_accounts a on a.id = r.integration_account_id
       left join campaigns c on c.id = r.campaign_id
     where r.id = any($1::bigint[]) group by a.id, a.name order by a.id`,
    [ids],
  );
  for (const a of accounts.rows) {
    try {
      await sendTelegram(target, formatTokenAlert(a.name, a.campaigns), opts.fetch);
      out.sent++;
    } catch {
      out.failed++;
    }
  }
  return out;
}

async function loadAccount(pool: pg.Pool, id: string): Promise<IntegrationAccountRow | null> {
  const r = await pool.query<IntegrationAccountRow>(
    `select id::text, provider, name, credentials, campaign_ids::text[], settings, use_proxy, state::text, status,
       last_error, last_run_at, last_success_at, next_update_at, created_at
     from integration_accounts where id = $1`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** Leads per ad set: conversions of the lead types in [from, to), by the click's ad set field. */
async function leadsByAdset(
  pool: pg.Pool,
  rule: AdsetRuleRow,
  from: Date,
  to: Date,
): Promise<Map<string, number>> {
  const r = await pool.query<{ adset_id: string; n: number }>(
    `select ${adsetColumn(rule.adset_param)} as adset_id, count(*)::int as n
     from conversions v join clicks k on k.subid = v.subid and k.created_at = v.click_created_at
     where v.campaign_id = $1 and v.type_key = any($2::text[]) and v.created_at >= $3 and v.created_at < $4
     group by 1`,
    [rule.campaign_id, rule.lead_types, from, to],
  );
  return new Map(r.rows.map((x) => [x.adset_id, x.n]));
}

/**
 * Ad sets and Facebook campaigns seen on this campaign's clicks in the last 30 days: an ad set is
 * the rule's when its ID was clicked, or its Facebook campaign sent clicks here (so an ad set with
 * spend and no click yet is still covered).
 */
async function campaignAdsets(
  pool: pg.Pool,
  rule: AdsetRuleRow,
): Promise<{ adsets: Set<string>; fbCampaigns: Set<string> }> {
  const r = await pool.query<{ adset_id: string; fb_campaign: string }>(
    `select distinct ${adsetColumn(rule.adset_param)} as adset_id, coalesce(k.ad_campaign_id, '') as fb_campaign
     from clicks k where k.campaign_id = $1 and k.created_at > now() - interval '30 days'`,
    [rule.campaign_id],
  );
  const adsets = new Set<string>();
  const fbCampaigns = new Set<string>();
  for (const x of r.rows) {
    if (x.adset_id) adsets.add(x.adset_id);
    if (x.fb_campaign) fbCampaigns.add(x.fb_campaign);
  }
  return { adsets, fbCampaigns };
}

/**
 * Checks the rules of one Facebook account, holding a lock so the worker and "Check now" never
 * act on the same account at once. Returns null when another check holds the lock.
 */
export async function runAccountRules(
  pool: pg.Pool,
  accountId: string,
  rules: AdsetRuleRow[],
  opts: RunOptions,
): Promise<RuleRunResult[] | null> {
  const lock = await pool.connect();
  try {
    const got = await lock.query<{ ok: boolean }>('select pg_try_advisory_lock($1, $2::int) as ok', [
      LOCK_NS,
      Number(accountId),
    ]);
    if (!got.rows[0]?.ok) return null;
    try {
      return await checkAccount(pool, accountId, rules, opts);
    } finally {
      await lock.query('select pg_advisory_unlock($1, $2::int)', [LOCK_NS, Number(accountId)]);
    }
  } finally {
    lock.release();
  }
}

async function checkAccount(
  pool: pg.Pool,
  accountId: string,
  rules: AdsetRuleRow[],
  opts: RunOptions,
): Promise<RuleRunResult[]> {
  const results: RuleRunResult[] = rules.map((r) => ({
    rule_id: r.id,
    campaign_id: r.campaign_id,
    adsets: 0,
    paused: 0,
    failed: 0,
    error: null,
    token_expired: false,
  }));
  const fail = async (msg: string, tokenExpired = false) => {
    for (const res of results) {
      res.error = msg;
      res.token_expired = tokenExpired;
    }
    await pool.query(
      `update adset_rules set last_run_at = now(), last_error = $2 where id = any($1::bigint[])`,
      [rules.map((r) => r.id), msg],
    );
    return results;
  };

  const account = await loadAccount(pool, accountId);
  if (!account) return fail('The Facebook account was deleted');
  if (account.provider !== 'facebook_costs') return fail('The account is not a Facebook costs account');
  if (account.state !== 'active') return fail('The Facebook account is disabled');

  try {
    const ctx: ProviderCtx = await providerCtx(pool, account, opts);
    const info = await fbAccountInfo(ctx);
    // Limits are in AFT's base currency; the account's spend is converted before any decision.
    const rates = await loadRates(pool);
    const rate = toBase(rates, 1, info.currency);
    if (rate === null)
      return await fail(
        `No exchange rate from ${info.currency} to ${rates.base}: add one in Settings → Rules and alerts`,
      );
    const today = dayInZone(opts.now ?? new Date(), info.timezone);
    const spendCache = new Map<string, FbAdsetSpend[]>();

    for (const [i, rule] of rules.entries()) {
      const res = results[i]!;
      try {
        const { from, to } = windowDays(rule.time_window, today);
        const key = `${from}|${to}`;
        if (!spendCache.has(key)) spendCache.set(key, await fbAdsetSpend(ctx, from, to));
        const seen = await campaignAdsets(pool, rule);
        const mine = spendCache
          .get(key)!
          .filter(
            (a) => seen.adsets.has(a.adset_id) || (a.campaign_id && seen.fbCampaigns.has(a.campaign_id)),
          );
        const leads = await leadsByAdset(
          pool,
          rule,
          zonedHourToUtc(from, 0, info.timezone),
          zonedHourToUtc(addDays(to, 1), 0, info.timezone),
        );
        const statuses = await fbAdsetStatuses(
          ctx,
          mine.map((a) => a.adset_id),
        );
        const cplLimit = rule.cpl_limit == null ? null : Number(rule.cpl_limit);
        const costLimit = rule.cost_limit == null ? null : Number(rule.cost_limit);
        const handled = await pool.query<{ adset_id: string; status: string }>(
          `select adset_id, status from adset_rule_actions where rule_id = $1 and action_day = $2`,
          [rule.id, today],
        );
        const doneToday = new Set(handled.rows.filter((h) => h.status !== 'failed').map((h) => h.adset_id));
        const failedToday = new Set(handled.rows.filter((h) => h.status === 'failed').map((h) => h.adset_id));

        const stats: { a: FbAdsetSpend; base: number; leads: number; status: string }[] = [];
        for (const a of mine) {
          const n = leads.get(a.adset_id) ?? 0;
          const spendBase = Math.round(a.spend * rate * 10_000) / 10_000;
          let status = statuses.get(a.adset_id)?.effective_status ?? '';
          const d = evaluateRule(spendBase, n, cplLimit, costLimit);
          // Only ACTIVE ad sets are paused, at most once a day; an admin's resume that day wins.
          if (rule.enabled && d.pause && status === 'ACTIVE' && !doneToday.has(a.adset_id)) {
            const base = [
              rule.id,
              rule.campaign_id,
              accountId,
              a.adset_id,
              a.adset_name,
              today,
              rule.time_window,
              a.spend,
              n,
              d.cpl,
              cplLimit,
              costLimit,
              info.currency,
              spendBase,
              rates.base,
            ];
            try {
              await fbSetAdsetStatus(ctx, a.adset_id, 'PAUSED');
              status = 'PAUSED';
              await pool.query(
                `insert into adset_rule_actions (rule_id, campaign_id, integration_account_id, adset_id, adset_name,
                   action_day, time_window, spend, leads, cpl, cpl_limit, cost_limit, currency, spend_base,
                   base_currency, status)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'paused')
                 on conflict do nothing`,
                base,
              );
              res.paused++;
            } catch (e) {
              if (e instanceof FacebookThrottled) throw e;
              res.failed++;
              // One failed row (and alert) a day; later runs keep trying quietly.
              if (!failedToday.has(a.adset_id)) {
                failedToday.add(a.adset_id);
                await pool.query(
                  `insert into adset_rule_actions (rule_id, campaign_id, integration_account_id, adset_id, adset_name,
                     action_day, time_window, spend, leads, cpl, cpl_limit, cost_limit, currency, spend_base,
                     base_currency, status, error)
                   values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'failed', $16)`,
                  [...base, e instanceof Error ? e.message : String(e)],
                );
              }
            }
          }
          stats.push({ a, base: spendBase, leads: n, status });
        }

        const client = await pool.connect();
        try {
          await client.query('begin');
          await client.query('delete from adset_stats where rule_id = $1', [rule.id]);
          if (stats.length)
            await client.query(
              `insert into adset_stats (rule_id, adset_id, adset_name, fb_campaign_id, effective_status, spend, leads,
                 currency, window_from, window_to, spend_base, base_currency)
               select $1, t.id, t.name, t.camp, t.status, t.spend, t.leads, $7, $8, $9, t.base, $12
               from unnest($2::text[], $3::text[], $4::text[], $5::text[], $10::numeric[], $6::int[], $11::numeric[])
                 as t(id, name, camp, status, spend, leads, base)`,
              [
                rule.id,
                stats.map((s) => s.a.adset_id),
                stats.map((s) => s.a.adset_name),
                stats.map((s) => s.a.campaign_id),
                stats.map((s) => s.status),
                stats.map((s) => s.leads),
                info.currency,
                from,
                to,
                stats.map((s) => s.a.spend.toFixed(4)),
                stats.map((s) => s.base.toFixed(4)),
                rates.base,
              ],
            );
          await client.query(`update adset_rules set last_run_at = now(), last_error = $2 where id = $1`, [
            rule.id,
            res.failed ? `${res.failed} ad set(s) could not be paused; see the action log` : null,
          ]);
          await client.query('commit');
        } catch (e) {
          await client.query('rollback').catch(() => undefined);
          throw e;
        } finally {
          client.release();
        }
        res.adsets = stats.length;
      } catch (e) {
        if (e instanceof FacebookThrottled) throw e;
        res.error = e instanceof Error ? e.message : String(e);
        res.token_expired = e instanceof FacebookTokenExpired;
        await pool.query(`update adset_rules set last_run_at = now(), last_error = $2 where id = $1`, [
          rule.id,
          res.error,
        ]);
      }
    }
    return results;
  } catch (e) {
    const r = await fail(e instanceof Error ? e.message : String(e), e instanceof FacebookTokenExpired);
    if (e instanceof FacebookThrottled) throw e;
    return r;
  }
}

/**
 * The worker's entry: runs every enabled rule when the interval has passed, then sends alerts.
 * Facebook throttling pushes the next run out by the wait Facebook asks for.
 */
export async function runAdsetRules(
  pool: pg.Pool,
  opts: RunOptions,
): Promise<{ ran: boolean; results: RuleRunResult[]; alerts: { sent: number; failed: number } }> {
  const s = await loadRulesSettings(pool);
  const now = opts.now ?? new Date();
  const results: RuleRunResult[] = [];
  let ran = false;
  if (s.enabled && (!s.next_run_at || s.next_run_at <= now)) {
    ran = true;
    let next = new Date(now.getTime() + s.interval_min * 60_000);
    await setSetting(pool, 'rules.next_run_at', next.toISOString());
    const rules = await pool.query<AdsetRuleRow>(
      `${RULE_SELECT} where r.enabled and r.integration_account_id is not null and c.deleted_at is null
       order by r.integration_account_id, r.id`,
    );
    const byAccount = new Map<string, AdsetRuleRow[]>();
    for (const r of rules.rows) {
      const list = byAccount.get(r.integration_account_id!) ?? [];
      list.push(r);
      byAccount.set(r.integration_account_id!, list);
    }
    for (const [accountId, list] of byAccount) {
      try {
        results.push(...((await runAccountRules(pool, accountId, list, opts)) ?? []));
      } catch (e) {
        if (!(e instanceof FacebookThrottled)) throw e;
        const later = new Date(now.getTime() + e.waitMin * 60_000);
        if (later > next) {
          next = later;
          await setSetting(pool, 'rules.next_run_at', next.toISOString());
        }
      }
    }
  }
  const expired = await sendTokenAlerts(pool, results, opts);
  const alerts = await sendPendingAlerts(pool, opts);
  return {
    ran,
    results,
    alerts: { sent: alerts.sent + expired.sent, failed: alerts.failed + expired.failed },
  };
}

/** "Check now" for one campaign's rule. null: a check of that account is already running. */
export async function runRuleNow(
  pool: pg.Pool,
  ruleId: string,
  opts: RunOptions,
): Promise<RuleRunResult | null> {
  const r = (await pool.query<AdsetRuleRow>(`${RULE_SELECT} where r.id = $1`, [ruleId])).rows[0];
  if (!r) throw new Error('Rule not found');
  if (!r.integration_account_id) throw new Error('Choose a Facebook account for the rule first');
  let res: RuleRunResult[] | null;
  try {
    res = await runAccountRules(pool, r.integration_account_id, [r], opts);
  } catch (e) {
    if (e instanceof FacebookThrottled)
      return {
        rule_id: r.id,
        campaign_id: r.campaign_id,
        adsets: 0,
        paused: 0,
        failed: 0,
        error: e.message,
        token_expired: false,
      };
    throw e;
  }
  await sendTokenAlerts(pool, res ?? [], opts);
  await sendPendingAlerts(pool, opts);
  return res?.[0] ?? null;
}

/** Turns an ad set back on from AFT; the rule leaves it alone for the rest of the account's day. */
export async function resumeAdset(
  pool: pg.Pool,
  ruleId: string,
  adsetId: string,
  userId: string | null,
  opts: RunOptions,
): Promise<void> {
  const rule = (await pool.query<AdsetRuleRow>(`${RULE_SELECT} where r.id = $1`, [ruleId])).rows[0];
  if (!rule?.integration_account_id) throw new Error('The rule has no Facebook account');
  const account = await loadAccount(pool, rule.integration_account_id);
  if (!account) throw new Error('The Facebook account was deleted');
  const ctx = await providerCtx(pool, account, opts);
  const info = await fbAccountInfo(ctx);
  await fbSetAdsetStatus(ctx, adsetId, 'ACTIVE');
  const st = (
    await pool.query<{
      adset_name: string;
      spend: string;
      spend_base: string;
      leads: number;
      base_currency: string | null;
    }>(
      `select adset_name, spend::text, spend_base::text, leads, base_currency from adset_stats
       where rule_id = $1 and adset_id = $2`,
      [ruleId, adsetId],
    )
  ).rows[0];
  await pool.query(
    `insert into adset_rule_actions (rule_id, campaign_id, integration_account_id, adset_id, adset_name, action_day,
       time_window, spend, leads, cpl_limit, cost_limit, currency, status, alert_status, user_id, spend_base,
       base_currency)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'resumed', 'off', $13, $14, $15)`,
    [
      ruleId,
      rule.campaign_id,
      rule.integration_account_id,
      adsetId,
      st?.adset_name ?? '',
      dayInZone(opts.now ?? new Date(), info.timezone),
      rule.time_window,
      st?.spend ?? 0,
      st?.leads ?? 0,
      rule.cpl_limit,
      rule.cost_limit,
      info.currency,
      userId,
      st?.spend_base ?? 0,
      st?.base_currency ?? null,
    ],
  );
  await pool.query(
    `update adset_stats set effective_status = 'ACTIVE' where rule_id = $1 and adset_id = $2`,
    [ruleId, adsetId],
  );
}
