import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { domainCheckAnswer, encryptionKey, encryptText } from '@aft/config';
import { createPool } from './client.js';
import { migrate, resetSchema } from './migrate.js';
import { seed } from './seed.js';
import {
  backoffMinutes,
  checkDueDomains,
  detectDnsProvider,
  evaluateDomain,
  SSL_FAILURE_LIMIT,
  type DomainCheckDeps,
  type DomainRow,
} from './domains.js';
import { geoUpdateDue, runGeoUpdates } from './geo-update.js';
import { GEO_DB_BY_CODE } from '@aft/geo';

const SERVER = '203.0.113.10';

/** Fake DNS/HTTP/TLS: each test sets what the "internet" answers. */
function fakeDeps(
  over: Partial<DomainCheckDeps> & { a?: Record<string, string[] | Error> } = {},
): DomainCheckDeps {
  const nx = Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  return {
    publicIps: [SERVER],
    secret: 'sec',
    resolve4: async (n) => {
      const v = over.a?.[n];
      if (v instanceof Error) throw v;
      if (!v) throw nx;
      return v;
    },
    resolve6: async () => {
      throw Object.assign(new Error('no data'), { code: 'ENODATA' });
    },
    resolveNs: async (n) => (n === 'example.com' ? ['kate.ns.cloudflare.com', 'bob.ns.cloudflare.com'] : []),
    httpGet: async () => null,
    probeCert: async () => ({ valid: true, expires: new Date(Date.now() + 80 * 86_400_000) }),
    ...over,
  };
}

const row = (over: Partial<DomainRow> = {}): DomainRow => ({
  id: '1',
  name: 'track.example.com',
  status: 'awaiting_dns',
  error: null,
  cloudflare_proxy: false,
  dns_provider: null,
  cert_expires_at: null,
  check_failures: 0,
  ssl_failures: 0,
  ssl_blocked_until: null,
  ...over,
});

