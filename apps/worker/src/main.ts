import path from 'node:path';
import { createLogger, env, resolveDataDir } from '@aft/config';
import {
  cleanupExports,
  createPool,
  createRedis,
  ensureClickPartitions,
  ensureConversionPartitions,
  refreshRates,
  retryPostbacks,
  sendDueS2s,
  ingestSpill,
  pingDb,
  pingRedis,
  processExports,
  retention,
} from '@aft/db';

/**
 * Background worker (docs/build/09-installer-deployment-ops.md §8): loads the router's click
 * and postback queue into PostgreSQL every second, sends S2S postbacks, retries postbacks
 * that arrived before their click, writes report exports, refreshes currency rates, keeps partitions ahead and
 * trims old data.
 */
const config = env();
const logger = createLogger({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const redis = createRedis(config.REDIS_URL);
redis.on('error', () => undefined);
const dataDir = resolveDataDir(config.DATA_DIR);
const spillDir = path.join(dataDir, 'spill');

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

let sending = false;
async function s2sTick() {
  if (sending) return;
  sending = true;
  try {
    const r = await sendDueS2s(pool, { allowPrivate: config.S2S_ALLOW_PRIVATE });
    if (r.sent || r.retry || r.failed) logger.info(r, 'S2S postbacks');
    const p = await retryPostbacks(pool);
    if (p.done || p.dropped) logger.info(p, 'postback retries');
  } catch (err) {
    logger.error({ err }, 'S2S / retry loop failed');
  } finally {
    sending = false;
  }
}

let exporting = false;
async function exportTick() {
  if (exporting) return;
  exporting = true;
  try {
    const n = await processExports(pool, dataDir);
    if (n) logger.info({ exports: n }, 'report exports written');
  } catch (err) {
    logger.error({ err }, 'export loop failed');
  } finally {
    exporting = false;
  }
}

async function rates() {
  try {
    const n = await refreshRates(pool);
    if (n) logger.info({ rates: n }, 'currency rates updated');
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'currency rates not updated');
  }
}

async function hourly() {
  await rates();
  try {
    const created = [...(await ensureClickPartitions(pool)), ...(await ensureConversionPartitions(pool))];
    const r = await retention(pool);
    const exportsRemoved = await cleanupExports(pool, dataDir);
    logger.info({ created, ...r, exportsRemoved }, 'partitions and retention');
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
  setInterval(() => void s2sTick(), 2000),
  setInterval(() => void exportTick(), 3000),
  setInterval(() => void hourly(), 3_600_000),
  setInterval(() => void heartbeat(), 30_000),
];

const shutdown = async () => {
  timers.forEach(clearInterval);
  while (ingesting || sending || exporting) await new Promise((r) => setTimeout(r, 50));
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
