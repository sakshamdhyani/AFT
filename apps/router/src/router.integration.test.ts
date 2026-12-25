import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  applyEvents,
  createPool,
  ensureClickPartitions,
  migrate,
  resetSchema,
  seed,
  type RouterEvent,
} from '@aft/db';
import { domainCheckAnswer } from '@aft/config';
import { MemoryStore } from '@aft/engine';
import { buildRouter } from './app.js';
import { signSimulate } from './simulate.js';
import type { ServerResponse } from 'node:http';
import { AftClient } from '../../../clients/node/aft-client.mjs';
import { RouterConfig } from './config.js';

/** End to end: DB config → router → events → worker ingest → clicks + rollups. */
const url = process.env.TEST_DATABASE_URL;

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1';

describe.skipIf(!url)('click router (integration)', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let cfg: RouterConfig;
  const events: RouterEvent[] = [];
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);

  const click = (p: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: p, headers: { host: 'localhost', 'user-agent': IPHONE, ...headers } });

  const drain = async () => {
    const batch = events.splice(0);
    return applyEvents(pool, batch);
  };

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    const dataDir = mkdtempSync(path.join(tmpdir(), 'aft-router-'));
    mkdirSync(path.join(dataDir, 'landers', 'l_0123456789ab', 'css'), { recursive: true });
    writeFileSync(
      path.join(dataDir, 'landers', 'l_0123456789ab', 'index.html'),
      '<html><head><title>LP</title></head><body><h1>Hi from {country}</h1><a id="go" href="{offer}">Go</a><p>{offer_name}</p></body></html>',
    );
    writeFileSync(path.join(dataDir, 'landers', 'l_0123456789ab', 'css', 'a.css'), 'h1{color:red}');

    ids.source = await one(
      `insert into traffic_sources (name, parameters) values ('FB', '{"external_id":{"name":"fbclid","placeholder":""},"sub_id_1":{"name":"placement","placeholder":""}}') returning id`,
    );
    ids.network = await one(
      `insert into affiliate_networks (name, offer_params) values ('Net', 'aff_sub={subid}') returning id`,
    );
    ids.offer = await one(
      `insert into offers (name, url, affiliate_network_id, payout) values ('Keto', 'https://offer.example.com/keto', $1, 30) returning id`,
      [ids.network],
    );
    ids.landing = await one(
      `insert into landings (name, type, folder) values ('Local', 'local', 'l_0123456789ab') returning id`,
    );
    ids.campaign = await one(
      `insert into campaigns (name, alias, source_id, cost_model, cost_value) values ('Main', 'main1', $1, 'cpc', 0.05) returning id`,
      [ids.source],
    );
    ids.index = await one(`insert into campaigns (name, alias) values ('Index', 'idx1') returning id`);
    await pool.query(
      `insert into flows (campaign_id, name, type, schema, action, action_payload) values ($1, 'Hello', 'regular', 'action', 'show_text', 'index page')`,
      [ids.index],
    );
    ids.blockFlow = await one(
      `insert into flows (campaign_id, name, type, position, schema, action, filter_mode, filters)
       values ($1, 'Block bots', 'forced', 1, 'action', 'not_found', 'or', '[{"type":"bot"},{"type":"ip","values":["203.0.113.0/24"]}]') returning id`,
      [ids.campaign],
    );
    ids.lpFlow = await one(
      `insert into flows (campaign_id, name, type, position, filters) values ($1, 'Mobile', 'regular', 2, '[{"type":"device_type","values":["mobile"]}]') returning id`,
      [ids.campaign],
    );
    await pool.query('insert into flow_landings (flow_id, landing_id, share) values ($1, $2, 100)', [
      ids.lpFlow,
      ids.landing,
    ]);
    await pool.query('insert into flow_offers (flow_id, offer_id, share) values ($1, $2, 100)', [
      ids.lpFlow,
      ids.offer,
    ]);
    ids.defFlow = await one(
      `insert into flows (campaign_id, name, type, schema, redirect_url, redirect_type) values ($1, 'Default', 'default', 'redirect', 'https://fallback.example.com/?s={subid}', 'meta') returning id`,
      [ids.campaign],
    );
    await pool.query(
      `insert into domains (name, index_campaign_id, intercept_404, https_only, allow_indexing) values ('localhost', $1, true, false, false)`,
      [ids.index],
    );

    cfg = new RouterConfig(pool);
    await cfg.refresh();
    app = await buildRouter({
      logger: false,
      checks: { db: async () => true, redis: async () => false },
      engine: {
        config: cfg,
        store: new MemoryStore(),
        sink: { write: (e) => events.push(e) },
        dataDir,
        secret: 's3cret',
        logSample: 0,
        rng: () => 0.5,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('keeps routing known campaigns while the database is down, even after a config change', async () => {
    let down = false;
    const flaky = {
      query: (...a: Parameters<pg.Pool['query']>) =>
        down
          ? Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
          : pool.query(...a),
    } as unknown as pg.Pool;
    const c = new RouterConfig(flaky);
    await c.refresh();
    expect((await c.campaignByAlias('main1'))?.name).toBe('Main');
    await pool.query('update config_epoch set epoch = epoch + 1');
    await c.refresh();
    down = true;
    expect((await c.campaignByAlias('main1'))?.name).toBe('Main');
    await expect(c.campaignByAlias('idx1')).rejects.toThrow('ECONNREFUSED');
    down = false;
    await pool.query(`update campaigns set name = 'Main 2' where id = $1`, [ids.campaign]);
    expect((await c.campaignByAlias('main1'))?.name).toBe('Main 2');
    await pool.query(`update campaigns set name = 'Main' where id = $1`, [ids.campaign]);
    await cfg.refresh();
  });

  it('routes a click whose cookie has a malformed %-escape', async () => {
    const res = await click('/main1?fbclid=F1', { cookie: '_aftv=%E0%A4%A; other=1' });
    expect(res.statusCode).toBe(200);
    events.splice(0); // the next test reads the first event
  });

  it('serves a local landing with macros, records the click and the LP click', async () => {
    const res = await click('/main1?fbclid=F1&placement=feed&utm_x=1');
    expect(res.statusCode).toBe(200);
    expect(res.headers['set-cookie']).toMatch(/^_aftv=[0-9A-Z]{16};/);
    expect(res.body).toContain('<base href="/lander/l_0123456789ab/">');
    expect(res.body).not.toContain('{offer}');
    const lpUrl = res.body.match(/href="(http:\/\/localhost\/lp\/[^"]+)"/)![1]!;

    const lp = await click(lpUrl.replace('http://localhost', ''));
    expect(lp.statusCode).toBe(302);
    const subid = (events[0] as { click: { subid: string } }).click.subid;
    expect(lp.headers.location).toBe(`https://offer.example.com/keto?aff_sub=${subid}`);

    const r = await drain();
    expect(r).toMatchObject({ clicks: 1, lpClicks: 1 });
    const row = (await pool.query('select * from clicks where subid = $1', [subid])).rows[0];
    expect(row).toMatchObject({
      external_id: 'F1',
      device_type: 'mobile',
      os: 'iOS',
      lp_viewed: true,
      cost: '0.050000',
    });
    expect(row.sub_ids[0]).toBe('feed');
    expect(row.params).toEqual({ utm_x: '1' });
    expect(row.lp_clicked_at).not.toBeNull();
    expect(String(row.offer_id)).toBe(ids.offer);

    const stats = (
      await pool.query(
        `select offer_id::text, sum(clicks)::int as clicks, sum(lp_views)::int as v, sum(lp_clicks)::int as c, sum(cost)::text as cost from stats_hourly where campaign_id = $1 group by offer_id`,
        [ids.campaign],
      )
    ).rows;
    expect(stats.find((s) => s.offer_id === ids.offer)).toMatchObject({
      clicks: 1,
      v: 1,
      c: 1,
      cost: '0.050000',
    });
    expect(stats.find((s) => s.offer_id === '0')).toMatchObject({ clicks: 0 });

    // Replaying the same events changes nothing.
    expect(
      await applyEvents(pool, [
        {
          t: 'click',
          click: { ...row, created_at: new Date(row.created_at).toISOString(), campaign_id: ids.campaign },
        },
      ]),
    ).toMatchObject({ clicks: 0, duplicates: 1 });
  });

  it('sends bots and blocked IPs to 404 through the forced flow', async () => {
    expect((await click('/main1', { 'user-agent': 'python-requests/2.31' })).statusCode).toBe(404);
    // The local reverse proxy is trusted for X-Forwarded-For.
    expect((await click('/main1', { 'x-forwarded-for': '203.0.113.7' })).statusCode).toBe(404);
    await drain();
    const rows = (
      await pool.query(
        `select host(ip) as ip, is_bot, bot_reason from clicks where flow_id = $1 order by created_at`,
        [ids.blockFlow],
      )
    ).rows;
    expect(rows).toEqual([
      { ip: '127.0.0.1', is_bot: true, bot_reason: 'ua_list' },
      { ip: '203.0.113.7', is_bot: false, bot_reason: null },
    ]);
  });

  it('falls back to the default flow and renders redirect types', async () => {
    const res = await click('/main1', {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(
      /http-equiv="refresh" content="0;url=https:\/\/fallback\.example\.com\/\?s=[0-9A-Z]{16}"/,
    );
  });

  it('handles domain index, intercept 404, robots, static lander files and unknown tokens', async () => {
    expect((await click('/')).body).toBe('index page');
    expect((await click('/no-such-alias')).body).toBe('index page');
    expect((await click('/robots.txt')).body).toContain('Disallow: /');
    const css = await click('/lander/l_0123456789ab/css/a.css');
    expect(css.headers['content-type']).toContain('text/css');
    expect((await click('/lander/l_0123456789ab/..%2F..%2Fsecret.txt')).statusCode).toBe(404);
    expect((await click('/lander/x_bad/index.html')).statusCode).toBe(404);
    expect((await click('/lp/garbage.token')).statusCode).toBe(404);
    expect((await click('/admin/')).statusCode).toBe(404);
    expect((await click('/main1', { 'sec-purpose': 'prefetch' })).statusCode).toBe(204);
  });

  it('picks up config changes through the epoch and serves disabled campaigns from the index', async () => {
    await pool.query(`update campaigns set state = 'disabled' where id = $1`, [ids.campaign]);
    await cfg.refresh();
    expect((await click('/main1')).body).toBe('index page');
    await pool.query(`update campaigns set state = 'active' where id = $1`, [ids.campaign]);
    await pool.query(
      `update flows set filters = '[{"type":"device_type","values":["tablet"]}]' where id = $1`,
      [ids.lpFlow],
    );
    await cfg.refresh();
    expect((await click('/main1')).body).toMatch(/fallback\.example\.com/);
  });

  it('writes traffic log lines for watched campaigns', async () => {
    await pool.query(
      `insert into traffic_log_watch (campaign_id, until) values ($1, now() + interval '5 minutes')`,
      [ids.campaign],
    );
    await cfg.refresh();
    events.length = 0;
    await click('/main1');
    const r = await drain();
    expect(r.logs).toBe(1);
    const log = (
      await pool.query('select lines from traffic_log where campaign_id = $1 order by id desc limit 1', [
        ids.campaign,
      ])
    ).rows[0].lines as string[];
    expect(log.join('\n')).toMatch(/Flow #\d+ "Block bots" \(forced\).*-> skipped/);
    expect(log.join('\n')).toMatch(/Flow #\d+ "Default" \(default\) -> selected/);
  });

  it('creates daily partitions and moves rows out of the default partition', async () => {
    const created = await ensureClickPartitions(pool);
    expect(created.length).toBe(9);
    const parts = (await pool.query(`select count(*)::int as n from clicks_default`)).rows[0].n;
    expect(parts).toBe(0);
    const total = (await pool.query(`select count(*)::int as n from clicks`)).rows[0].n;
    expect(total).toBeGreaterThan(3);
    expect(await ensureClickPartitions(pool)).toEqual([]);
  });

  it('answers the domain check and Caddy ask endpoints (Phase 6)', async () => {
    const chk = await click('/.well-known/aft-check/abcdefgh1234');
    expect(chk.statusCode).toBe(200);
    expect(chk.body).toBe(domainCheckAnswer('s3cret', 'abcdefgh1234'));

    await pool.query(
      `insert into domains (name, dns_ok) values ('ready.example.com', true), ('waiting.example.com', false)`,
    );
    await pool.query(
      `insert into domains (name, dns_ok, ssl_blocked_until) values ('blocked.example.com', true, now() + interval '1 hour')`,
    );
    const ask = (d: string, headers: Record<string, string> = {}) =>
      app.inject({
        method: 'GET',
        url: `/_caddy/ask?domain=${d}`,
        headers: { host: '127.0.0.1:4100', ...headers },
      });
    expect((await ask('ready.example.com')).statusCode).toBe(200);
    expect((await ask('READY.example.com')).statusCode).toBe(200);
    expect((await ask('waiting.example.com')).statusCode).toBe(403);
    expect((await ask('blocked.example.com')).statusCode).toBe(403);
    expect((await ask('random.example.org')).statusCode).toBe(403);
    // Through Caddy (a forwarded request) the endpoint does not exist.
    expect((await ask('ready.example.com', { 'x-forwarded-for': '198.51.100.7' })).statusCode).toBe(404);
  });

  it('reloads geo settings without dropping the campaign cache on status writes', async () => {
    await cfg.refresh();
    const before = cfg.epoch;
    await pool.query(
      `update domains set status = 'ok', next_check_at = now() + interval '6 hours', error = null`,
    );
    await cfg.refresh();
    expect(cfg.epoch).toBe(before);
    await pool.query(`update domains set https_only = https_only where name = 'ready.example.com'`);
    await cfg.refresh();
    expect(cfg.epoch).toBeGreaterThan(before);
    expect(cfg.geoSources).toMatchObject({ country: 'main_geo' });
  });

  it('simulates clicks without recording anything (Phase 7.5)', async () => {
    await pool.query(
      `update flows set filters = '[{"type":"device_type","values":["mobile"]}]' where id = $1`,
      [ids.lpFlow],
    );
    await cfg.refresh();
    const body = JSON.stringify({
      campaign_id: ids.campaign,
      count: 3,
      lists: {
        ips: ['198.51.100.10', '198.51.100.11', '203.0.113.9'],
        user_agents: [
          IPHONE,
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
        ],
        keywords: ['keto'],
        sub_ids: { '1': ['feed'] },
        params: ['fbclid=abc'],
      },
    });
    const sim = (b: string, sig: string, headers: Record<string, string> = {}) =>
      app.inject({
        method: 'POST',
        url: '/_aft/simulate',
        headers: { host: '127.0.0.1:4100', 'content-type': 'text/plain', 'x-aft-signature': sig, ...headers },
        payload: b,
      });
    expect((await sim(body, 'bad')).statusCode).toBe(404);
    expect((await sim(body, signSimulate('s3cret', body), { 'x-forwarded-for': '1.2.3.4' })).statusCode).toBe(
      404,
    );
    events.splice(0);
    const res = await sim(body, signSimulate('s3cret', body));
    expect(res.statusCode).toBe(200);
    const out = res.json();
    expect(out.campaign).toBe('Main');
    // Golden: phone → Mobile flow with the local landing and its offer; desktop → default flow
    // meta redirect; the blocked range → forced 404 flow.
    expect(
      out.clicks.map(
        (c: {
          flow: string;
          landing: string | null;
          offer: string | null;
          result: string;
          url: string | null;
        }) => [c.flow, c.landing, c.offer, c.result, c.url?.replace(/s=[^&]+/, 's=SUBID') ?? null],
      ),
    ).toEqual([
      ['Mobile', 'Local', null, 'Local landing page', null],
      [
        'Default',
        null,
        null,
        'HTML page (meta, JS or frame redirect)',
        'https://fallback.example.com/?s=SUBID',
      ],
      ['Block bots', null, null, '404 Not Found', null],
    ]);
    expect(out.clicks[0].query).toEqual({ keyword: 'keto', placement: 'feed', fbclid: 'abc' });
    expect(out.clicks[0].visitor).toMatchObject({
      ip: '198.51.100.10',
      device_type: 'mobile',
      is_bot: false,
    });
    expect(out.clicks[2].log.join('\n')).toMatch(/Block bots/);
    expect(events).toEqual([]);
  });

  it('answers Click API v3 for server clients and the JS script (Phase 7.8)', async () => {
    await pool.query(
      `update flows set filters = '[{"type":"device_type","values":["mobile"]}]' where id = $1`,
      [ids.lpFlow],
    );
    const token = (await pool.query('select api_token from campaigns where id = $1', [ids.campaign])).rows[0]
      .api_token as string;
    await cfg.refresh();
    events.splice(0);
    const api = (q: string, headers: Record<string, string> = {}) =>
      app.inject({ method: 'GET', url: `/click_api/v3?${q}`, headers: { host: 'localhost', ...headers } });

    expect((await api('token=deadbeefdeadbeefdeadbeef&ip=198.51.100.4')).statusCode).toBe(401);
    expect((await api(`token=${token}`)).statusCode).toBe(400);
    const phone = await api(
      `token=${token}&ip=198.51.100.4&user_agent=${encodeURIComponent(IPHONE)}&placement=feed&fbclid=f1`,
    );
    expect(phone.statusCode).toBe(200);
    const j = phone.json();
    expect(j).toMatchObject({
      campaign_id: ids.campaign,
      flow_id: ids.lpFlow,
      landing_id: ids.landing,
      is_bot: false,
      info: { device_type: 'mobile' },
      action: { type: 'html' },
    });
    expect(j.action.body).toContain('<h1>Hi from');
    expect(j.subid).toMatch(/^[0-9A-Za-z]{10,}$/);
    // Recorded like a normal click, with the parameters the server passed on.
    const clickEv = events.find((x) => x.t === 'click') as {
      click: { ip: string; sub_ids: string[]; external_id: string };
    };
    expect(clickEv.click).toMatchObject({ ip: '198.51.100.4', external_id: 'f1' });
    expect(clickEv.click.sub_ids[0]).toBe('feed');

    const desk = (
      await api(
        `token=${token}&ip=198.51.100.5&user_agent=Mozilla%2F5.0%20(Windows%20NT%2010.0)%20Chrome%2F131`,
      )
    ).json();
    expect(desk.action.type).toBe('html'); // the default flow's meta redirect
    expect((await api(`token=${token}&ip=203.0.113.7&user_agent=x`)).json().action).toEqual({ type: 'none' });

    // Per-token limit (Phase 9.1): a second router allowing 2 calls a minute.
    const limited = await buildRouter({
      logger: false,
      checks: { db: async () => true, redis: async () => false },
      engine: {
        config: cfg,
        store: new MemoryStore(),
        sink: { write: () => undefined },
        dataDir: mkdtempSync(path.join(tmpdir(), 'aft-router-rate-')),
        secret: 's3cret',
        logSample: 0,
        clickApiRate: 2,
      },
    });
    const call = () =>
      limited.inject({
        method: 'GET',
        url: `/click_api/v3?token=${token}&ip=198.51.100.9&user_agent=x`,
        headers: { host: 'localhost' },
      });
    const minute = Math.floor(Date.now() / 60_000);
    const hits = [];
    for (let i = 0; i < 3; i++) hits.push(await call());
    // The window is one clock minute; only check when the calls did not straddle its edge.
    if (Math.floor(Date.now() / 60_000) === minute) {
      expect(hits.map((x) => x.statusCode)).toEqual([200, 200, 429]);
      expect(hits[2]!.headers['retry-after']).toBeDefined();
    }
    await limited.close();

    // JS script: only for campaigns set to it; the visitor is the caller.
    expect((await api('alias=main1')).statusCode).toBe(404);
    await pool.query(
      `update campaigns set tracking_method = 'js_script', code_settings = '{"send_se_referrer":true,"title_as_keyword":true,"send_query":true}' where id = $1`,
      [ids.campaign],
    );
    await cfg.refresh();
    events.splice(0);
    const js = await api(
      `alias=main1&referrer=${encodeURIComponent('https://www.google.com/')}&title=Best%20shoes&query=${encodeURIComponent('placement=top&fbclid=f2')}`,
      { 'user-agent': IPHONE, 'x-forwarded-for': '198.51.100.20' },
    );
    expect(js.headers['access-control-allow-origin']).toBe('*');
    expect(js.json()).toMatchObject({ flow_id: ids.lpFlow, action: { type: 'html' } });
    const ev = events.find((x) => x.t === 'click') as {
      click: { referrer: string; keyword: string; sub_ids: string[] };
    };
    expect(ev.click).toMatchObject({ referrer: 'https://www.google.com/', keyword: 'Best shoes' });
    expect(ev.click.sub_ids[0]).toBe('top');

    const script = await app.inject({ method: 'GET', url: '/js/aft.js', headers: { host: 'localhost' } });
    expect(script.headers['content-type']).toMatch(/javascript/);
    expect(script.body).toContain('/click_api/v3?');
    await pool.query(`update campaigns set tracking_method = 'redirect' where id = $1`, [ids.campaign]);

    // The Node client library, wired to the router through inject.
    const viaInject = (async (url: string) => {
      const r = await app.inject({
        method: 'GET',
        url: url.replace('http://tracker.test', ''),
        headers: { host: 'localhost' },
      });
      return new Response(r.body, { status: r.statusCode, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const client = new AftClient('http://tracker.test/', token, { fetch: viaInject });
    const answer = await client.click({ ip: '198.51.100.30', user_agent: IPHONE, query: { placement: 'x' } });
    expect(answer).toMatchObject({ flow_id: ids.lpFlow, action: { type: 'html' } });
    const sent: { status?: number; headers: Record<string, string>; body?: string } = { headers: {} };
    const res = {
      set statusCode(v: number) {
        sent.status = v;
      },
      setHeader: (k: string, v: string) => (sent.headers[k] = v),
      end: (b?: string) => (sent.body = b),
    } as unknown as ServerResponse;
    expect(client.execute(answer, res)).toBe(true);
    expect(sent.headers['content-type']).toMatch(/text\/html/);
    expect(sent.body).toContain('<h1>Hi from');
    expect(
      await new AftClient('http://tracker.test', 'deadbeefdeadbeef', { fetch: viaInject }).click({
        ip: '1.2.3.4',
      }),
    ).toBeNull();
  });
});
