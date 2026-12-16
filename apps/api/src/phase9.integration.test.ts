import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { createDb, createPool, migrate, resetSchema, seed } from '@aft/db';
import type { AppDeps } from './deps.js';
import { ADMIN_CSP, API_PREFIX, buildApp } from './app.js';
import { totpAt, totpStep } from '@aft/config';
import { issueSetupToken } from './routes/setup.js';

/** Phase 9: two-factor sign-in and security headers, against TEST_DATABASE_URL (wiped). */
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

describe.skipIf(!url)('phase 9 (integration)', () => {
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

  const login = (body: Record<string, string>) => call(null, 'POST', '/auth/login', body);

  it('sends security headers', async () => {
    const r = await call(admin, 'GET', '/auth/me');
    expect(r.headers['content-security-policy']).toBe(ADMIN_CSP);
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toBeUndefined();
    const https = await call(admin, 'GET', '/auth/me', undefined, { 'x-forwarded-proto': 'https' });
    expect(https.headers['strict-transport-security']).toBe('max-age=31536000');
  });

  it('turns two-factor sign-in on, asks for codes once each, and off again', async () => {
    expect((await call(admin, 'GET', '/auth/me')).json().user.totp_enabled).toBe(false);
    expect((await call(admin, 'POST', '/auth/2fa/setup', { password: 'wrong' })).statusCode).toBe(422);
    const setup = await call(admin, 'POST', '/auth/2fa/setup', { password: 'a-long-password-1' });
    expect(setup.statusCode).toBe(200);
    const { secret, uri } = setup.json();
    expect(uri).toMatch(/^otpauth:\/\/totp\/AFT%3Aboss\?secret=/);
    const raw = await deps.pool.query(`select totp_pending, totp_secret from users where login = 'boss'`);
    expect(raw.rows[0].totp_pending).not.toContain(secret);
    expect(raw.rows[0].totp_secret).toBeNull();

    // The phone's clock may be a step behind; use the previous step so the next login can use the current one.
    const step = totpStep();
    expect((await call(admin, 'POST', '/auth/2fa/enable', { code: '000000' })).statusCode).toBe(422);
    const on = await call(admin, 'POST', '/auth/2fa/enable', { code: totpAt(secret, step - 1) });
    expect(on.statusCode).toBe(200);
    const codes: string[] = on.json().recovery_codes;
    expect(codes).toHaveLength(10);
    expect((await call(admin, 'GET', '/auth/me')).json().user.totp_enabled).toBe(true);

    const pw = { login: 'boss', password: 'a-long-password-1' };
    const need = await login(pw);
    expect(need.statusCode).toBe(401);
    expect(need.json().error.code).toBe('totp_required');
    expect((await login({ ...pw, code: '123456' })).json().error.code).toBe('totp_invalid');
    expect((await login({ ...pw, code: totpAt(secret, step - 1) })).statusCode).toBe(401); // already used
    const ok = await login({ ...pw, code: totpAt(secret, step) });
    expect(ok.statusCode).toBe(200);
    expect((await login({ ...pw, code: totpAt(secret, step) })).statusCode).toBe(401); // replay
    // A wrong password never reveals that a code is needed.
    expect((await login({ login: 'boss', password: 'nope-nope-nope' })).json().error.code).toBe(
      'unauthorized',
    );

    // A recovery code works once.
    expect((await login({ ...pw, code: codes[0]!.toUpperCase() })).statusCode).toBe(200);
    expect((await login({ ...pw, code: codes[0]! })).statusCode).toBe(401);
    const session = sessionFrom(await login({ ...pw, code: codes[1]! }));
    const audit = await deps.pool.query(
      `select count(*)::int n from audit_log where action = 'recovery_code_used'`,
    );
    expect(audit.rows[0].n).toBe(2);

    // Turning it off needs the password and a code.
    expect(
      (await call(session, 'POST', '/auth/2fa/disable', { password: 'a-long-password-1', code: '111111' }))
        .statusCode,
    ).toBe(422);
    const off = await call(session, 'POST', '/auth/2fa/disable', {
      password: 'a-long-password-1',
      code: codes[2]!,
    });
    expect(off.statusCode).toBe(200);
    expect((await login(pw)).statusCode).toBe(200);
  });

  it('lets an administrator reset a member who lost their phone', async () => {
    const member = await call(admin, 'POST', '/users', {
      login: 'mia',
      password: 'another-long-pass-2',
      role: 'member',
    });
    expect(member.statusCode).toBe(201);
    const id = member.json().id;
    await deps.pool.query(`update users set totp_secret = 'x', recovery_codes = '{a}' where id = $1`, [id]);
    const r = await call(admin, 'POST', `/users/${id}/reset-2fa`);
    expect(r.statusCode).toBe(200);
    const row = await deps.pool.query(`select totp_secret, recovery_codes from users where id = $1`, [id]);
    expect(row.rows[0]).toEqual({ totp_secret: null, recovery_codes: [] });
    expect((await call(null, 'POST', `/users/${id}/reset-2fa`)).statusCode).toBe(401);
  });
});
