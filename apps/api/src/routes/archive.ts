import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConflictError, NotFoundError } from '@aft/config';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin } from '../auth/plugin.js';
import { removeFolder } from '../entities/crud.js';
import { idParam, okOut } from './schemas.js';

/** Archive sections → tables (docs/AFT-UI-spec.md Maintenance → Archive). */
const SECTIONS = {
  campaigns: 'campaigns',
  flows: 'flows',
  landings: 'landings',
  offers: 'offers',
  traffic_sources: 'traffic_sources',
  affiliate_networks: 'affiliate_networks',
  domains: 'domains',
} as const;
type Section = keyof typeof SECTIONS;
const sectionSchema = z.enum(Object.keys(SECTIONS) as [Section, ...Section[]]);

const isFk = (e: unknown) => (e as { code?: string }).code === '23503';

/** Soft-deleted rows: list, restore, delete forever (admin only). */
export const archiveRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['maintenance'];

  const hardDelete = async (section: Section, ids: string[]): Promise<number> => {
    const t = SECTIONS[section];
    const hasFolder = t === 'landings' || t === 'offers';
    const res = await deps.pool
      .query<{ id: string; folder?: string | null }>(
        `delete from ${t} where id = any($1::bigint[]) and deleted_at is not null returning id::text${hasFolder ? ', folder' : ''}`,
        [ids],
      )
      .catch((e) => {
        if (isFk(e))
          throw new ConflictError(
            'Still used by other records (for example a flow); restore it or remove those first',
          );
        throw e;
      });
    if (hasFolder) for (const row of res.rows) await removeFolder(deps, t, row.folder);
    return res.rowCount ?? 0;
  };

  r.get(
    '/maintenance/archive',
    { preValidation: requireAdmin, schema: { tags, querystring: z.object({ section: sectionSchema }) } },
    async (req) => {
      const t = SECTIONS[req.query.section];
      const rows = await deps.pool.query(
        t === 'flows'
          ? `select f.id::text, f.name::text, f.deleted_at, c.name::text as parent from flows f
             left join campaigns c on c.id = f.campaign_id where f.deleted_at is not null order by f.deleted_at desc limit 5000`
          : `select id::text, name::text, deleted_at from ${t} where deleted_at is not null order by deleted_at desc limit 5000`,
      );
      const counts = await deps.pool.query<{ section: string; n: number }>(
        Object.entries(SECTIONS)
          .map(
            ([s, tb]) =>
              `select '${s}' as section, count(*)::int as n from ${tb} where deleted_at is not null`,
          )
          .join(' union all '),
      );
      const keep = await deps.pool.query<{ value: number }>(
        `select value from settings where key = 'system.archive_retention_days'`,
      );
      return {
        items: rows.rows,
        counts: Object.fromEntries(counts.rows.map((c) => [c.section, c.n])),
        retention_days: Number(keep.rows[0]?.value ?? 60),
      };
    },
  );

  r.post(
    '/maintenance/archive/:section/:id/restore',
    {
      preValidation: requireAdmin,
      schema: { tags, params: idParam.extend({ section: sectionSchema }), response: { 200: okOut } },
    },
    async (req) => {
      const t = SECTIONS[req.params.section];
      const res = await deps.pool
        .query(`update ${t} set deleted_at = null where id = $1 and deleted_at is not null`, [req.params.id])
        .catch((e: { code?: string }) => {
          if (e.code === '23505') throw new ConflictError('An active record already uses this name or alias');
          throw e;
        });
      if (!res.rowCount) throw new NotFoundError('Archived record');
      await audit(deps, req, { action: 'restore', resource: req.params.section, resource_id: req.params.id });
      return { ok: true as const };
    },
  );

  r.delete(
    '/maintenance/archive/:section/:id',
    {
      preValidation: requireAdmin,
      schema: { tags, params: idParam.extend({ section: sectionSchema }), response: { 200: okOut } },
    },
    async (req) => {
      const n = await hardDelete(req.params.section, [req.params.id]);
      if (!n) throw new NotFoundError('Archived record');
      await audit(deps, req, {
        action: 'delete_forever',
        resource: req.params.section,
        resource_id: req.params.id,
      });
      return { ok: true as const };
    },
  );

  r.post(
    '/maintenance/archive/restore-all',
    { preValidation: requireAdmin, schema: { tags, body: z.object({ section: sectionSchema }) } },
    async (req) => {
      const t = SECTIONS[req.body.section];
      const res = await deps.pool
        .query(`update ${t} set deleted_at = null where deleted_at is not null`)
        .catch((e: { code?: string }) => {
          if (e.code === '23505')
            throw new ConflictError('An active record already uses one of these names or aliases');
          throw e;
        });
      await audit(deps, req, {
        action: 'restore_all',
        resource: req.body.section,
        after: { count: res.rowCount },
      });
      return { ok: true as const, affected: res.rowCount ?? 0 };
    },
  );

  r.post(
    '/maintenance/archive/purge',
    { preValidation: requireAdmin, schema: { tags, body: z.object({ section: sectionSchema }) } },
    async (req) => {
      const t = SECTIONS[req.body.section];
      const ids = await deps.pool.query<{ id: string }>(
        `select id::text from ${t} where deleted_at is not null`,
      );
      const n = ids.rows.length
        ? await hardDelete(
            req.body.section,
            ids.rows.map((x) => x.id),
          )
        : 0;
      await audit(deps, req, { action: 'purge', resource: req.body.section, after: { count: n } });
      return { ok: true as const, affected: n };
    },
  );
};
