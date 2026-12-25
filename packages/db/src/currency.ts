import type pg from 'pg';
import { decryptText } from '@aft/config';

/** Base currency and rates to it (docs/build/05 §9). `rates[X]` = base units per 1 X. */
export interface Rates {
  base: string;
  rates: Map<string, number>;
}

let cache: { at: number; value: Rates } | null = null;

export async function loadRates(pool: pg.Pool | pg.PoolClient, maxAgeMs = 60_000): Promise<Rates> {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.value;
  // Sequential so it also works on a PoolClient inside a transaction.
  const s = await pool.query<{ value: string }>(
    `select value #>> '{}' as value from settings where key = 'main.currency'`,
  );
  const r = await pool.query<{ currency: string; rate_to_base: string }>(
    'select currency, rate_to_base from exchange_rates',
  );
  const m = await pool.query<{ value: unknown }>(`select value from settings where key = 'rates.manual'`);
  const value: Rates = {
    base: (s.rows[0]?.value ?? 'USD').toUpperCase(),
    rates: new Map(r.rows.map((x) => [x.currency.trim().toUpperCase(), Number(x.rate_to_base)])),
  };
  // Manual rates cover currencies the ECB does not publish (VND, AED…) and win over fetched ones.
  for (const [cur, rate] of Object.entries(manualRates(m.rows[0]?.value)))
    if (cur !== value.base) value.rates.set(cur, rate);
  cache = { at: Date.now(), value };
  return value;
}

/** Valid entries of settings `rates.manual`: { "VND": 0.0000393 } = base units per 1 VND. */
export function manualRates(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const cur = k.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(cur) && typeof n === 'number' && Number.isFinite(n) && n > 0) out[cur] = n;
  }
  return out;
}

export function clearRatesCache(): void {
  cache = null;
}

/** Amount in the base currency, or null when the rate is unknown. */
export function toBase(r: Rates, amount: number, currency: string | null | undefined): number | null {
  const cur = (currency ?? r.base).trim().toUpperCase();
  if (!cur || cur === r.base) return amount;
  const rate = r.rates.get(cur);
  return rate ? amount * rate : null;
}

export const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';

/** Parses the ECB daily reference XML into units of each currency per 1 EUR (EUR = 1). */
export function parseEcb(xml: string): Map<string, number> {
  const out = new Map<string, number>([['EUR', 1]]);
  for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const v = Number(m[2]);
    if (v > 0) out.set(m[1]!, v);
  }
  return out;
}

/** Cross-computes ECB rates to the base currency: base units per 1 X. */
export function crossRates(perEur: Map<string, number>, base: string): Map<string, number> | null {
  const b = perEur.get(base);
  if (!b) return null;
  const out = new Map<string, number>();
  for (const [cur, v] of perEur) out.set(cur, b / v);
  return out;
}

/**
 * Refreshes `exchange_rates` when they are older than 12 hours or were computed for another
 * base currency. Returns the number of rates written, or 0 when nothing was due.
 */
export async function refreshRates(
  pool: pg.Pool,
  fetchXml: () => Promise<string> = async () => {
    const res = await fetch(ECB_URL, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`ECB rates: HTTP ${res.status}`);
    return res.text();
  },
  force = false,
): Promise<number> {
  clearRatesCache();
  const { base, rates } = await loadRates(pool, 0);
  const age = await pool.query<{ fresh: boolean }>(
    `select coalesce(max(fetched_at) > now() - interval '12 hours', false) as fresh from exchange_rates`,
  );
  if (!force && age.rows[0]?.fresh && rates.get(base) === 1) return 0;
  const cross = crossRates(parseEcb(await fetchXml()), base);
  if (!cross) throw new Error(`ECB rates do not include the base currency ${base}`);
  return storeRates(pool, cross);
}

