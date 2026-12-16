import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';
import { buildZip } from './testing/zip-builder.js';

/** Catalogue CRUD, grid, groups, archive and uploads against TEST_DATABASE_URL (wiped). */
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

function multipart(buf: Buffer, filename = 'lander.zip') {
  const boundary = '----aftTestBoundary';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`,
    ),
    buf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, type: `multipart/form-data; boundary=${boundary}` };
}

describe.skipIf(!url)('catalogue entities (integration)', () => {
  let app: FastifyInstance;
  let deps: AppDeps;
  let admin: Session;
  let member: Session;
  const ids: Record<string, string> = {};

  const call = (s: Session | null, method: string, p: string, payload?: unknown) =>
    app.inject({
      method: method as 'GET',
      url: A(p),
      payload: payload as object,
      headers: s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {},
    });

  const grid = (s: Session, entity: string, body: object) => call(s, 'POST', `/${entity}/grid`, body);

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

  it('serves templates and the metric catalogue', async () => {
    const ts = (await call(admin, 'GET', '/templates/traffic-sources')).json();
    expect(ts.items.map((t: { key: string }) => t.key)).toContain('facebook');
    expect(ts.sub_id_count).toBe(30);
    const nets = (await call(admin, 'GET', '/templates/affiliate-networks')).json();
    expect(nets.items.length).toBeGreaterThan(3);
    const metrics = (await call(admin, 'GET', '/reports/metrics')).json().items as { key: string }[];
    expect(metrics.map((m) => m.key)).toEqual(
      expect.arrayContaining(['clicks', 'roi_confirmed', 'epc_confirmed']),
    );
  });

  it('creates and validates traffic sources and networks', async () => {
    const bad = await call(admin, 'POST', '/traffic-sources', { name: '' });
    expect(bad.statusCode).toBe(422);
    const badParam = await call(admin, 'POST', '/traffic-sources', {
      name: 'x',
      parameters: { nope: { name: 'a', placeholder: '' } },
    });
    expect(badParam.statusCode).toBe(422);
    const src = await call(admin, 'POST', '/traffic-sources', {
      name: 'Facebook',
      template: 'facebook',
      parameters: { sub_id_1: { name: 'adset_id', placeholder: '{{adset.id}}' } },
      s2s_postback_url: 'https://graph.example/pb?click={external_id}',
    });
    expect(src.statusCode).toBe(201);
    expect(src.json()).toMatchObject({ name: 'Facebook', traffic_loss: '0.00', s2s_method: 'GET' });
    ids.source = src.json().id;

    const net = await call(admin, 'POST', '/affiliate-networks', {
      name: 'Everflow',
      offer_params: 'sub1={subid}',
    });
    expect(net.statusCode).toBe(201);
    ids.network = net.json().id;
    const pb = (await call(admin, 'GET', `/affiliate-networks/${ids.network}/postback-url`)).json();
    expect(pb.url).toMatch(/^http:\/\/localhost(:\d+)?\/[\w-]+\/postback\?subid=\{subid\}/);
  });

  it('manages groups with counts', async () => {
    const g = await call(admin, 'POST', '/groups', { kind: 'offer', name: 'Nutra' });
    expect(g.statusCode).toBe(201);
    ids.offerGroup = g.json().id;
    expect((await call(admin, 'POST', '/groups', { kind: 'offer', name: 'Nutra' })).statusCode).toBe(409);
    ids.landingGroup = (await call(admin, 'POST', '/groups', { kind: 'landing', name: 'Quiz' })).json().id;
    ids.spareGroup = (await call(admin, 'POST', '/groups', { kind: 'offer', name: 'Dating' })).json().id;
    const renamed = await call(admin, 'PATCH', `/groups/${ids.spareGroup}`, { name: 'Dating EU' });
    expect(renamed.json().name).toBe('Dating EU');
  });

  it('creates offers with references and checks them', async () => {
    const wrongGroup = await call(admin, 'POST', '/offers', {
      name: 'X',
      url: 'https://x.example',
      group_id: ids.landingGroup,
    });
    expect(wrongGroup.statusCode).toBe(422);
    const noUrl = await call(admin, 'POST', '/offers', { name: 'X', type: 'redirect' });
    expect(noUrl.statusCode).toBe(422);
    const capNoLimit = await call(admin, 'POST', '/offers', {
      name: 'X',
      url: 'https://x.example',
      cap_enabled: true,
    });
    expect(capNoLimit.statusCode).toBe(422);

    const o = await call(admin, 'POST', '/offers', {
      name: 'Keto IN',
      url: 'https://offer.example/?sub={subid}',
      group_id: ids.offerGroup,
      affiliate_network_id: ids.network,
      countries: ['in', 'IN', 'us'],
      payout: 12.5,
      currency: 'usd',
      values: { promo: 'SALE10' },
    });
    expect(o.statusCode).toBe(201);
    expect(o.json()).toMatchObject({
      countries: ['IN', 'US'],
      payout: '12.500000',
      currency: 'USD',
      values: { promo: 'SALE10' },
    });
    ids.offer = o.json().id;
    ids.offer2 = (
      await call(admin, 'POST', '/offers', { name: 'Dating US', url: 'https://d.example' })
    ).json().id;

    const patched = await call(admin, 'PATCH', `/offers/${ids.offer}`, {
      cap_enabled: true,
      cap_daily: 100,
      cap_alt_offer_id: ids.offer2,
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ cap_daily: 100, cap_alt_offer_id: ids.offer2 });
    const self = await call(admin, 'PATCH', `/offers/${ids.offer}`, { cap_alt_offer_id: ids.offer });
    expect(self.statusCode).toBe(422);

    const opts = (await call(admin, 'GET', '/offers/options?search=keto')).json();
    expect(opts.items).toEqual([{ id: ids.offer, name: 'Keto IN', state: 'active' }]);
    const counts = (await call(admin, 'GET', '/groups?kind=offer')).json().items;
    expect(counts.find((g: { id: string }) => g.id === ids.offerGroup).count).toBe(1);
  });

  it('builds grids with stats, totals, filters, sorting and profitability', async () => {
    // Two hours of rollups for offer 1, one for offer 2.
    await deps.pool.query(
      `insert into stats_hourly (hour, campaign_id, offer_id, source_id, affiliate_network_id, clicks, uniq_campaign, cost, conv, revenue)
       values (now() - interval '1 hour', 1, $1, $3, $4, 100, 80, 20, '{"sale":4}', '{"sale":"60"}'),
              (now() - interval '2 hour', 1, $1, $3, $4, 50, 40, 10, '{"sale":1}', '{"sale":"15"}'),
              (now() - interval '1 hour', 1, $2, $3, 0, 10, 10, 5, '{}', '{}')`,
      [ids.offer, ids.offer2, ids.source, ids.network],
    );
    const today = new Date().toISOString().slice(0, 10);
    const res = await grid(admin, 'offers', {
      range: { from: '2000-01-01', to: '2100-01-01', tz: 'UTC' },
      columns: [
        'id',
        'name',
        'group',
        'affiliate_network',
        'clicks',
        'conversions',
        'revenue_all',
        'cost',
        'profit_confirmed',
        'roi_confirmed',
        'epc_all',
        'profitability',
      ],
      sort: [{ column: 'clicks', dir: 'desc' }],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(body.rows[0]).toMatchObject({
      id: ids.offer,
      group: 'Nutra',
      affiliate_network: 'Everflow',
      profitability: 1,
    });
    expect(Number(body.rows[0].clicks)).toBe(150);
    expect(Number(body.rows[0].profit_confirmed)).toBe(45);
    expect(Number(body.rows[0].roi_confirmed)).toBeCloseTo(150);
    expect(Number(body.rows[1].profit_confirmed)).toBe(-5);
    expect(body.rows[1].profitability).toBe(-1);
    expect(Number(body.totals.clicks)).toBe(160);
    expect(Number(body.totals.cost)).toBe(35);
    expect(Number(body.totals.epc_all)).toBeCloseTo(75 / 160);

    const filtered = (
      await grid(admin, 'offers', {
        columns: ['clicks'],
        filters: { group_id: ids.offerGroup, country: 'in' },
      })
    ).json();
    expect(filtered.rows.map((r: { id: string }) => r.id)).toEqual([ids.offer]);
    const noStats = (
      await grid(admin, 'offers', { columns: ['name'], range: { from: today, to: today } })
    ).json();
    expect(noStats, JSON.stringify(noStats)).toMatchObject({ total: 2 });
    expect((await grid(admin, 'offers', { columns: ['nope'] })).statusCode).toBe(422);
    expect((await grid(admin, 'offers', { columns: [], filters: { bogus: 1 } })).statusCode).toBe(422);
    expect(
      (await grid(admin, 'offers', { columns: ['name'], sort: [{ column: 'clicks', dir: 'asc' }] }))
        .statusCode,
    ).toBe(422);
    const page2 = (await grid(admin, 'offers', { columns: [], per_page: 1, page: 3 })).json();
    expect(page2).toMatchObject({ rows: [], total: 2 });

    const sources = (await grid(admin, 'traffic-sources', { columns: ['clicks', 's2s_postback'] })).json();
    expect(sources.rows[0]).toMatchObject({ s2s_postback: true });
    expect(Number(sources.rows[0].clicks)).toBe(160);
    const nets = (
      await grid(admin, 'affiliate-networks', { columns: ['offers_count', 'revenue_all'] })
    ).json();
    expect(nets.rows[0]).toMatchObject({ offers_count: 1 });
  });

  it('enforces member scope and hidden metrics', async () => {
    const m = await call(admin, 'POST', '/users', { login: 'mia', password: 'member-password-1' });
    const mid = m.json().id;
    await call(admin, 'PUT', `/users/${mid}/permissions`, [
      { section: 'offers', level: 'selected', group_ids: [ids.offerGroup], resource_ids: [] },
      { section: 'landings', level: 'read_only' },
    ]);
    await call(admin, 'PUT', `/users/${mid}/hidden-metrics`, ['revenue_confirmed']);
    member = sessionFrom(
      await call(null, 'POST', '/auth/login', { login: 'mia', password: 'member-password-1' }),
    );

    const rows = (await grid(member, 'offers', { columns: ['clicks'] })).json().rows;
    expect(rows.map((r: { id: string }) => r.id)).toEqual([ids.offer]);
    expect((await grid(member, 'offers', { columns: ['profit_confirmed'] })).statusCode).toBe(403);
    const metrics = (await call(member, 'GET', '/reports/metrics'))
      .json()
      .items.map((x: { key: string }) => x.key);
    expect(metrics).not.toContain('roi_confirmed');
    expect((await call(member, 'GET', `/offers/${ids.offer2}`)).statusCode).toBe(404);
    expect(
      (await call(member, 'POST', '/offers', { name: 'Mine', url: 'https://m.example' })).statusCode,
    ).toBe(403);
    expect((await call(member, 'PATCH', `/offers/${ids.offer}`, { name: 'Renamed' })).statusCode).toBe(200);
    expect((await grid(member, 'traffic-sources', { columns: [] })).statusCode).toBe(403);
    expect(
      (await call(member, 'GET', '/groups?kind=offer')).json().items.map((g: { id: string }) => g.id),
    ).toEqual([ids.offerGroup]);
    expect((await call(member, 'POST', '/groups', { kind: 'landing', name: 'Nope' })).statusCode).toBe(403);
    expect((await call(member, 'GET', '/maintenance/archive?section=offers')).statusCode).toBe(403);
  });

  it('uploads a local landing ZIP and lists its files', async () => {
    const l = await call(admin, 'POST', '/landings', {
      name: 'Quiz LP',
      type: 'local',
      group_id: ids.landingGroup,
    });
    expect(l.statusCode).toBe(201);
    expect(l.json().folder).toMatch(/^l_[0-9a-f]{12}$/);
    ids.landing = l.json().id;
    const zip = buildZip([
      { name: 'index.html', data: '<a href="{offer}">go</a>' },
      { name: 'img/logo.png', data: 'png' },
      { name: 'mail.php', data: '<?php' },
    ]);
    const mp = multipart(zip);
    const up = await app.inject({
      method: 'POST',
      url: A(`/landings/${ids.landing}/upload`),
      payload: mp.body,
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf, 'content-type': mp.type },
    });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ files: 2, skipped: ['mail.php'] });
    expect(existsSync(path.join(deps.dataDir, 'landers', l.json().folder, 'index.html'))).toBe(true);
    const files = (await call(admin, 'GET', `/landings/${ids.landing}/files`)).json().items;
    expect(files.map((f: { path: string }) => f.path)).toEqual(['img/logo.png', 'index.html']);
    const slip = multipart(
      buildZip([
        { name: 'index.html', data: 'x' },
        { name: '../../escape.html', data: 'x' },
      ]),
    );
    const bad = await app.inject({
      method: 'POST',
      url: A(`/landings/${ids.landing}/upload`),
      payload: slip.body,
      headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf, 'content-type': slip.type },
    });
    expect(bad.statusCode).toBe(422);
    expect((await call(admin, 'GET', `/landings/${ids.landing}/preview-url`)).json().url).toMatch(
      /\/lander\/l_[0-9a-f]{12}\/$/,
    );
    expect((await call(admin, 'GET', `/landings/${ids.landing}/snippets`)).json().html).toContain('{offer}');

    const clone = await call(admin, 'POST', `/landings/${ids.landing}/clone`);
    expect(clone.statusCode).toBe(201);
    expect(clone.json().name).toBe('Quiz LP (copy)');
    expect(clone.json().folder).not.toBe(l.json().folder);
    expect(existsSync(path.join(deps.dataDir, 'landers', clone.json().folder, 'index.html'))).toBe(true);
    ids.landingClone = clone.json().id;
    // Read-only members can see but not change.
    expect((await call(member, 'GET', `/landings/${ids.landing}`)).statusCode).toBe(200);
    expect((await call(member, 'DELETE', `/landings/${ids.landing}`)).statusCode).toBe(403);
  });

  it('runs bulk actions, archives, restores and purges', async () => {
    const dis = await call(admin, 'POST', '/offers/bulk', {
      ids: [ids.offer, ids.offer2],
      action: 'disable',
    });
    expect(dis.json()).toMatchObject({ affected: 2 });
    const mv = await call(admin, 'POST', '/offers/bulk', {
      ids: [ids.offer2],
      action: 'move_group',
      group_id: ids.spareGroup,
    });
    expect(mv.statusCode).toBe(200);
    expect((await call(admin, 'GET', `/offers/${ids.offer2}`)).json()).toMatchObject({
      state: 'disabled',
      group_id: ids.spareGroup,
    });
    expect(
      (
        await call(admin, 'POST', '/traffic-sources/bulk', {
          ids: [ids.source],
          action: 'move_group',
          group_id: ids.spareGroup,
        })
      ).statusCode,
    ).toBe(422);

    // Deleting a group keeps its offers.
    expect((await call(admin, 'DELETE', `/groups/${ids.spareGroup}`)).statusCode).toBe(200);
    expect((await call(admin, 'GET', `/offers/${ids.offer2}`)).json().group_id).toBeNull();

    expect((await call(admin, 'DELETE', `/offers/${ids.offer2}`)).statusCode).toBe(200);
    expect((await call(admin, 'GET', `/offers/${ids.offer2}`)).statusCode).toBe(404);
    const arch = (await call(admin, 'GET', '/maintenance/archive?section=offers')).json();
    expect(arch.items.map((x: { id: string }) => x.id)).toEqual([ids.offer2]);
    expect(arch.counts.offers).toBe(1);
    expect((await call(admin, 'POST', `/maintenance/archive/offers/${ids.offer2}/restore`)).statusCode).toBe(
      200,
    );
    expect((await call(admin, 'GET', `/offers/${ids.offer2}`)).statusCode).toBe(200);

    await call(admin, 'POST', '/landings/bulk', { ids: [ids.landingClone], action: 'delete' });
    const folder = (await deps.pool.query('select folder from landings where id = $1', [ids.landingClone]))
      .rows[0].folder;
    const purge = await call(admin, 'POST', '/maintenance/archive/purge', { section: 'landings' });
    expect(purge.json()).toMatchObject({ affected: 1 });
    expect(existsSync(path.join(deps.dataDir, 'landers', folder))).toBe(false);

    const audit = await deps.pool.query(
      `select action from audit_log where resource in ('offer','landing') order by id`,
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['create', 'update', 'bulk_disable', 'delete', 'clone', 'upload']),
    );
  });

  it('saves grid views per user', async () => {
    expect((await call(admin, 'GET', '/grid-views/offers')).json()).toEqual({ state: null });
    await call(admin, 'PUT', '/grid-views/offers', { state: { columns: ['name', 'clicks'], per_page: 100 } });
    expect((await call(admin, 'GET', '/grid-views/offers')).json().state).toEqual({
      columns: ['name', 'clicks'],
      per_page: 100,
    });
    expect((await call(member, 'GET', '/grid-views/offers')).json()).toEqual({ state: null });
  });
});
