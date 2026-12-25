import { readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { subidTime, type ClickRecord } from '@aft/engine';
import { handlePostback, loadConvContext, logPostback, type PostbackInput } from './conversions.js';
import { loadRates, toBase } from './currency.js';

/** Router → worker events (written by apps/router/src/spill.ts). */
export type RouterEvent =
  | { t: 'click'; click: ClickRecord }
  | {
      t: 'lp';
      subid: string;
      at: string;
      campaign_id: string;
      offer_id: string | null;
      affiliate_network_id: string | null;
    }
  | { t: 'tlog'; campaign_id: string; subid: string; at: string; lines: string[] }
  | {
      /** Conversion postback received by the router (`/<key>/postback`). */
      t: 'pb';
      at: string;
      ip: string | null;
      method: string;
      query: string;
      body?: string;
      params: Record<string, string>;
      /** Wrong postback key: only logged. */
      badKey?: boolean;
    };

const CLICK_COLS = [
  'subid',
  'created_at',
  'campaign_id',
  'flow_id',
  'landing_id',
  'offer_id',
  'source_id',
  'affiliate_network_id',
  'parent_campaign_id',
  'visitor_code',
  'ip',
  'country',
  'region',
  'city',
  'isp',
  'asn',
  'operator',
  'connection_type',
  'device_type',
  'device_brand',
  'device_model',
  'os',
  'os_version',
  'browser',
  'browser_version',
  'language',
  'user_agent',
  'referrer',
  'search_engine',
  'keyword',
  'site',
  'external_id',
  'creative_id',
  'ad_campaign_id',
  'sub_ids',
  'params',
  'is_bot',
  'bot_reason',
  'is_proxy',
  'is_unique_campaign',
  'is_unique_flow',
  'is_unique_global',
  'is_empty_referrer',
  'lp_viewed',
  'lp_clicked_at',
  'cost',
  'geo_sources',
];

/** Click fields that make up a rollup row. */
interface Dims {
  created_at: string | Date;
  campaign_id: string;
  flow_id: string | null;
  landing_id: string | null;
  offer_id: string | null;
  source_id: string | null;
  affiliate_network_id: string | null;
  country: string | null;
  is_bot: boolean;
  is_proxy: boolean;
  is_unique_campaign: boolean;
  is_unique_flow: boolean;
  is_unique_global: boolean;
  is_empty_referrer: boolean;
  lp_viewed: boolean;
  cost: string | number;
}

const DIM_SQL = `created_at, campaign_id::text, flow_id::text, landing_id::text, offer_id::text, source_id::text,
  affiliate_network_id::text, country, is_bot, is_proxy, is_unique_campaign, is_unique_flow, is_unique_global,
  is_empty_referrer, lp_viewed, cost`;

interface Agg {
  table: RollupTable;
  key: string[];
  clicks: number;
  uniq_campaign: number;
  uniq_flow: number;
  uniq_global: number;
  bots: number;
  proxies: number;
  empty_referrers: number;
  lp_views: number;
  lp_clicks: number;
  cost: number;
  conv: Record<string, number>;
  revenue: Record<string, number>;
}

type RollupTable = 'stats_hourly' | 'stats_hourly_by_click_date';
const TABLES: RollupTable[] = ['stats_hourly', 'stats_hourly_by_click_date'];

/** Rollup dimensions of a click or a conversion. */
export interface RollupDims {
  campaign_id: string | number;
  flow_id: string | number | null;
  landing_id: string | number | null;
  offer_id: string | number | null;
  source_id: string | number | null;
  affiliate_network_id: string | number | null;
  country: string | null;
}

/**
 * Hourly rollups (docs/build/02 §6.3), summed in memory and upserted once per batch.
 * Click counters land at the click hour in both tables; conversions land at the conversion
 * hour in `stats_hourly` and at the click hour in `stats_hourly_by_click_date`.
 */
export class Rollup {
  private rows = new Map<string, Agg>();

  private row(table: RollupTable, at: string | Date, d: RollupDims): Agg {
    const hour = new Date(at);
    hour.setUTCMinutes(0, 0, 0);
    const key = [
      hour.toISOString(),
      String(d.campaign_id),
      d.flow_id == null ? '0' : String(d.flow_id),
      d.landing_id == null ? '0' : String(d.landing_id),
      d.offer_id == null ? '0' : String(d.offer_id),
      d.source_id == null ? '0' : String(d.source_id),
      d.affiliate_network_id == null ? '0' : String(d.affiliate_network_id),
      (d.country ?? '').trim(),
    ];
    const k = `${table}|${key.join('|')}`;
    let a = this.rows.get(k);
    if (!a) {
      a = {
        table,
        key,
        clicks: 0,
        uniq_campaign: 0,
        uniq_flow: 0,
        uniq_global: 0,
        bots: 0,
        proxies: 0,
        empty_referrers: 0,
        lp_views: 0,
        lp_clicks: 0,
        cost: 0,
        conv: {},
        revenue: {},
      };
      this.rows.set(k, a);
    }
    return a;
  }

  /** A click (sign −1 removes it, e.g. before moving it to the offer picked on the LP click). */
  add(d: Dims, sign: 1 | -1 = 1, lpClicks = 0, cpcRevenue = 0): void {
    for (const table of TABLES) {
      const a = this.row(table, d.created_at, d);
      a.clicks += sign;
      a.uniq_campaign += sign * +d.is_unique_campaign;
      a.uniq_flow += sign * +d.is_unique_flow;
      a.uniq_global += sign * +d.is_unique_global;
      a.bots += sign * +d.is_bot;
      a.proxies += sign * +d.is_proxy;
      a.empty_referrers += sign * +d.is_empty_referrer;
      a.lp_views += sign * +d.lp_viewed;
      a.lp_clicks += lpClicks;
      a.cost += sign * Number(d.cost);
      if (cpcRevenue) a.revenue.cpc = (a.revenue.cpc ?? 0) + sign * cpcRevenue;
    }
  }

  /** Cost change on an already counted click (cost override from a conversion). */
  addCost(clickAt: string | Date, d: RollupDims, delta: number): void {
    if (!delta) return;
    for (const table of TABLES) this.row(table, clickAt, d).cost += delta;
  }

  /** One conversion of `type` (n = −1 removes it). */
  addConversion(
    convAt: string | Date,
    clickAt: string | Date,
    d: RollupDims,
    type: string,
    n: number,
    revenue: number,
  ): void {
    for (const table of TABLES) {
      const a = this.row(table, table === 'stats_hourly' ? convAt : clickAt, d);
      a.conv[type] = (a.conv[type] ?? 0) + n;
      a.revenue[type] = (a.revenue[type] ?? 0) + revenue;
    }
  }

  get size(): number {
    return this.rows.size;
  }

  async flush(client: pg.PoolClient | pg.Pool): Promise<void> {
    if (!this.rows.size) return;
    const clean = (o: Record<string, number>) =>
      Object.fromEntries(
        Object.entries(o)
          .map(([k, v]) => [k, Math.round(v * 1e6) / 1e6] as const)
          .filter(([, v]) => v !== 0),
      );
    for (const table of TABLES) {
      const rows = [...this.rows.values()]
        .filter((a) => a.table === table)
        .map((a) => ({
          hour: a.key[0],
          campaign_id: a.key[1],
          flow_id: a.key[2],
          landing_id: a.key[3],
          offer_id: a.key[4],
          source_id: a.key[5],
          affiliate_network_id: a.key[6],
          country: a.key[7],
          clicks: a.clicks,
          uniq_campaign: a.uniq_campaign,
          uniq_flow: a.uniq_flow,
          uniq_global: a.uniq_global,
          bots: a.bots,
          proxies: a.proxies,
          empty_referrers: a.empty_referrers,
          lp_views: a.lp_views,
          lp_clicks: a.lp_clicks,
          cost: a.cost.toFixed(6),
          conv: clean(a.conv),
          revenue: clean(a.revenue),
        }));
      if (!rows.length) continue;
      await client.query(
        `insert into ${table} as s (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country,
           clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost, conv, revenue)
         select hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country,
           clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost, conv, revenue
         from json_populate_recordset(null::stats_hourly, $1::json)
         on conflict (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country) do update set
           clicks = s.clicks + excluded.clicks, uniq_campaign = s.uniq_campaign + excluded.uniq_campaign,
           uniq_flow = s.uniq_flow + excluded.uniq_flow, uniq_global = s.uniq_global + excluded.uniq_global,
           bots = s.bots + excluded.bots, proxies = s.proxies + excluded.proxies,
           empty_referrers = s.empty_referrers + excluded.empty_referrers, lp_views = s.lp_views + excluded.lp_views,
           lp_clicks = s.lp_clicks + excluded.lp_clicks, cost = s.cost + excluded.cost,
           conv = jsonb_num_add(s.conv, excluded.conv), revenue = jsonb_num_add(s.revenue, excluded.revenue)`,
        [JSON.stringify(rows)],
      );
    }
    this.rows.clear();
  }
}

let cpcCache: { at: number; map: Map<string, number> } | null = null;

/** Payout per click (base currency) of every CPC offer; refreshed every 30 s. */
async function cpcPayouts(client: pg.PoolClient): Promise<Map<string, number>> {
  if (cpcCache && Date.now() - cpcCache.at < 30_000) return cpcCache.map;
  // Sequential: a PoolClient runs one query at a time.
  const rates = await loadRates(client);
  const offers = await client.query<{ id: string; payout: string; currency: string }>(
    `select id::text, payout, currency from offers where payout_type = 'cpc' and payout <> 0`,
  );
  const map = new Map<string, number>();
  for (const o of offers.rows) map.set(o.id, toBase(rates, Number(o.payout), o.currency) ?? Number(o.payout));
  cpcCache = { at: Date.now(), map };
  return map;
}

export interface IngestResult {
  clicks: number;
  duplicates: number;
  lpClicks: number;
  logs: number;
  postbacks?: number;
}

/**
 * Postbacks run after the batch's clicks are committed, so a click and its postback can share a file.
 * `onRefused` gets the postbacks PostgreSQL refuses (see isDataError); without it they throw.
 */
export async function applyPostbacks(
  pool: pg.Pool,
  events: RouterEvent[],
  onRefused?: (e: RouterEvent) => void,
): Promise<number> {
  const pbs = events.filter((e): e is Extract<RouterEvent, { t: 'pb' }> => e.t === 'pb');
  if (!pbs.length) return 0;
  const ctx = await loadConvContext(pool);
  let applied = 0;
  for (const e of pbs) {
    const input: PostbackInput = {
      params: e.params,
      receivedAt: e.at,
      ip: e.ip,
      method: e.method,
      query: e.query,
      body: e.body,
      source: 'postback',
    };
    try {
      if (e.badKey)
        await logPostback(pool, input, { result: 'error', message: 'Wrong postback key', s2s: 0 });
      else await handlePostback(pool, ctx, input);
      applied++;
    } catch (err) {
      if (!onRefused || !isDataError(err)) throw err;
      onRefused(e);
    }
  }
  return applied;
}

/**
 * Applies one batch of router events in a transaction. Re-applying the same batch is safe:
 * clicks are keyed by (created_at, subid) and only newly inserted ones are rolled up; an LP
 * click only counts while `lp_clicked_at` is still empty.
 */
export async function applyEvents(pool: pg.Pool, events: RouterEvent[]): Promise<IngestResult> {
  const res: IngestResult = { clicks: 0, duplicates: 0, lpClicks: 0, logs: 0 };
  const client = await pool.connect();
  try {
    await client.query('begin');
    const rollup = new Rollup();
    const cpc = await cpcPayouts(client);
    const cpcOf = (d: Dims) => (d.offer_id ? (cpc.get(String(d.offer_id)) ?? 0) : 0);
    const clicks = events
      .filter((e): e is Extract<RouterEvent, { t: 'click' }> => e.t === 'click')
      .map((e) => e.click);
    for (let i = 0; i < clicks.length; i += 1000) {
      const chunk = clicks.slice(i, i + 1000).map((c) => ({ ...c, country: c.country || null }));
      const ins = await client.query<Dims>(
        `insert into clicks (${CLICK_COLS.join(', ')})
         select ${CLICK_COLS.join(', ')} from json_populate_recordset(null::clicks, $1::json)
         on conflict do nothing returning ${DIM_SQL}`,
        [JSON.stringify(chunk)],
      );
      for (const d of ins.rows) rollup.add(d, 1, 0, cpcOf(d));
      res.clicks += ins.rows.length;
      res.duplicates += chunk.length - ins.rows.length;
    }

    for (const e of events) {
      if (e.t !== 'lp') continue;
      const t = subidTime(e.subid);
      if (!t) continue;
      // Move the click to the offer picked on the LP click, and count the LP click.
      const before = await client.query<Dims>(
        `select ${DIM_SQL} from clicks where subid = $1 and created_at >= $2 and created_at < $2::timestamptz + interval '1 second' and lp_clicked_at is null for update`,
        [e.subid, t.toISOString()],
      );
      const old = before.rows[0];
      if (!old) continue;
      const upd = await client.query<Dims>(
        `update clicks set lp_clicked_at = $3, offer_id = coalesce(offer_id, $4::bigint), affiliate_network_id = coalesce(affiliate_network_id, $5::bigint)
         where subid = $1 and created_at >= $2 and created_at < $2::timestamptz + interval '1 second' returning ${DIM_SQL}`,
        [e.subid, t.toISOString(), e.at, e.offer_id, e.affiliate_network_id],
      );
      rollup.add(old, -1, 0, cpcOf(old));
      rollup.add(upd.rows[0]!, 1, 1, cpcOf(upd.rows[0]!));
      res.lpClicks++;
    }

    const logs = events.filter((e): e is Extract<RouterEvent, { t: 'tlog' }> => e.t === 'tlog');
    if (logs.length) {
      await client.query(
        `insert into traffic_log (created_at, campaign_id, subid, lines)
         select (x->>'at')::timestamptz, (x->>'campaign_id')::bigint, x->>'subid', array(select json_array_elements_text(x->'lines'))
         from json_array_elements($1::json) x`,
        [JSON.stringify(logs)],
      );
      res.logs = logs.length;
    }
    await rollup.flush(client);
    await client.query('commit');
    return res;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * PostgreSQL text cannot hold NUL or half of a surrogate pair (`?x=%00`, or an emoji cut by a length
 * limit); one such value would make it refuse the click, so they are taken out.
 */
function cleanText(v: unknown): unknown {
  if (typeof v === 'string') return v.replaceAll('\0', '').replace(/\p{Surrogate}/gu, '\ufffd');
  if (Array.isArray(v)) return v.map(cleanText);
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [cleanText(k), cleanText(x)]));
  return v;
}

export function parseLines(text: string): { events: RouterEvent[]; bad: number } {
  const events: RouterEvent[] = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const raw: unknown = JSON.parse(line);
      const ev = (/\\u(0000|d[89a-f])/i.test(line) ? cleanText(raw) : raw) as RouterEvent;
      if (ev && (ev.t === 'click' || ev.t === 'lp' || ev.t === 'tlog' || ev.t === 'pb')) events.push(ev);
      else bad++;
    } catch {
      bad++;
    }
  }
  return { events, bad };
}

