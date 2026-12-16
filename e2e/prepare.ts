import { rmSync } from 'node:fs';
import { createPool, migrate, resetSchema, seed } from '@aft/db';

/** Wipes and migrates the end-to-end database before the servers start. */
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run the e2e suite in production.');
const url = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set E2E_DATABASE_URL or TEST_DATABASE_URL (the database is wiped).');
const pool = createPool(url, 2);
await resetSchema(pool);
await migrate(pool);
await seed(pool);
await pool.end();
rmSync('e2e/.data', { recursive: true, force: true });
console.log('[e2e] database ready');
