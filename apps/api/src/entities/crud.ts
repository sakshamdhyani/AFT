import { randomBytes } from 'node:crypto';
import { cp, rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import { can, scope, type ResourceRef } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import type { AuthUser } from '../auth/user.js';
import { gridRequestSchema, runGrid } from '../grid/grid.js';
import { loadRegistry } from '../grid/registry.js';
import { scopeSql } from '../grid/scope-sql.js';
import { idParam, okOut } from '../routes/schemas.js';
import type { EntityDef } from './defs.js';

type Row = Record<string, unknown> & { id: string; group_id?: string | null; created_by?: string | null };

export const q = (k: string) => `"${k.replace(/"/g, '')}"`;

/** Tables whose rows can hold a local folder (local landings and offers). */
export function folderRoot(deps: AppDeps, table: string): string {
  return path.join(deps.dataDir, table === 'offers' ? 'offers' : 'landers');
}
export const newFolder = (table: string) =>
  `${table === 'offers' ? 'o' : 'l'}_${randomBytes(6).toString('hex')}`;

const ref = (r: Row): ResourceRef => ({
  id: r.id,
  group_id: r.group_id ?? null,
  created_by: r.created_by ?? null,
});

export async function loadEntity(deps: AppDeps, def: EntityDef, id: string, user: AuthUser): Promise<Row> {
  const r = await deps.pool.query<Row>(`select * from ${def.table} where id = $1 and deleted_at is null`, [
    id,
  ]);
  const row = r.rows[0];
  // Rows outside the user's scope look missing rather than forbidden.
  if (!row || !can(user, 'read', def.section, ref(row))) throw new NotFoundError(def.label);
  return row;
}

/** Checks that referenced rows exist (and groups are of the right kind). */
async function checkRefs(deps: AppDeps, def: EntityDef, rec: Record<string, unknown>): Promise<void> {
  const one = async (sql: string, v: unknown, field: string, label: string) => {
    if (v === null || v === undefined) return;
    const r = await deps.pool.query(sql, [v]);
    if (!r.rowCount) throw new ValidationError(`${label} not found`, { [field]: 'Not found' });
  };
  if (def.groupKind) {
    await one(
      `select 1 from groups where id = $1 and kind = '${def.groupKind}'`,
      rec.group_id,
      'group_id',
      'Group',
    );
  }
  for (const x of def.refs ?? []) {
    await one(
      `select 1 from ${x.table} where id = $1 and deleted_at is null`,
      rec[x.field],
      x.field,
      x.label,
    );
  }
}

function toDb(
  def: EntityDef,
  data: Record<string, unknown>,
): { cols: string[]; vals: unknown[]; casts: string[] } {
  const cols: string[] = [];
  const vals: unknown[] = [];
  const casts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    cols.push(k);
    if (def.json.includes(k)) {
      vals.push(JSON.stringify(v));
      casts.push('::jsonb');
    } else {
      vals.push(v);
      casts.push('');
    }
  }
  return { cols, vals, casts };
}

export async function insertEntity(
  deps: AppDeps,
  def: EntityDef,
  data: Record<string, unknown>,
): Promise<Row> {
  const { cols, vals, casts } = toDb(def, data);
  const r = await deps.pool.query<Row>(
    `insert into ${def.table} (${cols.map(q).join(', ')}) values (${cols.map((_, i) => `$${i + 1}${casts[i]}`).join(', ')}) returning *`,
    vals,
  );
  return r.rows[0]!;
}

async function updateEntity(
  deps: AppDeps,
  def: EntityDef,
  id: string,
  data: Record<string, unknown>,
): Promise<Row> {
  const { cols, vals, casts } = toDb(def, data);
  const sets = cols.map((c, i) => `${q(c)} = $${i + 2}${casts[i]}`);
  sets.push('updated_at = now()');
  const r = await deps.pool.query<Row>(
    `update ${def.table} set ${sets.join(', ')} where id = $1 and deleted_at is null returning *`,
    [id, ...vals],
  );
  if (!r.rows[0]) throw new NotFoundError(def.label);
  return r.rows[0];
}

