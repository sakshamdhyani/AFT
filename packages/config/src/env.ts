import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url().default('postgres://aft:aft@127.0.0.1:5432/aft'),
  /** Optional read replica for reports, logs and exports (a few seconds of lag is fine there). */
  REPORTS_DATABASE_URL: z.string().url().optional(),
  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379/0'),
  APP_SECRET: z.string().min(32).optional(),
  ENCRYPTION_KEY: z.string().min(32).optional(),
  /** This server's public address(es), comma-separated (IPv4, IPv6). Domains must point here. */
  PUBLIC_IP: z.string().optional(),
  /** Where Caddy terminates TLS; the domain check handshakes here to trigger and read certificates. */
  TLS_PROBE_ADDR: z.string().default('127.0.0.1:443'),
  ADMIN_PATH: z.string().startsWith('/').default('/admin'),
  DATA_DIR: z.string().default('./data'),
  /** Folder with your own IP database files (bots/, geoip/); DATA_DIR/ip-files by default. */
  IP_FILES_DIR: z.string().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  ROUTER_HOST: z.string().default('127.0.0.1'),
  ROUTER_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  /** This router's number inside every subid (0-63). Routers running side by side each need their own. */
  AFT_ROUTER_ID: z.coerce.number().int().min(0).max(63).default(0),
  /** Public tracker origin for campaign links when no domain is set, e.g. https://track.example.com. */
  TRACKER_URL: z.string().url().optional(),
  /** Let S2S postbacks reach private and loopback addresses (development only). */
  S2S_ALLOW_PRIVATE: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /** GitHub repository (owner/name) whose releases Maintenance → Update AFT offers. */
  AFT_RELEASE_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .default('sakshamdhyani/AFT'),
  /** Daily check for a newer release (one request to api.github.com). */
  UPDATE_CHECK: z
    .enum(['true', 'false', '1', '0'])
    .default('true')
    .transform((v) => v === 'true' || v === '1'),
  /** Reserved (docs/build/01 §): not read yet; a router is one process and needs its own AFT_ROUTER_ID. */
  ROUTER_WORKERS: z.union([z.literal('auto'), z.coerce.number().int().min(1)]).default('auto'),
  /** Click API calls per token per minute, per router process (0 = no limit). */
  CLICK_API_RATE: z.coerce.number().int().min(0).default(6000),
});

export type Env = z.infer<typeof envSchema>;

/** Parse and validate environment variables. Throws with a readable list of problems. */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production') {
    const missing = (['APP_SECRET', 'ENCRYPTION_KEY'] as const).filter((k) => !env[k]);
    if (missing.length) throw new Error(`Missing required production settings: ${missing.join(', ')}`);
  }
  return env;
}

/** Folder the user copies IP database files into. */
export function resolveIpFilesDir(dataDir: string): string {
  return env().IP_FILES_DIR ?? path.join(dataDir, 'ip-files');
}

let cached: Env | undefined;

/** Lazily parsed, process-wide env. */
export function env(): Env {
  cached ??= parseEnv();
  return cached;
}

/**
 * Absolute DATA_DIR. A relative value is taken from the repository root (the nearest folder
 * up from the working directory whose package.json has workspaces), so the api, router and
 * worker share one folder even though npm starts each in its own app directory.
 */
export function resolveDataDir(dir: string = env().DATA_DIR, cwd: string = process.cwd()): string {
  if (path.isAbsolute(dir)) return dir;
  let cur = cwd;
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(cur, 'package.json'), 'utf8')) as {
        workspaces?: unknown;
      };
      if (pkg.workspaces) return path.resolve(cur, dir);
    } catch {
      // no package.json here
    }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(cwd, dir);
    cur = up;
  }
}
