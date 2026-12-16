import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { env } from '@aft/config';
import { JOB_SCHEDULE } from '@aft/db';
import type { AppDeps } from '../deps.js';
import { requireAdmin } from '../auth/plugin.js';
import { isLoopback } from './domains.js';

/** Maintenance → Status (docs/AFT-UI-spec.md §8.11, docs/build/09 §6) and a Prometheus /metrics. */

/** Bytes and files under a folder, giving up after `limit` entries. */
async function dirSize(
  dir: string,
  limit = 200_000,
): Promise<{ bytes: number; files: number; partial: boolean }> {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let entries;
    try {
      entries = await readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (files >= limit) return { bytes, files, partial: true };
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) {
        files++;
        bytes += await stat(p)
          .then((s) => s.size)
          .catch(() => 0);
      }
    }
  }
  return { bytes, files, partial: false };
}

/** CPU times from /proc/stat (Linux); steal is time the hypervisor gave to other guests. */
async function cpuTimes(): Promise<{ total: number; steal: number; idle: number } | null> {
  try {
    const line = (await readFile('/proc/stat', 'utf8')).split('\n')[0]!;
    const v = line.trim().split(/\s+/).slice(1).map(Number);
    return { total: v.reduce((a, b) => a + b, 0), idle: (v[3] ?? 0) + (v[4] ?? 0), steal: v[7] ?? 0 };
  } catch {
    return null;
  }
}
let lastCpu: { at: number; t: { total: number; steal: number; idle: number } } | null = null;
async function cpuUsage(): Promise<{ busy_pct: number; steal_pct: number } | null> {
  let a = lastCpu;
  if (!a || Date.now() - a.at > 60_000) {
    const t = await cpuTimes();
    if (!t) return null;
    a = { at: Date.now(), t };
    await new Promise((r) => setTimeout(r, 250));
  }
  const b = await cpuTimes();
  if (!b) return null;
  lastCpu = { at: Date.now(), t: b };
  const dt = b.total - a.t.total;
  if (dt <= 0) return null;
  return {
    busy_pct: Math.round((1 - (b.idle - a.t.idle) / dt) * 1000) / 10,
    steal_pct: Math.round(((b.steal - a.t.steal) / dt) * 1000) / 10,
  };
}

async function memory(): Promise<{ total: number; available: number }> {
  try {
    const m = await readFile('/proc/meminfo', 'utf8');
    const kb = (k: string) => Number(m.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1] ?? 0) * 1024;
    return { total: kb('MemTotal'), available: kb('MemAvailable') };
  } catch {
    return { total: os.totalmem(), available: os.freemem() };
  }
}

async function spillBacklog(dataDir: string): Promise<{ files: number; bytes: number }> {
  const s = await dirSize(path.join(dataDir, 'spill'), 50_000);
  return { files: s.files, bytes: s.bytes };
}

export async function collectStatus(deps: AppDeps, version: string) {
  const cfg = env();
  const dataDir = deps.dataDir;
  const [db, counts, queues, jobs, spill, disk, mem, cpu, router] = await Promise.all([
    deps.pool.query<{ size: string; version: string; connections: number }>(
      `select pg_database_size(current_database())::text as size, current_setting('server_version') as version,
              (select count(*)::int from pg_stat_activity where datname = current_database()) as connections`,
    ),
    deps.pool.query<{ clicks_est: string; conv_est: string; clicks_today: string; conv_today: string }>(
      `select
         (select coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint::text from pg_inherits i join pg_class c on c.oid = i.inhrelid
            join pg_class p on p.oid = i.inhparent where p.relname = 'clicks') as clicks_est,
         (select coalesce(sum(greatest(c.reltuples, 0)), 0)::bigint::text from pg_inherits i join pg_class c on c.oid = i.inhrelid
            join pg_class p on p.oid = i.inhparent where p.relname = 'conversions') as conv_est,
         (select coalesce(sum(clicks), 0)::text from stats_hourly where hour >= date_trunc('day', now())) as clicks_today,
         (select count(*)::text from conversions where created_at >= date_trunc('day', now())) as conv_today`,
    ),
    deps.pool.query<{ s2s: number; retries: number; exports: number; geo: number; domains: number }>(
      `select (select count(*)::int from s2s_jobs where status = 'pending') as s2s,
              (select count(*)::int from postback_retry) as retries,
              (select count(*)::int from exports where status in ('queued', 'running')) as exports,
              (select count(*)::int from geo_dbs where status = 'downloading' or update_requested_at is not null) as geo,
              (select count(*)::int from domains where deleted_at is null and next_check_at <= now()) as domains`,
    ),
    deps.pool.query<{
      name: string;
      last_run_at: Date;
      last_ok_at: Date | null;
      last_error: string | null;
      last_error_at: Date | null;
      last_ms: number;
      runs: string;
      failures: string;
    }>('select * from job_runs order by name'),
    spillBacklog(dataDir),
    statfs(dataDir).catch(() => null),
    memory(),
    cpuUsage(),
    fetch(`http://${cfg.ROUTER_HOST}:${cfg.ROUTER_PORT}/readyz`, { signal: AbortSignal.timeout(1500) })
      .then((r) => r.ok)
      .catch(() => false),
  ]);
  const redisOk = deps.redis
    ? await deps.redis
        .ping()
        .then(() => true)
        .catch(() => false)
    : null;
  const sizes = Object.fromEntries(
    await Promise.all(
      (['exports', 'landers', 'offers', 'geo', 'logs'] as const).map(
        async (d) => [d, await dirSize(path.join(dataDir, d))] as const,
      ),
    ),
  );

  const now = Date.now();
  const byName = new Map(jobs.rows.map((j) => [j.name, j]));
  const jobList = Object.entries(JOB_SCHEDULE).map(([name, sched]) => {
    const j = byName.get(name);
    const age = j ? (now - new Date(j.last_run_at).getTime()) / 1000 : null;
    // Jobs that run hourly or slower get 25 % slack; fast loops get 3 runs plus the 30 s flush.
    const limit = sched.every >= 3600 ? sched.every * 1.25 : sched.every * 3 + 60;
    return {
      name,
      label: sched.label,
      every_s: sched.every,
      last_run_at: j?.last_run_at ?? null,
      last_ok_at: j?.last_ok_at ?? null,
      last_error: j?.last_error ?? null,
      last_error_at: j?.last_error_at ?? null,
      last_ms: j?.last_ms ?? null,
      runs: Number(j?.runs ?? 0),
      failures: Number(j?.failures ?? 0),
      state: !j
        ? 'never'
        : age! > limit
          ? 'stale'
          : j.last_error_at && j.last_error_at >= j.last_run_at
            ? 'error'
            : 'ok',
    };
  });
  const c = counts.rows[0]!;
  const q = queues.rows[0]!;
  return {
    version,
    node: process.versions.node,
    postgres: db.rows[0]!.version,
    services: {
      api: true,
      router: router,
      worker: jobList.find((j) => j.name === 'heartbeat')?.state === 'ok',
      redis: redisOk,
    },
    totals: {
      clicks: Number(c.clicks_est),
      conversions: Number(c.conv_est),
      clicks_today: Number(c.clicks_today),
      conversions_today: Number(c.conv_today),
    },
    queues: {
      processing: spill.files,
      processing_bytes: spill.bytes,
      s2s_pending: q.s2s,
      postback_retries: q.retries,
      exports: q.exports,
      geo_downloads: q.geo,
      domains_due: q.domains,
    },
    jobs: jobList,
    storage: {
      data_dir: dataDir,
      disk_total: disk ? disk.blocks * disk.bsize : null,
      disk_free: disk ? disk.bavail * disk.bsize : null,
      db_size: Number(db.rows[0]!.size),
      db_connections: db.rows[0]!.connections,
      dirs: sizes,
    },
    system: {
      hostname: os.hostname(),
      platform: `${os.type()} ${os.release()} (${os.arch()})`,
      cpus: os.cpus().length,
      load: os.loadavg(),
      cpu_busy_pct: cpu?.busy_pct ?? null,
      cpu_steal_pct: cpu?.steal_pct ?? null,
      mem_total: mem.total,
      mem_available: mem.available,
      uptime_s: Math.round(os.uptime()),
      api_uptime_s: Math.round(process.uptime()),
    },
    checked_at: new Date().toISOString(),
  };
}

