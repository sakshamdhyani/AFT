import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';

/** Ad set rules api, against TEST_DATABASE_URL (wiped). Facebook and Telegram are never called. */
const url = process.env.TEST_DATABASE_URL;
const A = (p: string) => `${API_PREFIX}${p}`;

interface Session {
  cookie: string;
  csrf: string;
}
function sessionFrom(res: LightMyRequestResponse): Session {
  const cookies = res.cookies as { name: string; value: string }[];
  const sid = cookies.find((c) => c.name === 'aft_sid')!.value;
  const csrf = cookies.find((c) => c.name === 'aft_csrf')!.value;
  return { cookie: `aft_sid=${sid}; aft_csrf=${csrf}`, csrf };
}

describe.skipIf(!url)('ad set rules api (integration)', () => {
  let app: FastifyInstance;
  let deps: AppDeps;
  let admin: Session;

  const call = (
    s: Session | null,
    method: string,
    p: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.inject({
      method: method as 'GET',
      url: A(p),
      payload: payload as object,
      headers: { ...(s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {}), ...headers },
    });

  beforeAll(async () => {
    const pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    deps = {
      pool,
      db: createDb(pool),
      redis: null,
      fastHashing: true,
      dataDir: mkdtempSync(path.join(tmpdir(), 'aft-data-')),
    };
    app = await buildApp({ logger: false, deps, checks: { db: async () => true, redis: async () => true } });
    await app.ready();
    const token = (await issueSetupToken(deps))!;
    admin = sessionFrom(
      await call(null, 'POST', '/setup', {
        setup_token: token,
        login: 'boss',
        password: 'a-long-password-1',
      }),
    );
  });
  afterAll(async () => {
    await app?.close();
    await deps?.db.destroy();
  });

  it('saves a campaign rule and validates it', async () => {
    const camp = await deps.pool.query<{ id: string }>(
      `insert into campaigns (name, alias) values ('Campaign A', 'rules-a') returning id::text`,
    );
    const cid = camp.rows[0]!.id;
    const acc = await call(admin, 'POST', '/integrations/accounts', {
      provider: 'facebook_costs',
      name: 'FB main',
      values: { ad_account_id: '42', access_token: 'TOKEN' },
    });
    expect(acc.statusCode).toBe(200);
    const accId = acc.json().id as string;

    let res = await call(admin, 'GET', `/campaigns/${cid}/adset-rules`);
    expect(res.json()).toMatchObject({
      rule: null,
      adsets: [],
      accounts: [{ id: accId, name: 'FB main', covers: true }],
    });
    expect(res.json().conversion_types.map((t: { key: string }) => t.key)).toContain('lead');

    res = await call(admin, 'PUT', `/campaigns/${cid}/adset-rules`, {
      integration_account_id: accId,
      cpl_limit: null,
      cost_limit: null,
    });
    expect(res.statusCode).toBe(422);
    res = await call(admin, 'PUT', `/campaigns/${cid}/adset-rules`, {
      integration_account_id: accId,
      cpl_limit: 2.5,
      cost_limit: 3,
      lead_types: ['lead', 'nope'],
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toContain('nope');
    res = await call(admin, 'PUT', `/campaigns/${cid}/adset-rules`, {
      integration_account_id: accId,
      cpl_limit: 2.5,
      cost_limit: 3,
      time_window: 'last_3d',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      cpl_limit: 2.5,
      cost_limit: 3,
      time_window: 'last_3d',
      lead_types: ['lead', 'sale'],
      adset_param: 'sub_id_1',
      enabled: true,
    });

    res = await call(admin, 'PUT', `/campaigns/${cid}/adset-rules`, {
      integration_account_id: accId,
      cost_limit: 5,
      enabled: false,
    });
    expect(res.json()).toMatchObject({ cpl_limit: null, cost_limit: 5, enabled: false });
    const audits = await deps.pool.query(
      `select action from audit_log where resource = 'adset_rule' order by id`,
    );
    expect(audits.rows.map((a) => a.action)).toEqual(['create', 'update']);

    // The action log lists what the worker wrote.
    const rule = res.json().id as string;
    await deps.pool.query(
      `insert into adset_rule_actions (rule_id, campaign_id, adset_id, adset_name, action_day, time_window, spend, leads, status)
       values ($1, $2, '101', 'US 50%_off', current_date, 'today', 3, 0, 'paused'), ($1, $2, '102', 'DE', current_date, 'today', 1, 0, 'failed')`,
      [rule, cid],
    );
    res = await call(admin, 'GET', `/adset-rule-actions?campaign_id=${cid}`);
    expect(res.json().total).toBe(2);
    expect(res.json().rows[0]).toMatchObject({ campaign_name: 'Campaign A' });
    res = await call(admin, 'GET', `/adset-rule-actions?status=failed`);
    expect(res.json().rows.map((r: { adset_id: string }) => r.adset_id)).toEqual(['102']);
    res = await call(admin, 'GET', `/adset-rule-actions?q=50%25_`);
    expect(res.json().rows.map((r: { adset_id: string }) => r.adset_id)).toEqual(['101']);
    res = await call(admin, 'GET', `/adset-rule-actions?q=102`);
    expect(res.json().rows.map((r: { adset_id: string }) => r.adset_id)).toEqual(['102']);

    res = await call(admin, 'DELETE', `/campaigns/${cid}/adset-rules`);
    expect(res.statusCode).toBe(200);
    expect((await call(admin, 'GET', `/campaigns/${cid}/adset-rules`)).json().rule).toBeNull();
  });

  it('keeps the Telegram token secret', async () => {
    let res = await call(admin, 'GET', '/settings/rules');
    expect(res.json()).toMatchObject({
      enabled: true,
      interval_min: 20,
      telegram_chat_id: '',
      telegram_token_set: false,
    });
    expect((await call(admin, 'POST', '/settings/rules/test-telegram')).statusCode).toBe(422);

    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: true,
      interval_min: 3,
      telegram_chat_id: '-100200',
      telegram_bot_token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    });
    expect(res.statusCode).toBe(422);
    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: true,
      interval_min: 15,
      telegram_chat_id: '-100200',
      telegram_bot_token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      interval_min: 15,
      telegram_chat_id: '-100200',
      telegram_token_set: true,
      telegram_token_readable: true,
    });
    expect(JSON.stringify(res.json())).not.toContain('ABCDEFGHIJ');
    const stored = await deps.pool.query(`select value from settings where key = 'telegram.bot_token'`);
    expect(JSON.stringify(stored.rows[0].value)).not.toContain('ABCDEFGHIJ');

    // Manual exchange rates for currencies the ECB does not publish.
    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: true,
      interval_min: 15,
      telegram_chat_id: '-100200',
      manual_rates: { vnd: 0.0000393, USD: 2 },
    });
    expect(res.json()).toMatchObject({ base_currency: 'USD', manual_rates: { VND: 0.0000393 } });
    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: true,
      interval_min: 15,
      telegram_chat_id: '-100200',
      manual_rates: { VND: -1 },
    });
    expect(res.statusCode).toBe(422);

    // Empty keeps the token, null removes it.
    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: false,
      interval_min: 15,
      telegram_chat_id: '-100200',
      telegram_bot_token: '',
    });
    expect(res.json()).toMatchObject({ enabled: false, telegram_token_set: true });
    res = await call(admin, 'PUT', '/settings/rules', {
      enabled: false,
      interval_min: 15,
      telegram_chat_id: '-100200',
      telegram_bot_token: null,
    });
    expect(res.json().telegram_token_set).toBe(false);
  });
});
