// One-time local setup, no Docker: creates the `aft` role and the `aft` + `aft_test`
// databases on your native PostgreSQL, and writes .env with generated secrets.
//
// Needs a PostgreSQL superuser. Either set PG_ADMIN_URL
// (e.g. postgres://postgres@127.0.0.1:5432/postgres) and PGPASSWORD, or answer the prompt.
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import readline from 'node:readline';
import pg from 'pg';

const ENV_FILE = '.env';
const rand = (n) => randomBytes(n).toString('base64url');

function readEnvFile() {
  if (!fs.existsSync(ENV_FILE)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(ENV_FILE, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
}

async function askHidden(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => {
    if (s.startsWith(question)) rl.output.write(s);
  };
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      process.stdout.write('\n');
      resolve(a);
    }),
  );
}

const existing = readEnvFile();
const existingDbUrl = existing.DATABASE_URL ? new URL(existing.DATABASE_URL) : null;
const aftPassword =
  existingDbUrl && existingDbUrl.password && existingDbUrl.password !== 'CHANGE_ME'
    ? decodeURIComponent(existingDbUrl.password)
    : rand(18);

const adminUrl = new URL(process.env.PG_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:5432/postgres');
if (!adminUrl.password && !process.env.PGPASSWORD) {
  adminUrl.password = encodeURIComponent(
    await askHidden(`Password for PostgreSQL superuser "${adminUrl.username}": `),
  );
}

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
try {
  const role = await admin.query('select 1 from pg_roles where rolname = $1', ['aft']);
  const pwLiteral = `'${aftPassword.replace(/'/g, "''")}'`;
  if (role.rowCount === 0) {
    await admin.query(`create role aft login password ${pwLiteral}`);
    console.log('created role aft');
  } else {
    await admin.query(`alter role aft with login password ${pwLiteral}`);
    console.log('role aft exists, password synced with .env');
  }
  for (const db of ['aft', 'aft_test']) {
    const r = await admin.query('select 1 from pg_database where datname = $1', [db]);
    if (r.rowCount === 0) {
      await admin.query(`create database ${db} owner aft encoding 'UTF8' template template0`);
      console.log(`created database ${db}`);
    } else {
      console.log(`database ${db} exists`);
    }
  }
} finally {
  await admin.end();
}

const host = adminUrl.hostname;
const port = adminUrl.port || '5432';
const pw = encodeURIComponent(aftPassword);
const values = {
  NODE_ENV: 'development',
  REDIS_URL: 'redis://127.0.0.1:6379/0',
  ADMIN_PATH: '/admin',
  DATA_DIR: './data',
  LOG_LEVEL: 'info',
  API_HOST: '127.0.0.1',
  API_PORT: '4000',
  ROUTER_HOST: '127.0.0.1',
  ROUTER_PORT: '4100',
  ...existing,
  DATABASE_URL: `postgres://aft:${pw}@${host}:${port}/aft`,
  TEST_DATABASE_URL: `postgres://aft:${pw}@${host}:${port}/aft_test`,
  APP_SECRET: existing.APP_SECRET || rand(64),
  ENCRYPTION_KEY: existing.ENCRYPTION_KEY || rand(32),
};
fs.writeFileSync(
  ENV_FILE,
  Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n') + '\n',
);
console.log('wrote .env\nnext: npm run db:migrate && npm run db:seed');
