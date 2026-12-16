// Checks that the native PostgreSQL and Redis named in .env are reachable.
import net from 'node:net';
import fs from 'node:fs';

if (fs.existsSync('.env')) process.loadEnvFile('.env');

const targets = [
  ['PostgreSQL', process.env.DATABASE_URL ?? 'postgres://127.0.0.1:5432'],
  ['Redis', process.env.REDIS_URL ?? 'redis://127.0.0.1:6379'],
];

let failed = false;
for (const [name, url] of targets) {
  const u = new URL(url);
  const port = Number(u.port) || (name === 'Redis' ? 6379 : 5432);
  const ok = await new Promise((resolve) => {
    const s = net.connect({ host: u.hostname, port, timeout: 1500 }, () => {
      s.end();
      resolve(true);
    });
    s.on('error', () => resolve(false));
    s.on('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });
  console.log(`${ok ? 'OK  ' : 'DOWN'} ${name} at ${u.hostname}:${port}`);
  if (!ok) failed = true;
}
if (failed) {
  console.log('\nStart the missing service natively (see README: "Local services, no Docker").');
  process.exitCode = 1;
}
