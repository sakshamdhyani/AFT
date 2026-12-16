import { createHash, randomBytes } from 'node:crypto';
import { env } from '@aft/config';
import { createPool } from './client.js';
import { migrate, resetSchema } from './migrate.js';
import { reconcileRollups } from './reconcile.js';
import { seed } from './seed.js';

const cmd = process.argv[2];
const log = (m: string) => console.log(`[db] ${m}`);

async function main() {
  const { DATABASE_URL, NODE_ENV } = env();
  const pool = createPool(DATABASE_URL, 2);
  try {
    switch (cmd) {
      case 'migrate': {
        const r = await migrate(pool, { log });
        log(`done: ${r.applied.length} applied, ${r.skipped.length} already applied`);
        break;
      }
      case 'seed':
        await seed(pool, log);
        break;
      case 'reset': {
        if (NODE_ENV === 'production') throw new Error('Refusing to reset a production database.');
        await resetSchema(pool);
        const r = await migrate(pool, { log });
        await seed(pool, log);
        log(`reset complete: ${r.applied.length} migrations applied`);
        break;
      }
      case 'setup-token': {
        // One-time token for the first-admin page, printed by the installer (docs/build/09 §2 step 9).
        const users = await pool.query<{ n: string }>(
          'select count(*)::text as n from users where deleted_at is null',
        );
        if (Number(users.rows[0]?.n) > 0) {
          console.log('ALREADY_SET_UP');
          break;
        }
        const token = randomBytes(24).toString('base64url');
        await pool.query(
          `insert into settings (key, value) values ('setup.token_hash', $1::jsonb)
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [JSON.stringify(createHash('sha256').update(token).digest('hex'))],
        );
        console.log(token);
        break;
      }
      case 'reconcile': {
        // Rollups vs raw clicks and conversions, last N days (default 3).
        const days = Number(process.argv[3] ?? 3);
        const from = new Date(Date.now() - days * 86_400_000);
        const m = await reconcileRollups(pool, { from });
        for (const x of m)
          console.log(
            `${x.table} ${x.hour} campaign ${x.campaign_id} ${x.metric}: raw ${x.raw}, rollup ${x.rollup}`,
          );
        log(m.length ? `${m.length} mismatches` : `rollups match raw data for the last ${days} days`);
        if (m.length) process.exitCode = 1;
        break;
      }
      default:
        console.error('usage: cli.ts <migrate|seed|reset|setup-token|reconcile [days]>');
        process.exitCode = 2;
    }
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(`[db] ${(e as Error).message}`);
  process.exit(1);
});
