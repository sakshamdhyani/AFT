import path from 'node:path';
import { appSecret, createLogger, encryptionKey, env, resolveDataDir } from '@aft/config';
import {
  checkDueDomains,
  cleanupExports,
  defaultDomainCheckDeps,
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
  resetStuckGeoDownloads,
  retention,
  purgeArchive,
  runGeoUpdates,
} from '@aft/db';

/**
 * Background worker (docs/build/09-installer-deployment-ops.md §8): loads the router's click
 * and postback queue into PostgreSQL every second, sends S2S postbacks, retries postbacks
 * that arrived before their click, writes report exports, refreshes currency rates, checks domains (DNS and
 * certificates), keeps geo databases up to date, keeps partitions ahead and trims old data.
 */
const config = env();
const logger = createLogger({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const redis = createRedis(config.REDIS_URL);
redis.on('error', () => undefined);
const dataDir = resolveDataDir(config.DATA_DIR);
const spillDir = path.join(dataDir, 'spill');
const publicIps = (config.PUBLIC_IP ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const domainDeps = defaultDomainCheckDeps({
  publicIps,
  secret: appSecret(dataDir, config.APP_SECRET),
  tlsAddr: config.TLS_PROBE_ADDR,
});
const geoKey = encryptionKey(dataDir, config.ENCRYPTION_KEY);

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

let checkingDomains = false;
async function domainTick() {
  if (checkingDomains) return;
  checkingDomains = true;
  try {
    const r = await checkDueDomains(pool, domainDeps);
    if (r.checked) logger.info(r, 'domains checked');
  } catch (err) {
    logger.error({ err }, 'domain check failed');
  } finally {
    checkingDomains = false;
  }
}

let geoBusy = false;
async function geoTick(requestedOnly: boolean) {
  if (geoBusy) return;
  geoBusy = true;
  try {
    const r = await runGeoUpdates(pool, { dataDir, key: geoKey, requestedOnly });
    if (r.updated.length) logger.info({ updated: r.updated }, 'geo databases updated');
    for (const f of r.failed) logger.warn(f, 'geo database update failed');
  } catch (err) {
    logger.error({ err }, 'geo update loop failed');
  } finally {
    geoBusy = false;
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
  void geoTick(false);
  try {
    const created = [...(await ensureClickPartitions(pool)), ...(await ensureConversionPartitions(pool))];
    const r = await retention(pool);
    const exportsRemoved = await cleanupExports(pool, dataDir);
    const archivePurged = await purgeArchive(pool, dataDir);
    logger.info({ created, ...r, exportsRemoved, archivePurged }, 'partitions and retention');
  } catch (err) {
    logger.error({ err }, 'partition job failed');
  }
}

async function heartbeat() {
  const [db, r] = await Promise.all([pingDb(pool), pingRedis(redis)]);
  if (r) await redis.set('cron:last:heartbeat', new Date().toISOString()).catch(() => {});
  logger.debug({ db, redis: r }, 'heartbeat');
}

if (!publicIps.length)
  logger.warn('PUBLIC_IP is not set: domains are checked by asking the router through the domain instead');
await resetStuckGeoDownloads(pool).catch((err) => logger.error({ err }, 'geo reset failed'));
await hourly();
await heartbeat();
const timers = [
  setInterval(() => void ingestTick(), 1000),
  setInterval(() => void s2sTick(), 2000),
  setInterval(() => void exportTick(), 3000),
  setInterval(() => void domainTick(), 15_000),
  setInterval(() => void geoTick(true), 5000),
  setInterval(() => void hourly(), 3_600_000),
  setInterval(() => void heartbeat(), 30_000),
];

const shutdown = async () => {
  timers.forEach(clearInterval);
  while (ingesting || sending || exporting || checkingDomains) await new Promise((r) => setTimeout(r, 50));
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
