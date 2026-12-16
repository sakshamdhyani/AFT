import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError } from '@aft/config';
import { can, ENUMS, scope, type GroupKind, type PermissionSection } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import type { AuthUser } from '../auth/user.js';
import { idParam, okOut } from './schemas.js';

const KIND: Record<GroupKind, { section: PermissionSection; table: string }> = {
  campaign: { section: 'campaigns', table: 'campaigns' },
  landing: { section: 'landings', table: 'landings' },
  offer: { section: 'offers', table: 'offers' },
  domain: { section: 'domains', table: 'domains' },
};

const kindSchema = z.enum(ENUMS.group_kind);
const groupName = z.string().trim().min(1, 'Required').max(100);

/** Group management is for users who may create in that section. */
function assertManage(user: AuthUser, kind: GroupKind): void {
  if (!can(user, 'create', KIND[kind].section)) throw new ForbiddenError();
}

/** Groups for campaigns, landings, offers and domains (docs/build/03 §3 Groups). */
export const groupsRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const load = async (id: string) => {
    const g = await deps.pool.query<{ id: string; kind: GroupKind; name: string }>(
      'select id::text, kind, name from groups where id = $1',
      [id],
    );
    if (!g.rows[0]) throw new NotFoundError('Group');
    return g.rows[0];
  };

  r.get(
    '/groups',
    { preValidation: requireAuth, schema: { tags: ['groups'], querystring: z.object({ kind: kindSchema }) } },
    async (req) => {
      const user = requireUser(req);
      const { kind } = req.query;
      const s = scope(user, KIND[kind].section);
      if (s.kind === 'none') throw new ForbiddenError();
      const t = KIND[kind].table;
      const rows = await deps.pool.query(
        `select g.id::text, g.name, g.created_at,
                (select count(*) from ${t} x where x.group_id = g.id and x.deleted_at is null)::int as count
           from groups g where g.kind = $1
            and ($2::bigint[] is null or g.id = any($2::bigint[]))
          order by lower(g.name)`,
        [kind, s.kind === 'subset' && !s.createdBy && !s.ids.length ? s.groupIds : null],
      );
      return { items: rows.rows };
    },
  );

  r.post(
    '/groups',
    {
      preValidation: requireAuth,
      schema: { tags: ['groups'], body: z.object({ kind: kindSchema, name: groupName }) },
    },
    async (req, reply) => {
      const user = requireUser(req);
      assertManage(user, req.body.kind);
      const res = await deps.pool
        .query('insert into groups (kind, name) values ($1, $2) returning id::text, kind, name, created_at', [
          req.body.kind,
          req.body.name,
        ])
        .catch((e: { code?: string }) => {
          if (e.code === '23505')
            throw new ConflictError('A group with this name already exists', { name: 'Taken' });
          throw e;
        });
      const g = res.rows[0];
      await audit(deps, req, { action: 'create', resource: 'group', resource_id: g.id, after: g });
      return reply.status(201).send({ ...g, count: 0 });
    },
  );

  r.patch(
    '/groups/:id',
    {
      preValidation: requireAuth,
      schema: { tags: ['groups'], params: idParam, body: z.object({ name: groupName }) },
    },
    async (req) => {
      const user = requireUser(req);
      const before = await load(req.params.id);
      assertManage(user, before.kind);
      const res = await deps.pool
        .query('update groups set name = $2 where id = $1 returning id::text, kind, name', [
          before.id,
          req.body.name,
        ])
        .catch((e: { code?: string }) => {
          if (e.code === '23505')
            throw new ConflictError('A group with this name already exists', { name: 'Taken' });
          throw e;
        });
      await audit(deps, req, {
        action: 'update',
        resource: 'group',
        resource_id: before.id,
        before,
        after: res.rows[0],
      });
      return res.rows[0];
    },
  );

  r.delete(
    '/groups/:id',
    { preValidation: requireAuth, schema: { tags: ['groups'], params: idParam, response: { 200: okOut } } },
    async (req) => {
      const user = requireUser(req);
      const g = await load(req.params.id);
      assertManage(user, g.kind);
      // Entities keep working; they just lose their group (archived rows too).
      await deps.pool.query(`update ${KIND[g.kind].table} set group_id = null where group_id = $1`, [g.id]);
      await deps.pool.query('delete from groups where id = $1', [g.id]);
      await audit(deps, req, { action: 'delete', resource: 'group', resource_id: g.id, before: g });
      return { ok: true as const };
    },
  );
};
