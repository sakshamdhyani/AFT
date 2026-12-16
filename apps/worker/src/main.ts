import path from 'node:path';
import { createLogger, env, resolveDataDir } from '@aft/config';
import {
  createPool,
  createRedis,
  ensureClickPartitions,
  ingestSpill,
  pingDb,
  pingRedis,
  retention,
} from '@aft/db';

/**
 * Background worker (docs/build/09-installer-deployment-ops.md §8): loads the router's click
 * queue into PostgreSQL every second, keeps daily click partitions ahead, trims old data.
 */
const config = env();
const logger = createLogger({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const redis = createRedis(config.REDIS_URL);
redis.on('error', () => undefined);
const spillDir = path.join(resolveDataDir(config.DATA_DIR), 'spill');

let ingesting = false;
async function ingestTick() {
  if (ingesting) return;
  ingesting = true;
  try {
    const r = await ingestSpill(pool, spillDir);
    if (r.files) logger.info(r, 'clicks ingested');
  } catch (err) {
    logger.error({ err }, 'ingest failed');
  } finally {
    ingesting = false;
  }
}

async function hourly() {
  try {
    const created = await ensureClickPartitions(pool);
    const r = await retention(pool);
    logger.info({ created, ...r }, 'partitions and retention');
  } catch (err) {
    logger.error({ err }, 'partition job failed');
  }
}

async function heartbeat() {
  const [db, r] = await Promise.all([pingDb(pool), pingRedis(redis)]);
  if (r) await redis.set('cron:last:heartbeat', new Date().toISOString()).catch(() => {});
  logger.debug({ db, redis: r }, 'heartbeat');
}

await hourly();
await heartbeat();
const timers = [
  setInterval(() => void ingestTick(), 1000),
  setInterval(() => void hourly(), 3_600_000),
  setInterval(() => void heartbeat(), 30_000),
];

const shutdown = async () => {
  timers.forEach(clearInterval);
  while (ingesting) await new Promise((r) => setTimeout(r, 50));
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
