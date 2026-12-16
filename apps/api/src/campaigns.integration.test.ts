import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';

/** Campaign and flow API against TEST_DATABASE_URL (wiped). */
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

describe.skipIf(!url)('campaigns and flows (integration)', () => {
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
    ids.source = (
      await call(admin, 'POST', '/traffic-sources', {
        name: 'FB',
        parameters: {
          external_id: { name: 'fbclid', placeholder: '{{fbclid}}' },
          sub_id_1: { name: 'adset', placeholder: '{{adset.id}}' },
        },
      })
    ).json().id;
    ids.offer = (
      await call(admin, 'POST', '/offers', { name: 'Keto', url: 'https://o.example/keto' })
    ).json().id;
    ids.offer2 = (
      await call(admin, 'POST', '/offers', { name: 'Slim', url: 'https://o.example/slim' })
    ).json().id;
    ids.landing = (
      await call(admin, 'POST', '/landings', { name: 'Quiz', url: 'https://lp.example/quiz' })
    ).json().id;
  });
  afterAll(async () => {
    await app?.close();
    await deps?.db.destroy();
  });

  it('creates campaigns with generated or checked aliases', async () => {
    const c = await call(admin, 'POST', '/campaigns', {
      name: 'US Keto',
      source_id: ids.source,
      cost_model: 'cpc',
      cost_value: 0.05,
    });
    expect(c.statusCode).toBe(201);
    expect(c.json().alias).toMatch(/^[a-z2-9]{6}$/);
    expect(c.json().api_token).toMatch(/^[0-9a-f]{32}$/);
    ids.campaign = c.json().id;
    ids.alias = c.json().alias;

    const taken = await call(admin, 'POST', '/campaigns', { name: 'Dup', alias: ids.alias.toUpperCase() });
    expect(taken.statusCode).toBe(422);
    expect(taken.json().error.details).toMatchObject({ alias: 'Already in use' });
    expect((await call(admin, 'POST', '/campaigns', { name: 'R', alias: 'admin' })).statusCode).toBe(422);
    expect((await call(admin, 'POST', '/campaigns', { name: 'B', alias: 'bad alias!' })).statusCode).toBe(
      422,
    );
    expect((await call(admin, 'POST', '/campaigns', { name: 'U', uniq_method: 'param' })).statusCode).toBe(
      422,
    );
    expect((await call(admin, 'POST', '/campaigns', { name: 'W', bind_mode: 'flows' })).statusCode).toBe(422);

    expect((await call(admin, 'GET', `/campaigns/check-alias?alias=${ids.alias}`)).json()).toEqual({
      available: false,
      reason: 'Already in use',
    });
    expect(
      (await call(admin, 'GET', `/campaigns/check-alias?alias=${ids.alias}&id=${ids.campaign}`)).json()
        .available,
    ).toBe(true);
    expect((await call(admin, 'GET', '/campaigns/check-alias?alias=fresh-one')).json().available).toBe(true);

    const renamed = await call(admin, 'PATCH', `/campaigns/${ids.campaign}`, { alias: 'us-keto' });
    expect(renamed.json()).toMatchObject({ alias: 'us-keto', config_version: 2 });
  });

  it('builds campaign links from the source parameters', async () => {
    const links = (await call(admin, 'GET', `/campaigns/${ids.campaign}/links`)).json();
    expect(links).toMatchObject({
      campaign_url: 'https://trk.example.com/us-keto',
      campaign_url_with_params: 'https://trk.example.com/us-keto?fbclid={{fbclid}}&adset={{adset.id}}',
    });
    const tok = (await call(admin, 'POST', `/campaigns/${ids.campaign}/regenerate-token`)).json().api_token;
    expect(links.click_api).not.toContain(tok);
  });

  it('creates and validates flows', async () => {
    const bad = [
      { name: 'r', schema: 'redirect' },
      { name: 'r', schema: 'redirect', redirect_url: 'ftp://x' },
      { name: 'a', schema: 'action' },
      { name: 'a', schema: 'action', action: 'send_to_campaign', action_payload: ids.campaign },
      { name: 'f', filters: [{ type: 'referrer', values: ['/(a+)+/'] }] },
      { name: 'f', filters: [{ type: 'nope' }] },
      { name: 'l', landings: [{ landing_id: '999999', share: 100 }] },
    ];
    for (const b of bad)
      expect((await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, b)).statusCode).toBe(422);

    const block = await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, {
      name: 'Block bots',
      type: 'forced',
      schema: 'action',
      action: 'not_found',
      filter_mode: 'or',
      filters: [{ type: 'bot' }, { type: 'ip', values: ['10.0.0.0/8'] }],
    });
    expect(block.statusCode).toBe(201);
    ids.block = block.json().id;

    const reg = await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, {
      name: 'US mobile',
      filters: [{ type: 'country', values: ['US'] }],
      landings: [{ landing_id: ids.landing, share: 100 }],
      offers: [
        { offer_id: ids.offer, share: 70 },
        { offer_id: ids.offer2, share: 30 },
      ],
      direct_share: 20,
    });
    expect(reg.statusCode).toBe(201);
    expect(reg.json().offers).toHaveLength(2);
    ids.reg = reg.json().id;

    const def = await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, {
      name: 'Default',
      type: 'default',
      schema: 'redirect',
      redirect_url: 'https://fallback.example/?s={subid}',
    });
    expect(def.statusCode).toBe(201);
    ids.def = def.json().id;
    expect(
      (
        await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, {
          name: 'D2',
          type: 'default',
          schema: 'action',
          action: 'do_nothing',
        })
      ).statusCode,
    ).toBe(422);

    const full = (await call(admin, 'GET', `/campaigns/${ids.campaign}`)).json();
    expect(full.flows.map((f: { name: string }) => f.name)).toEqual(['Block bots', 'US mobile', 'Default']);
    expect(full.config_version).toBeGreaterThan(2);
  });

  it('edits, reorders, equalizes and bulk-edits flows', async () => {
    const p = await call(admin, 'PATCH', `/flows/${ids.reg}`, {
      weight: 40,
      offers: [{ offer_id: ids.offer, share: 100 }],
    });
    expect(p.json()).toMatchObject({ weight: '40.00' });
    expect(p.json().offers).toHaveLength(1);

    const second = (
      await call(admin, 'POST', `/campaigns/${ids.campaign}/flows`, {
        name: 'DE',
        schema: 'redirect',
        redirect_url: 'https://de.example/old/path',
      })
    ).json().id;
    await call(admin, 'PUT', `/campaigns/${ids.campaign}/flows/order`, {
      ids: [ids.block, second, ids.reg, ids.def],
    });
    const names = (await call(admin, 'GET', `/campaigns/${ids.campaign}/flows`))
      .json()
      .items.map((f: { name: string }) => f.name);
    expect(names).toEqual(['Block bots', 'DE', 'US mobile', 'Default']);

    await call(admin, 'POST', `/campaigns/${ids.campaign}/flows/equalize`);
    const weights = (await call(admin, 'GET', `/campaigns/${ids.campaign}/flows`))
      .json()
      .items.filter((f: { type: string }) => f.type === 'regular')
      .map((f: { weight: string }) => f.weight);
    expect(weights).toEqual(['50.00', '50.00']);

    const rep = await call(admin, 'POST', '/flows/bulk', {
      ids: [second, ids.reg],
      action: 'replace_url',
      find: '/old/',
      replace: '/new/',
    });
    expect(rep.json().affected).toBe(1);
    const cloned = await call(admin, 'POST', '/flows/bulk', { ids: [ids.reg], action: 'clone' });
    expect(cloned.statusCode).toBe(200);
    const items = (await call(admin, 'GET', `/campaigns/${ids.campaign}/flows`)).json().items;
    const copy = items.find((f: { name: string }) => f.name === 'US mobile (copy)');
    expect(copy.landings).toHaveLength(1);
    expect(items.find((f: { name: string }) => f.name === 'DE').redirect_url).toBe(
      'https://de.example/new/path',
    );
    await call(admin, 'DELETE', `/flows/${copy.id}`);
    expect((await call(admin, 'GET', `/campaigns/${ids.campaign}/flows`)).json().items).toHaveLength(4);
  });

  it('exports, imports and favourites flows; clones campaigns with flows', async () => {
    const exp = (await call(admin, 'GET', `/campaigns/${ids.campaign}/flows/export`)).json();
    expect(exp.flows).toHaveLength(4);
    const target = (await call(admin, 'POST', '/campaigns', { name: 'Target' })).json().id;
    const imp = await call(admin, 'POST', `/campaigns/${target}/flows/import`, { flows: exp.flows });
    expect(imp.json().ids).toHaveLength(4);
    // Imported default flows become regular ones (a campaign keeps a single default).
    expect(
      (await call(admin, 'GET', `/campaigns/${target}/flows`))
        .json()
        .items.filter((f: { type: string }) => f.type === 'default'),
    ).toHaveLength(0);

    const fav = await call(admin, 'POST', `/flows/${ids.reg}/favourite`);
    expect(fav.statusCode).toBe(201);
    const list = (await call(admin, 'GET', '/favourite-flows')).json().items;
    expect(list[0].name).toBe('US mobile');
    const ins = await call(admin, 'POST', `/campaigns/${target}/flows/from-favourite/${fav.json().id}`);
    expect(ins.statusCode).toBe(201);
    expect(ins.json().landings).toHaveLength(1);

    const clone = await call(admin, 'POST', `/campaigns/${ids.campaign}/clone`);
    expect(clone.statusCode).toBe(201);
    expect(clone.json().alias).not.toBe('us-keto');
    const cf = (await call(admin, 'GET', `/campaigns/${clone.json().id}`)).json();
    expect(cf.flows).toHaveLength(4);
    expect(cf.flows.find((f: { name: string }) => f.name === 'US mobile').offers).toHaveLength(1);
  });

  it('adds S2S postbacks, shows history, traffic log and resets stats', async () => {
    const pb = await call(admin, 'POST', `/campaigns/${ids.campaign}/postbacks`, {
      url: 'https://s2s.example/pb?c={subid}',
      statuses: ['sale', 'lead'],
    });
    expect(pb.statusCode).toBe(201);
    expect(
      (await call(admin, 'PATCH', `/campaign-postbacks/${pb.json().id}`, { method: 'POST' })).json().method,
    ).toBe('POST');
    expect((await call(admin, 'GET', `/campaigns/${ids.campaign}`)).json().postbacks).toHaveLength(1);

    const hist = (await call(admin, 'GET', `/campaigns/${ids.campaign}/history`)).json().items;
    expect(hist.map((h: { resource: string }) => h.resource)).toEqual(
      expect.arrayContaining(['campaign', 'flow']),
    );

    expect((await call(admin, 'GET', `/campaigns/${ids.campaign}/traffic-log`)).json().items).toEqual([]);
    const watch = await deps.pool.query(
      'select until > now() as on from traffic_log_watch where campaign_id = $1',
      [ids.campaign],
    );
    expect(watch.rows[0].on).toBe(true);

    await deps.pool.query(
      `insert into stats_hourly (hour, campaign_id, flow_id, clicks, bots, uniq_flow) values (date_trunc('hour', now()), $1, $2, 10, 2, 7)`,
      [ids.campaign, ids.block],
    );
    const flows = (await call(admin, 'GET', `/campaigns/${ids.campaign}/flows`)).json().items;
    expect(flows.find((f: { id: string }) => f.id === ids.block).stats).toEqual({
      clicks: 10,
      uniq: 7,
      bots: 2,
    });
    const grid = (
      await call(admin, 'POST', '/campaigns/grid', {
        columns: ['clicks', 'alias', 'source', 'flows_count'],
        filters: { source_id: ids.source },
      })
    ).json();
    const mine = grid.rows.find((r: { id: string }) => r.id === ids.campaign);
    expect(mine).toMatchObject({ alias: 'us-keto', source: 'FB', flows_count: 4 });
    expect(Number(mine.clicks)).toBe(10);
    const reset = await call(admin, 'POST', `/campaigns/${ids.campaign}/reset-stats`, {});
    expect(reset.json().rollup_rows).toBe(1);
  });

  it('keeps flows out of reach for members without campaign access', async () => {
    const m = await call(admin, 'POST', '/users', { login: 'mia', password: 'member-password-1' });
    await call(admin, 'PUT', `/users/${m.json().id}/permissions`, [
      { section: 'campaigns', level: 'read_only' },
    ]);
    const member = sessionFrom(
      await call(null, 'POST', '/auth/login', { login: 'mia', password: 'member-password-1' }),
    );
    expect((await call(member, 'GET', `/campaigns/${ids.campaign}`)).statusCode).toBe(200);
    expect((await call(member, 'PATCH', `/flows/${ids.reg}`, { name: 'x' })).statusCode).toBe(403);
    expect((await call(member, 'POST', `/campaigns/${ids.campaign}/flows`, { name: 'x' })).statusCode).toBe(
      403,
    );
    expect((await call(member, 'POST', '/campaigns', { name: 'x' })).statusCode).toBe(403);
  });
});
