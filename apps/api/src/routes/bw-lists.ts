import { isIP } from 'node:net';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import { sectionPermission } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import type { AuthUser } from '../auth/user.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { idParam, okOut } from './schemas.js';

/**
 * Black and White lists (docs/AFT-UI-spec.md §8.9): named IP or value lists that flow filters
 * reference. Readable with reports access; editing needs admin or full campaign access.
 */

const MAX_ITEMS = 50_000;
const tags = ['bw-lists'];

function canEdit(user: AuthUser): boolean {
  return user.role === 'admin' || sectionPermission(user, 'campaigns').level === 'full';
}
function canRead(user: AuthUser): boolean {
  return (
    canEdit(user) ||
    sectionPermission(user, 'reports').level !== 'none' ||
    sectionPermission(user, 'campaigns').level !== 'none'
  );
}

/** "1.2.3.4", "1.2.3.0/24" or an IPv6 address or block; returns the canonical CIDR text or null. */
export function parseIpItem(s: string): string | null {
  const [ip, mask, ...rest] = s.trim().split('/');
  if (!ip || rest.length) return null;
  const fam = isIP(ip);
  if (!fam) return null;
  if (mask === undefined) return ip;
  if (!/^\d{1,3}$/.test(mask)) return null;
  const m = Number(mask);
  if (m > (fam === 4 ? 32 : 128)) return null;
  return `${ip}/${m}`;
}

