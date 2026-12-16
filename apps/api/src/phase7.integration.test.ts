import { checkLatestRelease, compareVersions } from '@aft/db';
import { signSimulate } from './routes/maintenance.js';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, JobTracker, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';

/** Phase 7: settings, bot lists, maintenance tools, against TEST_DATABASE_URL (wiped). */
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

describe.skipIf(!url)('phase 7 (integration)', () => {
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

  it('reads and writes general settings with validation and audit', async () => {
    const get = await call(admin, 'GET', '/settings/general');
    expect(get.statusCode).toBe(200);
    expect(get.json().values).toMatchObject({
      'main.lander_path': '/lander',
      'system.report_display': 'tree',
    });
    expect(get.json().param_fields).toContain('sub_id_30');

    const epoch = async () =>
      (await deps.pool.query('select epoch from config_epoch')).rows[0].epoch as string;
    const e0 = await epoch();
    const ok = await call(admin, 'PATCH', '/settings/general', {
      'main.lander_path': '/lp',
      'main.s2s_timeout_s': 20,
      'system.report_display': 'table',
      'bots.spam_referrers': true,
      'main.param_aliases': { sub_id_1: ['clickid', 'gclid'], keyword: [] },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().changed.sort()).toEqual(
      [
        'bots.spam_referrers',
        'main.lander_path',
        'main.param_aliases',
        'main.s2s_timeout_s',
        'system.report_display',
      ].sort(),
    );
    expect(ok.json().values['main.param_aliases']).toEqual({ sub_id_1: ['clickid', 'gclid'] });
    expect(BigInt(await epoch())).toBeGreaterThan(BigInt(e0));
    const audit = await deps.pool.query(
      `select diff->'before' as before, diff->'after' as after from audit_log where resource = 'settings' order by id desc limit 1`,
    );
    expect(audit.rows[0].after).toMatchObject({ 'main.lander_path': '/lp' });
    expect(audit.rows[0].before).toMatchObject({ 'main.lander_path': '/lander' });

    for (const [body, field] of [
      [{ 'main.lander_path': '/admin' }, 'main.lander_path'],
      [{ 'main.lander_path': 'no-slash' }, 'main.lander_path'],
      [{ 'main.s2s_timeout_s': 0 }, 'main.s2s_timeout_s'],
      [{ 'main.currency': 'XYZ' }, 'main.currency'],
      [{ 'main.param_aliases': { sub_id_1: ['x'], sub_id_2: ['X'] } }, 'main.param_aliases'],
    ] as const) {
      const bad = await call(admin, 'PATCH', '/settings/general', body);
      expect(bad.statusCode, JSON.stringify(body)).toBe(422);
      expect(JSON.stringify(bad.json().error)).toContain(field.split('.').pop()!);
    }
    expect((await call(admin, 'PATCH', '/settings/general', { 'nope.key': true })).statusCode).toBe(422);

    // Turning off admin-by-IP while signed in through an IP would lock the admin out.
    const lock = await call(
      admin,
      'PATCH',
      '/settings/general',
      { 'main.admin_by_ip': false },
      { host: '203.0.113.9' },
    );
    expect(lock.statusCode).toBe(422);
    const viaDomain = await call(
      admin,
      'PATCH',
      '/settings/general',
      { 'main.admin_by_ip': false },
      { host: 'admin.example.com' },
    );
    expect(viaDomain.statusCode).toBe(200);
    // Public IP host is now refused; loopback still works.
    await new Promise((r) => setTimeout(r, 5100)); // guard cache
    expect((await call(admin, 'GET', '/settings/ui', undefined, { host: '203.0.113.9' })).statusCode).toBe(
      404,
    );
    const ui = await call(admin, 'GET', '/settings/ui', undefined, { host: '127.0.0.1:4000' });
    expect(ui.statusCode).toBe(200);
    expect(ui.json()).toEqual({
      campaign_autosave: false,
      report_display: 'table',
      report_conversion_date: 'conversion',
    });
    await deps.pool.query(`update settings set value = 'true' where key = 'main.admin_by_ip'`);
  }, 15_000);

  it('merges bot IP ranges, removes addresses and manages signatures', async () => {
    const add = await call(admin, 'POST', '/settings/bot-lists/ips', {
      action: 'add',
      text: '10.0.0.0/25\n10.0.0.128/25\n1.2.3.4\nnot-an-ip\n2001:db8::/32 # docs',
    });
    expect(add.statusCode).toBe(200);
    expect(add.json().ips).toEqual(['1.2.3.4/32', '10.0.0.0/24', '2001:db8::/32']);
    expect(add.json().rejected).toEqual(['not-an-ip']);

    const cut = await call(admin, 'POST', '/settings/bot-lists/ips', {
      action: 'remove',
      text: '10.0.0.64-10.0.0.127',
    });
    expect(cut.json().ips).toEqual(['1.2.3.4/32', '10.0.0.0/26', '10.0.0.128/25', '2001:db8::/32']);
    const rows = await deps.pool.query(`select count(*)::int as n from bot_ip_ranges where source = 'user'`);
    expect(rows.rows[0].n).toBe(4);

    const sig = await call(admin, 'POST', '/settings/bot-lists/signatures', {
      action: 'add',
      text: 'MyMonitor/1.0\nab\nheadless\nheadless',
    });
    expect(sig.json().signatures).toEqual(['headless', 'MyMonitor/1.0']);
    const rm = await call(admin, 'POST', '/settings/bot-lists/signatures', {
      action: 'remove',
      text: 'HEADLESS',
    });
    expect(rm.json().signatures).toEqual(['MyMonitor/1.0']);
    const clear = await call(admin, 'POST', '/settings/bot-lists/ips', { action: 'clear' });
    expect(clear.json().ips).toEqual([]);
  });

  it('saves branding with checked images and serves it publicly', async () => {
    const png = `data:image/png;base64,${Buffer.from('\x89PNG fake').toString('base64')}`;
    const ok = await call(admin, 'PATCH', '/settings/branding', {
      app_name: '  Acme Tracker ',
      primary_color: '#FF6600',
      logo: png,
    });
    expect(ok.statusCode).toBe(200);
    const pub = await call(null, 'GET', '/settings/branding');
    expect(pub.json()).toEqual({
      app_name: 'Acme Tracker',
      primary_color: '#ff6600',
      logo: png,
      favicon: null,
    });

    const big = `data:image/png;base64,${Buffer.alloc(70 * 1024).toString('base64')}`;
    expect((await call(admin, 'PATCH', '/settings/branding', { favicon: big })).statusCode).toBe(422);
    expect(
      (await call(admin, 'PATCH', '/settings/branding', { logo: 'data:text/html;base64,PHNjcmlwdD4=' }))
        .statusCode,
    ).toBe(422);
    expect((await call(admin, 'PATCH', '/settings/branding', { primary_color: 'red' })).statusCode).toBe(422);
    expect((await call(null, 'PATCH', '/settings/branding', { app_name: 'x' })).statusCode).toBe(401);
    const a = await deps.pool.query(
      `select diff->'after'->>'logo' as logo from audit_log where resource = 'branding'`,
    );
    expect(a.rows[0].logo).toMatch(/KB image$/);
  });

  it('reports status with job heartbeats, and serves /metrics to loopback only', async () => {
    const jobs = new JobTracker();
    await jobs.track('ingest', async () => 1);
    await jobs.track('heartbeat', async () => 1);
    await jobs
      .track('domains', async () => {
        throw new Error('dns down');
      })
      .catch(() => undefined);
    await jobs.flush(deps.pool);
    await jobs.track('ingest', async () => 1);
    await jobs.flush(deps.pool);
    const st = await call(admin, 'GET', '/maintenance/status');
    expect(st.statusCode).toBe(200);
    const body = st.json();
    const job = (n: string) => body.jobs.find((j: { name: string }) => j.name === n);
    expect(job('ingest')).toMatchObject({ runs: 2, failures: 0, state: 'ok' });
    expect(job('domains')).toMatchObject({ failures: 1, state: 'error', last_error: 'dns down' });
    expect(job('version_check').state).toBe('never');
    expect(body.services.worker).toBe(true);
    expect(body.storage.db_size).toBeGreaterThan(0);
    expect(body.system.mem_total).toBeGreaterThan(0);

    const m = await app.inject({ method: 'GET', url: '/metrics' });
    expect(m.statusCode).toBe(200);
    expect(m.body).toContain('aft_job_failures_total{job="domains"} 1');
    expect(m.body).toMatch(/aft_queue\{queue="s2s_pending"\} 0/);
    const remote = await app.inject({ method: 'GET', url: '/metrics', remoteAddress: '203.0.113.4' });
    expect(remote.statusCode).toBe(404);
    const proxied = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    expect(proxied.statusCode).toBe(404);
  });

  it('serves audit, traffic and system logs', async () => {
    const audit = await call(admin, 'GET', '/maintenance/logs/audit?resource=settings&search=lander');
    expect(audit.statusCode).toBe(200);
    expect(audit.json().total).toBeGreaterThanOrEqual(1);
    expect(audit.json().items[0]).toMatchObject({
      user_login: 'boss',
      action: 'update',
      resource: 'settings',
    });
    expect(audit.json().resources).toContain('branding');
    const csv = await call(admin, 'GET', '/maintenance/logs/audit?resource=branding&format=csv');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.body.split('\r\n')[0]).toBe('time,user,action,resource,resource_id,ip,before,after');
    expect(csv.body).toContain('boss,update,branding');

    const camp = (
      await deps.pool.query(
        `insert into campaigns (name, alias) values ('Logged', 'logged1') returning id::text`,
      )
    ).rows[0].id as string;
    await deps.pool.query(
      `insert into traffic_log (campaign_id, subid, lines) values ($1, 'sub-a', array['Flow "Main" picked', 'Redirect 302'])`,
      [camp],
    );
    const tr = await call(admin, 'GET', '/maintenance/logs/traffic?search=redirect');
    expect(tr.json().items).toEqual([expect.objectContaining({ campaign: 'Logged', subid: 'sub-a' })]);
    const w = await call(admin, 'POST', '/maintenance/logs/traffic/watch', { on: true });
    expect(w.json().watching_until).toBeTruthy();
    expect((await call(admin, 'GET', '/maintenance/logs/traffic')).json().watching_until).toBeTruthy();
    await call(admin, 'POST', '/maintenance/logs/traffic/watch', { on: false });

    mkdirSync(path.join(deps.dataDir, 'logs'), { recursive: true });
    writeFileSync(
      path.join(deps.dataDir, 'logs', 'worker.log'),
      [
        JSON.stringify({
          level: 30,
          time: Date.parse('2026-12-01T10:00:00Z'),
          name: 'worker',
          msg: 'clicks ingested',
          files: 2,
        }),
        JSON.stringify({
          level: 50,
          time: Date.parse('2026-12-01T10:00:05Z'),
          name: 'worker',
          msg: 'ingest failed',
        }),
        'plain text line',
      ].join('\n'),
    );
    const sys = await call(admin, 'GET', '/maintenance/logs/system?service=worker&level=warn');
    // journalctl may exist on a Linux CI runner but has no aft units, so files are the fallback either way.
    const body = sys.json();
    if (body.source === 'files') {
      expect(body.lines).toEqual([
        expect.objectContaining({ level: 'error', msg: 'ingest failed', service: 'worker' }),
      ]);
      const all = (await call(admin, 'GET', '/maintenance/logs/system?service=worker')).json();
      expect(all.lines[0].msg).toBe('ingest failed');
      expect(all.lines.find((l: { msg: string }) => l.msg === 'clicks ingested').extra).toBe('{"files":2}');
    } else expect(body.source).toBe('journal');
  });

  it('validates simulate requests before calling the router', async () => {
    expect((await call(admin, 'POST', '/maintenance/simulate', { campaign_id: '999999' })).statusCode).toBe(
      404,
    );
    const bad = await call(admin, 'POST', '/maintenance/simulate', {
      campaign_id: '1',
      lists: { ips: ['not-an-ip'] },
    });
    expect(bad.statusCode).toBe(422);
    expect(signSimulate('k', '{}')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('deletes statistics only with the campaign count typed', async () => {
    const id = (
      await deps.pool.query(`insert into campaigns (name, alias) values ('Wipe', 'wipe1') returning id::text`)
    ).rows[0].id as string;
    const range = { campaign_ids: [id], from: '2026-12-01T00:30:00+05:30', to: '2026-12-02T00:00:00+05:30' };
    const pre = await call(admin, 'POST', '/maintenance/delete-stats/preview', range);
    expect(pre.json()).toEqual({
      from: '2026-11-30T19:00:00.000Z',
      to: '2026-12-01T19:00:00.000Z',
      clicks: 0,
      conversions: 0,
    });
    expect(
      (await call(admin, 'POST', '/maintenance/delete-stats', { ...range, confirm: 2 })).statusCode,
    ).toBe(422);
    const ok = await call(admin, 'POST', '/maintenance/delete-stats', { ...range, confirm: 1 });
    expect(ok.json()).toMatchObject({ clicks: 0, conversions: 0 });
    const a = await deps.pool.query(
      `select 1 from audit_log where action = 'delete_stats' and resource = 'statistics'`,
    );
    expect(a.rowCount).toBe(1);
  });

  it('shows the latest release and takes update requests (Phase 7.7)', async () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('v1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('1.2', '1.2.1')).toBe(-1);
    const fake = (async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v9.1.0',
          name: 'AFT 9.1',
          body: '- faster',
          html_url: 'https://example.test/r',
        }),
        { status: 200 },
      )) as typeof fetch;
    await checkLatestRelease(deps.pool, 'owner/repo', fake);
    let st = (await call(admin, 'GET', '/maintenance/update')).json();
    expect(st).toMatchObject({
      current: '0.1.0',
      latest: { version: '9.1.0', notes: '- faster' },
      update_available: true,
      can_update: false,
      pending: false,
      status: null,
    });
    // Not installed with install.sh (no update folder) and not production: refused.
    expect((await call(admin, 'POST', '/maintenance/update', { version: '9.1.0' })).statusCode).toBe(422);
    await expect(checkLatestRelease(deps.pool, 'bad repo', fake)).rejects.toThrow(/bad release repository/);

    mkdirSync(path.join(deps.dataDir, 'update'), { recursive: true });
    writeFileSync(
      path.join(deps.dataDir, 'update', 'status.json'),
      JSON.stringify({
        state: 'rolled_back',
        from: '0.1.0',
        to: '9.0.0',
        message: 'rolled back',
        log: ['a'],
      }),
    );
    st = (await call(admin, 'GET', '/maintenance/update')).json();
    expect(st.status).toMatchObject({ state: 'rolled_back', to: '9.0.0' });
  });

  it('searches entities the user may see, and clicks by subid (Phase 7.9)', async () => {
    await deps.pool.query(`insert into offers (name, url) values ('Keto Search Offer', 'https://x.test')`);
    await deps.pool.query(`insert into campaigns (name, alias) values ('Ketogenic camp', 'ketocamp')`);
    const res = await call(admin, 'GET', '/search?q=keto');
    const kinds = Object.fromEntries(
      res
        .json()
        .groups.map((g: { kind: string; items: { name: string }[] }) => [g.kind, g.items.map((x) => x.name)]),
    );
    expect(kinds.offers).toEqual(['Keto Search Offer']);
    expect(kinds.campaigns).toEqual(['Ketogenic camp']);
    expect((await call(admin, 'GET', '/search?q=')).statusCode).toBe(422);
  });
});
