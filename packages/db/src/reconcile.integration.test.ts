import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { newSubid, type ClickRecord } from '@aft/engine';
import { createPool } from './client.js';
import { loadConvContext, processPostback } from './conversions.js';
import { deleteStatistics } from './delete-stats.js';
import { applyEvents, type RouterEvent } from './ingest.js';
import { applyImportedCosts } from './integrations/index.js';
import { migrate, resetSchema } from './migrate.js';
import { ensureClickPartitions, ensureConversionPartitions } from './partitions.js';
import { reconcileRollups } from './reconcile.js';
import { seed } from './seed.js';

/**
 * Reconciliation suite (Phase 9.3): a seeded random mix of clicks, LP clicks, postbacks (duplicates,
 * upgrades, rejections, chargebacks, cost overrides), imported costs and deleted statistics; after
 * every stage each hourly rollup must equal its raw clicks and conversions.
 */
const url = process.env.TEST_DATABASE_URL;
const H = 3600_000;

/** mulberry32: the same run every time. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.skipIf(!url)('rollup reconciliation (integration)', () => {
  let pool: pg.Pool;
  const r = rng(20261217);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const ids: Record<string, string> = {};
  const base = Math.floor((Date.now() - 20 * H) / H) * H;
  const clicks: ClickRecord[] = [];

  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    await ensureClickPartitions(pool, new Date(base));
    await ensureConversionPartitions(pool, new Date());
    ids.src = await one(`insert into traffic_sources (name) values ('S') returning id`);
    ids.net = await one(`insert into affiliate_networks (name) values ('N') returning id`);
    for (const k of ['c1', 'c2', 'c3'])
      ids[k] = await one(`insert into campaigns (name, alias, source_id) values ($1, $1, $2) returning id`, [
        k,
        ids.src,
      ]);
    for (const k of ['o1', 'o2'])
      ids[k] = await one(
        `insert into offers (name, type, url, payout, currency, affiliate_network_id) values ($1, 'redirect', 'https://x.test', 5, 'USD', $2) returning id`,
        [k, ids.net],
      );
    ids.l1 = await one(
      `insert into landings (name, type, url) values ('L', 'redirect', 'https://l.test') returning id`,
    );
  });
  afterAll(async () => {
    await pool?.end();
  });

  const expectExact = async (stage: string) => {
    const m = await reconcileRollups(pool);
    expect(m, stage).toEqual([]);
  };

  it('keeps rollups equal to raw data through random traffic, postbacks, costs and deletions', async () => {
    // 1. 600 clicks over 18 hours, some through a landing page.
    const events: RouterEvent[] = [];
    for (let i = 0; i < 600; i++) {
      const at = base + Math.floor(r() * 18 * H);
      const camp = pick([ids.c1!, ids.c1!, ids.c2!, ids.c3!]);
      const viaLp = r() < 0.4;
      const c: ClickRecord = {
        subid: newSubid(at),
        created_at: new Date(at).toISOString(),
        campaign_id: camp,
        flow_id: '1',
        landing_id: viaLp ? ids.l1! : null,
        offer_id: viaLp ? null : pick([ids.o1!, ids.o2!]),
        source_id: ids.src!,
        affiliate_network_id: viaLp ? null : ids.net!,
        parent_campaign_id: null,
        visitor_code: null,
        ip: `198.51.100.${i % 250}`,
        country: pick(['US', 'DE', 'GB', 'IN']),
        region: '',
        city: '',
        isp: '',
        asn: null,
        operator: '',
        connection_type: '',
        device_type: pick(['mobile', 'desktop']),
        device_brand: '',
        device_model: '',
        os: '',
        os_version: '',
        browser: '',
        browser_version: '',
        language: 'en',
        user_agent: 'UA',
        referrer: r() < 0.5 ? '' : 'https://ref.test',
        search_engine: '',
        keyword: '',
        site: '',
        external_id: '',
        creative_id: '',
        ad_campaign_id: pick(['111', '222', '']),
        sub_ids: [],
        params: {},
        is_bot: r() < 0.05,
        bot_reason: null,
        is_proxy: r() < 0.03,
        is_unique_campaign: r() < 0.8,
        is_unique_flow: r() < 0.8,
        is_unique_global: r() < 0.7,
        is_empty_referrer: r() < 0.5,
        lp_viewed: viaLp,
        cost: Math.round(r() * 100) / 1000,
      };
      clicks.push(c);
      events.push({ t: 'click', click: c });
    }
    await applyEvents(pool, events);
    // Half of the landing visitors click through to an offer a few minutes later.
    const lp: RouterEvent[] = clicks
      .filter((c) => c.landing_id && r() < 0.5)
      .map((c) => ({
        t: 'lp',
        subid: c.subid,
        at: new Date(Date.parse(c.created_at) + 120_000).toISOString(),
        campaign_id: c.campaign_id,
        offer_id: pick([ids.o1!, ids.o2!]),
        affiliate_network_id: ids.net!,
      }));
    await applyEvents(pool, lp);
    await expectExact('after clicks and LP clicks');

    // 2. 300 postbacks: new conversions, duplicates, upgrades, rejections, chargebacks, cost overrides.
    const ctx = await loadConvContext(pool);
    for (let i = 0; i < 300; i++) {
      const c = pick(clicks);
      const status = pick(['lead', 'lead', 'sale', 'sale', 'rejected', 'registration', 'deposit']);
      const params: Record<string, string> = { subid: c.subid, status };
      if (r() < 0.7) params.payout = String(Math.round(r() * 5000) / 100);
      if (r() < 0.2) params.tid = `t${Math.floor(r() * 3)}`;
      if (r() < 0.05) params.payout = `-${Math.round(r() * 1000) / 100}`;
      if (r() < 0.1) params.cost = String(Math.round(r() * 300) / 100);
      const when = Math.min(Date.now() - 60_000, Date.parse(c.created_at) + Math.floor(r() * 6 * H));
      await processPostback(pool, ctx, {
        params,
        receivedAt: new Date(when).toISOString(),
        ip: null,
        method: 'GET',
        source: 'postback',
      });
    }
    expect(Number((await pool.query('select count(*) from conversions')).rows[0].count)).toBeGreaterThan(100);
    await expectExact('after postbacks');

    // 3. Imported ad platform costs replace the cost of matching clicks.
    const acc = await one(
      `insert into integration_accounts (provider, name, credentials) values ('facebook_costs', 'fb', 'x') returning id`,
    );
    const rows = Array.from({ length: 18 }, (_, h) => [
      {
        ad_campaign_id: '111',
        hour: new Date(base + h * H),
        amount: Math.round(r() * 2000) / 100,
        currency: 'USD',
      },
      {
        ad_campaign_id: '222',
        hour: new Date(base + h * H),
        amount: Math.round(r() * 2000) / 100,
        currency: 'USD',
      },
    ]).flat();
    await applyImportedCosts(pool, acc, [ids.c1!, ids.c2!], rows, new Date(base), new Date(base + 18 * H));
    await expectExact('after cost import');
    // A second sync with revised numbers.
    await applyImportedCosts(
      pool,
      acc,
      [ids.c1!, ids.c2!],
      rows.filter((x, i) => i % 3).map((x) => ({ ...x, amount: x.amount / 2 })),
      new Date(base),
      new Date(base + 18 * H),
    );
    await expectExact('after cost re-sync');

    // 4. Delete statistics for two campaigns over six hours.
    await deleteStatistics(pool, {
      campaignIds: [ids.c1!, ids.c3!],
      from: new Date(base + 6 * H),
      to: new Date(base + 12 * H),
    });
    await expectExact('after deleting statistics');

    // The check itself finds a broken rollup.
    await pool.query(
      `update stats_hourly set clicks = clicks + 1 where ctid = (select ctid from stats_hourly where campaign_id = $1 limit 1)`,
      [ids.c2],
    );
    const m = await reconcileRollups(pool);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ table: 'stats_hourly', campaign_id: ids.c2, metric: 'clicks' });
    expect(m[0]!.rollup - m[0]!.raw).toBe(1);
  });
});
