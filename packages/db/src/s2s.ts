import type pg from 'pg';
import { hostAllowed } from '@aft/engine';

/** Delay before attempt 2, 3, 4, 5 (docs/build/05 §6). */
export const S2S_BACKOFF_S = [60, 300, 1800, 7200, 21600];
export const S2S_MAX_ATTEMPTS = 5;
/** Redirects followed per attempt, each one checked like the first URL. */
export const S2S_MAX_REDIRECTS = 5;

interface Job {
  id: string;
  conversion_id: string;
  subid: string;
  target: string;
  url: string;
  method: 'GET' | 'POST';
  attempt: number;
}

export interface S2sOptions {
  fetchImpl?: typeof fetch;
  /** Allow private and loopback targets (development and tests only). */
  allowPrivate?: boolean;
  limit?: number;
}

export interface S2sRunResult {
  sent: number;
  retry: number;
  failed: number;
}

/** Sends due S2S postbacks; each attempt goes to `s2s_postback_log`. */
export async function sendDueS2s(pool: pg.Pool, opts: S2sOptions = {}): Promise<S2sRunResult> {
  const res: S2sRunResult = { sent: 0, retry: 0, failed: 0 };
  const jobs = await pool.query<Job>(
    `update s2s_jobs set attempt = attempt + 1, locked_until = now() + interval '2 minutes', updated_at = now()
     where id in (
       select id from s2s_jobs where status = 'pending' and next_at <= now() and (locked_until is null or locked_until < now())
       order by next_at, id limit $1 for update skip locked)
     returning id::text, conversion_id::text, subid, target, url, method::text as method, attempt`,
    [opts.limit ?? 20],
  );
  if (!jobs.rowCount) return res;
  const t = await pool.query<{ value: number }>(
    `select value from settings where key = 'main.s2s_timeout_s'`,
  );
  const timeoutMs = Math.min(60, Math.max(1, Number(t.rows[0]?.value ?? 10) || 10)) * 1000;
  await Promise.all(jobs.rows.map((j) => sendOne(pool, j, timeoutMs, opts, res)));
  return res;
}

async function sendOne(
  pool: pg.Pool,
  j: Job,
  timeoutMs: number,
  opts: S2sOptions,
  res: S2sRunResult,
): Promise<void> {
  const started = Date.now();
  let httpStatus: number | null = null;
  let body = '';
  let error: string | null = null;
  let permanent = false;
  try {
    let u = new URL(j.url);
    const f = opts.fetchImpl ?? fetch;
    const signal = AbortSignal.timeout(timeoutMs);
    let method: 'GET' | 'POST' = j.method;
    let form = '';
    if (method === 'POST') {
      form = u.search.slice(1);
      u.search = '';
    }
    let r: Response | undefined;
    // Redirects are followed by hand so that every hop passes the same checks as the first URL:
    // a public server must not be able to bounce the request to a private address.
    for (let hop = 0; hop <= S2S_MAX_REDIRECTS; hop++) {
      if (!/^https?:$/.test(u.protocol)) {
        permanent = true;
        throw new Error('Only http and https URLs can be called');
      }
      if (!opts.allowPrivate && !(await hostAllowed(u.hostname))) {
        permanent = true;
        throw new Error('The URL points to a private or unresolvable address');
      }
      r = await f(
        u,
        method === 'POST'
          ? {
              method: 'POST',
              body: form,
              headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'AFT-S2S/1.0' },
              redirect: 'manual',
              signal,
            }
          : { headers: { 'user-agent': 'AFT-S2S/1.0' }, redirect: 'manual', signal },
      );
      const next = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (!next) break;
      if (hop === S2S_MAX_REDIRECTS) {
        permanent = true;
        throw new Error(`More than ${S2S_MAX_REDIRECTS} redirects`);
      }
      u = new URL(next, u);
      // As browsers and fetch do: 301, 302 and 303 turn a POST into a GET; 307 and 308 keep it.
      if (method === 'POST' && [301, 302, 303].includes(r.status)) method = 'GET';
    }
    if (!r) throw new Error('No response');
    httpStatus = r.status;
    body = (await r.text().catch(() => '')).slice(0, 1000);
  } catch (e) {
    error =
      e instanceof Error
        ? e.name === 'TimeoutError'
          ? `Timed out after ${timeoutMs / 1000} s`
          : e.message
        : String(e);
  }
  const ok = httpStatus !== null && httpStatus < 400;
  const retryable = !permanent && (httpStatus === null || httpStatus >= 500 || httpStatus === 429);
  const giveUp = !ok && (!retryable || j.attempt >= S2S_MAX_ATTEMPTS);
  await pool.query(
    `insert into s2s_postback_log (conversion_id, subid, target, url, method, attempt, http_status, response, duration_ms, error)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      j.conversion_id,
      j.subid,
      j.target,
      j.url,
      j.method,
      j.attempt,
      httpStatus,
      body || null,
      Date.now() - started,
      error,
    ],
  );
  if (ok) {
    await pool.query(
      `update s2s_jobs set status = 'sent', locked_until = null, updated_at = now() where id = $1`,
      [j.id],
    );
    res.sent++;
  } else if (giveUp) {
    await pool.query(
      `update s2s_jobs set status = 'failed', locked_until = null, updated_at = now() where id = $1`,
      [j.id],
    );
    res.failed++;
  } else {
    const delay = S2S_BACKOFF_S[j.attempt - 1] ?? S2S_BACKOFF_S.at(-1)!;
    await pool.query(
      `update s2s_jobs set next_at = now() + make_interval(secs => $2), locked_until = null, updated_at = now() where id = $1`,
      [j.id, delay],
    );
    res.retry++;
  }
}
