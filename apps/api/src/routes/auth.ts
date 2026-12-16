import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AppError,
  decryptText,
  encryptionKey,
  hashRecoveryCode,
  UnauthorizedError,
  ValidationError,
  verifyTotp,
} from '@aft/config';
import {
  ENUMS,
  HIDEABLE_METRICS,
  PERMISSION_SECTIONS,
  expandHiddenMetrics,
  sectionPermission,
} from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { clearFailures, lockKey, lockedFor, recordFailure } from '../auth/lockout.js';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/password.js';
import { destroySession, destroyUserSessions } from '../auth/sessions.js';
import { loadAuthUser, type AuthUser } from '../auth/user.js';
import { clearSessionCookies, startSession } from './session-cookies.js';
import { languageSchema, okOut, sectionPermissionSchema, timezoneSchema } from './schemas.js';

// A real hash so unknown logins cost the same time as wrong passwords.
let dummyHash: Promise<string> | undefined;

const meOut = z.object({
  user: z.object({
    id: z.string(),
    login: z.string(),
    role: z.enum(ENUMS.user_role),
    language: z.string(),
    timezone: z.string(),
    totp_enabled: z.boolean(),
  }),
  permissions: z.array(sectionPermissionSchema),
  hidden_metrics: z.array(z.string()),
  hideable_metrics: z.array(z.object({ key: z.string(), label: z.string() })),
});

export function meBody(u: AuthUser): z.infer<typeof meOut> {
  return {
    user: {
      id: u.id,
      login: u.login,
      role: u.role,
      language: u.language,
      timezone: u.timezone,
      totp_enabled: u.totp_enabled,
    },
    permissions: PERMISSION_SECTIONS.map((section) => {
      const p =
        u.role === 'admin'
          ? { level: 'full' as const, group_ids: [], resource_ids: [] }
          : sectionPermission(u, section);
      return { section, ...p };
    }),
    hidden_metrics: u.role === 'admin' ? [] : [...expandHiddenMetrics(u.hidden_metrics)],
    hideable_metrics: HIDEABLE_METRICS,
  };
}

