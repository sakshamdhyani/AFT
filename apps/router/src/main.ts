import path from 'node:path';
import { appSecret, createLogger, env, resolveDataDir } from '@aft/config';
import { createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { MemoryStore, setRouterId, subidsReady, type ClickStore } from '@aft/engine';
import { GeoDb } from '@aft/geo';
import { buildRouter } from './app.js';
import { RouterConfig } from './config.js';
import { RedisStore } from './redis-store.js';
import { ResilientStore } from './resilient-store.js';
import { SpillWriter } from './spill.js';

const config = env();
const logger = createLogger({ name: 'router', level: config.LOG_LEVEL });
// Subids are time + router number + counter; see packages/engine/src/subid.ts.
setRouterId(config.AFT_ROUTER_ID);
const dataDir = resolveDataDir(config.DATA_DIR);
const pool = createPool(config.DATABASE_URL, 8);
const redis = createRedis(config.REDIS_URL);
redis.on('error', () => undefined);

// Uniqueness, bindings, limits and caps live in Redis when it is reachable; otherwise in this
// process's memory (fine for one router process; install Redis before scaling out).
let store: ClickStore;
if (await pingRedis(redis)) {
  store = new ResilientStore(new RedisStore(redis), new MemoryStore(), (err) =>
    logger.warn({ err }, 'Redis call failed: using process memory until it answers again'),
  );
  logger.info('click store: redis');
} else {
  store = new MemoryStore();
  logger.warn('Redis is not reachable: uniqueness, bindings and limits are kept in process memory');
}

const routerConfig = new RouterConfig(pool);
await routerConfig.start();
const sink = new SpillWriter(path.join(dataDir, 'spill'));
// Geo readers follow the geo_dbs table: a new file from the worker or an upload is opened on
// the next config reload and the old one closed 30 s later (docs/build/07 §5.3).
const geo = new GeoDb(dataDir);
const syncGeo = () => {
  const changed = geo.sync(routerConfig.geoDbs, routerConfig.geoSources);
  if (changed.length) logger.info({ changed, installed: geo.installed }, 'geo databases loaded');
  for (const [code, error] of geo.errors) logger.warn({ code, error }, 'geo database could not be opened');
};
syncGeo();
routerConfig.onReload.push(syncGeo);
if (!geo.loaded.city)
  logger.warn('No geo database installed: country, region and city stay empty (Settings → Geo DBs)');

// Offer cap counts are kept by the worker in offer_caps; copy recent days into the click store.
async function syncCaps() {
  try {
    const r = await pool.query<{ offer_id: string; day: string; count: number }>(
      `select offer_id::text, day::text, count from offer_caps where day >= current_date - 1`,
    );
    for (const c of r.rows) await store.setCount(`cap:${c.offer_id}:${c.day}`, c.count, 3 * 86_400);
  } catch (err) {
    logger.warn({ err }, 'offer cap sync failed');
  }
}
await syncCaps();
const capTimer = setInterval(() => void syncCaps(), 5000);

const app = await buildRouter({
  logger,
  checks: { db: () => pingDb(pool), redis: () => pingRedis(redis) },
  engine: {
    config: routerConfig,
    store,
    sink,
    dataDir,
    secret: appSecret(dataDir, config.APP_SECRET),
    geo,
    clickApiRate: config.CLICK_API_RATE,
  },
});

const shutdown = async () => {
  await app.close();
  routerConfig.stop();
  clearInterval(capTimer);
  sink.close();
  await pool.end();
  redis.disconnect();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

await subidsReady();
await app.listen({ host: config.ROUTER_HOST, port: config.ROUTER_PORT });
