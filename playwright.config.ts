import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

/**
 * End-to-end suite (Phase 9.3): the built panel, API, router and worker against a scratch database.
 *
 *   npm run build && npm run e2e
 *
 * `npm run e2e` wipes and migrates the database (e2e/prepare.ts), then starts the API (serving the
 * built panel) and the router here and the worker in e2e/global-setup.ts.
 * Needs PostgreSQL and Redis. E2E_DATABASE_URL defaults to TEST_DATABASE_URL (it is wiped).
 * E2E_CHROME_PATH runs an already-installed Chromium instead of Playwright's own download.
 */
if (existsSync('.env')) process.loadEnvFile('.env');
const dbUrl = process.env.E2E_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!dbUrl) throw new Error('Set E2E_DATABASE_URL or TEST_DATABASE_URL (the database is wiped).');

export const E2E = { api: 4310, router: 4410 };
export const e2eEnv = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: dbUrl,
  REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:6379/9',
  API_PORT: String(E2E.api),
  ROUTER_PORT: String(E2E.router),
  TRACKER_URL: `http://127.0.0.1:${E2E.router}`,
  DATA_DIR: 'e2e/.data',
  LOG_LEVEL: 'warn',
  UPDATE_CHECK: 'false',
} as Record<string, string>;

const env = e2eEnv;
const tsx = (app: string) => `npx tsx --conditions=@aft/source apps/${app}/src/main.ts`;

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E.api}`,
    trace: 'off',
    actionTimeout: 10_000,
    launchOptions: process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : {},
  },
  webServer: [
    {
      command: tsx('api'),
      url: `http://127.0.0.1:${E2E.api}/healthz`,
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: tsx('router'),
      url: `http://127.0.0.1:${E2E.router}/healthz`,
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
