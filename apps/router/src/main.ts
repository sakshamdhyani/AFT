import { createLogger, env } from '@aft/config';
import { createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { buildRouter } from './app.js';

const config = env();
const logger = createLogger({ name: 'router', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const redis = createRedis(config.REDIS_URL);
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

// Phase 0 runs a single process; the Node cluster (ROUTER_WORKERS) is added with the click engine in Phase 3.
const app = await buildRouter({ logger, checks: { db: () => pingDb(pool), redis: () => pingRedis(redis) } });

const shutdown = async () => {
  await app.close();
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await app.listen({ host: config.ROUTER_HOST, port: config.ROUTER_PORT });
