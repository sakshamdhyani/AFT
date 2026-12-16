import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

export interface HealthChecks {
  db: () => Promise<boolean>;
  redis: () => Promise<boolean>;
}

const readySchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({ db: z.boolean(), redis: z.boolean() }),
});

export const healthRoutes: FastifyPluginAsync<{ checks: HealthChecks; version: string }> = async (
  app,
  opts,
) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/healthz',
    {
      schema: {
        tags: ['system'],
        summary: 'Liveness probe',
        response: { 200: z.object({ status: z.literal('ok'), version: z.string(), uptime_s: z.number() }) },
      },
    },
    async () => ({ status: 'ok' as const, version: opts.version, uptime_s: Math.round(process.uptime()) }),
  );

  r.get(
    '/readyz',
    {
      schema: {
        tags: ['system'],
        summary: 'Readiness probe: PostgreSQL and Redis reachable',
        response: { 200: readySchema, 503: readySchema },
      },
    },
    async (_req, reply) => {
      const [db, redis] = await Promise.all([opts.checks.db(), opts.checks.redis()]);
      const ok = db && redis;
      return reply.status(ok ? 200 : 503).send({ status: ok ? 'ok' : 'degraded', checks: { db, redis } });
    },
  );
};