/** A `.part` file untouched for this long was left by a router that died before sealing it. */
const ORPHAN_MS = 30_000;

/**
 * True when PostgreSQL refused the data itself (SQLSTATE 22 data exception, 23 constraint, 54 limit)
 * or the event is malformed. Anything else (connection lost, shutdown, disk full, lock timeout) says
 * nothing about the event, so the file has to stay in the queue until it loads.
 */
export function isDataError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return /^(22|23|54)[0-9A-Z]{3}$/.test(code);
  return err instanceof TypeError || err instanceof RangeError;
}

/** Puts files with set-aside events back in the queue; the worker calls it once when it starts. */
export async function requeueFailedSpill(dir: string): Promise<number> {
  const names = await readdir(dir).catch(() => [] as string[]);
  let n = 0;
  for (const name of names) {
    if (!name.endsWith('.ndjson.failed')) continue;
    await rename(path.join(dir, name), path.join(dir, name.slice(0, -'.failed'.length)));
    n++;
  }
  return n;
}

/**
 * Seals `.part` files a crashed router left behind. The new name differs from the one the router
 * would use, so a router that was only paused cannot overwrite it.
 */
async function sealOrphans(dir: string, names: string[]): Promise<string[]> {
  const sealed: string[] = [];
  for (const name of names) {
    if (!name.endsWith('.part')) continue;
    const file = path.join(dir, name);
    try {
      if (Date.now() - (await stat(file)).mtimeMs < ORPHAN_MS) continue;
      const to = name.replace(/\.part$/, `-r${Date.now()}.ndjson`);
      await rename(file, path.join(dir, to));
      sealed.push(to);
    } catch {
      // the router sealed it meanwhile
    }
  }
  return sealed;
}

