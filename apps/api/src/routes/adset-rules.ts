import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { encryptionKey, encryptText, NotFoundError, ValidationError } from '@aft/config';
import {
  ADSET_PARAMS,
  clearRatesCache,
  loadRates,
  loadRulesSettings,
  manualRates,
  ratesApi,
  refreshDailyRates,
  RULE_SELECT,
  RULE_WINDOWS,
  resumeAdset,
  runRuleNow,
  sendTelegram,
  setSetting,
  telegramTarget,
  type AdsetRuleRow,
} from '@aft/db';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin } from '../auth/plugin.js';
import { idParam, iso, okOut } from './schemas.js';

/**
 * Ad set rules: per-campaign CPL_LIMIT and COST_LIMIT that pause Facebook ad sets, the action
 * log, and the Rules and alerts settings (interval, Telegram bot). Admins only.
 */

const limit = z.union([z.number().positive().max(1e9), z.null()]);
const ruleBody = z
  .object({
    integration_account_id: z.coerce.number().int().positive(),
    cpl_limit: limit.default(null),
    cost_limit: limit.default(null),
    time_window: z.enum(RULE_WINDOWS).default('today'),
    lead_types: z.array(z.string().trim().min(1).max(40)).min(1).max(30).default(['lead', 'sale']),
    adset_param: z.enum(ADSET_PARAMS as unknown as [string, ...string[]]).default('sub_id_1'),
    enabled: z.boolean().default(true),
  })
  .refine((b) => b.cpl_limit !== null || b.cost_limit !== null, {
    message: 'Set CPL_LIMIT, COST_LIMIT or both',
    path: ['cpl_limit'],
  });

const settingsBody = z.object({
  enabled: z.boolean(),
  interval_min: z.number().int().min(5).max(1440),
  /** Base-currency units per 1 unit, for currencies the ECB does not publish (VND…). Absent keeps them. */
  manual_rates: z
    .record(z.string().regex(/^[A-Za-z]{3}$/, 'A 3-letter currency code'), z.number().positive().max(1e9))
    .optional(),
  /** exchangerate.host access key. Empty keeps the saved one; null removes it. */
  rates_api_key: z
    .union([
      z
        .string()
        .trim()
        .regex(/^([A-Za-z0-9]{16,64})?$/, 'The access key from your exchangerate.host dashboard'),
      z.null(),
    ])
    .optional(),
  telegram_chat_id: z
    .string()
    .trim()
    .max(64)
    .regex(/^(-?\d+|@[\w]{4,})?$/, 'A numeric chat ID (groups start with -) or @channelname'),
  /** Empty keeps the saved token; null removes it. */
  telegram_bot_token: z
    .union([
      z
        .string()
        .trim()
        .max(200)
        .regex(/^(\d+:[\w-]{20,})?$/, 'Looks like 123456:ABC… from @BotFather'),
      z.null(),
    ])
    .optional(),
});

const ruleOut = (r: AdsetRuleRow) => ({
  id: r.id,
  campaign_id: r.campaign_id,
  integration_account_id: r.integration_account_id,
  cpl_limit: r.cpl_limit == null ? null : Number(r.cpl_limit),
  cost_limit: r.cost_limit == null ? null : Number(r.cost_limit),
  time_window: r.time_window,
  lead_types: r.lead_types,
  adset_param: r.adset_param,
  enabled: r.enabled,
  last_run_at: iso(r.last_run_at),
  last_error: r.last_error,
});

