import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger, env, resolveDataDir } from '@aft/config';
import { createDb, createPool, createRedis, pingDb, pingRedis } from '@aft/db';
import { buildApp } from './app.js';
import { issueSetupToken, needsSetup } from './routes/setup.js';

const config = env();
const trackerUrl =
  config.TRACKER_URL ??
  (config.NODE_ENV === 'development' ? `http://localhost:${config.ROUTER_PORT}` : undefined);
const logger = createLogger({ name: 'api', level: config.LOG_LEVEL });
const pool = createPool(config.DATABASE_URL);
const reportPool = config.REPORTS_DATABASE_URL ? createPool(config.REPORTS_DATABASE_URL) : undefined;
const db = createDb(pool);
const redis = createRedis(config.REDIS_URL);
let lastRedisWarn = 0;
redis.on('error', (err) => {
  if (Date.now() - lastRedisWarn > 60_000) {
    lastRedisWarn = Date.now();
    logger.warn({ err: err.message }, 'redis unavailable (sessions fall back to PostgreSQL)');
  }
});

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, '../../web/dist');
/** Release builds carry a VERSION file at the root; a source checkout falls back to package.json. */
function readVersion(): string {
  for (const [file, pick] of [
    ['../../../VERSION', (t: string) => t.trim()],
    ['../../../package.json', (t: string) => (JSON.parse(t) as { version: string }).version],
  ] as const) {
    try {
      return pick(readFileSync(path.resolve(here, file), 'utf8'));
    } catch {
      // try the next one
    }
  }
  return 'dev';
}

const app = await buildApp({
  logger,
  deps: { pool, reportPool, db, redis, dataDir: resolveDataDir(config.DATA_DIR), trackerUrl },
  checks: { db: () => pingDb(pool), redis: () => pingRedis(redis) },
  webDist,
  version: readVersion(),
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
  // In production the token comes from `aft setup-token` (the installer prints it); issuing one here
  // on every restart would cancel the link the installer printed.
  const deps = { pool, db, redis, dataDir: resolveDataDir(config.DATA_DIR) };
  if (config.NODE_ENV === 'production') {
    if (await needsSetup(deps))
      logger.warn('No users yet. Run `sudo aft setup-token` for the first-admin link.');
  } else {
    const token = await issueSetupToken(deps);
    if (token)
      logger.info(
        `No users yet. Create the first administrator at http://localhost:5173/admin/setup?token=${token} (dev) ` +
          `or http://<server>/admin/setup?token=${token}`,
      );
  }
} catch (err) {
  logger.error({ err }, 'could not check setup state (is the database migrated?)');
}
