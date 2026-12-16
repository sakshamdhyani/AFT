import { createLogger, env } from '@aft/config';
import { createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { buildApp } from './app.js';

const config = env();
const logger = createLogger({ name: 'api', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL);
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const app = await buildApp({
  logger,
  checks: { db: () => pingDb(pool), redis: () => pingRedis(redis) },
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.API_HOST, port: config.API_PORT });