export interface SpillResult extends IngestResult {
  postbacks: number;
  files: number;
  bad: number;
  /** Events PostgreSQL refused, kept in `<file>.failed`. */
  setAside: number;
}

/**
 * Loads every sealed spill file, oldest first. A file leaves the queue only when each of its events
 * is stored or set aside: while the database is unreachable it simply waits. An event PostgreSQL
 * refuses goes to `<file>.failed` alone and the rest of the file is loaded.
 */
export async function ingestSpill(pool: pg.Pool, dir: string, maxFiles = 200): Promise<SpillResult> {
  const total: SpillResult = {
    clicks: 0,
    duplicates: 0,
    lpClicks: 0,
    logs: 0,
    postbacks: 0,
    files: 0,
    bad: 0,
    setAside: 0,
  };
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return total;
  }
  names = [...names.filter((f) => f.endsWith('.ndjson')), ...(await sealOrphans(dir, names))].sort(
    (a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]) || a.localeCompare(b),
  );
  const count = (r: IngestResult) => {
    total.clicks += r.clicks;
    total.duplicates += r.duplicates;
    total.lpClicks += r.lpClicks;
    total.logs += r.logs;
  };
  for (const name of names.slice(0, maxFiles)) {
    const file = path.join(dir, name);
    const { events, bad } = parseLines(await readFile(file, 'utf8'));
    const refused: RouterEvent[] = [];
    try {
      count(await applyEvents(pool, events));
    } catch (err) {
      if (!isDataError(err)) throw err;
      // The batch rolled back: load its events one by one to find the ones that are refused.
      for (const e of events) {
        if (e.t === 'pb') continue;
        try {
          count(await applyEvents(pool, [e]));
        } catch (err1) {
          if (!isDataError(err1)) throw err1;
          refused.push(e);
        }
      }
    }
    total.postbacks += await applyPostbacks(pool, events, (e) => refused.push(e));
    if (refused.length)
      await writeFile(`${file}.failed`, refused.map((e) => `${JSON.stringify(e)}\n`).join(''));
    await unlink(file);
    total.setAside += refused.length;
    total.bad += bad;
    total.files++;
  }
  return total;
}
