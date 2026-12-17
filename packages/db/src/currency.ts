import type pg from 'pg';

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
  const rows = [...cross].map(([currency, rate]) => ({ currency, rate: rate.toFixed(10) }));
  await pool.query(
    `insert into exchange_rates (currency, rate_to_base, fetched_at)
     select x->>'currency', (x->>'rate')::numeric, now() from json_array_elements($1::json) x
     on conflict (currency) do update set rate_to_base = excluded.rate_to_base, fetched_at = excluded.fetched_at`,
    [JSON.stringify(rows)],
  );
  clearRatesCache();
  return rows.length;
}
