import { spawn, spawnSync } from 'node:child_process';
import { e2eEnv } from '../playwright.config';

/** The worker has no HTTP port, so it is started here instead of as a webServer. */
export default async function globalSetup() {
  const worker = spawn('npx', ['tsx', '--conditions=@aft/source', 'apps/worker/src/main.ts'], {
    env: e2eEnv,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: process.platform !== 'win32',
    shell: process.platform === 'win32', // npx is npx.cmd there
  });
  await new Promise((r) => setTimeout(r, 3000));
  if (worker.exitCode !== null) throw new Error(`worker exited with code ${worker.exitCode}`);
  // Wait for the worker to exit, so nothing writes to the database after the suite.
  return async () => {
    if (worker.exitCode !== null) return;
    const exited = new Promise((r) => worker.once('exit', r));
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(worker.pid), '/t', '/f']);
      else process.kill(-worker.pid!, 'SIGTERM');
    } catch {
      return;
    }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000))]);
  };
}