/** Writable copy of a row (no ids, timestamps or folder). */
function writable(def: EntityDef, row: Row): Record<string, unknown> {
  const keys = Object.keys(def.body.shape);
  return Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
}

const bulkSchema = z.object({
  ids: z
    .array(z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String))
    .min(1)
    .max(1000),
  action: z.enum(['enable', 'disable', 'delete', 'archive', 'move_group']),
  group_id: z
    .union([z.string().regex(/^\d+$/), z.number().int().positive()])
    .transform(String)
    .nullable()
    .optional(),
});

/** GET/POST/PATCH/DELETE, clone, bulk, options and grid for one catalogue entity. */
export function entityRoutes(def: EntityDef): FastifyPluginAsync<{ deps: AppDeps }> {
  return async (app, { deps }) => {
    const r = app.withTypeProvider<ZodTypeProvider>();
    const base = `/${def.path}`;
    const tags = [def.path];
    const createBody = def.body.required({ name: true } as never);
    const hasFolder = def.table === 'landings' || def.table === 'offers';

    r.post(
      `${base}/grid`,
      { preValidation: requireAuth, schema: { tags, body: gridRequestSchema } },
      async (req) => {
        const user = requireUser(req);
        if (scope(user, def.section).kind === 'none') throw new ForbiddenError();
        return runGrid(deps.pool, await loadRegistry(deps), def.grid, user, req.body);
      },
    );

    r.get(
      `${base}/options`,
      {
        preValidation: requireAuth,
        schema: {
          tags,
          querystring: z.object({
            search: z.string().max(200).optional(),
            ids: z.string().max(5000).optional(),
          }),
        },
      },
      async (req) => {
        const user = requireUser(req);
        const params: unknown[] = [];
        const where = ['e.deleted_at is null', scopeSql(scope(user, def.section), params, def.grid)];
        if (req.query.search) {
          params.push(req.query.search);
          where.push(def.grid.searchSql(params.length));
        }
        if (req.query.ids) {
          params.push(req.query.ids.split(',').filter((s) => /^\d+$/.test(s)));
          where.push(`e.id = any($${params.length}::bigint[])`);
        }
        const rows = await deps.pool.query(
          `select e.id::text as id, e.name, e.state from ${def.table} e where ${where.join(' and ')} order by lower(e.name), e.id limit 100`,
          params,
        );
        return { items: rows.rows };
      },
    );

    r.get(`${base}/:id`, { preValidation: requireAuth, schema: { tags, params: idParam } }, async (req) => {
      const row = await loadEntity(deps, def, req.params.id, requireUser(req));
      return def.expand ? { ...row, ...(await def.expand(deps.pool, row)) } : row;
    });

    r.post(
      `${base}`,
      { preValidation: requireAuth, schema: { tags, body: createBody } },
      async (req, reply) => {
        const user = requireUser(req);
        if (!can(user, 'create', def.section)) throw new ForbiddenError();
        const data = { ...(req.body as Record<string, unknown>) };
        def.validate?.(data);
        await checkRefs(deps, def, data);
        await def.prepare?.(deps.pool, data);
        if (hasFolder && data.type === 'local') data.folder = newFolder(def.table);
        const row = await insertEntity(deps, def, { ...data, created_by: user.id });
        await audit(deps, req, { action: 'create', resource: def.resource, resource_id: row.id, after: row });
        return reply.status(201).send(row);
      },
    );

    r.patch(
      `${base}/:id`,
      { preValidation: requireAuth, schema: { tags, params: idParam, body: def.body } },
      async (req) => {
        const user = requireUser(req);
        const before = await loadEntity(deps, def, req.params.id, user);
        if (!can(user, 'update', def.section, ref(before))) throw new ForbiddenError();
        const data = { ...(req.body as Record<string, unknown>) };
        def.validate?.({ ...before, ...data });
        await checkRefs(deps, def, data);
        await def.prepare?.(deps.pool, data, before);
        if (data.cap_alt_offer_id && data.cap_alt_offer_id === before.id) {
          throw new ValidationError('An offer cannot be its own cap fallback', {
            cap_alt_offer_id: 'Invalid',
          });
        }
        if (hasFolder && (data.type ?? before.type) === 'local' && !before.folder)
          data.folder = newFolder(def.table);
        const after = await updateEntity(deps, def, before.id, data);
        await audit(deps, req, {
          action: 'update',
          resource: def.resource,
          resource_id: after.id,
          before,
          after,
        });
        return after;
      },
    );

    r.delete(
      `${base}/:id`,
      { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
      async (req) => {
        const user = requireUser(req);
        const row = await loadEntity(deps, def, req.params.id, user);
        if (!can(user, 'delete', def.section, ref(row))) throw new ForbiddenError();
        await deps.pool.query(`update ${def.table} set deleted_at = now() where id = $1`, [row.id]);
        await audit(deps, req, {
          action: 'delete',
          resource: def.resource,
          resource_id: row.id,
          before: row,
        });
        return { ok: true as const };
      },
    );

    r.post(
      `${base}/:id/clone`,
      { preValidation: requireAuth, schema: { tags, params: idParam } },
      async (req, reply) => {
        const user = requireUser(req);
        const src = await loadEntity(deps, def, req.params.id, user);
        if (!can(user, 'create', def.section)) throw new ForbiddenError();
        const data = writable(def, src);
        data.name = `${String(src.name).slice(0, 190)} (copy)`;
        delete data.alias; // a fresh alias is generated
        if (hasFolder && src.folder) {
          data.folder = newFolder(def.table);
          const root = folderRoot(deps, def.table);
          await cp(path.join(root, String(src.folder)), path.join(root, String(data.folder)), {
            recursive: true,
            errorOnExist: false,
          }).catch(() => undefined); // nothing uploaded yet
        }
        await def.prepare?.(deps.pool, data);
        const row = await insertEntity(deps, def, { ...data, created_by: user.id });
        await def.afterClone?.(deps.pool, src, row);
        await audit(deps, req, {
          action: 'clone',
          resource: def.resource,
          resource_id: row.id,
          after: { ...row, cloned_from: src.id },
        });
        return reply.status(201).send(row);
      },
    );

    r.post(
      `${base}/bulk`,
      { preValidation: requireAuth, schema: { tags, body: bulkSchema } },
      async (req) => {
        const user = requireUser(req);
        const { ids, action } = req.body;
        const rows = await deps.pool.query<Row>(
          `select * from ${def.table} where id = any($1::bigint[]) and deleted_at is null`,
          [ids],
        );
        const perm = action === 'delete' || action === 'archive' ? 'delete' : 'update';
        if (rows.rows.length !== new Set(ids).size) throw new NotFoundError(def.label);
        for (const row of rows.rows) {
          if (!can(user, perm, def.section, ref(row))) throw new ForbiddenError();
        }
        const list = rows.rows.map((x) => x.id);
        let sql: string;
        const params: unknown[] = [list];
        switch (action) {
          case 'enable':
          case 'disable':
            params.push(action === 'enable' ? 'active' : 'disabled');
            sql = `update ${def.table} set state = $2, updated_at = now() where id = any($1::bigint[])`;
            break;
          case 'delete':
          case 'archive':
            sql = `update ${def.table} set deleted_at = now() where id = any($1::bigint[])`;
            break;
          case 'move_group': {
            if (!def.groupKind) throw new ValidationError(`${def.label}s have no groups`);
            const gid = req.body.group_id ?? null;
            await checkRefs(deps, def, { group_id: gid });
            params.push(gid);
            sql = `update ${def.table} set group_id = $2, updated_at = now() where id = any($1::bigint[])`;
            break;
          }
        }
        await deps.pool.query(sql, params);
        await audit(deps, req, {
          action: `bulk_${action}`,
          resource: def.resource,
          after: { ids: list, group_id: req.body.group_id },
        });
        return { ok: true as const, affected: list.length };
      },
    );
  };
}

/** Removes a local folder (used when an archived row is deleted forever). */
export async function removeFolder(deps: AppDeps, table: string, folder: unknown): Promise<void> {
  if (typeof folder !== 'string' || !/^[a-z]_[0-9a-f]{12}$/.test(folder)) return;
  await rm(path.join(folderRoot(deps, table), folder), { recursive: true, force: true });
}
