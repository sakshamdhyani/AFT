import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  decryptText,
  encryptionKey,
  encryptText,
  ForbiddenError,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  NotFoundError,
  otpauthUri,
  ValidationError,
  verifyTotp,
} from '@aft/config';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth, requireUser } from '../auth/plugin.js';
import { verifyPassword } from '../auth/password.js';
import { destroyUserSessions } from '../auth/sessions.js';
import { loadBranding, useSecondFactor } from './auth.js';
import { idParam, okOut } from './schemas.js';

/** Two-factor sign-in (docs/build/08 §6 "Admin exposure"): TOTP apps plus one-time recovery codes. */
export const twoFactorRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['auth'];
  const key = () => encryptionKey(deps.dataDir);

  const row = (id: string) =>
    deps.db
      .selectFrom('users')
      .select([
        'id',
        'login',
        'password_hash',
        'totp_secret',
        'totp_pending',
        'totp_last_step',
        'recovery_codes',
      ])
      .where('id', '=', id)
      .executeTakeFirstOrThrow();

  const sessionUser = (req: Parameters<typeof requireUser>[0]) => {
    const me = requireUser(req);
    if (me.via !== 'session')
      throw new ForbiddenError('Two-factor settings need a signed-in session, not an API key');
    return me;
  };

  const checkPassword = async (hash: string, password: string) => {
    if (!(await verifyPassword(password, hash)))
      throw new ValidationError('Wrong password', { fields: { password: 'Wrong password' } });
  };

  r.post(
    '/auth/2fa/setup',
    {
      preValidation: requireAuth,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { tags, body: z.object({ password: z.string().min(1).max(256) }) },
    },
    async (req) => {
      const me = sessionUser(req);
      const u = await row(me.id);
      await checkPassword(u.password_hash, req.body.password);
      if (u.totp_secret) throw new ValidationError('Two-factor sign-in is already on');
      const secret = newTotpSecret();
      await deps.db
        .updateTable('users')
        .set({ totp_pending: encryptText(secret, key()) })
        .where('id', '=', me.id)
        .execute();
      const issuer = (await loadBranding(deps)).app_name || 'AFT';
      return { secret, uri: otpauthUri(secret, me.login, issuer) };
    },
  );

  r.post(
    '/auth/2fa/enable',
    {
      preValidation: requireAuth,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { tags, body: z.object({ code: z.string().trim().max(16) }) },
    },
    async (req) => {
      const me = sessionUser(req);
      const u = await row(me.id);
      const secret = u.totp_pending ? decryptText(u.totp_pending, key()) : null;
      if (!secret) throw new ValidationError('Start the setup again');
      const step = verifyTotp(secret, req.body.code);
      if (step === null)
        throw new ValidationError('That code is not right; check the time on your phone', {
          fields: { code: 'Wrong code' },
        });
      const codes = newRecoveryCodes();
      await deps.db
        .updateTable('users')
        .set({
          totp_secret: u.totp_pending,
          totp_pending: null,
          totp_last_step: step,
          recovery_codes: codes.map(hashRecoveryCode),
          updated_at: new Date(),
        })
        .where('id', '=', me.id)
        .execute();
      // Other sessions were signed in with the password alone.
      await destroyUserSessions(deps, me.id, me.session_id);
      await audit(deps, req, { action: 'enable_2fa', resource: 'user', resource_id: me.id });
      return { recovery_codes: codes };
    },
  );

  r.post(
    '/auth/2fa/disable',
    {
      preValidation: requireAuth,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags,
        body: z.object({ password: z.string().min(1).max(256), code: z.string().trim().max(32) }),
        response: { 200: okOut },
      },
    },
    async (req) => {
      const me = sessionUser(req);
      const u = await row(me.id);
      await checkPassword(u.password_hash, req.body.password);
      if (!u.totp_secret) return { ok: true as const };
      if (!(await useSecondFactor(deps, u, req.body.code)))
        throw new ValidationError('Wrong code', { fields: { code: 'Wrong code' } });
      await deps.db
        .updateTable('users')
        .set({
          totp_secret: null,
          totp_pending: null,
          totp_last_step: -1,
          recovery_codes: [],
          updated_at: new Date(),
        })
        .where('id', '=', me.id)
        .execute();
      await audit(deps, req, { action: 'disable_2fa', resource: 'user', resource_id: me.id });
      return { ok: true as const };
    },
  );

  r.post(
    '/auth/2fa/recovery-codes',
    {
      preValidation: requireAuth,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: { tags, body: z.object({ code: z.string().trim().max(32) }) },
    },
    async (req) => {
      const me = sessionUser(req);
      const u = await row(me.id);
      if (!u.totp_secret) throw new ValidationError('Two-factor sign-in is off');
      if (!(await useSecondFactor(deps, u, req.body.code)))
        throw new ValidationError('Wrong code', { fields: { code: 'Wrong code' } });
      const codes = newRecoveryCodes();
      await deps.db
        .updateTable('users')
        .set({ recovery_codes: codes.map(hashRecoveryCode) })
        .where('id', '=', me.id)
        .execute();
      await audit(deps, req, { action: 'new_recovery_codes', resource: 'user', resource_id: me.id });
      return { recovery_codes: codes };
    },
  );

  // An administrator turns it off for someone who lost their phone and codes.
  r.post(
    '/users/:id/reset-2fa',
    { preValidation: requireAdmin, schema: { tags: ['users'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const res = await deps.db
        .updateTable('users')
        .set({
          totp_secret: null,
          totp_pending: null,
          totp_last_step: -1,
          recovery_codes: [],
          updated_at: new Date(),
        })
        .where('id', '=', req.params.id)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();
      if (!res.numUpdatedRows) throw new NotFoundError('User');
      await destroyUserSessions(deps, req.params.id);
      await audit(deps, req, { action: 'reset_2fa', resource: 'user', resource_id: req.params.id });
      return { ok: true as const };
    },
  );
};
