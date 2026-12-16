import type { Kysely } from 'kysely';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { Database } from '@aft/db';

/** Everything route handlers need, created once in main.ts (or a test). */
export interface AppDeps {
  pool: pg.Pool;
  /** Read replica for reports and logs (REPORTS_DATABASE_URL); defaults to pool. */
  reportPool?: pg.Pool;
  db: Kysely<Database>;
  /** null when Redis is not configured; every Redis use is best-effort. */
  redis: Redis | null;
  /** Root for landers and uploads (env DATA_DIR). */
  dataDir: string;
  /** Tracker origin used in links when a campaign has no domain (env TRACKER_URL). */
  trackerUrl?: string;
  /** Light argon2 settings for tests. */
  fastHashing?: boolean;
}
