import { readFile, readdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { subidTime, type ClickRecord } from '@aft/engine';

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
  | { t: 'tlog'; campaign_id: string; subid: string; at: string; lines: string[] };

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
}

/** Hourly rollups (docs/build/02 §6.3), summed in memory and upserted once per batch. */
export class Rollup {
  private rows = new Map<string, Agg>();

  add(d: Dims, sign: 1 | -1 = 1, lpClicks = 0): void {
    const hour = new Date(d.created_at);
    hour.setUTCMinutes(0, 0, 0);
    const key = [
      hour.toISOString(),
      d.campaign_id,
      d.flow_id ?? '0',
      d.landing_id ?? '0',
      d.offer_id ?? '0',
      d.source_id ?? '0',
      d.affiliate_network_id ?? '0',
      (d.country ?? '').trim(),
    ];
    const k = key.join('|');
    let a = this.rows.get(k);
    if (!a) {
      a = {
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
      };
      this.rows.set(k, a);
    }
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
  }

  get size(): number {
    return this.rows.size;
  }

  async flush(client: pg.PoolClient | pg.Pool): Promise<void> {
    if (!this.rows.size) return;
    const rows = [...this.rows.values()].map((a) => ({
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
    }));
    for (const table of ['stats_hourly', 'stats_hourly_by_click_date']) {
      await client.query(
        `insert into ${table} as s (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country,
           clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost)
         select hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country,
           clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost
         from json_populate_recordset(null::stats_hourly, $1::json)
         on conflict (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country) do update set
           clicks = s.clicks + excluded.clicks, uniq_campaign = s.uniq_campaign + excluded.uniq_campaign,
           uniq_flow = s.uniq_flow + excluded.uniq_flow, uniq_global = s.uniq_global + excluded.uniq_global,
           bots = s.bots + excluded.bots, proxies = s.proxies + excluded.proxies,
           empty_referrers = s.empty_referrers + excluded.empty_referrers, lp_views = s.lp_views + excluded.lp_views,
           lp_clicks = s.lp_clicks + excluded.lp_clicks, cost = s.cost + excluded.cost`,
        [JSON.stringify(rows)],
      );
    }
    this.rows.clear();
  }
}

export interface IngestResult {
  clicks: number;
  duplicates: number;
  lpClicks: number;
  logs: number;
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
      for (const d of ins.rows) rollup.add(d);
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
      rollup.add(old, -1);
      rollup.add(upd.rows[0]!, 1, 1);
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

export function parseLines(text: string): { events: RouterEvent[]; bad: number } {
  const events: RouterEvent[] = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line) as RouterEvent;
      if (ev && (ev.t === 'click' || ev.t === 'lp' || ev.t === 'tlog')) events.push(ev);
      else bad++;
    } catch {
      bad++;
    }
  }
  return { events, bad };
}

const failures = new Map<string, number>();

/** Loads every sealed spill file, oldest first. Files that fail 3 times are set aside as `.failed`. */
export async function ingestSpill(
  pool: pg.Pool,
  dir: string,
  maxFiles = 200,
): Promise<IngestResult & { files: number; bad: number }> {
  const total = { clicks: 0, duplicates: 0, lpClicks: 0, logs: 0, files: 0, bad: 0 };
  let names: string[];
  try {
    names = (await readdir(dir))
      .filter((f) => f.endsWith('.ndjson'))
      .sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]) || a.localeCompare(b));
  } catch {
    return total;
  }
  for (const name of names.slice(0, maxFiles)) {
    const file = path.join(dir, name);
    try {
      const { events, bad } = parseLines(await readFile(file, 'utf8'));
      const r = await applyEvents(pool, events);
      await unlink(file);
      failures.delete(name);
      total.clicks += r.clicks;
      total.duplicates += r.duplicates;
      total.lpClicks += r.lpClicks;
      total.logs += r.logs;
      total.bad += bad;
      total.files++;
    } catch (err) {
      const n = (failures.get(name) ?? 0) + 1;
      failures.set(name, n);
      if (n >= 3) {
        await rename(file, `${file}.failed`).catch(() => undefined);
        failures.delete(name);
      }
      throw err;
    }
  }
  return total;
}
