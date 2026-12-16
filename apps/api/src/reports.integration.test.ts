import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { newSubid, type ClickRecord } from '@aft/engine';
import {
  applyEvents,
  createDb,
  createPool,
  loadConvContext,
  migrate,
  processExports,
  processPostback,
  resetSchema,
  seed,
} from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';
import { parseIpItem } from './routes/bw-lists.js';

/** Reports, dashboard, logs, saved reports, exports, notifications and lists API (integration). */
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

const today = new Date().toISOString().slice(0, 10);
const range = { from: today, to: today, tz: 'UTC' };

describe.skipIf(!url)('reports API (integration)', () => {
  let app: FastifyInstance;
  let deps: AppDeps;
  let admin: Session;
  let member: Session;
  const ids: Record<string, string> = {};
  const subids: string[] = [];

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
    ids.source = (await call(admin, 'POST', '/traffic-sources', { name: 'Push' })).json().id;
    ids.offer = (
      await call(admin, 'POST', '/offers', {
        name: 'Keto',
        url: 'https://o.example/k',
        payout: 12,
        payout_type: 'cpa',
      })
    ).json().id;
    ids.c1 = (await call(admin, 'POST', '/campaigns', { name: 'Alpha', source_id: ids.source })).json().id;
    ids.c2 = (await call(admin, 'POST', '/campaigns', { name: 'Beta', source_id: ids.source })).json().id;

    const now = Date.now() - 60_000;
    const clicks: ClickRecord[] = Array.from({ length: 30 }, (_, i) => {
      const at = now - i * 1000;
      const subid = newSubid(at);
      subids.push(subid);
      return {
        subid,
        created_at: new Date(Math.floor(at / 1000) * 1000).toISOString(),
        campaign_id: i % 3 === 0 ? ids.c2! : ids.c1!,
        flow_id: null,
        landing_id: null,
        offer_id: ids.offer!,
        source_id: ids.source!,
        affiliate_network_id: null,
        parent_campaign_id: null,
        visitor_code: null,
        ip: `198.51.100.${i}`,
        country: i % 2 ? 'US' : 'DE',
        region: '',
        city: '',
        isp: '',
        asn: null,
        operator: '',
        connection_type: '',
        device_type: 'mobile',
        device_brand: '',
        device_model: '',
        os: i % 2 ? 'Android' : 'iOS',
        os_version: '',
        browser: 'Chrome',
        browser_version: '',
        language: 'en',
        user_agent: 'UA',
        referrer: '',
        search_engine: '',
        keyword: '',
        site: '',
        external_id: `e${i}`,
        creative_id: '',
        ad_campaign_id: '',
        sub_ids: [`z${i % 5}`],
        params: {},
        is_bot: false,
        bot_reason: null,
        is_proxy: false,
        is_unique_campaign: true,
        is_unique_flow: true,
        is_unique_global: true,
        is_empty_referrer: true,
        lp_viewed: false,
        cost: 0.05,
      };
    });
    await applyEvents(
      pool,
      clicks.map((click) => ({ t: 'click', click })),
    );
    const ctx = await loadConvContext(pool);
    for (const i of [1, 2, 3])
      await processPostback(pool, ctx, {
        params: { subid: subids[i]!, status: 'sale' },
        receivedAt: new Date().toISOString(),
        ip: null,
        method: 'GET',
        source: 'postback',
      });

    const m = await call(admin, 'POST', '/users', { login: 'mia', password: 'member-password-1' });
    await call(admin, 'PUT', `/users/${m.json().id}/permissions`, [
      { section: 'campaigns', level: 'selected', group_ids: [], resource_ids: [ids.c2] },
      { section: 'reports', level: 'read_only' },
    ]);
    await call(admin, 'PUT', `/users/${m.json().id}/hidden-metrics`, ['revenue_confirmed']);
    member = sessionFrom(
      await call(null, 'POST', '/auth/login', { login: 'mia', password: 'member-password-1' }),
    );
  });

  afterAll(async () => {
    await app?.close();
    await deps?.db.destroy();
  });

  const definition = (over: Record<string, unknown> = {}) => ({
    range,
    groupings: ['campaign'],
    metrics: ['clicks', 'conversions', 'cost'],
    ...over,
  });

  it('runs reports for admins and limits members to their campaigns', async () => {
    const dims = (await call(admin, 'GET', '/reports/dimensions')).json().items;
    expect(dims.find((d: { key: string }) => d.key === 'sub_id_1').rollup).toBe(false);

    const r = (await call(admin, 'POST', '/reports/run', { definition: definition() })).json();
    expect(r.source).toBe('rollup');
    expect(r.totals.clicks).toBe('30');
    expect(r.rows.map((x: { campaign__label: string }) => x.campaign__label).sort()).toEqual([
      'Alpha',
      'Beta',
    ]);

    const raw = (
      await call(admin, 'POST', '/reports/run', {
        definition: definition({
          groupings: ['sub_id_1'],
          filters: [{ field: 'os', op: 'equals', value: 'iOS' }],
        }),
      })
    ).json();
    expect(raw.source).toBe('raw');
    expect(Number(raw.totals.clicks)).toBe(15);

    const m = (await call(member, 'POST', '/reports/run', { definition: definition() })).json();
    expect(m.rows.map((x: { campaign: string }) => x.campaign)).toEqual([ids.c2]);
    expect(Number(m.totals.clicks)).toBe(10);
    const hidden = await call(member, 'POST', '/reports/run', {
      definition: definition({ metrics: ['roi_confirmed'] }),
    });
    expect(hidden.statusCode).toBe(422);
    const bad = await call(admin, 'POST', '/reports/run', {
      definition: definition({ groupings: ['nope'] }),
    });
    expect(bad.statusCode).toBe(422);
  });

  it('builds the dashboard', async () => {
    const d = (
      await call(admin, 'POST', '/dashboard', {
        range,
        metrics: ['clicks', 'conversions', 'profit_confirmed'],
      })
    ).json();
    expect(d.granularity).toBe('hour');
    expect(Number(d.tiles.clicks)).toBe(30);
    expect(Number(d.tiles.conversions)).toBe(3);
    expect(d.series.length).toBeGreaterThan(0);
    expect(d.widgets.campaign.rows).toHaveLength(2);
    expect(d.widgets.country.rows.map((x: { country: string }) => x.country).sort()).toEqual(['DE', 'US']);
    const only = (
      await call(admin, 'POST', '/dashboard', {
        range,
        metrics: ['clicks'],
        campaign_ids: [ids.c2],
        widgets: [],
      })
    ).json();
    expect(Number(only.tiles.clicks)).toBe(10);
  });

  it('pages the clicks and conversions logs', async () => {
    const first = (await call(admin, 'POST', '/reports/clicks-log', { range, per_page: 12 })).json();
    expect(first.items).toHaveLength(12);
    expect(first.items[0].campaign).toBeTruthy();
    const second = (
      await call(admin, 'POST', '/reports/clicks-log', { range, per_page: 12, cursor: first.next })
    ).json();
    const third = (
      await call(admin, 'POST', '/reports/clicks-log', { range, per_page: 12, cursor: second.next })
    ).json();
    expect(third.items).toHaveLength(6);
    expect(third.next).toBeNull();
    const seen = new Set(
      [...first.items, ...second.items, ...third.items].map((x: { subid: string }) => x.subid),
    );
    expect(seen.size).toBe(30);

    const one = (
      await call(admin, 'POST', '/reports/clicks-log', { range, search: subids[4]!.toLowerCase() })
    ).json();
    expect(one.items.map((x: { subid: string }) => x.subid)).toEqual([subids[4]]);
    const filtered = (
      await call(admin, 'POST', '/reports/clicks-log', {
        range,
        filters: [{ field: 'sub_id_1', op: 'equals', value: 'z1' }],
      })
    ).json();
    expect(filtered.items.every((x: { sub_ids: string[] }) => x.sub_ids[0] === 'z1')).toBe(true);
    const mine = (await call(member, 'POST', '/reports/clicks-log', { range })).json();
    expect(mine.items).toHaveLength(10);

    const conv = (await call(admin, 'POST', '/reports/conversions-log', { range })).json();
    expect(conv.items).toHaveLength(3);
    expect(conv.items[0].status_name).toBe('Sale');
    expect(Number(conv.items[0].revenue)).toBe(12);
    const mconv = (await call(member, 'POST', '/reports/conversions-log', { range })).json();
    expect(mconv.items).toHaveLength(1);
    expect(mconv.items[0].revenue).toBeUndefined();
  });

  it('saves reports per user', async () => {
    const s = await call(admin, 'POST', '/saved-reports', { name: 'By campaign', definition: definition() });
    expect(s.statusCode).toBe(201);
    const id = s.json().id;
    expect((await call(admin, 'GET', '/saved-reports')).json().items).toHaveLength(1);
    expect((await call(member, 'GET', '/saved-reports')).json().items).toHaveLength(0);
    expect((await call(member, 'PATCH', `/saved-reports/${id}`, { name: 'x' })).statusCode).toBe(404);
    expect((await call(admin, 'PATCH', `/saved-reports/${id}`, { name: 'Renamed' })).json().name).toBe(
      'Renamed',
    );
    expect((await call(admin, 'DELETE', `/saved-reports/${id}`)).statusCode).toBe(200);
  });

  it('queues exports, downloads them and notifies', async () => {
    const e = await call(member, 'POST', '/exports', {
      name: 'Mine',
      format: 'csv',
      definition: definition(),
    });
    expect(e.statusCode).toBe(202);
    const id = e.json().id;
    expect((await call(member, 'GET', `/exports/${id}/download`)).statusCode).toBe(409);
    expect(await processExports(deps.pool, deps.dataDir)).toBe(1);
    const list = (await call(member, 'GET', '/exports')).json().items;
    expect(list[0].status).toBe('done');
    const file = await call(member, 'GET', `/exports/${id}/download`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-disposition']).toContain('Mine.csv');
    expect(file.body).toContain('Beta,10');
    expect(file.body).not.toContain('Alpha');
    expect((await call(admin, 'GET', `/exports/${id}/download`)).statusCode).toBe(404);

    const notes = (await call(member, 'GET', '/notifications')).json();
    expect(notes.unread).toBe(1);
    expect(notes.items[0].title).toBe('Export ready');
    await call(member, 'POST', '/notifications/read', {});
    expect((await call(member, 'GET', '/notifications')).json().unread).toBe(0);
    expect((await call(member, 'DELETE', `/exports/${id}`)).statusCode).toBe(200);
  });

  it('manages black and white lists', async () => {
    expect(parseIpItem('10.0.0.0/8')).toBe('10.0.0.0/8');
    expect(parseIpItem('2001:db8::/32')).toBe('2001:db8::/32');
    expect(parseIpItem('10.0.0.0/33')).toBeNull();
    expect(parseIpItem('nope')).toBeNull();

    const bad = await call(admin, 'POST', '/bw-lists', { name: 'Bad', kind: 'ip', items: '1.2.3.4\nfoo' });
    expect(bad.statusCode).toBe(422);
    const l = await call(admin, 'POST', '/bw-lists', {
      name: 'Office',
      kind: 'ip',
      items: '1.2.3.4\n10.0.0.0/8\n1.2.3.4\n',
    });
    expect(l.statusCode).toBe(201);
    expect(l.json().items).toBe(2);
    const id = l.json().id;
    expect((await call(admin, 'GET', `/bw-lists/${id}`)).json().items).toEqual(['1.2.3.4', '10.0.0.0/8']);
    expect((await call(admin, 'POST', '/bw-lists', { name: 'office', kind: 'value' })).statusCode).toBe(422);
    expect((await call(member, 'GET', '/bw-lists')).json().items).toHaveLength(1);
    expect((await call(member, 'POST', '/bw-lists', { name: 'M', kind: 'value' })).statusCode).toBe(403);

    // A flow filter uses it, so it cannot be deleted.
    const flow = await call(admin, 'POST', `/campaigns/${ids.c1}/flows`, {
      name: 'Block office',
      type: 'forced',
      schema: 'action',
      action: 'do_nothing',
      filters: [{ type: 'ip', values: [], lists: [id] }],
    });
    expect(flow.statusCode).toBe(201);
    expect((await call(admin, 'DELETE', `/bw-lists/${id}`)).statusCode).toBe(409);
    await call(admin, 'DELETE', `/flows/${flow.json().id}`);
    expect((await call(admin, 'PATCH', `/bw-lists/${id}`, { items: '8.8.8.8' })).statusCode).toBe(200);
    expect((await call(admin, 'GET', `/bw-lists/${id}`)).json().items).toEqual(['8.8.8.8']);
    expect((await call(admin, 'DELETE', `/bw-lists/${id}`)).statusCode).toBe(200);
  });
});
