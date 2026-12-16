import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { ENUMS } from '@aft/shared';
import { createPool, migrate, resetSchema, seed, CONVERSION_TYPES, GEO_PROFILE_PRESETS } from './index.js';

/**
 * Runs against a real PostgreSQL database named by TEST_DATABASE_URL (it is wiped).
 * Skipped when the variable is not set.
 */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('database (integration)', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = createPool(url!, 2);
    await resetSchema(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('migrates a fresh database and is idempotent', async () => {
    const first = await migrate(pool);
    expect(first.applied.length).toBeGreaterThanOrEqual(5);
    const second = await migrate(pool);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(first.applied);
  });

  it('creates every enum with the values in @aft/shared', async () => {
    const { rows } = await pool.query<{ typname: string; labels: string[] }>(
      `select t.typname, array_agg(e.enumlabel order by e.enumsortorder)::text[] as labels
         from pg_type t join pg_enum e on e.enumtypid = t.oid group by t.typname`,
    );
    const db = Object.fromEntries(rows.map((r) => [r.typname, r.labels]));
    for (const [name, values] of Object.entries(ENUMS)) {
      expect(db[name], name).toEqual([...values]);
    }
  });

  it('seeds idempotently', async () => {
    await seed(pool);
    await seed(pool);
    const ct = await pool.query('select count(*)::int as n from conversion_types where is_builtin');
    expect(ct.rows[0].n).toBe(CONVERSION_TYPES.length);
    const gp = await pool.query('select count(*)::int as n from geo_profiles where is_preset');
    expect(gp.rows[0].n).toBe(GEO_PROFILE_PRESETS.length);
    const st = await pool.query(`select value from settings where key = 'branding'`);
    expect(st.rows[0].value.app_name).toBe('AFT');
  });

  it('enforces the campaign alias uniqueness among live campaigns', async () => {
    await pool.query(`insert into campaigns (name, alias) values ('a', 'abc')`);
    await expect(pool.query(`insert into campaigns (name, alias) values ('b', 'abc')`)).rejects.toThrow();
    await pool.query(`update campaigns set deleted_at = now() where alias = 'abc'`);
    await pool.query(`insert into campaigns (name, alias) values ('c', 'abc')`);
  });
});
