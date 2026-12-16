import { env } from '@aft/config';
import { createPool } from './client.js';
import { migrate, resetSchema } from './migrate.js';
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
      default:
        console.error('usage: cli.ts <migrate|seed|reset>');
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
