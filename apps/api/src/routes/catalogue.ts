import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AFFILIATE_NETWORK_TEMPLATES,
  expandHiddenMetrics,
  FIXED_PARAMS,
  scope,
  SUB_ID_COUNT,
  TRAFFIC_SOURCE_TEMPLATES,
} from '@aft/shared';
import { ForbiddenError } from '@aft/config';
import type { AppDeps } from '../deps.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import { affiliateNetworks } from '../entities/defs.js';
import { loadEntity } from '../entities/crud.js';
import { loadRegistry } from '../grid/registry.js';
import { idParam, okOut } from './schemas.js';

export async function getSetting<T>(deps: AppDeps, key: string, fallback: T): Promise<T> {
  const r = await deps.pool.query<{ value: T }>('select value from settings where key = $1', [key]);
  return r.rows[0]?.value ?? fallback;
}

/** Scheme + host the admin was opened on; tracker links default to the same host. */
export function origin(req: FastifyRequest): string {
  return `${req.protocol}://${req.host}`;
}

/** Where the click router answers: env TRACKER_URL, else the admin's own host. */
export function trackerOrigin(deps: AppDeps, req: FastifyRequest): string {
  return (deps.trackerUrl ?? origin(req)).replace(/\/+$/, '');
}

/** Templates, metric catalogue, saved grid views, postback URL. */
export const catalogueRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/templates/traffic-sources',
    { preValidation: requireAuth, schema: { tags: ['templates'] } },
    async () => ({
      items: TRAFFIC_SOURCE_TEMPLATES,
      fixed_params: FIXED_PARAMS,
      sub_id_count: SUB_ID_COUNT,
    }),
  );

  r.get(
    '/templates/affiliate-networks',
    { preValidation: requireAuth, schema: { tags: ['templates'] } },
    async () => ({
      items: AFFILIATE_NETWORK_TEMPLATES,
    }),
  );

  r.get('/reports/metrics', { preValidation: requireAuth, schema: { tags: ['reports'] } }, async (req) => {
    const user = requireUser(req);
    const reg = await loadRegistry(deps);
    const hidden = user.role === 'admin' ? new Set<string>() : expandHiddenMetrics(user.hidden_metrics, reg);
    return {
      items: reg.list
        .filter((m) => !hidden.has(m.key))
        .map(({ key, label, kind, format, decimals, colorize, description }) => ({
          key,
          label,
          kind,
          format,
          decimals,
          colorize: colorize ?? null,
          description: description ?? null,
        })),
    };
  });

  const pageParam = z.object({ page: z.string().regex(/^[a-z0-9_.-]{1,64}$/) });

  r.get(
    '/grid-views/:page',
    { preValidation: requireAuth, schema: { tags: ['grid'], params: pageParam } },
    async (req) => {
      const user = requireUser(req);
      const v = await deps.pool.query<{ state: unknown }>(
        'select state from grid_views where user_id = $1 and page = $2',
        [user.id, req.params.page],
      );
      return { state: v.rows[0]?.state ?? null };
    },
  );

  r.put(
    '/grid-views/:page',
    {
      preValidation: requireAuth,
      schema: {
        tags: ['grid'],
        params: pageParam,
        body: z.object({
          state: z
            .record(z.string(), z.unknown())
            .refine((s) => JSON.stringify(s).length <= 20_000, 'View is too large'),
        }),
        response: { 200: okOut },
      },
    },
    async (req) => {
      const user = requireUser(req);
      await deps.pool.query(
        `insert into grid_views (user_id, page, state) values ($1, $2, $3::jsonb)
         on conflict (user_id, page) do update set state = excluded.state`,
        [user.id, req.params.page, JSON.stringify(req.body.state)],
      );
      return { ok: true as const };
    },
  );

  const postbackUrl = async (req: FastifyRequest) => {
    const key = await getSetting(deps, 'postback.key', '');
    const base = `${trackerOrigin(deps, req)}/${key}/postback`;
    const custom = await deps.pool.query<{ key: string }>(
      `select key from conversion_types where not is_builtin and state = 'active' order by position, id`,
    );
    return {
      url: `${base}?subid={subid}&status={status}&payout={payout}`,
      base,
      params: {
        subid: 'Click ID (sub ID) sent to the network',
        status: 'Conversion status',
        payout: 'Payout',
        tid: 'Transaction ID (optional): one click can have many conversions',
      },
      custom_status_params: custom.rows.map((c) => `${c.key}_status`),
    };
  };

  // Same URL for every network; this form is used by the create modal before an id exists.
  r.get(
    '/affiliate-networks/postback-url',
    { preValidation: requireAuth, schema: { tags: ['affiliate-networks'] } },
    async (req) => {
      if (scope(requireUser(req), 'networks').kind === 'none') throw new ForbiddenError();
      return postbackUrl(req);
    },
  );

  r.get(
    '/affiliate-networks/:id/postback-url',
    { preValidation: requireAuth, schema: { tags: ['affiliate-networks'], params: idParam } },
    async (req) => {
      await loadEntity(deps, affiliateNetworks, req.params.id, requireUser(req));
      return postbackUrl(req);
    },
  );
};
