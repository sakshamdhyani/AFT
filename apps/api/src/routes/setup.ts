import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, ForbiddenError, ValidationError } from '@aft/config';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { hashPassword, passwordProblem } from '../auth/password.js';
import { randomToken, safeEqual, sha256 } from '../auth/tokens.js';
import { startSession } from './session-cookies.js';
import { loginSchema } from './schemas.js';

const TOKEN_KEY = 'setup.token_hash';

export async function needsSetup(deps: AppDeps): Promise<boolean> {
  const r = await deps.db
    .selectFrom('users')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(r.n) === 0;
}

/**
 * Issues a fresh one-time setup token while no user exists and returns it (only its hash is stored).
 * The installer prints it; in development the api logs the setup URL on start.
 */
export async function issueSetupToken(deps: AppDeps): Promise<string | null> {
  if (!(await needsSetup(deps))) return null;
  const token = randomToken(24);
  await deps.db
    .insertInto('settings')
    .values({ key: TOKEN_KEY, value: JSON.stringify(sha256(token)) })
    .onConflict((oc) =>
      oc.column('key').doUpdateSet({ value: JSON.stringify(sha256(token)), updated_at: new Date() }),
    )
    .execute();
  return token;
}

export const setupRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/setup/status',
    { schema: { tags: ['setup'], response: { 200: z.object({ needs_setup: z.boolean() }) } } },
    async () => ({ needs_setup: await needsSetup(deps) }),
  );

  r.post(
    '/setup',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['setup'],
        summary: 'Create the first administrator',
        body: z.object({ setup_token: z.string().min(1), login: loginSchema, password: z.string().max(256) }),
      },
    },
    async (req, reply) => {
      if (!(await needsSetup(deps))) throw new ConflictError('AFT is already set up');
      const stored = await deps.db
        .selectFrom('settings')
        .select('value')
        .where('key', '=', TOKEN_KEY)
        .executeTakeFirst();
      if (typeof stored?.value !== 'string' || !safeEqual(stored.value, sha256(req.body.setup_token))) {
        throw new ForbiddenError('Invalid setup token');
      }
      const problem = passwordProblem(req.body.password, req.body.login);
      if (problem) throw new ValidationError(problem, { fields: { password: problem } });

      const user = await deps.db
        .insertInto('users')
        .values({
          login: req.body.login,
          password_hash: await hashPassword(req.body.password, deps.fastHashing),
          role: 'admin',
          last_login_at: new Date(),
        })
        .returning(['id', 'login'])
        .executeTakeFirstOrThrow();
      await deps.db.deleteFrom('settings').where('key', '=', TOKEN_KEY).execute();
      await audit(deps, req, {
        action: 'create',
        resource: 'user',
        resource_id: user.id,
        user_id: user.id,
        after: { login: user.login, role: 'admin', via: 'setup' },
      });
      await startSession(deps, req, reply, user.id);
      return { ok: true as const };
    },
  );
};
