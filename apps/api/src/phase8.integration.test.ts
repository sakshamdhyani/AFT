import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';

/** Phase 8: the Integrations api, against TEST_DATABASE_URL (wiped). No platform is called. */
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

describe.skipIf(!url)('phase 8 (integration)', () => {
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

  it('manages integration accounts without ever returning credentials', async () => {
    const providers = await call(admin, 'GET', '/integrations/providers');
    expect(providers.json().map((p: { key: string }) => p.key)).toEqual([
      'facebook_costs',
      'facebook_capi',
      'google_ads',
      'tiktok',
      'cloudflare',
      'namecheap',
    ]);
    expect((await call(null, 'GET', '/integrations')).statusCode).toBe(401);

    const missing = await call(admin, 'POST', '/integrations/accounts', {
      provider: 'facebook_costs',
      name: 'FB',
      values: { ad_account_id: '1' },
    });
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error.message).toMatch(/Access token/);

    const camp = await deps.pool.query<{ id: string }>(
      `insert into campaigns (name, alias) values ('Linked', 'lnk1') returning id::text`,
    );
    const created = await call(admin, 'POST', '/integrations/accounts', {
      provider: 'facebook_costs',
      name: 'FB main',
      campaign_ids: [Number(camp.rows[0]!.id)],
      values: { ad_account_id: 'act_1', access_token: 'very-secret-token', interval_min: 30 },
    });
    expect(created.statusCode).toBe(200);
    const a = created.json();
    expect(JSON.stringify(a)).not.toContain('very-secret-token');
    expect(a).toMatchObject({
      name: 'FB main',
      status: 'pending',
      secrets_set: { access_token: true },
      settings: { ad_account_id: 'act_1', interval_min: 30, api_version: 'v26.0' },
      campaigns: [{ name: 'Linked' }],
    });
    const raw = await deps.pool.query(`select credentials from integration_accounts where id = $1`, [a.id]);
    expect(raw.rows[0].credentials).not.toContain('very-secret-token');

    // An empty secret on edit keeps the saved one.
    const edited = await call(admin, 'PUT', `/integrations/accounts/${a.id}`, {
      values: { ad_account_id: 'act_2', access_token: '' },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({
      settings: { ad_account_id: 'act_2' },
      secrets_set: { access_token: true },
    });

    const byCampaign = await call(admin, 'GET', `/integrations/accounts?campaign_id=${camp.rows[0]!.id}`);
    expect(byCampaign.json()).toHaveLength(1);
    const dup = await call(admin, 'POST', `/integrations/accounts/${a.id}/duplicate`);
    expect(dup.json()).toMatchObject({ name: 'FB main (copy)', state: 'disabled' });
    const overview = await call(admin, 'GET', '/integrations');
    expect(overview.json().counts.facebook_costs.accounts).toBe(2);
    expect((await call(admin, 'GET', `/integrations/accounts/${a.id}/costs`)).json()).toEqual([]);
    expect((await call(admin, 'DELETE', `/integrations/accounts/${dup.json().id}`)).statusCode).toBe(200);

    const audit = await deps.pool.query(
      `select action, diff::text from audit_log where resource = 'integration' order by id`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['create', 'update', 'create', 'delete']);
    expect(audit.rows.map((r) => r.diff ?? '').join('')).not.toContain('very-secret-token');
  });

  it('saves the proxy with its password masked', async () => {
    expect((await call(admin, 'PUT', '/integrations/proxy', { proxy_url: 'socks://nope' })).statusCode).toBe(
      422,
    );
    await call(admin, 'PUT', '/integrations/proxy', { proxy_url: 'http://bob:pw123@10.0.0.1:8080' });
    const o = (await call(admin, 'GET', '/integrations')).json();
    expect(o.proxy_url).toBe('http://bob:••••@10.0.0.1:8080');
    // Saving the masked value back keeps the password.
    await call(admin, 'PUT', '/integrations/proxy', { proxy_url: 'http://bob:••••@10.0.0.2:8080' });
    const s = await deps.pool.query(`select value from settings where key = 'integrations.proxy_url'`);
    expect(s.rows[0].value).toBe('http://bob:pw123@10.0.0.2:8080');
  });

  it('refuses an A record without a server IP', async () => {
    const dns = await call(admin, 'POST', '/integrations/accounts', {
      provider: 'cloudflare',
      name: 'CF',
      values: { api_token: 't' },
    });
    const prev = process.env.PUBLIC_IP;
    delete process.env.PUBLIC_IP;
    const r = await call(admin, 'POST', '/integrations/dns-record', {
      account_id: Number(dns.json().id),
      names: ['track.example.com'],
    });
    if (prev !== undefined) process.env.PUBLIC_IP = prev;
    expect(r.statusCode).toBe(422);
    expect(r.json().error.message).toMatch(/PUBLIC_IP/);
  });
});
