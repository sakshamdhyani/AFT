import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { API_PREFIX, buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';
import { lockDuration } from './auth/lockout.js';

/** Full auth and users flow against TEST_DATABASE_URL (wiped). Skipped without it. */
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

describe.skipIf(!url)('auth, users and API keys (integration)', () => {
  let app: FastifyInstance;
  let deps: AppDeps;
  let admin: Session;
  let memberId: string;

  const call = (s: Session | null, method: string, path: string, payload?: unknown, extraHeaders = {}) =>
    app.inject({
      method: method as 'GET',
      url: A(path),
      payload: payload as object,
      headers: { ...(s ? { cookie: s.cookie, 'x-csrf-token': s.csrf } : {}), ...extraHeaders },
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
      dataDir: mkdtempSync(join(tmpdir(), 'aft-data-')),
    };
    app = await buildApp({ logger: false, deps, checks: { db: async () => true, redis: async () => true } });
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await deps?.db.destroy();
  });

  it('reports setup needed and rejects a bad setup token', async () => {
    expect((await call(null, 'GET', '/setup/status')).json()).toEqual({ needs_setup: true });
    await issueSetupToken(deps);
    const res = await call(null, 'POST', '/setup', {
      setup_token: 'wrong',
      login: 'boss',
      password: 'a-long-password-1',
    });
    expect(res.statusCode).toBe(403);
  });

  it('creates the first admin with the setup token and logs them in', async () => {
    const token = (await issueSetupToken(deps))!;
    const weak = await call(null, 'POST', '/setup', { setup_token: token, login: 'boss', password: 'short' });
    expect(weak.statusCode).toBe(422);
    const res = await call(null, 'POST', '/setup', {
      setup_token: token,
      login: 'boss',
      password: 'a-long-password-1',
    });
    expect(res.statusCode).toBe(200);
    admin = sessionFrom(res);
    const me = await call(admin, 'GET', '/auth/me');
    expect(me.json().user).toMatchObject({ login: 'boss', role: 'admin' });
    expect((await call(null, 'GET', '/setup/status')).json()).toEqual({ needs_setup: false });
    expect(await issueSetupToken(deps)).toBeNull();
  });

  it('requires auth and a CSRF token for mutations', async () => {
    expect((await call(null, 'GET', '/users')).statusCode).toBe(401);
    const noCsrf = await app.inject({
      method: 'POST',
      url: A('/users'),
      payload: { login: 'x', password: 'a-long-password-2' },
      headers: { cookie: admin.cookie },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json().error.message).toMatch(/CSRF/);
  });

  it('admin creates a member, sets permissions and hidden metrics', async () => {
    const res = await call(admin, 'POST', '/users', {
      login: 'Rohan',
      password: 'member-password-1',
      timezone: 'Asia/Kolkata',
    });
    expect(res.statusCode).toBe(201);
    memberId = res.json().id;
    expect(
      (await call(admin, 'POST', '/users', { login: 'rohan', password: 'member-password-2' })).statusCode,
    ).toBe(409);

    const perms = await call(admin, 'PUT', `/users/${memberId}/permissions`, [
      { section: 'campaigns', level: 'selected', resource_ids: ['4'], group_ids: [] },
      { section: 'offers', level: 'read_only' },
    ]);
    expect(perms.statusCode).toBe(200);
    expect(perms.json().permissions).toHaveLength(2);

    expect((await call(admin, 'PUT', `/users/${memberId}/hidden-metrics`, ['clicks'])).statusCode).toBe(422);
    const hm = await call(admin, 'PUT', `/users/${memberId}/hidden-metrics`, ['revenue_confirmed']);
    expect(hm.json().hidden_metrics).toEqual(['revenue_confirmed']);

    const list = await call(admin, 'GET', '/users');
    expect(list.json().items.map((u: { login: string }) => u.login)).toEqual(['boss', 'Rohan']);
  });

  it('member logs in, sees scoped permissions, cannot reach admin routes', async () => {
    const res = await call(null, 'POST', '/auth/login', { login: 'rohan', password: 'member-password-1' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.permissions.find((p: { section: string }) => p.section === 'campaigns').level).toBe(
      'selected',
    );
    expect(body.permissions.find((p: { section: string }) => p.section === 'domains').level).toBe('none');
    expect(body.hidden_metrics).toEqual(
      expect.arrayContaining(['revenue_confirmed', 'profit_confirmed', 'roi_confirmed']),
    );
    const member = sessionFrom(res);
    expect((await call(member, 'GET', '/users')).statusCode).toBe(403);
    expect((await call(member, 'GET', `/users/${memberId}/api-keys`)).statusCode).toBe(200);
    expect((await call(member, 'GET', `/users/1/api-keys`)).statusCode).toBe(403);
  });

  it('API keys: shown once, authenticate without CSRF, revocable', async () => {
    const created = await call(admin, 'POST', `/users/${memberId}/api-keys`, { name: 'script' });
    expect(created.statusCode).toBe(201);
    const { key, id } = created.json();
    expect(key).toMatch(/^aft_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}$/);
    const list = await call(admin, 'GET', `/users/${memberId}/api-keys`);
    expect(JSON.stringify(list.json())).not.toContain(key);

    const me = await app.inject({ url: A('/auth/me'), headers: { 'api-key': key } });
    expect(me.json().user.login).toBe('Rohan');
    const patch = await app.inject({
      method: 'PATCH',
      url: A('/auth/me'),
      headers: { 'api-key': key },
      payload: { timezone: 'UTC' },
    });
    expect(patch.statusCode).toBe(200);

    expect((await call(admin, 'DELETE', `/api-keys/${id}`)).statusCode).toBe(200);
    expect((await app.inject({ url: A('/auth/me'), headers: { 'api-key': key } })).statusCode).toBe(401);
  });

  it('locks a login + IP out after 5 failures', async () => {
    expect(lockDuration(4)).toBe(0);
    expect(lockDuration(5)).toBe(60_000);
    expect(lockDuration(6)).toBe(120_000);
    expect(lockDuration(50)).toBe(3_600_000);
    for (let i = 0; i < 5; i++) {
      expect(
        (await call(null, 'POST', '/auth/login', { login: 'boss', password: 'nope-nope-nope' })).statusCode,
      ).toBe(401);
    }
    const locked = await call(null, 'POST', '/auth/login', { login: 'boss', password: 'a-long-password-1' });
    expect(locked.statusCode).toBe(429);
    expect(locked.json().error.code).toBe('locked_out');
    await deps.db.deleteFrom('login_attempts').execute();
  });

  it('protects the last admin and self-deletion', async () => {
    expect((await call(admin, 'DELETE', '/users/1')).statusCode).toBe(409);
    expect((await call(admin, 'PATCH', '/users/1', { role: 'member' })).statusCode).toBe(409);
  });

  it('password change invalidates other sessions', async () => {
    const other = sessionFrom(
      await call(null, 'POST', '/auth/login', { login: 'rohan', password: 'member-password-1' }),
    );
    const third = sessionFrom(
      await call(null, 'POST', '/auth/login', { login: 'rohan', password: 'member-password-1' }),
    );
    const res = await call(other, 'PATCH', '/auth/me', {
      current_password: 'member-password-1',
      new_password: 'new-member-pass-9',
    });
    expect(res.statusCode).toBe(200);
    expect((await call(other, 'GET', '/auth/me')).statusCode).toBe(200);
    expect((await call(third, 'GET', '/auth/me')).statusCode).toBe(401);
  });

  it('deleting a user frees the login and kills access; logout ends the session', async () => {
    expect((await call(admin, 'DELETE', `/users/${memberId}`)).statusCode).toBe(200);
    expect(
      (await call(null, 'POST', '/auth/login', { login: 'rohan', password: 'new-member-pass-9' })).statusCode,
    ).toBe(401);
    expect(
      (await call(admin, 'POST', '/users', { login: 'rohan', password: 'member-password-3' })).statusCode,
    ).toBe(201);
    expect((await call(admin, 'POST', '/auth/logout')).statusCode).toBe(200);
    expect((await call(admin, 'GET', '/auth/me')).statusCode).toBe(401);
  });

  it('writes an audit row for every mutation, without secrets', async () => {
    const rows = await deps.db.selectFrom('audit_log').select(['action', 'resource', 'diff']).execute();
    const kinds = new Set(rows.map((r) => `${r.action}:${r.resource}`));
    for (const k of [
      'create:user',
      'update:user',
      'delete:user',
      'update:user_permissions',
      'update:user_hidden_metrics',
      'create:api_key',
      'delete:api_key',
      'login:user',
      'logout:user',
    ]) {
      expect(kinds, k).toContain(k);
    }
    const all = JSON.stringify(rows);
    expect(all).not.toMatch(/\$argon2id\$/);
    expect(all).not.toMatch(/aft_[A-Za-z0-9]{8}_[A-Za-z0-9]{32}/);
  });
});