describe('domain check rules', () => {
  it('backs off and detects DNS providers', () => {
    expect([0, 1, 2, 3, 9].map((f) => backoffMinutes('awaiting_dns', f))).toEqual([1, 5, 30, 360, 360]);
    expect(backoffMinutes('ok', 0)).toBe(360);
    expect(backoffMinutes('error', 4)).toBe(30);
    expect(detectDnsProvider(['dns1.registrar-servers.com'])).toBe('namecheap');
    expect(detectDnsProvider(['ns1.example.net'])).toBe('other');
    expect(detectDnsProvider([])).toBeNull();
  });

  it('waits for DNS, then issues the certificate', async () => {
    const none = await evaluateDomain(row(), fakeDeps());
    expect(none).toMatchObject({ status: 'awaiting_dns', dnsOk: false, dnsProvider: 'cloudflare' });
    expect(none.error).toMatch(/A record pointing to 203\.0\.113\.10/);

    const wrong = await evaluateDomain(row(), fakeDeps({ a: { 'track.example.com': ['198.51.100.1'] } }));
    expect(wrong.status).toBe('awaiting_dns');
    expect(wrong.error).toMatch(/points to 198\.51\.100\.1/);

    const extra = await evaluateDomain(
      row(),
      fakeDeps({ a: { 'track.example.com': [SERVER, '198.51.100.1'] } }),
    );
    expect(extra.status).toBe('error');
    expect(extra.error).toMatch(/not pointing to this server: 198\.51\.100\.1/);

    const good = await evaluateDomain(row(), fakeDeps({ a: { 'track.example.com': [SERVER] } }));
    expect(good).toMatchObject({ status: 'ok', dnsOk: true, error: null, sslFailures: 0 });
    expect(good.certExpires).toBeInstanceOf(Date);
  });

  it('counts certificate failures and holds the domain back after the limit', async () => {
    const deps = fakeDeps({
      a: { 'track.example.com': [SERVER] },
      probeCert: async () => ({ valid: false, expires: null, error: 'untrusted certificate' }),
    });
    const first = await evaluateDomain(row(), deps);
    expect(first).toMatchObject({ status: 'requesting_cert', sslFailures: 1, dnsOk: true });
    const last = await evaluateDomain(
      row({ status: 'requesting_cert', ssl_failures: SSL_FAILURE_LIMIT - 1 }),
      deps,
    );
    expect(last.status).toBe('error');
    expect(last.error).toMatch(/Request limits exceeded/);
    expect(last.sslBlockedUntil!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  });

  it('checks Cloudflare-proxied domains through the router answer', async () => {
    let asked = '';
    const deps = fakeDeps({
      a: { 'cf.example.com': ['104.16.1.1'] },
      httpGet: async (url) => {
        asked = url;
        return domainCheckAnswer('sec', url.split('/').pop()!);
      },
    });
    const ok = await evaluateDomain(row({ name: 'cf.example.com', cloudflare_proxy: true }), deps);
    expect(asked).toMatch(/^http:\/\/cf\.example\.com\/\.well-known\/aft-check\/[\w-]+$/);
    expect(ok.status).toBe('ok');
    const bad = await evaluateDomain(
      row({ name: 'cf.example.com', cloudflare_proxy: true }),
      fakeDeps({ a: { 'cf.example.com': ['104.16.1.1'] }, httpGet: async () => 'nope' }),
    );
    expect(bad.status).toBe('awaiting_dns');
    expect(bad.error).toMatch(/Cloudflare/);
  });

  it('calls repeated DNS server failures a suspension', async () => {
    const servfail = Object.assign(new Error('servfail'), { code: 'ESERVFAIL' });
    const deps = fakeDeps({
      a: { 'held.example.com': servfail },
      resolve6: async () => {
        throw servfail;
      },
    });
    expect((await evaluateDomain(row({ name: 'held.example.com' }), deps)).status).toBe('awaiting_dns');
    const again = await evaluateDomain(row({ name: 'held.example.com', check_failures: 1 }), deps);
    expect(again.status).toBe('suspended');
  });

  it('knows when a geo database is due', () => {
    const city = GEO_DB_BY_CODE.get('dbip_city_lite')!;
    const ip2l = GEO_DB_BY_CODE.get('ip2l_lite_db11')!;
    const base = {
      code: 'x',
      status: 'not_installed',
      license_key: null,
      file_path: null,
      updated_at: null,
      checked_at: null,
      update_requested_at: null,
    };
    const now = new Date('2026-12-16T00:00:00Z');
    expect(geoUpdateDue(city, base, now)).toBe(true); // recommended, installs on its own
    expect(geoUpdateDue(ip2l, base, now)).toBe(false); // needs a token
    expect(geoUpdateDue(ip2l, { ...base, license_key: 'k' }, now)).toBe(true);
    const fresh = { ...base, status: 'ok', file_path: 'f', updated_at: new Date('2026-12-01T00:00:00Z') };
    expect(geoUpdateDue(city, fresh, now)).toBe(false);
    expect(geoUpdateDue(city, { ...fresh, updated_at: new Date('2026-11-01T00:00:00Z') }, now)).toBe(true);
    expect(geoUpdateDue(city, { ...fresh, update_requested_at: now }, now)).toBe(true);
    expect(
      geoUpdateDue(city, { ...base, status: 'error', checked_at: new Date(now.getTime() - 3_600_000) }, now),
    ).toBe(false);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('domain checks and geo updates (integration)', () => {
  let pool: pg.Pool;
  const dataDir = mkdtempSync(path.join(tmpdir(), 'aft-geo-'));

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('checks due domains, logs status changes and raises a notification on errors', async () => {
    await pool.query(
      `insert into domains (name) values ('good.example.com'), ('bad.example.com'), ('later.example.com')`,
    );
    await pool.query(
      `update domains set next_check_at = now() + interval '1 day' where name = 'later.example.com'`,
    );
    const deps = fakeDeps({
      a: { 'good.example.com': [SERVER], 'bad.example.com': [SERVER, '198.51.100.9'] },
    });
    const r = await checkDueDomains(pool, deps);
    expect(r).toEqual({ checked: 2, ok: 1 });
    const rows = (
      await pool.query(
        `select name::text, status, dns_ok, host(resolved_ips[1]) as ip, dns_provider, cert_expires_at is not null as cert,
                next_check_at > now() + interval '5 hours' as later from domains order by name`,
      )
    ).rows;
    expect(rows).toEqual([
      {
        name: 'bad.example.com',
        status: 'error',
        dns_ok: false,
        ip: SERVER,
        dns_provider: 'cloudflare',
        cert: false,
        later: false,
      },
      {
        name: 'good.example.com',
        status: 'ok',
        dns_ok: true,
        ip: SERVER,
        dns_provider: 'cloudflare',
        cert: true,
        later: true,
      },
      {
        name: 'later.example.com',
        status: 'awaiting_dns',
        dns_ok: false,
        ip: null,
        dns_provider: null,
        cert: false,
        later: true,
      },
    ]);
    const log = (await pool.query(`select domain, event from ssl_log order by id`)).rows;
    expect(log).toEqual([
      expect.objectContaining({ event: expect.stringMatching(/^(ok|error)$/) }),
      expect.objectContaining({ event: expect.stringMatching(/^(ok|error)$/) }),
    ]);
    const n = (await pool.query(`select title, link from notifications`)).rows;
    expect(n).toEqual([{ title: 'Domain bad.example.com: error', link: '/domains?status=error' }]);
    // Nothing is due now.
    expect(await checkDueDomains(pool, deps)).toEqual({ checked: 0, ok: 0 });
  });

  it('keeps the old file and reports a failed geo download', async () => {
    const key = encryptionKey(dataDir, 'test-key');
    await pool.query(
      `update geo_dbs set license_key = $1, update_requested_at = now() where code = 'ip2l_lite_db11'`,
      [encryptText('TOKEN123', key)],
    );
    let asked = '';
    const fakeFetch = async (u: string) => {
      asked = u;
      return new Response('NO PERMISSION', { status: 200 });
    };
    const r = await runGeoUpdates(pool, { dataDir, key, requestedOnly: true, fetch: fakeFetch });
    expect(asked).toBe('https://www.ip2location.com/download/?token=TOKEN123&file=DB11LITEBIN');
    expect(r.updated).toEqual([]);
    expect(r.failed).toEqual([{ code: 'ip2l_lite_db11', error: 'Provider said: NO PERMISSION' }]);
    const row = (
      await pool.query(
        `select status, error, file_path, update_requested_at from geo_dbs where code = 'ip2l_lite_db11'`,
      )
    ).rows[0];
    expect(row).toEqual({
      status: 'error',
      error: 'Provider said: NO PERMISSION',
      file_path: null,
      update_requested_at: null,
    });
    const n = (await pool.query(`select title from notifications where link = '/settings/geo_dbs'`)).rows;
    expect(n).toEqual([{ title: 'Geo DB update failed: IP2Location LITE DB11' }]);
  });
});
