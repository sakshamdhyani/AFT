import type pg from 'pg';

/** The newest published AFT release, as the daily version check saw it. */
export interface LatestRelease {
  version: string;
  name: string;
  notes: string;
  url: string;
  published_at: string | null;
  checked_at: string;
}

/** Compares x.y.z versions (a leading v and any -suffix are ignored); NaN parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .replace(/^v/, '')
      .split(/[-+]/)[0]!
      .split('.')
      .map((n) => Number(n) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/**
 * Asks the GitHub releases API for the latest release of `repo` (owner/name) and stores it in
 * app_state. Sends nothing about this server beyond a generic user agent.
 */
export async function checkLatestRelease(
  pool: pg.Pool,
  repo: string,
  fetchFn: typeof fetch = fetch,
): Promise<LatestRelease> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`bad release repository "${repo}"`);
  const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'aft-version-check' },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) throw new Error('no release has been published on GitHub yet');
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const j = (await res.json()) as {
    tag_name?: string;
    name?: string;
    body?: string;
    html_url?: string;
    published_at?: string;
  };
  if (!j.tag_name) throw new Error('release without a tag');
  const latest: LatestRelease = {
    version: j.tag_name.replace(/^v/, ''),
    name: (j.name || j.tag_name).slice(0, 200),
    notes: (j.body ?? '').slice(0, 20_000),
    url: j.html_url ?? `https://github.com/${repo}/releases`,
    published_at: j.published_at ?? null,
    checked_at: new Date().toISOString(),
  };
  await pool.query(
    `insert into app_state (key, value) values ('latest_release', $1)
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify(latest)],
  );
  return latest;
}

export async function loadLatestRelease(pool: pg.Pool): Promise<LatestRelease | null> {
  const r = await pool.query<{ value: LatestRelease }>(
    `select value from app_state where key = 'latest_release'`,
  );
  return r.rows[0]?.value ?? null;
}
