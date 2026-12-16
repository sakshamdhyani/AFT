import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { sql } from 'kysely';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import { ENUMS, isHideableMetric } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth, requireUser } from '../auth/plugin.js';
import { hashPassword, passwordProblem } from '../auth/password.js';
import { destroyUserSessions } from '../auth/sessions.js';
import { generateApiKey } from '../auth/tokens.js';
import { permissionsFromRows } from '../auth/user.js';
import {
  idParam,
  iso,
  languageSchema,
  loginSchema,
  okOut,
  sectionPermissionSchema,
  timezoneSchema,
  userOut,
} from './schemas.js';

const userListOut = userOut.extend({ api_keys: z.number(), totp_enabled: z.boolean() });
const userDetailOut = userOut.extend({
  permissions: z.array(sectionPermissionSchema),
  hidden_metrics: z.array(z.string()),
});
const apiKeyOut = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  last_used_at: z.string().nullable(),
  created_at: z.string(),
});

const userColumns = [
  'id',
  'login',
  'role',
  'language',
  'timezone',
  'state',
  'last_login_at',
  'created_at',
] as const;

type UserRow = {
  id: string;
  login: string;
  role: 'admin' | 'member';
  language: string;
  timezone: string;
  state: 'active' | 'disabled';
  last_login_at: Date | string | null;
  created_at: Date | string;
};

const toUser = (u: UserRow) => ({
  ...u,
  last_login_at: iso(u.last_login_at),
  created_at: iso(u.created_at)!,
});

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string }).code === '23505';
}