export const maintenanceRoutes: FastifyPluginAsync<{ deps: AppDeps; version: string }> = async (
  app,
  { deps, version },
) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/maintenance/status', { preValidation: requireAdmin, schema: { tags: ['maintenance'] } }, async () =>
    collectStatus(deps, version),
  );
};

/**
 * Prometheus text format at /metrics. The api listens on 127.0.0.1 and Caddy forwards only /admin,
 * so this is reachable from the server itself; other callers get 404 as well.
 */
export const metricsRoute: FastifyPluginAsync<{ deps: AppDeps; version: string }> = async (
  app,
  { deps, version },
) => {
  app.get('/metrics', { schema: { hide: true } }, async (req, reply) => {
    const ip = req.socket.remoteAddress ?? '';
    if (!isLoopback(ip.replace(/^::ffff:/, '')) || req.headers['x-forwarded-for'])
      return reply.status(404).type('text/plain').send('Not Found');
    const s = await collectStatus(deps, version);
    const lines: string[] = [];
    const g = (name: string, help: string, value: number | null | boolean, labels = '') => {
      if (value === null) return;
      if (!lines.some((l) => l.startsWith(`# HELP ${name} `)))
        lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`);
      lines.push(`${name}${labels} ${typeof value === 'boolean' ? (value ? 1 : 0) : value}`);
    };
    g('aft_info', 'AFT version', 1, `{version="${version}",node="${s.node}",postgres="${s.postgres}"}`);
    for (const [k, v] of Object.entries(s.services))
      g('aft_service_up', 'Service answers its health check', v, `{service="${k}"}`);
    g('aft_clicks_today', 'Clicks since midnight (server time)', s.totals.clicks_today);
    g('aft_conversions_today', 'Conversions since midnight (server time)', s.totals.conversions_today);
    g('aft_clicks_total_estimate', 'Stored clicks (planner estimate)', s.totals.clicks);
    for (const [k, v] of Object.entries(s.queues))
      g('aft_queue', 'Items waiting in a queue', v, `{queue="${k}"}`);
    for (const j of s.jobs) {
      if (j.last_run_at)
        g(
          'aft_job_last_run_seconds',
          'Seconds since a worker job last ran',
          Math.round((Date.now() - new Date(j.last_run_at).getTime()) / 1000),
          `{job="${j.name}"}`,
        );
      g(
        'aft_job_failures_total',
        'Failed runs since the job table was created',
        j.failures,
        `{job="${j.name}"}`,
      );
    }
    g('aft_db_size_bytes', 'PostgreSQL database size', s.storage.db_size);
    g('aft_disk_free_bytes', 'Free disk where DATA_DIR lives', s.storage.disk_free);
    g('aft_mem_available_bytes', 'Available memory', s.system.mem_available);
    g('aft_cpu_steal_percent', 'CPU time stolen by the hypervisor', s.system.cpu_steal_pct);
    return reply.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });
};
