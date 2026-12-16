import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

// Integration tests read TEST_DATABASE_URL from .env when present.
if (existsSync('.env')) process.loadEnvFile('.env');

const pkg = (name: string) => fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));

// Tests import workspace packages straight from source.
export default defineConfig({
  resolve: {
    alias: {
      '@aft/config': pkg('config'),
      '@aft/shared': pkg('shared'),
      '@aft/db': pkg('db'),
      '@aft/engine': pkg('engine'),
      '@aft/geo': pkg('geo'),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
