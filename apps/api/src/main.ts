import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, env, resolveDataDir } from '@aft/config';
import { createDb, createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { buildApp } from './app.js';
import { issueSetupToken } from './routes/setup.js';

const config = env();
const trackerUrl =
  config.TRACKER_URL ??
  (config.NODE_ENV === 'development' ? `http://localhost:${config.ROUTER_PORT}` : undefined);
const logger = createLogger({ name: 'api', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL);
const db = createDb(pool);
const redis = createRedis(config.REDIS_URL);
let lastRedisWarn = 0;
redis.on('error', (err) => {
  if (Date.now() - lastRedisWarn > 60_000) {
    lastRedisWarn = Date.now();
    logger.warn({ err: err.message }, 'redis unavailable (sessions fall back to PostgreSQL)');
  }
});

const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

const app = await buildApp({
  logger,
  deps: { pool, db, redis, dataDir: resolveDataDir(config.DATA_DIR), trackerUrl },
  checks: { db: () => pingDb(pool), redis: () => pingRedis(redis) },
  webDist,
});

const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  await app.close();
  await db.destroy();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.API_HOST, port: config.API_PORT });

try {
  const token = await issueSetupToken({ pool, db, redis, dataDir: resolveDataDir(config.DATA_DIR) });
  if (token) {
    logger.info(
      `No users yet. Create the first administrator at http://localhost:5173/admin/setup?token=${token} (dev) ` +
        `or http://<server>/admin/setup?token=${token}`,
    );
  }
} catch (err) {
  logger.error({ err }, 'could not check setup state (is the database migrated?)');
}
