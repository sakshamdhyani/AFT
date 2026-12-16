import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createLogger, env, resolveDataDir } from '@aft/config';
import { createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { MemoryStore, type ClickStore } from '@aft/engine';
import { GeoDb } from '@aft/geo';
import { buildRouter } from './app.js';
import { RouterConfig } from './config.js';
import { RedisStore } from './redis-store.js';
import { SpillWriter } from './spill.js';

const config = env();
const logger = createLogger({ name: 'router', level: config.LOG_LEVEL });
const dataDir = resolveDataDir(config.DATA_DIR);
const pool = createPool(config.DATABASE_URL, 8);
const redis = createRedis(config.REDIS_URL);
redis.on('error', () => undefined);

/** LP tokens are signed with APP_SECRET; in development a random secret is kept in DATA_DIR. */
function secret(): string {
  if (config.APP_SECRET) return config.APP_SECRET;
  const file = path.join(dataDir, '.dev-secret');
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

// Uniqueness, bindings, limits and caps live in Redis when it is reachable; otherwise in this
// process's memory (fine for one router process; install Redis before scaling out).
let store: ClickStore;
if (await pingRedis(redis)) {
  store = new RedisStore(redis);
  logger.info('click store: redis');
} else {
  store = new MemoryStore();
  logger.warn('Redis is not reachable: uniqueness, bindings and limits are kept in process memory');
}

const routerConfig = new RouterConfig(pool);
await routerConfig.start();
const sink = new SpillWriter(path.join(dataDir, 'spill'));
const geo = new GeoDb(dataDir);
if (!geo.loaded.city)
  logger.warn(
    'No geo database in DATA_DIR/geo: country, region and city stay empty until one is added (Phase 6)',
  );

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
  engine: { config: routerConfig, store, sink, dataDir, secret: secret(), geo },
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

await app.listen({ host: config.ROUTER_HOST, port: config.ROUTER_PORT });
