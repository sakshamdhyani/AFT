import { createLogger, env } from '@aft/config';
import { createPool, createRedis, pingDb, pingRedis } from '@aft/db';

/**
 * Background worker. Phase 0 runs a heartbeat that records `cron:last:heartbeat` in Redis
 * (read later by the Status page). Stream consumers and jobs arrive with their phases
 * (docs/build/09-installer-deployment-ops.md §8).
 */
const config = env();
const logger = createLogger({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const redis = createRedis(config.REDIS_URL);
redis.on('error', (err) => logger.warn({ err: err.message }, 'redis error'));

const HEARTBEAT_MS = 30_000;

async function heartbeat() {
  const [db, r] = await Promise.all([pingDb(pool), pingRedis(redis)]);
  if (r) await redis.set('cron:last:heartbeat', new Date().toISOString()).catch(() => {});
  logger.info({ db, redis: r }, 'heartbeat');
}

await heartbeat();
const timer = setInterval(() => void heartbeat(), HEARTBEAT_MS);

const shutdown = async () => {
  clearInterval(timer);
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
