import path from 'node:path';
import { appSecret, createLogger, encryptionKey, env, resolveDataDir, resolveIpFilesDir } from '@aft/config';
import {
  checkDueDomains,
  cleanupExports,
  defaultDomainCheckDeps,
  createPool,
  createRedis,
  ensureClickPartitions,
  ensureConversionPartitions,
  refreshDailyRates,
  retryPostbacks,
  sendDueS2s,
  ingestSpill,
  requeueFailedSpill,
  JobTracker,
  pingDb,
  pingRedis,
  processExports,
  resetStuckGeoDownloads,
  retention,
  purgeArchive,
  runGeoUpdates,
  syncIpFiles,
  checkLatestRelease,
  runDueCostSyncs,
  runAdsetRules,
  sendDueIntegrations,
} from '@aft/db';
import { createFolders } from '@aft/geo';

/**
 * Background worker (docs/build/09-installer-deployment-ops.md §8): loads the router's click
 * and postback queue into PostgreSQL every second, sends S2S postbacks, retries postbacks
 * that arrived before their click, writes report exports, refreshes currency rates, checks domains (DNS and
 * certificates), imports ad platform costs and sends conversions to ad platforms, pauses Facebook ad sets that cross their campaign's rules, keeps geo databases up to date, keeps partitions ahead and trims old data.
 */
const config = env();
const logger = createLogger({ name: 'worker', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL, 4);
const readPool = config.REPORTS_DATABASE_URL ? createPool(config.REPORTS_DATABASE_URL, 2) : pool;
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
const jobs = new JobTracker();

let ingesting = false;
async function ingestTick() {
  if (ingesting) return;
  ingesting = true;
  try {
    const r = await jobs.track('ingest', () => ingestSpill(pool, spillDir));
    if (r.files) logger.info(r, 'clicks ingested');
    if (r.setAside)
      logger.warn(
        { events: r.setAside, dir: spillDir },
        'events refused by PostgreSQL, kept in .failed files',
      );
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
    const { r, p } = await jobs.track('s2s', async () => ({
      r: await sendDueS2s(pool, { allowPrivate: config.S2S_ALLOW_PRIVATE }),
      p: await retryPostbacks(pool),
    }));
    if (r.sent || r.retry || r.failed) logger.info(r, 'S2S postbacks');
    if (p.done || p.dropped) logger.info(p, 'postback retries');
  } catch (err) {
    logger.error({ err }, 'S2S / retry loop failed');
  } finally {
    sending = false;
  }
}

let integrating = false;
async function integrationTick() {
  if (integrating) return;
  integrating = true;
  try {
    const { costs, sent } = await jobs.track('integrations', async () => ({
      costs: await runDueCostSyncs(pool, { key: geoKey }),
      sent: await sendDueIntegrations(pool, { key: geoKey }),
    }));
    if (costs.synced) logger.info({ synced: costs.synced }, 'integration costs imported');
    for (const f of costs.failed) logger.warn(f, 'integration cost import failed');
    if (sent.sent || sent.retry || sent.failed) logger.info(sent, 'conversions sent to ad platforms');
  } catch (err) {
    logger.error({ err }, 'integration loop failed');
  } finally {
    integrating = false;
  }
}

let checkingRules = false;
async function rulesTick() {
  if (checkingRules) return;
  checkingRules = true;
  try {
    const r = await jobs.track('adset-rules', () => runAdsetRules(pool, { key: geoKey }));
    const paused = r.results.reduce((n, x) => n + x.paused, 0);
    if (paused) logger.info({ paused }, 'ad sets paused by rules');
    for (const x of r.results.filter((x) => x.error)) logger.warn(x, 'ad set rule check failed');
    if (r.alerts.failed) logger.warn(r.alerts, 'Telegram alerts failed');
  } catch (err) {
    logger.error({ err }, 'ad set rules loop failed');
  } finally {
    checkingRules = false;
  }
}

let exporting = false;
async function exportTick() {
  if (exporting) return;
  exporting = true;
  try {
    const n = await jobs.track('exports', () => processExports(pool, dataDir, 2, readPool));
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
    const r = await jobs.track('domains', () => checkDueDomains(pool, domainDeps));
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
    const run = () => runGeoUpdates(pool, { dataDir, key: geoKey, requestedOnly });
    const r = requestedOnly ? await run() : await jobs.track('geo', run);
    if (r.updated.length) logger.info({ updated: r.updated }, 'geo databases updated');
    for (const f of r.failed) logger.warn(f, 'geo database update failed');
  } catch (err) {
    logger.error({ err }, 'geo update loop failed');
  } finally {
    geoBusy = false;
  }
}

const ipFilesDir = resolveIpFilesDir(dataDir);
let ipFilesBusy = false;
async function ipFilesTick() {
  if (ipFilesBusy) return;
  ipFilesBusy = true;
  try {
    const r = await jobs.track('ip_files', () => syncIpFiles(pool, { dataDir, filesDir: ipFilesDir }));
    if (r.updated.length) logger.info({ updated: r.updated }, 'IP files installed');
    for (const f of r.failed) logger.warn(f, 'IP file not used');
  } catch (err) {
    logger.error({ err }, 'IP files check failed');
  } finally {
    ipFilesBusy = false;
  }
}

async function rates() {
  try {
    const r = await jobs.track('rates', () => refreshDailyRates(pool, { key: geoKey }));
    if (r.written) logger.info({ rates: r.written }, 'currency rates updated');
    if (r.error) logger.warn({ err: r.error }, 'exchangerate.host rates not updated');
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'currency rates not updated');
  }
}

