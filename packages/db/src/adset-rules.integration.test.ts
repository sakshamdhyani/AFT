import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { encryptText } from '@aft/config';
import { createPool } from './client.js';
import { clearRatesCache } from './currency.js';
import { migrate, resetSchema } from './migrate.js';
import { seed } from './seed.js';
import { packValues, PROVIDERS } from './integrations/index.js';
import { resumeAdset, runAdsetRules, runRuleNow, setSetting } from './adset-rules.js';

/** Ad set rules against a real database, with Facebook and Telegram faked. */
const url = process.env.TEST_DATABASE_URL;

const jsonRes = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

interface FakeAdset {
  id: string;
  name: string;
  campaign_id: string;
  spend: number;
  status: string;
}

describe.skipIf(!url)('ad set rules (integration)', () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const ids: Record<string, string> = {};
  let adsets: FakeAdset[] = [];
  let calls: { method: string; url: string; body: string }[] = [];
  let telegram: string[] = [];
  let throttle = false;
  let tokenExpired = false;
  let failPause = false;
  let accountCurrency = 'USD';

  const fakeFetch = (async (input: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(input));
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? init.body : '';
    calls.push({ method, url: u.toString(), body });
    if (u.host === 'api.telegram.org') {
      telegram.push(JSON.parse(body).text);
      return jsonRes({ ok: true });
    }
    if (tokenExpired)
      return jsonRes({ error: { message: 'Session has expired', code: 190, error_subcode: 463 } }, 400);
    if (throttle) return jsonRes({ error: { message: 'User request limit reached', code: 17 } }, 400);
    const path = u.pathname.replace(/^\/v\d+\.\d+/, '');
    if (path === '/act_42' && method === 'GET')
      return jsonRes({ currency: accountCurrency, timezone_name: 'America/New_York' });
    if (path === '/act_42/insights')
      return jsonRes({
        data: adsets.map((a) => ({
          adset_id: a.id,
          adset_name: a.name,
          campaign_id: a.campaign_id,
          spend: String(a.spend),
        })),
      });
    if (path === '/' && u.searchParams.get('ids')) {
      const want = u.searchParams.get('ids')!.split(',');
      return jsonRes(
        Object.fromEntries(
          adsets
            .filter((a) => want.includes(a.id))
            .map((a) => [
              a.id,
              {
                id: a.id,
                name: a.name,
                campaign_id: a.campaign_id,
                effective_status: a.status,
                status: a.status,
              },
            ]),
        ),
      );
    }
    const m = /^\/(\d+)$/.exec(path);
    if (m && method === 'POST') {
      if (failPause) return jsonRes({ error: { message: 'Permissions error', code: 200 } }, 403);
      const a = adsets.find((x) => x.id === m[1])!;
      a.status = new URLSearchParams(body).get('status')!;
      return jsonRes({ success: true });
    }
    return jsonRes({ error: { message: `unexpected ${method} ${path}` } }, 404);
  }) as typeof fetch;

  const opts = () => ({ key, fetch: fakeFetch });
  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);
  let n = 0;
  /** A click on ad set `adset` (sub_id_1) of Facebook campaign `fbc`, and optionally a conversion. */
  const click = async (adset: string, fbc: string, conv?: string) => {
    const subid = `s${++n}`;
    const at = new Date(Date.now() - 60_000);
    await pool.query(
      `insert into clicks (subid, created_at, campaign_id, ip, ad_campaign_id, sub_ids) values ($1, $2, $3, '203.0.113.1', $4, $5)`,
      [subid, at, ids.c1, fbc, [adset]],
    );
    if (conv)
      await pool.query(
        `insert into conversions (subid, click_created_at, type_key, campaign_id) values ($1, $2, $3, $4)`,
        [subid, at, conv, ids.c1],
      );
  };

  beforeAll(async () => {
    pool = createPool(url!, 6);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    ids.src = await one(`insert into traffic_sources (name) values ('FB') returning id`);
    ids.c1 = await one(
      `insert into campaigns (name, alias, source_id) values ('Campaign A', 'ca', $1) returning id`,
      [ids.src],
    );
    const { credentials, settings } = packValues(
      PROVIDERS.facebook_costs,
      { ad_account_id: '42', access_token: 'TOKEN', api_version: 'v26.0' },
      key,
    );
    ids.acc = await one(
      `insert into integration_accounts (provider, name, credentials, settings) values ('facebook_costs', 'FB', $1, $2) returning id`,
      [credentials, settings],
    );
    ids.rule = await one(
      `insert into adset_rules (campaign_id, integration_account_id, cpl_limit, cost_limit) values ($1, $2, 2.5, 3) returning id`,
      [ids.c1, ids.acc],
    );
    await setSetting(pool, 'telegram.bot_token', encryptText('123:abcdefghijklmnopqrstuvwxyz', key));
    await setSetting(pool, 'telegram.chat_id', '-100200');

    // a1: $3, no leads → pause. a2: $6, 2 leads (CPL 3) → pause. a3: $2.60, 1 lead → keep.
    // a4: $8, 4 leads (CPL 2) → keep. a5: no click, but its Facebook campaign sent clicks → covered, $5, 0 leads → pause.
    // a6: another Facebook campaign, never clicked → not ours.
    await click('101', '900');
    for (const t of ['lead', 'sale']) await click('102', '900', t);
    await click('103', '900', 'lead');
    for (let i = 0; i < 4; i++) await click('104', '900', 'lead');
    await click('104', '900', 'rejected');
  });

  beforeEach(() => {
    calls = [];
    telegram = [];
    throttle = false;
    failPause = false;
    adsets = [
      { id: '101', name: 'No leads', campaign_id: '900', spend: 3, status: 'ACTIVE' },
      { id: '102', name: 'Expensive', campaign_id: '900', spend: 6, status: 'ACTIVE' },
      { id: '103', name: 'Cheap spend', campaign_id: '900', spend: 2.6, status: 'ACTIVE' },
      { id: '104', name: 'Good CPL', campaign_id: '900', spend: 8, status: 'ACTIVE' },
      { id: '105', name: 'No clicks', campaign_id: '900', spend: 5, status: 'ACTIVE' },
      { id: '106', name: 'Not ours', campaign_id: '777', spend: 50, status: 'ACTIVE' },
    ];
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('pauses only ad sets past both limits and alerts once each', async () => {
    const r = await runAdsetRules(pool, opts());
    expect(r.ran).toBe(true);
    expect(r.results[0]).toMatchObject({ adsets: 5, paused: 3, failed: 0, error: null });
    expect(adsets.filter((a) => a.status === 'PAUSED').map((a) => a.id)).toEqual(['101', '102', '105']);
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/106'))).toBe(false);
    expect(telegram).toHaveLength(3);
    expect(telegram.find((t) => t.includes('"Expensive"'))).toContain(
      'CPL 3.00 USD reached the 2.50 USD limit',
    );

    const stats = await pool.query(
      `select adset_id, leads, effective_status from adset_stats where rule_id = $1 order by adset_id`,
      [ids.rule],
    );
    expect(stats.rows.map((s) => [s.adset_id, s.leads, s.effective_status])).toEqual([
      ['101', 0, 'PAUSED'],
      ['102', 2, 'PAUSED'],
      ['103', 1, 'ACTIVE'],
      ['104', 4, 'ACTIVE'],
      ['105', 0, 'PAUSED'],
    ]);
    const log = await pool.query(`select alert_status from adset_rule_actions where status = 'paused'`);
    expect(log.rows.every((x) => x.alert_status === 'sent')).toBe(true);
  });

  it('waits for the interval, and does not repeat a pause the same day', async () => {
    let r = await runAdsetRules(pool, opts());
    expect(r.ran).toBe(false);
    // Facebook still shows the ad sets as paused: nothing to do.
    await pool.query(`delete from settings where key = 'rules.next_run_at'`);
    r = await runAdsetRules(pool, opts());
    expect(r.results[0]!.paused).toBe(0);
    expect(telegram).toHaveLength(0);
  });

  it('leaves an ad set an admin turned back on alone for the rest of the day', async () => {
    // Turned on in Ads Manager: today's pause row keeps the rule off it.
    adsets.find((a) => a.id === '101')!.status = 'ACTIVE';
    expect((await runRuleNow(pool, ids.rule!, opts()))!.paused).toBe(0);
    // Turned on from AFT: a 'resumed' row, no alert.
    await resumeAdset(pool, ids.rule!, '102', null, opts());
    expect(adsets.find((a) => a.id === '102')!.status).toBe('ACTIVE');
    expect((await runRuleNow(pool, ids.rule!, opts()))!.paused).toBe(0);
    const resumed = await pool.query(`select alert_status from adset_rule_actions where status = 'resumed'`);
    expect(resumed.rows).toEqual([{ alert_status: 'off' }]);
    expect(telegram).toHaveLength(0);
  });

  it('logs and alerts a failed pause once a day', async () => {
    await pool.query(`delete from adset_rule_actions`);
    adsets = adsets.map((a) => ({ ...a, status: 'ACTIVE' }));
    failPause = true;
    const r1 = await runRuleNow(pool, ids.rule!, opts());
    expect(r1).toMatchObject({ paused: 0, failed: 3 });
    const r2 = await runRuleNow(pool, ids.rule!, opts());
    expect(r2!.failed).toBe(3);
    const failed = await pool.query(`select error from adset_rule_actions where status = 'failed'`);
    expect(failed.rows).toHaveLength(3);
    expect(failed.rows[0].error).toContain('Permissions error');
    expect(telegram).toHaveLength(3);
    expect(telegram[0]).toContain('could not pause');
    const rule = await pool.query(`select last_error from adset_rules where id = $1`, [ids.rule]);
    expect(rule.rows[0].last_error).toContain('could not be paused');
  });

  it('alerts on every run while the Facebook token is expired', async () => {
    tokenExpired = true;
    try {
      for (let i = 1; i <= 2; i++) {
        await pool.query(`delete from settings where key = 'rules.next_run_at'`);
        const r = await runAdsetRules(pool, { key, fetch: fakeFetch });
        expect(r.results[0]).toMatchObject({ token_expired: true, paused: 0 });
        expect(telegram).toHaveLength(i);
        expect(telegram[i - 1]).toMatch(/Facebook token expired.*"FB"[\s\S]*Campaign A/);
      }
      // Between checks nothing is sent.
      await runAdsetRules(pool, { key, fetch: fakeFetch });
      expect(telegram).toHaveLength(2);
    } finally {
      tokenExpired = false;
    }
  });

  it('backs off when Facebook throttles', async () => {
    await pool.query(`delete from settings where key = 'rules.next_run_at'`);
    throttle = true;
    const before = Date.now();
    const r = await runAdsetRules(pool, opts());
    expect(r.ran).toBe(true);
    const next = await pool.query(`select value from settings where key = 'rules.next_run_at'`);
    expect(new Date(next.rows[0].value).getTime() - before).toBeGreaterThanOrEqual(20 * 60_000 - 1000);
    const rule = await pool.query(`select last_error from adset_rules where id = $1`, [ids.rule]);
    expect(rule.rows[0].last_error).toContain('rate limit');
  });

  it('converts spend from the account currency before checking base-currency limits', async () => {
    await pool.query(`delete from adset_rule_actions`);
    // 98,000 VND with no leads; COST_LIMIT is 3 USD. The ECB publishes no VND rate.
    accountCurrency = 'VND';
    adsets = [{ id: '101', name: 'No leads', campaign_id: '900', spend: 98_000, status: 'ACTIVE' }];
    clearRatesCache();
    const r1 = await runRuleNow(pool, ids.rule!, opts());
    expect(r1!.error).toContain('No exchange rate from VND to USD');
    expect(adsets[0]!.status).toBe('ACTIVE');

    // 1 VND = 0.00002 USD → 1.96 USD, under the limit.
    await setSetting(pool, 'rates.manual', { VND: 0.00002 });
    clearRatesCache();
    expect((await runRuleNow(pool, ids.rule!, opts()))!.paused).toBe(0);
    const st = await pool.query(
      `select spend, spend_base, currency, base_currency from adset_stats where rule_id = $1`,
      [ids.rule],
    );
    expect(st.rows[0]).toMatchObject({
      spend: '98000.0000',
      spend_base: '1.9600',
      currency: 'VND',
      base_currency: 'USD',
    });

    // 1 VND = 0.00004 USD → 3.92 USD: paused, alert shows both amounts.
    await setSetting(pool, 'rates.manual', { VND: 0.00004 });
    clearRatesCache();
    expect((await runRuleNow(pool, ids.rule!, opts()))!.paused).toBe(1);
    expect(telegram[0]).toContain('Spend 3.92 USD (98,000 VND) reached the 3.00 USD limit');
    const act = await pool.query(`select spend, spend_base, currency, base_currency from adset_rule_actions`);
    expect(act.rows[0]).toMatchObject({
      spend: '98000.0000',
      spend_base: '3.9200',
      currency: 'VND',
      base_currency: 'USD',
    });
    accountCurrency = 'USD';
  });

  it('turns off when the global switch is off', async () => {
    await pool.query(`delete from settings where key = 'rules.next_run_at'`);
    await setSetting(pool, 'rules.enabled', false);
    const r = await runAdsetRules(pool, opts());
    expect(r.ran).toBe(false);
    expect(calls).toHaveLength(0);
    await setSetting(pool, 'rules.enabled', true);
  });
});
