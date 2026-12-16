import type pg from 'pg';

/**
 * Run stats for the worker's jobs (Maintenance → Status). Kept in memory and flushed in one
 * statement, so a job that runs every second costs nothing extra per run.
 */
export class JobTracker {
  private pending = new Map<
    string,
    { at: Date; okAt?: Date; error?: string; errorAt?: Date; ms: number; runs: number; failures: number }
  >();

  async track<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const started = Date.now();
    try {
      const r = await fn();
      this.note(name, started, null);
      return r;
    } catch (err) {
      this.note(name, started, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  private note(name: string, started: number, error: string | null) {
    const now = new Date();
    const p = this.pending.get(name) ?? { at: now, ms: 0, runs: 0, failures: 0 };
    p.at = now;
    p.ms = Date.now() - started;
    p.runs++;
    if (error) {
      p.failures++;
      p.error = error.slice(0, 500);
      p.errorAt = now;
    } else p.okAt = now;
    this.pending.set(name, p);
  }

  async flush(pool: pg.Pool): Promise<void> {
    if (!this.pending.size) return;
    const rows = [...this.pending.entries()];
    this.pending.clear();
    await pool.query(
      `insert into job_runs (name, last_run_at, last_ok_at, last_error, last_error_at, last_ms, runs, failures, updated_at)
       select * , now() from unnest($1::text[], $2::timestamptz[], $3::timestamptz[], $4::text[], $5::timestamptz[],
                                   $6::int[], $7::bigint[], $8::bigint[])
       on conflict (name) do update set
         last_run_at = excluded.last_run_at,
         last_ok_at = coalesce(excluded.last_ok_at, job_runs.last_ok_at),
         last_error = coalesce(excluded.last_error, job_runs.last_error),
         last_error_at = coalesce(excluded.last_error_at, job_runs.last_error_at),
         last_ms = excluded.last_ms,
         runs = job_runs.runs + excluded.runs,
         failures = job_runs.failures + excluded.failures,
         updated_at = now()`,
      [
        rows.map(([n]) => n),
        rows.map(([, p]) => p.at),
        rows.map(([, p]) => p.okAt ?? null),
        rows.map(([, p]) => p.error ?? null),
        rows.map(([, p]) => p.errorAt ?? null),
        rows.map(([, p]) => p.ms),
        rows.map(([, p]) => p.runs),
        rows.map(([, p]) => p.failures),
      ],
    );
  }
}

/** How often each job is expected to run (seconds); Status flags a job as stale after 3× this. */
export const JOB_SCHEDULE: Record<string, { label: string; every: number }> = {
  ingest: { label: 'Click and postback loading', every: 1 },
  s2s: { label: 'S2S postbacks and retries', every: 2 },
  exports: { label: 'Report exports', every: 3 },
  domains: { label: 'Domain checks', every: 15 },
  integrations: { label: 'Integrations (costs and conversions)', every: 10 },
  geo: { label: 'Geo database updates', every: 3600 },
  rates: { label: 'Currency rates', every: 3600 },
  maintenance: { label: 'Partitions and retention', every: 3600 },
  version_check: { label: 'AFT version check', every: 86_400 },
  heartbeat: { label: 'Worker heartbeat', every: 30 },
};