async function storeRates(pool: pg.Pool, cross: Map<string, number>): Promise<number> {
  const rows = [...cross]
    .map(([currency, rate]) => ({ currency, rate: rate.toFixed(10) }))
    .filter((r) => Number(r.rate) > 0);
  await pool.query(
    `insert into exchange_rates (currency, rate_to_base, fetched_at)
     select x->>'currency', (x->>'rate')::numeric, now() from json_array_elements($1::json) x
     on conflict (currency) do update set rate_to_base = excluded.rate_to_base, fetched_at = excluded.fetched_at`,
    [JSON.stringify(rows)],
  );
  clearRatesCache();
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// exchangerate.host: 170+ currencies (VND, AED…) with a free key, 100 requests a month.

export const RATES_API_URL = 'https://api.exchangerate.host/live';
const HOUR = 3_600_000;
/** Once a day; a little under 24 h so an hourly check never slips to the 25th hour. */
const API_EVERY_MS = 23.5 * HOUR;
/** After a failure: at most 3 tries a day, which stays within 100 requests a month. */
const API_RETRY_MS = 7.5 * HOUR;

/** settings `rates.api_state` */
export interface RatesApiState {
  attempted_at: string | null;
  ok_at: string | null;
  error: string | null;
}

export async function ratesApi(pool: pg.Pool): Promise<{ key: string; state: RatesApiState }> {
  const r = await pool.query<{ key: string; value: unknown }>(
    `select key, value from settings where key in ('rates.api_key', 'rates.api_state')`,
  );
  const v = Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
  return {
    key: typeof v['rates.api_key'] === 'string' ? v['rates.api_key'] : '',
    state: {
      attempted_at: null,
      ok_at: null,
      error: null,
      ...((v['rates.api_state'] as Partial<RatesApiState> | undefined) ?? {}),
    },
  };
}

/** Units of each currency per 1 `source`, from an exchangerate.host answer; throws its error text. */
export function parseRatesApi(body: unknown): Map<string, number> {
  const b = (body ?? {}) as {
    success?: boolean;
    source?: string;
    quotes?: Record<string, number>;
    error?: { type?: string; info?: string };
  };
  if (!b.success || !b.quotes)
    throw new Error(`exchangerate.host: ${b.error?.info ?? b.error?.type ?? 'no rates in the answer'}`);
  const source = (b.source ?? 'USD').toUpperCase();
  const out = new Map<string, number>([[source, 1]]);
  for (const [pair, v] of Object.entries(b.quotes)) {
    const cur = pair.slice(source.length);
    if (pair.startsWith(source) && /^[A-Z]{3}$/.test(cur) && typeof v === 'number' && v > 0) out.set(cur, v);
  }
  if (out.size < 2) throw new Error('exchangerate.host: no rates in the answer');
  return out;
}

/**
 * Daily rates. With an exchangerate.host key they come from there, once a day; when it fails, and
 * without a key, the ECB's are used as before. Returns the number of rates written.
 */
export async function refreshDailyRates(
  pool: pg.Pool,
  opts: { key: Buffer; fetch?: typeof fetch; now?: Date; force?: boolean },
): Promise<{ written: number; error: string | null }> {
  const api = await ratesApi(pool);
  if (!api.key) return { written: await refreshRates(pool), error: null };
  const now = opts.now ?? new Date();
  const since = (iso: string | null) => (iso ? now.getTime() - Date.parse(iso) : Infinity);
  const wait = api.state.error ? API_RETRY_MS : API_EVERY_MS;
  let error = api.state.error;
  if (opts.force || since(api.state.attempted_at) >= wait) {
    const state: RatesApiState = { ...api.state, attempted_at: now.toISOString() };
    const save = () =>
      pool.query(
        `insert into settings (key, value, updated_at) values ('rates.api_state', $1::jsonb, now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [JSON.stringify(state)],
      );
    // Counted before the call, so a crash or restart cannot repeat it and use up the month's requests.
    state.error = 'The last update did not finish';
    await save();
    try {
      const key = decryptText(api.key, opts.key);
      if (!key) throw new Error('The saved exchangerate.host key cannot be read; enter it again');
      const res = await (opts.fetch ?? fetch)(`${RATES_API_URL}?access_key=${encodeURIComponent(key)}`, {
        signal: AbortSignal.timeout(15_000),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!body) throw new Error(`exchangerate.host: HTTP ${res.status}`);
      clearRatesCache();
      const { base } = await loadRates(pool, 0);
      const cross = crossRates(parseRatesApi(body), base);
      if (!cross) throw new Error(`exchangerate.host has no rate for the base currency ${base}`);
      const written = await storeRates(pool, cross);
      state.ok_at = now.toISOString();
      state.error = null;
      await save();
      return { written, error: null };
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      state.error = error;
      await save();
    }
  }
  // Failing: the ECB keeps the main currencies fresh; the others keep their last rate.
  return { written: error ? await refreshRates(pool) : 0, error };
}