export const usersRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const getUser = async (id: string) => {
    const u = await deps.db
      .selectFrom('users')
      .select(userColumns)
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    if (!u) throw new NotFoundError('User');
    return u as UserRow;
  };

  const detail = async (id: string) => {
    const u = await getUser(id);
    const [perms, hidden] = await Promise.all([
      deps.db.selectFrom('user_permissions').selectAll().where('user_id', '=', id).execute(),
      deps.db.selectFrom('user_hidden_metrics').select('metric_key').where('user_id', '=', id).execute(),
    ]);
    const map = permissionsFromRows(perms);
    return {
      ...toUser(u),
      permissions: Object.entries(map).map(([section, p]) => ({ section: section as never, ...p })),
      hidden_metrics: hidden.map((h) => h.metric_key),
    };
  };

  /** Other active admins besides `exceptId`. */
  const otherActiveAdmins = async (exceptId: string) => {
    const r2 = await deps.db
      .selectFrom('users')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('role', '=', 'admin')
      .where('state', '=', 'active')
      .where('deleted_at', 'is', null)
      .where('id', '!=', exceptId)
      .executeTakeFirstOrThrow();
    return Number(r2.n);
  };

  r.get(
    '/users',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['users'],
        response: { 200: z.object({ items: z.array(userListOut), total: z.number() }) },
      },
    },
    async () => {
      const rows = await deps.db
        .selectFrom('users')
        .select(userColumns.map((c) => `users.${c}` as const))
        .select(sql<boolean>`users.totp_secret is not null`.as('totp_enabled'))
        .select((eb) =>
          eb
            .selectFrom('api_keys')
            .select(eb.fn.countAll<string>().as('n'))
            .whereRef('api_keys.user_id', '=', 'users.id')
            .where('api_keys.revoked_at', 'is', null)
            .as('api_keys'),
        )
        .where('users.deleted_at', 'is', null)
        .orderBy(sql`lower(users.login)`)
        .execute();
      const items = rows.map((u) => ({
        ...toUser(u as UserRow),
        api_keys: Number(u.api_keys ?? 0),
        totp_enabled: !!u.totp_enabled,
      }));
      return { items, total: items.length };
    },
  );

  r.post(
    '/users',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['users'],
        body: z.object({
          login: loginSchema,
          password: z.string().max(256),
          role: z.enum(ENUMS.user_role).default('member'),
          language: languageSchema.default('en'),
          timezone: timezoneSchema.default('UTC'),
        }),
        response: { 201: userDetailOut },
      },
    },
    async (req, reply) => {
      const problem = passwordProblem(req.body.password, req.body.login);
      if (problem) throw new ValidationError(problem, { fields: { password: problem } });
      const password_hash = await hashPassword(req.body.password, deps.fastHashing);
      let created;
      try {
        created = await deps.db
          .insertInto('users')
          .values({ ...req.body, password: undefined, password_hash } as never)
          .returning('id')
          .executeTakeFirstOrThrow();
      } catch (e) {
        if (isUniqueViolation(e))
          throw new ConflictError('This login is taken', { fields: { login: 'Taken' } });
        throw e;
      }
      const out = await detail(created.id);
      await audit(deps, req, { action: 'create', resource: 'user', resource_id: created.id, after: out });
      return reply.status(201).send(out);
    },
  );

  r.get(
    '/users/:id',
    {
      preValidation: requireAdmin,
      schema: { tags: ['users'], params: idParam, response: { 200: userDetailOut } },
    },
    async (req) => detail(req.params.id),
  );

  r.patch(
    '/users/:id',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['users'],
        params: idParam,
        body: z.object({
          login: loginSchema.optional(),
          password: z.string().max(256).optional(),
          role: z.enum(ENUMS.user_role).optional(),
          language: languageSchema.optional(),
          timezone: timezoneSchema.optional(),
          state: z.enum(ENUMS.entity_state).optional(),
        }),
        response: { 200: userDetailOut },
      },
    },
    async (req) => {
      const before = await getUser(req.params.id);
      const { password, ...fields } = req.body;
      const losesAdmin =
        before.role === 'admin' &&
        before.state === 'active' &&
        ((fields.role && fields.role !== 'admin') || fields.state === 'disabled');
      if (losesAdmin && (await otherActiveAdmins(before.id)) === 0) {
        throw new ConflictError('The last active administrator cannot be demoted or disabled');
      }
      const set: Record<string, unknown> = { ...fields, updated_at: new Date() };
      if (password !== undefined) {
        const problem = passwordProblem(password, fields.login ?? before.login);
        if (problem) throw new ValidationError(problem, { fields: { password: problem } });
        set.password_hash = await hashPassword(password, deps.fastHashing);
      }
      try {
        await deps.db.updateTable('users').set(set).where('id', '=', before.id).execute();
      } catch (e) {
        if (isUniqueViolation(e))
          throw new ConflictError('This login is taken', { fields: { login: 'Taken' } });
        throw e;
      }
      if (set.password_hash || fields.state === 'disabled') await destroyUserSessions(deps, before.id);
      const out = await detail(before.id);
      await audit(deps, req, {
        action: 'update',
        resource: 'user',
        resource_id: before.id,
        before: toUser(before),
        after: { ...out, password: password !== undefined ? 'changed' : undefined },
      });
      return out;
    },
  );

  r.delete(
    '/users/:id',
    { preValidation: requireAdmin, schema: { tags: ['users'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const me = requireUser(req);
      const u = await getUser(req.params.id);
      if (u.id === me.id) throw new ConflictError('You cannot delete yourself');
      if (u.role === 'admin' && u.state === 'active' && (await otherActiveAdmins(u.id)) === 0) {
        throw new ConflictError('The last active administrator cannot be deleted');
      }
      // Soft delete; the login is freed so it can be reused.
      await deps.db
        .updateTable('users')
        .set({ deleted_at: new Date(), state: 'disabled', login: `${u.login}#deleted#${u.id}` })
        .where('id', '=', u.id)
        .execute();
      await deps.db
        .updateTable('api_keys')
        .set({ revoked_at: new Date() })
        .where('user_id', '=', u.id)
        .where('revoked_at', 'is', null)
        .execute();
      await destroyUserSessions(deps, u.id);
      await audit(deps, req, { action: 'delete', resource: 'user', resource_id: u.id, before: toUser(u) });
      return { ok: true as const };
    },
  );

  r.put(
    '/users/:id/permissions',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['users'],
        params: idParam,
        body: z.array(sectionPermissionSchema),
        response: { 200: userDetailOut },
      },
    },
    async (req) => {
      const before = await detail(req.params.id);
      const sections = req.body.map((p) => p.section);
      if (new Set(sections).size !== sections.length)
        throw new ValidationError('Each section may appear once');
      await deps.db.transaction().execute(async (trx) => {
        await trx.deleteFrom('user_permissions').where('user_id', '=', before.id).execute();
        if (req.body.length) {
          await trx
            .insertInto('user_permissions')
            .values(req.body.map((p) => ({ user_id: before.id, ...p })))
            .execute();
        }
      });
      const out = await detail(before.id);
      await audit(deps, req, {
        action: 'update',
        resource: 'user_permissions',
        resource_id: before.id,
        before: before.permissions,
        after: out.permissions,
      });
      return out;
    },
  );

  r.put(
    '/users/:id/hidden-metrics',
    {
      preValidation: requireAdmin,
      schema: {
        tags: ['users'],
        params: idParam,
        body: z.array(z.string()),
        response: { 200: userDetailOut },
      },
    },
    async (req) => {
      const before = await detail(req.params.id);
      const bad = req.body.filter((k) => !isHideableMetric(k));
      if (bad.length) throw new ValidationError(`Unknown or non-hideable metrics: ${bad.join(', ')}`);
      const keys = [...new Set(req.body)];
      await deps.db.transaction().execute(async (trx) => {
        await trx.deleteFrom('user_hidden_metrics').where('user_id', '=', before.id).execute();
        if (keys.length) {
          await trx
            .insertInto('user_hidden_metrics')
            .values(keys.map((metric_key) => ({ user_id: before.id, metric_key })))
            .execute();
        }
      });
      const out = await detail(before.id);
      await audit(deps, req, {
        action: 'update',
        resource: 'user_hidden_metrics',
        resource_id: before.id,
        before: before.hidden_metrics,
        after: out.hidden_metrics,
      });
      return out;
    },
  );

  // API keys: admins manage anyone's; members only their own.
  const assertKeyOwnerAccess = (req: Parameters<typeof requireUser>[0], userId: string) => {
    const me = requireUser(req);
    if (me.role !== 'admin' && me.id !== userId) throw new ForbiddenError();
  };

  r.get(
    '/users/:id/api-keys',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['api keys'],
        params: idParam,
        response: { 200: z.object({ items: z.array(apiKeyOut) }) },
      },
    },
    async (req) => {
      assertKeyOwnerAccess(req, req.params.id);
      await getUser(req.params.id);
      const rows = await deps.db
        .selectFrom('api_keys')
        .select(['id', 'name', 'prefix', 'last_used_at', 'created_at'])
        .where('user_id', '=', req.params.id)
        .where('revoked_at', 'is', null)
        .orderBy('id')
        .execute();
      return {
        items: rows.map((k) => ({ ...k, last_used_at: iso(k.last_used_at), created_at: iso(k.created_at)! })),
      };
    },
  );

  r.post(
    '/users/:id/api-keys',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['api keys'],
        summary: 'Create an API key. The full key is returned once.',
        params: idParam,
        body: z.object({ name: z.string().trim().min(1).max(100) }),
        response: { 201: apiKeyOut.extend({ key: z.string() }) },
      },
    },
    async (req, reply) => {
      assertKeyOwnerAccess(req, req.params.id);
      await getUser(req.params.id);
      const k = generateApiKey();
      const row = await deps.db
        .insertInto('api_keys')
        .values({ user_id: req.params.id, name: req.body.name, prefix: k.prefix, key_hash: k.hash })
        .returning(['id', 'name', 'prefix', 'last_used_at', 'created_at'])
        .executeTakeFirstOrThrow();
      await audit(deps, req, {
        action: 'create',
        resource: 'api_key',
        resource_id: row.id,
        after: { user_id: req.params.id, name: row.name, prefix: row.prefix },
      });
      return reply.status(201).send({
        ...row,
        last_used_at: null,
        created_at: iso(row.created_at)!,
        key: k.key,
      });
    },
  );

  r.delete(
    '/api-keys/:id',
    { preValidation: requireAuth, schema: { tags: ['api keys'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const k = await deps.db
        .selectFrom('api_keys')
        .select(['id', 'user_id', 'name', 'prefix'])
        .where('id', '=', req.params.id)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (!k) throw new NotFoundError('API key');
      assertKeyOwnerAccess(req, k.user_id);
      await deps.db.updateTable('api_keys').set({ revoked_at: new Date() }).where('id', '=', k.id).execute();
      await audit(deps, req, { action: 'delete', resource: 'api_key', resource_id: k.id, before: k });
      return { ok: true as const };
    },
  );
};
