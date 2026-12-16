import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { newSubid } from '@aft/engine';
import { createDb, createPool, ensureConversionPartitions, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';
import { splitCsv } from './routes/conversions.js';

/** Conversion settings API against TEST_DATABASE_URL (wiped). */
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

describe.skipIf(!url)('conversion settings API (integration)', () => {
  let app: FastifyInstance;
  let deps: AppDeps;
  let admin: Session;
  const ids: Record<string, string> = {};

  const call = (s: Session | null, method: string, p: string, payload?: unknown) =>
    app.inject({
      method: method as 'GET',
      url: A(p),
      payload: payload as object,
      headers: s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {},
    });

  beforeAll(async () => {
    const pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    await ensureConversionPartitions(pool);
    deps = {
      pool,
      db: createDb(pool),
      redis: null,
      fastHashing: true,
      dataDir: mkdtempSync(path.join(tmpdir(), 'aft-data-')),
      trackerUrl: 'https://trk.example.com',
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
    ids.campaign = String(
      (await pool.query(`insert into campaigns (name, alias) values ('C', 'cc1') returning id`)).rows[0].id,
    );
  });

  afterAll(async () => {
    await app?.close();
    await deps?.pool.end();
  });

  const typeBody = {
    name: 'FTD',
    key: 'ftd',
    match_values: ['first_deposit', 'ftd'],
    in_conversions: true,
    in_revenue: true,
    revenue_bucket: 'custom',
    send_s2s: true,
    cap_capacity: 'none',
    next_types: [],
    state: 'active',
  };

  it('creates custom conversion types, rejects value clashes, and adds their metrics', async () => {
    const res = await call(admin, 'POST', '/conversion-types', typeBody);
    expect(res.statusCode).toBe(201);
    ids.ftd = res.json().id;
    const dupKey = await call(admin, 'POST', '/conversion-types', { ...typeBody, match_values: ['x'] });
    expect(dupKey.statusCode).toBe(422);
    const clash = await call(admin, 'POST', '/conversion-types', {
      ...typeBody,
      key: 'qual',
      name: 'Q',
      match_values: ['APPROVED'],
    });
    expect(clash.statusCode).toBe(422);
    expect(clash.json().error.details.fields.match_values).toMatch(/Sale/);
    const reserved = await call(admin, 'POST', '/conversion-types', {
      ...typeBody,
      key: 'cpc',
      match_values: [],
    });
    expect(reserved.statusCode).toBe(422);
    const metrics = (await call(admin, 'GET', '/reports/metrics')).json().items as { key: string }[];
    expect(metrics.map((m) => m.key)).toEqual(expect.arrayContaining(['conv_ftd', 'rev_ftd']));
  });

  it('protects built-in types and types in use', async () => {
    const list = (await call(admin, 'GET', '/conversion-types')).json().items as {
      id: string;
      key: string;
    }[];
    const sale = list.find((t) => t.key === 'sale')!;
    expect((await call(admin, 'DELETE', `/conversion-types/${sale.id}`)).statusCode).toBe(409);
    const upd = await call(admin, 'PATCH', `/conversion-types/${sale.id}`, {
      name: 'Renamed',
      match_values: ['sale', 'paid'],
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json()).toMatchObject({ name: 'Sale', match_values: ['sale', 'paid'] });
    const tmp = await call(admin, 'POST', '/conversion-types', {
      ...typeBody,
      key: 'tmp',
      name: 'Tmp',
      match_values: [],
    });
    expect((await call(admin, 'DELETE', `/conversion-types/${tmp.json().id}`)).statusCode).toBe(200);
  });

  it('shows the postback URL, edits aliases and rotates the key', async () => {
    const info = (await call(admin, 'GET', '/settings/postback')).json();
    expect(info.url).toMatch(/^https:\/\/trk\.example\.com\/[A-Za-z0-9_-]{8}\/postback\?subid=/);
    expect(info.training_params).toContain('ftd_status');
    const bad = await call(admin, 'PATCH', '/settings/postback', {
      aliases: { subid: ['cid'], status: ['cid'] },
    });
    expect(bad.statusCode).toBe(422);
    const ok = await call(admin, 'PATCH', '/settings/postback', {
      aliases: { subid: ['cid', 'aff_sub'], payout: ['sum'] },
    });
    expect(ok.json().aliases).toEqual({ subid: ['cid', 'aff_sub'], payout: ['sum'] });
    const rotated = (await call(admin, 'POST', '/settings/postback/rotate-key')).json();
    expect(rotated.key).not.toBe(info.key);
    expect(rotated.key).toMatch(/^[A-Za-z0-9_-]{8}$/);
  });

  it('validates and saves custom metrics', async () => {
    const v1 = (await call(admin, 'POST', '/custom-metrics/validate', { formula: 'cost / conv_ftd' })).json();
    expect(v1.ok).toBe(true);
    const v2 = (await call(admin, 'POST', '/custom-metrics/validate', { formula: 'cost / nope' })).json();
    expect(v2).toMatchObject({ ok: false });
    const bad = await call(admin, 'POST', '/custom-metrics', {
      name: 'x',
      formula: 'clicks +',
      format: 'number',
      decimals: 2,
    });
    expect(bad.statusCode).toBe(422);
    const m = await call(admin, 'POST', '/custom-metrics', {
      name: 'Cost per FTD',
      formula: 'cost / conv_ftd',
      format: 'money',
      decimals: 2,
    });
    expect(m.statusCode).toBe(201);
    expect(m.json().key).toBe('cm_1');
    const grid = await call(admin, 'POST', '/campaigns/grid', {
      columns: ['clicks', 'cm_1'],
      page: 1,
      per_page: 10,
    });
    expect(grid.statusCode).toBe(200);
    // a metric used by another cannot be deleted
    const m2 = await call(admin, 'POST', '/custom-metrics', {
      name: 'Double',
      formula: 'cm_1 * 2',
      format: 'money',
      decimals: 2,
    });
    expect((await call(admin, 'DELETE', `/custom-metrics/${m.json().id}`)).statusCode).toBe(409);
    expect((await call(admin, 'DELETE', `/custom-metrics/${m2.json().id}`)).statusCode).toBe(200);
  });

  it('imports conversions from CSV and lists them in the postback log', async () => {
    const at = new Date(Math.floor((Date.now() - 60_000) / 1000) * 1000);
    const subid = newSubid(at.getTime());
    await deps.pool.query(
      `insert into clicks (subid, created_at, campaign_id, ip) values ($1, $2, $3, '203.0.113.5')`,
      [subid, at, ids.campaign],
    );
    const csv = `subid,status,payout,tid,date\n${subid},sale,12.5,,\n${subid},lead,1,t2,\nBAD,sale,1,,\n`;
    const res = await call(admin, 'POST', '/maintenance/import-conversions', { csv });
    expect(res.statusCode).toBe(200);
    expect(res.json().summary).toEqual({ created: 2, unknown_subid: 1 });
    const log = (await call(admin, 'GET', '/maintenance/logs/postbacks?search=' + subid)).json();
    expect(log.total).toBe(2);
    expect(log.items[0].source).toBe('import');
    const s2s = await call(admin, 'GET', '/maintenance/logs/s2s?result=failed');
    expect(s2s.statusCode).toBe(200);
  });

  it('splits CSV lines', () => {
    expect(splitCsv('a,"b,c",d')).toEqual(['a', 'b,c', 'd']);
    expect(splitCsv('a;b;c')).toEqual(['a', 'b', 'c']);
  });
});
