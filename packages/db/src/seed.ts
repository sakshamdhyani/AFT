import type pg from 'pg';
import { seedGeoDbs } from './geo-update.js';
import { CONVERSION_TYPES, GEO_PROFILE_PRESETS, defaultSettings } from './seed-data.js';

/** Idempotent: inserts missing rows only, never overwrites what a user changed. */
export async function seed(pool: pg.Pool, log: (msg: string) => void = () => {}): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');

    let position = 0;
    for (const t of CONVERSION_TYPES) {
      await client.query(
        `insert into conversion_types
           (key, name, is_builtin, match_values, in_conversions, in_revenue, revenue_bucket, send_s2s, cap_capacity, position)
         values ($1, $2, true, $3, $4, $5, $6, $7, $8, $9)
         on conflict (key) do nothing`,
        [
          t.key,
          t.name,
          t.match_values,
          t.in_conversions,
          t.in_revenue,
          t.revenue_bucket,
          t.send_s2s,
          t.cap_capacity,
          position++,
        ],
      );
    }

    for (const p of GEO_PROFILE_PRESETS) {
      await client.query(
        `insert into geo_profiles (name, countries, is_preset) values ($1, $2, true) on conflict (name) do nothing`,
        [p.name, [...new Set(p.countries)]],
      );
    }

    await seedGeoDbs(client);

    for (const [key, value] of Object.entries(defaultSettings())) {
      await client.query(`insert into settings (key, value) values ($1, $2) on conflict (key) do nothing`, [
        key,
        JSON.stringify(value),
      ]);
    }

    await client.query('commit');
    log(
      `seeded ${CONVERSION_TYPES.length} conversion types, ${GEO_PROFILE_PRESETS.length} geo profiles, geo DBs, settings`,
    );
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}