let lastVersionCheck = 0;
async function versionCheck() {
  if (!config.UPDATE_CHECK || Date.now() - lastVersionCheck < 86_400_000 - 60_000) return;
  lastVersionCheck = Date.now();
  try {
    const r = await jobs.track('version_check', () => checkLatestRelease(pool, config.AFT_RELEASE_REPO));
    logger.info({ latest: r.version }, 'version check');
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : err }, 'version check failed');
  }
}

async function hourly() {
  await rates();
  void versionCheck();
  void geoTick(false);
  try {
    const out = await jobs.track('maintenance', async () => {
      const created = [...(await ensureClickPartitions(pool)), ...(await ensureConversionPartitions(pool))];
      const r = await retention(pool);
      const exportsRemoved = await cleanupExports(pool, dataDir);
      const archivePurged = await purgeArchive(pool, dataDir);
      return { created, ...r, exportsRemoved, archivePurged };
    });
    logger.info(out, 'partitions and retention');
  } catch (err) {
    logger.error({ err }, 'partition job failed');
  }
}

async function heartbeat() {
  const [db, r] = await jobs.track('heartbeat', () => Promise.all([pingDb(pool), pingRedis(redis)]));
  if (r) await redis.set('cron:last:heartbeat', new Date().toISOString()).catch(() => {});
  await jobs.flush(pool).catch((err) => logger.warn({ err }, 'job stats not saved'));
  logger.debug({ db, redis: r }, 'heartbeat');
}

if (!publicIps.length)
  logger.warn('PUBLIC_IP is not set: domains are checked by asking the router through the domain instead');
// Events set aside earlier get another try: older versions also set aside good files during an outage.
await requeueFailedSpill(spillDir)
  .then((files) => files && logger.info({ files }, 'set-aside click files queued again'))
  .catch((err) => logger.error({ err }, 'set-aside click files not queued'));
await createFolders(ipFilesDir).catch((err) => logger.warn({ err }, 'IP files folder not created'));
await resetStuckGeoDownloads(pool).catch((err) => logger.error({ err }, 'geo reset failed'));
await hourly();
await heartbeat();
const timers = [
  setInterval(() => void ingestTick(), 1000),
  setInterval(() => void s2sTick(), 2000),
  setInterval(() => void exportTick(), 3000),
  setInterval(() => void domainTick(), 15_000),
  setInterval(() => void integrationTick(), 10_000),
  setInterval(() => void rulesTick(), 60_000),
  setInterval(() => void geoTick(true), 5000),
  setInterval(() => void ipFilesTick(), 15_000),
  setInterval(() => void hourly(), 3_600_000),
  setInterval(() => void heartbeat(), 30_000),
];

const shutdown = async () => {
  timers.forEach(clearInterval);
  while (ingesting || sending || exporting || checkingDomains || integrating)
    await new Promise((r) => setTimeout(r, 50));
  await jobs.flush(pool).catch(() => undefined);
  await pool.end();
  if (readPool !== pool) await readPool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