export function parseItems(kind: 'ip' | 'value', text: string): { items: string[]; bad: string[] } {
  const lines = [
    ...new Set(
      text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
  if (lines.length > MAX_ITEMS) throw new ValidationError(`A list can hold up to ${MAX_ITEMS} items`);
  const items: string[] = [];
  const bad: string[] = [];
  for (const l of lines) {
    if (kind === 'value') {
      if (l.length > 500) bad.push(l.slice(0, 40));
      else items.push(l);
    } else {
      const ip = parseIpItem(l);
      if (ip) items.push(ip);
      else bad.push(l);
    }
  }
  return { items, bad };
}

export const bwListRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const read = (req: { user?: unknown }) => {
    const user = requireUser(req as never);
    if (!canRead(user)) throw new ForbiddenError('You have no access to lists');
    return user;
  };
  const edit = (req: { user?: unknown }) => {
    const user = requireUser(req as never);
    if (!canEdit(user))
      throw new ForbiddenError('Only admins and users with full campaign access can edit lists');
    return user;
  };

  /** Flows whose filters use the list. */
  const usedBy = async (id: string) =>
    (
      await deps.pool.query<{ id: string; name: string; campaign: string }>(
        `select f.id::text, f.name, c.name as campaign from flows f join campaigns c on c.id = f.campaign_id
          where f.deleted_at is null and exists (
            select 1 from jsonb_array_elements(f.filters) x, jsonb_array_elements_text(coalesce(x->'lists', '[]')) l
             where l = $1)
          limit 20`,
        [id],
      )
    ).rows;

  r.get('/bw-lists', { preValidation: requireAuth, schema: { tags } }, async (req) => {
    read(req);
    const rows = await deps.pool.query(
      `select l.id::text, l.name, l.kind, l.created_at, count(i.*)::int as items
         from bw_lists l left join bw_list_items i on i.list_id = l.id
        group by l.id order by lower(l.name)`,
    );
    return { items: rows.rows };
  });

  r.get('/bw-lists/:id', { preValidation: requireAuth, schema: { tags, params: idParam } }, async (req) => {
    read(req);
    const l = await deps.pool.query('select id::text, name, kind, created_at from bw_lists where id = $1', [
      req.params.id,
    ]);
    if (!l.rows[0]) throw new NotFoundError('List');
    const items = await deps.pool.query<{ v: string }>(
      `select coalesce(case when masklen(ip_range) < (case when family(ip_range) = 4 then 32 else 128 end)
                       then host(ip_range) || '/' || masklen(ip_range) else host(ip_range) end, value) as v
         from bw_list_items where list_id = $1 order by 1`,
      [req.params.id],
    );
    return { ...l.rows[0], items: items.rows.map((x) => x.v), used_by: await usedBy(req.params.id) };
  });

  const body = z.object({
    name: z.string().trim().min(1).max(100),
    kind: z.enum(['ip', 'value']),
    items: z.string().max(5_000_000).default(''),
  });

  const saveItems = async (
    client: { query: typeof deps.pool.query },
    id: string,
    kind: 'ip' | 'value',
    text: string,
  ) => {
    const { items, bad } = parseItems(kind, text);
    if (bad.length)
      throw new ValidationError(
        `Not valid ${kind === 'ip' ? 'IP addresses or CIDR blocks' : 'values'}: ${bad.slice(0, 5).join(', ')}`,
        {
          fields: { items: `${bad.length} line(s) are not valid, e.g. ${bad[0]}` },
        },
      );
    await client.query('delete from bw_list_items where list_id = $1', [id]);
    for (let i = 0; i < items.length; i += 5000) {
      const chunk = items.slice(i, i + 5000);
      await client.query(
        kind === 'ip'
          ? 'insert into bw_list_items (list_id, ip_range) select $1, x::inet from unnest($2::text[]) x'
          : 'insert into bw_list_items (list_id, value) select $1, x from unnest($2::text[]) x',
        [id, chunk],
      );
    }
    return items.length;
  };

  r.post('/bw-lists', { preValidation: requireAuth, schema: { tags, body } }, async (req, reply) => {
    edit(req);
    const client = await deps.pool.connect();
    try {
      await client.query('begin');
      const dup = await client.query('select 1 from bw_lists where lower(name) = lower($1)', [req.body.name]);
      if (dup.rows[0])
        throw new ValidationError('A list with this name exists', { fields: { name: 'Name is taken' } });
      const row = await client.query<{ id: string }>(
        'insert into bw_lists (name, kind) values ($1, $2) returning id::text',
        [req.body.name, req.body.kind],
      );
      const id = row.rows[0]!.id;
      const n = await saveItems(client, id, req.body.kind, req.body.items);
      await client.query('commit');
      await audit(deps, req, {
        action: 'create',
        resource: 'bw_list',
        resource_id: id,
        after: { name: req.body.name, kind: req.body.kind, items: n },
      });
      return reply.status(201).send({ id, name: req.body.name, kind: req.body.kind, items: n });
    } catch (e) {
      await client.query('rollback').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  });

  r.patch(
    '/bw-lists/:id',
    {
      preValidation: requireAuth,
      schema: { tags, params: idParam, body: body.omit({ kind: true }).partial() },
    },
    async (req) => {
      edit(req);
      const client = await deps.pool.connect();
      try {
        await client.query('begin');
        const l = await client.query<{ kind: 'ip' | 'value'; name: string }>(
          'select kind, name from bw_lists where id = $1 for update',
          [req.params.id],
        );
        if (!l.rows[0]) throw new NotFoundError('List');
        if (req.body.name && req.body.name !== l.rows[0].name) {
          const dup = await client.query(
            'select 1 from bw_lists where lower(name) = lower($1) and id <> $2',
            [req.body.name, req.params.id],
          );
          if (dup.rows[0])
            throw new ValidationError('A list with this name exists', { fields: { name: 'Name is taken' } });
          await client.query('update bw_lists set name = $2 where id = $1', [req.params.id, req.body.name]);
        }
        let n: number | undefined;
        if (req.body.items !== undefined)
          n = await saveItems(client, req.params.id, l.rows[0].kind, req.body.items);
        await client.query('commit');
        await audit(deps, req, {
          action: 'update',
          resource: 'bw_list',
          resource_id: req.params.id,
          after: { name: req.body.name, items: n },
        });
        return { ok: true as const };
      } catch (e) {
        await client.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
  );

  r.delete(
    '/bw-lists/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      edit(req);
      const used = await usedBy(req.params.id);
      if (used.length)
        throw new ConflictError(
          `Used by ${used.length === 20 ? '20+' : used.length} flow(s), e.g. "${used[0]!.name}" in ${used[0]!.campaign}. Remove it from their filters first.`,
        );
      const d = await deps.pool.query('delete from bw_lists where id = $1', [req.params.id]);
      if (!d.rowCount) throw new NotFoundError('List');
      await audit(deps, req, { action: 'delete', resource: 'bw_list', resource_id: req.params.id });
      return { ok: true as const };
    },
  );
};
