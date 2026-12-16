import { spawn } from 'node:child_process';
import { e2eEnv } from '../playwright.config';

/** The worker has no HTTP port, so it is started here instead of as a webServer. */
export default async function globalSetup() {
  const worker = spawn('npx', ['tsx', '--conditions=@aft/source', 'apps/worker/src/main.ts'], {
    env: e2eEnv,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
  });
  await new Promise((r) => setTimeout(r, 3000));
  if (worker.exitCode !== null) throw new Error(`worker exited with code ${worker.exitCode}`);
  return async () => {
    try {
      process.kill(-worker.pid!, 'SIGTERM');
    } catch {
      // already gone
    }
  };
}