export const authRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/auth/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['auth'],
        body: z.object({
          login: z.string().trim().min(1).max(64),
          password: z.string().min(1).max(256),
          /** Authenticator code or a recovery code, when two-factor sign-in is on. */
          code: z.string().trim().max(32).optional(),
        }),
        response: { 200: meOut },
      },
    },
    async (req, reply) => {
      const key = lockKey(req.body.login, req.ip);
      const wait = await lockedFor(deps, key);
      if (wait > 0) {
        reply.header('Retry-After', Math.ceil(wait / 1000));
        throw new AppError(
          `Too many failed attempts. Try again in ${Math.ceil(wait / 1000)} s.`,
          429,
          'locked_out',
        );
      }
      const user = await deps.db
        .selectFrom('users')
        .select(['id', 'password_hash', 'state', 'totp_secret', 'totp_last_step', 'recovery_codes'])
        .where('login', '=', req.body.login)
        .where('deleted_at', 'is', null)
        .executeTakeFirst();
      dummyHash ??= hashPassword('not-a-real-password', deps.fastHashing);
      const ok = await verifyPassword(req.body.password, user?.password_hash ?? (await dummyHash));
      if (!user || !ok || user.state !== 'active') {
        await recordFailure(deps, key);
        throw new UnauthorizedError('Wrong login or password');
      }
      if (user.totp_secret) {
        // The password was right: ask for the second factor (not a failure yet).
        if (!req.body.code)
          throw new AppError('Enter the code from your authenticator app', 401, 'totp_required');
        const used = await useSecondFactor(deps, user, req.body.code);
        if (!used) {
          await recordFailure(deps, key);
          throw new AppError('Wrong code', 401, 'totp_invalid');
        }
        if (used === 'recovery')
          await audit(deps, req, {
            action: 'recovery_code_used',
            resource: 'user',
            resource_id: user.id,
            user_id: user.id,
          });
      }
      await clearFailures(deps, key);
      await deps.db
        .updateTable('users')
        .set({ last_login_at: new Date() })
        .where('id', '=', user.id)
        .execute();
      await startSession(deps, req, reply, user.id);
      await audit(deps, req, { action: 'login', resource: 'user', resource_id: user.id, user_id: user.id });
      return meBody((await loadAuthUser(deps, user.id, 'session'))!);
    },
  );

  r.post('/auth/logout', { schema: { tags: ['auth'], response: { 200: okOut } } }, async (req, reply) => {
    if (req.user?.session_id) {
      await audit(deps, req, { action: 'logout', resource: 'user', resource_id: req.user.id });
      await destroySession(deps, req.user.session_id);
    }
    clearSessionCookies(reply);
    return { ok: true as const };
  });

  r.get(
    '/auth/me',
    { preValidation: requireAuth, schema: { tags: ['auth'], response: { 200: meOut } } },
    async (req) => meBody(requireUser(req)),
  );

  r.patch(
    '/auth/me',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['auth'],
        summary: 'Update own language, time zone or password',
        body: z.object({
          language: languageSchema.optional(),
          timezone: timezoneSchema.optional(),
          current_password: z.string().max(256).optional(),
          new_password: z.string().max(256).optional(),
        }),
        response: { 200: meOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const { language, timezone, current_password, new_password } = req.body;
      const set: { language?: string; timezone?: string; password_hash?: string; updated_at: Date } = {
        updated_at: new Date(),
      };
      if (language) set.language = language;
      if (timezone) set.timezone = timezone;
      if (new_password !== undefined) {
        const row = await deps.db
          .selectFrom('users')
          .select('password_hash')
          .where('id', '=', me.id)
          .executeTakeFirstOrThrow();
        if (!current_password || !(await verifyPassword(current_password, row.password_hash))) {
          throw new ValidationError('Current password is wrong', {
            fields: { current_password: 'Wrong password' },
          });
        }
        const problem = passwordProblem(new_password, me.login);
        if (problem) throw new ValidationError(problem, { fields: { new_password: problem } });
        set.password_hash = await hashPassword(new_password, deps.fastHashing);
      }
      await deps.db.updateTable('users').set(set).where('id', '=', me.id).execute();
      if (set.password_hash) await destroyUserSessions(deps, me.id, me.session_id);
      await audit(deps, req, {
        action: 'update',
        resource: 'user',
        resource_id: me.id,
        before: { language: me.language, timezone: me.timezone },
        after: { language, timezone, password: set.password_hash ? 'changed' : undefined },
      });
      return meBody((await loadAuthUser(deps, me.id, me.via))!);
    },
  );

  // Public subset of branding for the login page.
  r.get('/settings/branding', { schema: { tags: ['settings'], response: { 200: brandingOut } } }, async () =>
    loadBranding(deps),
  );
};

const brandingOut = z.object({
  app_name: z.string(),
  logo: z.string().nullable(),
  favicon: z.string().nullable(),
  primary_color: z.string(),
});
export type Branding = z.infer<typeof brandingOut>;

export async function loadBranding(deps: AppDeps): Promise<Branding> {
  const row = await deps.db
    .selectFrom('settings')
    .select('value')
    .where('key', '=', 'branding')
    .executeTakeFirst();
  const v = (row?.value ?? {}) as Partial<Branding>;
  return {
    app_name: v.app_name ?? 'AFT',
    logo: v.logo ?? null,
    favicon: v.favicon ?? null,
    primary_color: v.primary_color ?? '#4cc15a',
  };
}

/**
 * Checks an authenticator code (once per 30 s step) or spends a recovery code.
 * Returns what was used, or null.
 */
export async function useSecondFactor(
  deps: AppDeps,
  user: { id: string; totp_secret: string | null; totp_last_step: string; recovery_codes: string[] },
  code: string,
): Promise<'totp' | 'recovery' | null> {
  const secret = user.totp_secret ? decryptText(user.totp_secret, encryptionKey(deps.dataDir)) : null;
  if (!secret) return null;
  const step = verifyTotp(secret, code, Date.now(), Number(user.totp_last_step));
  if (step !== null) {
    // Conditional update: two requests with the same code cannot both pass.
    const r = await deps.pool.query(
      'update users set totp_last_step = $2 where id = $1 and totp_last_step < $2',
      [user.id, step],
    );
    return r.rowCount ? 'totp' : null;
  }
  const h = hashRecoveryCode(code);
  if (!user.recovery_codes.includes(h)) return null;
  const r = await deps.pool.query(
    'update users set recovery_codes = array_remove(recovery_codes, $2) where id = $1 and $2 = any(recovery_codes)',
    [user.id, h],
  );
  return r.rowCount ? 'recovery' : null;
}
