import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';
import { normalizeDomain, parseDomainList } from './routes/domains.js';

/** Phase 6: domains, admin access per host, geo DBs and geo profiles against TEST_DATABASE_URL (wiped). */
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

describe('domain names', () => {
  it('normalises pasted domains and rejects the rest', () => {
    expect(normalizeDomain(' HTTPS://Track.Example.COM/path?x=1 ')).toBe('track.example.com');
    expect(normalizeDomain('example.com.')).toBe('example.com');
    expect(normalizeDomain('münchen.de')).toBe('xn--mnchen-3ya.de');
    expect(normalizeDomain('example.com:8080')).toBe('example.com');
    expect(normalizeDomain('203.0.113.5')).toBeNull();
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('bad_domain.com')).toBeNull();
    expect(normalizeDomain('-x.com')).toBeNull();
    expect(parseDomainList('a.com, B.com\nb.com;c.org  nope')).toEqual({
      names: ['a.com', 'b.com', 'c.org'],
      bad: ['nope'],
    });
  });
});

describe.skipIf(!url)('domains and geo (integration)', () => {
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
    process.env.PUBLIC_IP = '203.0.113.10';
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
    delete process.env.PUBLIC_IP;
    await app?.close();
    await deps?.db.destroy();
  });

  it('adds domains in bulk, skips existing ones and validates names', async () => {
    const bad = await call(admin, 'POST', '/domains', { names: 'ok.example.com, not a domain!' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.message).toMatch(/Not a valid domain/);

    const camp = (
      await deps.pool.query(`insert into campaigns (name, alias) values ('Home', 'home1') returning id::text`)
    ).rows[0].id as string;
    const intercept = await call(admin, 'POST', '/domains', { names: 'x.example.com', intercept_404: true });
    expect(intercept.statusCode).toBe(422);
    expect(intercept.json().error.details).toMatchObject({ intercept_404: expect.any(String) });

    const res = await call(admin, 'POST', '/domains', {
      names: 'One.Example.com\ntwo.example.com, one.example.com',
      index_campaign_id: camp,
      intercept_404: true,
      cloudflare_proxy: true,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().created.map((c: { name: string }) => c.name)).toEqual([
      'one.example.com',
      'two.example.com',
    ]);
    const again = await call(admin, 'POST', '/domains', { names: 'two.example.com, three.example.com' });
    expect(again.json()).toMatchObject({
      skipped: ['two.example.com'],
      created: [{ name: 'three.example.com' }],
    });

    const list = (await call(admin, 'GET', '/domains')).json();
    expect(list.server_ips).toEqual(['203.0.113.10']);
    expect(list.items.map((d: { name: string }) => d.name)).toEqual([
      'one.example.com',
      'three.example.com',
      'two.example.com',
    ]);
    const one = list.items[0];
    expect(one).toMatchObject({
      status: 'awaiting_dns',
      https_only: true,
      admin_access: false,
      cloudflare_proxy: true,
      index_campaign: 'Home',
      intercept_404: true,
      campaigns_count: 0,
    });
    const search = (await call(admin, 'GET', '/domains?search=thr')).json();
    expect(search.items).toHaveLength(1);
    const st = (await call(admin, 'GET', '/domains?status=ok')).json();
    expect(st.items).toHaveLength(0);
    const opts = (await call(admin, 'GET', '/domains/options')).json();
    expect(opts.items).toHaveLength(3);
  });

  it('edits, re-checks, archives and revives a domain', async () => {
    const d = (await call(admin, 'GET', '/domains?search=two')).json().items[0];
    const off = await call(admin, 'PATCH', `/domains/${d.id}`, { index_campaign_id: null });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ index_campaign_id: null, intercept_404: false });
    const noIdx = await call(admin, 'PATCH', `/domains/${d.id}`, { intercept_404: true });
    expect(noIdx.statusCode).toBe(422);

    await deps.pool.query(
      `update domains set next_check_at = now() + interval '6 hours', check_failures = 3 where id = $1`,
      [d.id],
    );
    const chk = await call(admin, 'POST', '/domains/bulk', { ids: [d.id], action: 'check' });
    expect(chk.json()).toMatchObject({ ok: true, affected: 1 });
    const after = (
      await deps.pool.query(
        'select next_check_at <= now() as due, check_failures from domains where id = $1',
        [d.id],
      )
    ).rows[0];
    expect(after).toEqual({ due: true, check_failures: 0 });

    await deps.pool.query(
      `insert into ssl_log (domain_id, domain, event, message) values ($1, 'two.example.com', 'error', 'x')`,
      [d.id],
    );
    expect((await call(admin, 'GET', `/domains/${d.id}/ssl-log`)).json().items).toHaveLength(1);
    const ssl = (await call(admin, 'GET', '/maintenance/logs/ssl?search=two')).json();
    expect(ssl.total).toBe(1);

    expect((await call(admin, 'DELETE', `/domains/${d.id}`)).statusCode).toBe(200);
    expect((await call(admin, 'GET', `/domains/${d.id}`)).statusCode).toBe(404);
    const revived = await call(admin, 'POST', '/domains', { names: 'two.example.com', https_only: false });
    expect(revived.json().created).toEqual([{ id: d.id, name: 'two.example.com' }]);
    expect((await call(admin, 'GET', `/domains/${d.id}`)).json()).toMatchObject({
      https_only: false,
      status: 'awaiting_dns',
    });
  });

  it('denies the admin on domains set to Deny, never on the server IP', async () => {
    await deps.pool.query(`update domains set admin_access = true where name = 'three.example.com'`);
    const on = (host: string) => app.inject({ method: 'GET', url: A('/setup/status'), headers: { host } });
    expect((await on('one.example.com')).statusCode).toBe(404);
    expect((await on('three.example.com')).statusCode).toBe(200);
    expect((await on('203.0.113.10')).statusCode).toBe(200);
    expect((await on('localhost:4000')).statusCode).toBe(200);
    expect((await on('unknown.example.net')).statusCode).toBe(200);
  });

  it('lists geo databases, stores tokens encrypted and maps fields', async () => {
    const list = (await call(admin, 'GET', '/geo-dbs')).json();
    const city = list.items.find((d: { code: string }) => d.code === 'dbip_city_lite');
    expect(city).toMatchObject({
      status: 'not_installed',
      recommended: true,
      needs_key: false,
      used_for: [],
    });
    // The user's own files come first by default.
    const main = list.items.find((d: { code: string }) => d.code === 'main_geo');
    expect(main).toMatchObject({ source: 'folder', used_for: ['country', 'region', 'city', 'isp'] });
    expect(list.fields.map((f: { key: string }) => f.key)).toContain('connection_type');

    expect((await call(admin, 'PATCH', '/geo-dbs/dbip_city_lite', { license_key: 'x' })).statusCode).toBe(
      422,
    );
    expect((await call(admin, 'POST', '/geo-dbs/ip2l_lite_db11/update')).statusCode).toBe(422);
    const key = await call(admin, 'PATCH', '/geo-dbs/ip2l_lite_db11', { license_key: 'SECRET-TOKEN' });
    expect(key.statusCode).toBe(200);
    const stored = (
      await deps.pool.query(
        `select license_key, status, update_requested_at is not null as queued from geo_dbs where code = 'ip2l_lite_db11'`,
      )
    ).rows[0];
    expect(stored.license_key).toMatch(/^v1\./);
    expect(stored.license_key).not.toContain('SECRET');
    expect(stored).toMatchObject({ status: 'not_installed', queued: true });
    const audit = (await deps.pool.query(`select diff::text from audit_log where resource = 'geo_db'`)).rows;
    expect(audit.map((a) => a.diff).join()).not.toContain('SECRET');

    const badMap = await call(admin, 'PUT', '/geo-dbs/settings', {
      field_sources: { country: 'dbip_asn_lite' },
    });
    expect(badMap.statusCode).toBe(422);
    const map = await call(admin, 'PUT', '/geo-dbs/settings', {
      field_sources: { country: 'ip2l_lite_db11', proxy: null },
    });
    expect(map.json().field_sources).toMatchObject({
      country: 'ip2l_lite_db11',
      proxy: null,
      city: 'main_geo',
    });

    expect((await call(admin, 'GET', '/geo-lookup?ip=nope')).statusCode).toBe(422);
    const look = (await call(admin, 'GET', '/geo-lookup?ip=8.8.8.8')).json();
    expect(look).toMatchObject({ ip: '8.8.8.8', databases: [], result: { country: '' } });
  });

  it('refuses an upload that is not a database', async () => {
    const boundary = '----aftGeo';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.mmdb.gz"\r\nContent-Type: application/gzip\r\n\r\n`,
      ),
      gzipSync(Buffer.from('this is not an mmdb file at all')),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: A('/geo-dbs/custom_mmdb/upload'),
      payload: body,
      headers: {
        cookie: admin.cookie,
        'x-csrf-token': admin.csrf,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toMatch(/not a valid MMDB/);
    const row = (await deps.pool.query(`select status, file_path from geo_dbs where code = 'custom_mmdb'`))
      .rows[0];
    expect(row).toEqual({ status: 'not_installed', file_path: null });
  });

  it('manages geo profiles and keeps ones in use', async () => {
    const list = (await call(admin, 'GET', '/geo-profiles')).json().items;
    expect(list.length).toBe(12);
    expect(list[0].is_preset).toBe(true);
    const dup = await call(admin, 'POST', '/geo-profiles', { name: list[0].name, countries: ['US'] });
    expect(dup.statusCode).toBe(422);
    const made = await call(admin, 'POST', '/geo-profiles', {
      name: 'Nordics',
      countries: ['se', 'NO', 'DK', 'FI', 'se'],
    });
    expect(made.statusCode).toBe(201);
    expect(made.json().countries).toEqual(['DK', 'FI', 'NO', 'SE']);
    const id = made.json().id as string;

    const camp = (
      await deps.pool.query(`insert into campaigns (name, alias) values ('Geo', 'geo1') returning id::text`)
    ).rows[0].id as string;
    await deps.pool.query(
      `insert into flows (campaign_id, name, filters) values ($1, 'Nordic flow', $2::jsonb)`,
      [camp, JSON.stringify([{ type: 'country', values: [], geo_profile_ids: [id] }])],
    );
    const del = await call(admin, 'DELETE', `/geo-profiles/${id}`);
    expect(del.statusCode).toBe(409);
    expect(del.json().error.message).toMatch(/Geo › Nordic flow/);
    const upd = await call(admin, 'PATCH', `/geo-profiles/${id}`, { name: 'Nordics', countries: ['IS'] });
    expect(upd.json().countries).toEqual(['IS']);
    await deps.pool.query(`delete from flows where campaign_id = $1`, [camp]);
    expect((await call(admin, 'DELETE', `/geo-profiles/${id}`)).statusCode).toBe(200);
  });
});