export const adsetRuleRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['adset-rules'];
  const key = () => encryptionKey(deps.dataDir);

  const loadRule = async (campaignId: string) =>
    (await deps.pool.query<AdsetRuleRow>(`${RULE_SELECT} where r.campaign_id = $1`, [campaignId])).rows[0] ??
    null;
  const checkCampaign = async (id: string) => {
    const c = await deps.pool.query('select 1 from campaigns where id = $1 and deleted_at is null', [id]);
    if (!c.rowCount) throw new NotFoundError('Campaign');
  };

  r.get(
    '/campaigns/:id/adset-rules',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      await checkCampaign(req.params.id);
      const rule = await loadRule(req.params.id);
      const accounts = await deps.pool.query<{ id: string; name: string; state: string; covers: boolean }>(
        `select id::text, name, state::text,
           (cardinality(campaign_ids) = 0 or $1::bigint = any(campaign_ids)) as covers
         from integration_accounts where provider = 'facebook_costs' order by name`,
        [req.params.id],
      );
      const types = await deps.pool.query<{ key: string; name: string }>(
        `select key, name from conversion_types where state = 'active' order by position, id`,
      );
      const stats = rule
        ? await deps.pool.query<{
            adset_id: string;
            adset_name: string;
            fb_campaign_id: string;
            effective_status: string;
            spend: string;
            spend_base: string;
            leads: number;
            currency: string | null;
            base_currency: string | null;
            window_from: string;
            window_to: string;
            synced_at: Date;
          }>(
            `select adset_id, adset_name, fb_campaign_id, effective_status, spend::text, spend_base::text, leads, currency,
               base_currency, window_from::text, window_to::text, synced_at
             from adset_stats where rule_id = $1 order by spend desc, adset_id`,
            [rule.id],
          )
        : { rows: [] };
      const rates = await loadRates(deps.pool);
      return {
        rule: rule ? ruleOut(rule) : null,
        base_currency: rates.base,
        accounts: accounts.rows,
        conversion_types: types.rows,
        adsets: stats.rows.map((s) => {
          const spendBase = Number(s.spend_base);
          return {
            ...s,
            spend: Number(s.spend),
            spend_base: spendBase,
            cpl: s.leads > 0 ? spendBase / s.leads : null,
            synced_at: iso(s.synced_at),
          };
        }),
      };
    },
  );

  r.put(
    '/campaigns/:id/adset-rules',
    { preValidation: requireAdmin, schema: { tags, params: idParam, body: ruleBody } },
    async (req) => {
      await checkCampaign(req.params.id);
      const b = req.body;
      const acc = await deps.pool.query(
        `select 1 from integration_accounts where id = $1 and provider = 'facebook_costs'`,
        [b.integration_account_id],
      );
      if (!acc.rowCount)
        throw new ValidationError('Choose a Facebook costs account', {
          fields: { integration_account_id: 'Choose a Facebook costs account' },
        });
      const types = await deps.pool.query<{ key: string }>(
        'select key from conversion_types where key = any($1::text[])',
        [b.lead_types],
      );
      const unknown = b.lead_types.filter((t) => !types.rows.some((x) => x.key === t));
      if (unknown.length)
        throw new ValidationError(`Unknown conversion types: ${unknown.join(', ')}`, {
          fields: { lead_types: `Unknown conversion types: ${unknown.join(', ')}` },
        });
      const before = await loadRule(req.params.id);
      await deps.pool.query(
        `insert into adset_rules (campaign_id, integration_account_id, cpl_limit, cost_limit, time_window, lead_types,
           adset_param, enabled)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (campaign_id) do update set integration_account_id = excluded.integration_account_id,
           cpl_limit = excluded.cpl_limit, cost_limit = excluded.cost_limit, time_window = excluded.time_window,
           lead_types = excluded.lead_types, adset_param = excluded.adset_param, enabled = excluded.enabled,
           updated_at = now()`,
        [
          req.params.id,
          b.integration_account_id,
          b.cpl_limit,
          b.cost_limit,
          b.time_window,
          b.lead_types,
          b.adset_param,
          b.enabled,
        ],
      );
      const after = (await loadRule(req.params.id))!;
      await audit(deps, req, {
        action: before ? 'update' : 'create',
        resource: 'adset_rule',
        resource_id: after.id,
        before: before ? ruleOut(before) : undefined,
        after: ruleOut(after),
      });
      return ruleOut(after);
    },
  );

  r.delete(
    '/campaigns/:id/adset-rules',
    { preValidation: requireAdmin, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const before = await loadRule(req.params.id);
      if (!before) throw new NotFoundError('Ad set rule');
      await deps.pool.query('delete from adset_rules where id = $1', [before.id]);
      await audit(deps, req, {
        action: 'delete',
        resource: 'adset_rule',
        resource_id: before.id,
        before: ruleOut(before),
      });
      return { ok: true as const };
    },
  );

  r.post(
    '/campaigns/:id/adset-rules/run',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const rule = await loadRule(req.params.id);
      if (!rule) throw new NotFoundError('Ad set rule');
      let res;
      try {
        res = await runRuleNow(deps.pool, rule.id, { key: key() });
      } catch (e) {
        throw new ValidationError(e instanceof Error ? e.message : String(e));
      }
      if (!res)
        throw new ValidationError(
          'A check of this Facebook account is already running; try again in a minute',
        );
      await audit(deps, req, { action: 'run', resource: 'adset_rule', resource_id: rule.id, after: res });
      return res;
    },
  );

  r.post(
    '/campaigns/:id/adset-rules/adsets/:adsetId/resume',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        params: z.object({
          id: idParam.shape.id,
          adsetId: z.string().regex(/^\d{1,30}$/, 'A Facebook ad set ID'),
        }),
        response: { 200: okOut },
      },
    },
    async (req) => {
      const rule = await loadRule(req.params.id);
      if (!rule) throw new NotFoundError('Ad set rule');
      try {
        await resumeAdset(deps.pool, rule.id, req.params.adsetId, req.user?.id ?? null, { key: key() });
      } catch (e) {
        throw new ValidationError(e instanceof Error ? e.message : String(e));
      }
      await audit(deps, req, {
        action: 'resume_adset',
        resource: 'adset_rule',
        resource_id: rule.id,
        after: { adset_id: req.params.adsetId },
      });
      return { ok: true as const };
    },
  );

  // ---- Action log --------------------------------------------------------------------------

  r.get(
    '/adset-rule-actions',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        querystring: z.object({
          campaign_id: z.string().regex(/^\d+$/).optional(),
          status: z.enum(['paused', 'failed', 'resumed']).optional(),
          q: z.string().trim().max(200).optional(),
          from: z.string().date().optional(),
          to: z.string().date().optional(),
          page: z.coerce.number().int().min(1).default(1),
          limit: z.coerce.number().int().min(1).max(500).default(50),
        }),
      },
    },
    async (req) => {
      const q = req.query;
      const where: string[] = [];
      const args: unknown[] = [];
      const add = (sql: string, v: unknown) => {
        args.push(v);
        where.push(sql.replace('?', `$${args.length}`));
      };
      if (q.campaign_id) add('a.campaign_id = ?', q.campaign_id);
      if (q.status) add('a.status = ?', q.status);
      if (q.q) {
        args.push(
          q.q,
          q.q.replace(/[%_\\]/g, (c) => `\\${c}`),
        );
        where.push(`(a.adset_id = $${args.length - 1} or a.adset_name ilike '%' || $${args.length} || '%')`);
      }
      if (q.from) add('a.created_at >= ?::date', q.from);
      if (q.to) add(`a.created_at < ?::date + 1`, q.to);
      const w = where.length ? `where ${where.join(' and ')}` : '';
      const total = await deps.pool.query<{ n: number }>(
        `select count(*)::int as n from adset_rule_actions a ${w}`,
        args,
      );
      const rows = await deps.pool.query(
        `select a.id::text, a.created_at, a.campaign_id::text, coalesce(c.name, '#' || a.campaign_id) as campaign_name,
           a.adset_id, a.adset_name, a.action_day::text, a.time_window, a.spend::float8 as spend,
           a.spend_base::float8 as spend_base, a.base_currency, a.leads,
           a.cpl::float8 as cpl, a.cpl_limit::float8 as cpl_limit, a.cost_limit::float8 as cost_limit, a.currency,
           a.status, a.error, a.alert_status, a.alert_error, u.login as user_login
         from adset_rule_actions a left join campaigns c on c.id = a.campaign_id left join users u on u.id = a.user_id
         ${w} order by a.created_at desc, a.id desc
         limit ${q.limit} offset ${(q.page - 1) * q.limit}`,
        args,
      );
      return {
        total: total.rows[0]!.n,
        rows: rows.rows.map((x: { created_at: Date }) => ({ ...x, created_at: iso(x.created_at) })),
      };
    },
  );

  // ---- Settings ----------------------------------------------------------------------------

  const settingsOut = async () => {
    const s = await loadRulesSettings(deps.pool);
    clearRatesCache();
    const rates = await loadRates(deps.pool);
    const m = await deps.pool.query<{ value: unknown }>(
      `select value from settings where key = 'rates.manual'`,
    );
    const fetched = await deps.pool.query<{ currency: string }>(
      'select trim(currency) as currency from exchange_rates order by 1',
    );
    const api = await ratesApi(deps.pool);
    return {
      rates_api: { key_set: !!api.key, ok_at: api.state.ok_at, error: api.key ? api.state.error : null },
      enabled: s.enabled,
      interval_min: s.interval_min,
      next_run_at: iso(s.next_run_at),
      telegram_chat_id: s.telegram_chat_id,
      telegram_token_set: !!s.telegram_bot_token,
      telegram_token_readable:
        !s.telegram_bot_token || !!telegramTarget({ ...s, telegram_chat_id: 'x' }, key()),
      base_currency: rates.base,
      manual_rates: manualRates(m.rows[0]?.value),
      fetched_currencies: fetched.rows.map((x) => x.currency),
    };
  };

  r.get('/settings/rules', { preValidation: requireAdmin, schema: { tags } }, settingsOut);

  r.put(
    '/settings/rules',
    { preValidation: requireAdmin, schema: { tags, body: settingsBody } },
    async (req) => {
      const before = await settingsOut();
      const b = req.body;
      await setSetting(deps.pool, 'rules.enabled', b.enabled);
      await setSetting(deps.pool, 'rules.interval_min', b.interval_min);
      await setSetting(deps.pool, 'telegram.chat_id', b.telegram_chat_id);
      if (b.manual_rates) {
        const base = (await loadRates(deps.pool, 0)).base;
        const rates = Object.fromEntries(
          Object.entries(b.manual_rates)
            .map(([k, v]) => [k.toUpperCase(), v] as const)
            .filter(([k]) => k !== base),
        );
        await setSetting(deps.pool, 'rates.manual', rates);
        clearRatesCache();
      }
      if (b.rates_api_key === null)
        await deps.pool.query(`delete from settings where key in ('rates.api_key', 'rates.api_state')`);
      else if (b.rates_api_key) {
        await setSetting(deps.pool, 'rates.api_key', encryptText(b.rates_api_key, key()));
        // Used at once, so a wrong key shows here; the error is part of the answer.
        await refreshDailyRates(deps.pool, { key: key(), force: true }).catch((err) =>
          req.log.warn({ err: err instanceof Error ? err.message : err }, 'currency rates not updated'),
        );
      }
      if (b.telegram_bot_token === null) await setSetting(deps.pool, 'telegram.bot_token', '');
      else if (b.telegram_bot_token)
        await setSetting(deps.pool, 'telegram.bot_token', encryptText(b.telegram_bot_token, key()));
      // A shorter interval takes effect now rather than after the old one.
      if (b.interval_min !== before.interval_min)
        await deps.pool.query(`delete from settings where key = 'rules.next_run_at'`);
      const after = await settingsOut();
      await audit(deps, req, { action: 'update', resource: 'settings', before, after });
      return after;
    },
  );

  r.post(
    '/settings/rules/test-telegram',
    { preValidation: requireAdmin, schema: { tags, response: { 200: okOut } } },
    async () => {
      const t = telegramTarget(await loadRulesSettings(deps.pool), key());
      if (!t) throw new ValidationError('Save the bot token and chat ID first');
      try {
        await sendTelegram(t, 'AFT test message: ad set rule alerts will arrive in this chat.');
      } catch (e) {
        throw new ValidationError(e instanceof Error ? e.message : String(e));
      }
      return { ok: true as const };
    },
  );
};
