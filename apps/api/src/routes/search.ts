import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { scope } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { ENTITIES } from '../entities/defs.js';
import { scopeSql } from '../grid/scope-sql.js';

/**
 * Top bar search (docs/AFT-UI-spec.md §3): campaigns (name, alias, id), offers, landing pages,
 * traffic sources, affiliate networks and domains the user may see, plus a click by its subid.
 */
export const searchRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/search',
    {
      preValidation: requireAuth,
      schema: { tags: ['search'], querystring: z.object({ q: z.string().trim().min(1).max(200) }) },
    },
    async (req) => {
      const user = requireUser(req);
      const q = req.query.q;
      const groups = await Promise.all(
        ENTITIES.map(async (def) => {
          const sc = scope(user, def.section);
          if (sc.kind === 'none') return null;
          const params: unknown[] = [q];
          const where = ['e.deleted_at is null', def.grid.searchSql(1), scopeSql(sc, params, def.grid)];
          const rows = await deps.pool.query<{
            id: string;
            name: string;
            state: string;
            extra: string | null;
          }>(
            `select e.id::text as id, e.name, e.state::text as state,
                    ${def.table === 'campaigns' ? 'e.alias' : 'null'} as extra
             from ${def.table} e where ${where.join(' and ')}
             order by (lower(e.name) = lower($1)) desc, (strpos(lower(e.name), lower($1)) = 1) desc, lower(e.name), e.id
             limit 6`,
            params,
          );
          return { kind: def.path, items: rows.rows };
        }),
      );
      const out = groups.filter((g): g is NonNullable<typeof g> => !!g && g.items.length > 0);
      if (scope(user, 'domains').kind !== 'none') {
        const d = await deps.pool.query<{ id: string; name: string; state: string; extra: string }>(
          `select id::text, name::text as name, 'active' as state, status::text as extra from domains
           where deleted_at is null and strpos(lower(name::text), lower($1)) > 0 order by name limit 6`,
          [q],
        );
        if (d.rowCount) out.push({ kind: 'domains', items: d.rows });
      }
      // A subid: 16 base32 characters (newSubid), looked up only when the user can see clicks.
      if (/^[0-9A-Za-z]{12,32}$/.test(q) && scope(user, 'campaigns').kind !== 'none') {
        const sc = scope(user, 'campaigns');
        const params: unknown[] = [q];
        const campaignDef = ENTITIES.find((x) => x.table === 'campaigns')!;
        const scoped = scopeSql(sc, params, campaignDef.grid);
        const c = await deps.pool.query<{
          subid: string;
          created_at: Date;
          campaign: string;
          campaign_id: string;
        }>(
          `select k.subid, k.created_at, e.name as campaign, e.id::text as campaign_id
           from clicks k join campaigns e on e.id = k.campaign_id
           where k.subid = $1 and ${scoped} limit 1`,
          params,
        );
        if (c.rowCount)
          out.push({
            kind: 'clicks',
            items: c.rows.map((x) => ({
              id: x.subid,
              name: x.subid,
              state: 'active',
              extra: `${x.campaign} · ${x.created_at.toISOString()}`,
            })),
          });
      }
      return { groups: out };
    },
  );
};
