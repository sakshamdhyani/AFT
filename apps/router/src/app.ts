import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Logger } from '@aft/config';

export interface RouterOptions {
  logger?: Logger | boolean;
  checks: { db: () => Promise<boolean>; redis: () => Promise<boolean> };
}

/**
 * Click router (hot path). Phase 0 only exposes health probes; campaign aliases,
 * landers, LP clicks and postbacks arrive in Phases 3 and 4 (docs/build/04-click-engine.md).
 */
export async function buildRouter(opts: RouterOptions): Promise<FastifyInstance> {
  const loggerInstance = typeof opts.logger === 'object' ? (opts.logger as FastifyBaseLogger) : undefined;
  const app = Fastify({
    loggerInstance,
    logger: loggerInstance ? undefined : (opts.logger ?? false),
    trustProxy: true,
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_req, reply) => {
    const [db, redis] = await Promise.all([opts.checks.db(), opts.checks.redis()]);
    return reply
      .status(db && redis ? 200 : 503)
      .send({ status: db && redis ? 'ok' : 'degraded', checks: { db, redis } });
  });
  app.get('/robots.txt', async (_req, reply) =>
    reply.type('text/plain').send('User-agent: *\nDisallow: /\n'),
  );

  // Unknown paths are a plain 404 (no campaign matched).
  app.setNotFoundHandler((_req, reply) => reply.status(404).type('text/plain').send('Not Found'));

  return app;
}
