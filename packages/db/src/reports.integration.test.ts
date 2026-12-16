import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { newSubid, type ClickRecord } from '@aft/engine';
import { createPool } from './client.js';
import { loadConvContext, processPostback } from './conversions.js';
import { cleanupExports, processExports } from './exports.js';
import { deleteStatistics } from './delete-stats.js';
import { applyEvents } from './ingest.js';
import { migrate, resetSchema } from './migrate.js';
import { ensureConversionPartitions } from './partitions.js';
import { loadMetricRegistry, ReportError, runReport, type ReportDefinition } from './reports.js';
import { seed } from './seed.js';

/** Report builder against a real database: the rollup and raw planners must agree (docs/build/06 §4). */
const url = process.env.TEST_DATABASE_URL;

const METRICS = [
  'clicks',
  'uc_campaign',
  'bots',
  'lp_views',
  'lp_clicks',
  'conversions',
  'conv_sale',
  'conv_lead',
  'revenue_all',
  'revenue_confirmed',
  'cost',
  'profit_confirmed',
  'roi_confirmed',
  'cr',
];

describe.skipIf(!url)('reports (integration)', () => {
  let pool: pg.Pool;
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);
  const all = { campaigns: 'all' as const, hidden: new Set<string>() };
  // Two days back so every click is well inside "yesterday and the day before".
  const base = Date.UTC(2026, 11, 10, 6, 0, 0);
  const range = { from: '2026-12-09', to: '2026-12-12', tz: 'UTC' };

  const click = (i: number, over: Partial<ClickRecord>): ClickRecord => {
    const at = base + i * 37 * 60_000; // spread over ~1.5 days
    return {
      subid: newSubid(at),
      created_at: new Date(at).toISOString(),
      campaign_id: ids.c1!,
      flow_id: '1',
      landing_id: null,
      offer_id: ids.cpa!,
      source_id: ids.src!,
      affiliate_network_id: null,
      parent_campaign_id: null,
      visitor_code: null,
      ip: `203.0.113.${i % 250}`,
      country: ['US', 'DE', 'GB'][i % 3]!,
      region: '',
      city: '',
      isp: '',
      asn: null,
      operator: '',
      connection_type: '',
      device_type: i % 2 ? 'mobile' : 'desktop',
      device_brand: '',
      device_model: '',
      os: ['Android', 'iOS', 'Windows', 'macOS'][i % 4]!,
      os_version: '',
      browser: 'Chrome',
      browser_version: '',
      language: 'en',
      user_agent: 'UA',
      referrer: '',
      search_engine: '',
      keyword: i % 5 === 0 ? 'shoes' : '',
      site: '',
      external_id: `x${i}`,
      creative_id: '',
      ad_campaign_id: '',
      sub_ids: [`zone${i % 4}`, i % 3 === 0 ? 'news-a' : 'blog-b'],
      params: {},
      is_bot: i % 10 === 9,
      bot_reason: null,
      is_proxy: false,
      is_unique_campaign: i % 3 !== 2,
      is_unique_flow: i % 3 !== 2,
      is_unique_global: i % 4 !== 3,
      is_empty_referrer: true,
      lp_viewed: false,
      cost: 0.1,
      ...over,
    };
  };

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    await ensureConversionPartitions(pool, new Date(base));
    ids.src = await one(`insert into traffic_sources (name) values ('Src') returning id`);
    ids.c1 = await one(
      `insert into campaigns (name, alias, source_id) values ('Alpha', 'rep1', $1) returning id`,
      [ids.src],
    );
    ids.c2 = await one(
      `insert into campaigns (name, alias, source_id) values ('Beta', 'rep2', $1) returning id`,
      [ids.src],
    );
    ids.cpa = await one(
      `insert into offers (name, type, url, payout, currency) values ('CPA offer', 'redirect', 'https://x.test', 10, 'USD') returning id`,
    );
    ids.cpc = await one(
      `insert into offers (name, type, url, payout, payout_type, currency) values ('CPC offer', 'redirect', 'https://x.test', 0.25, 'cpc', 'USD') returning id`,
    );
    const clicks = Array.from({ length: 48 }, (_, i) =>
      click(i, {
        campaign_id: i % 4 === 3 ? ids.c2! : ids.c1!,
        offer_id: i % 6 === 5 ? ids.cpc! : ids.cpa!,
        lp_viewed: i % 7 === 0,
      }),
    );
    await applyEvents(
      pool,
      clicks.map((c) => ({ t: 'click', click: c })),
    );
    ids.firstSubid = clicks[0]!.subid;
    // Conversions: sales, a lead upgraded to a sale, a lead, a rejection and a cost param.
    const ctx = await loadConvContext(pool);
    const post = (
      subid: string,
      status: string,
      extra: Record<string, string> = {},
      when = base + 40 * 3600_000,
    ) =>
      processPostback(pool, ctx, {
        params: { subid, status, ...extra },
        receivedAt: new Date(when).toISOString(),
        ip: null,
        method: 'GET',
        source: 'postback',
      });
    for (const i of [0, 4, 8]) expect((await post(clicks[i]!.subid, 'sale')).result).toBe('created');
    await post(clicks[12]!.subid, 'lead', { payout: '3' });
    expect((await post(clicks[12]!.subid, 'sale', { payout: '7' })).result).toBe('updated');
    await post(clicks[16]!.subid, 'lead');
    await post(clicks[20]!.subid, 'rejected');
    await post(clicks[24]!.subid, 'sale', { cost: '1.5' });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const def = (over: Partial<ReportDefinition>): ReportDefinition => ({
    range,
    groupings: ['country'],
    metrics: METRICS,
    filters: [],
    conversion_date: 'conversion',
    ...over,
  });
  // `ip` is a raw dimension that is never empty: forces the raw planner without changing the rows.
  const forceRaw = { field: 'ip', op: 'is_not_empty' as const };
  const close = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    for (const m of METRICS) {
      const x = a[m] === null ? null : Number(a[m]);
      const y = b[m] === null ? null : Number(b[m]);
      if (x === null || y === null) expect(x, m).toBe(y);
      else expect(x, m).toBeCloseTo(y, 6);
    }
  };

  it('gives the same numbers from the rollups and from raw clicks', async () => {
    const reg = await loadMetricRegistry(pool);
    for (const basis of ['conversion', 'click'] as const) {
      for (const groupings of [['country'], ['campaign', 'offer'], ['date'], ['hour_of_day']]) {
        const r = await runReport(pool, reg, def({ groupings, conversion_date: basis }), all);
        const raw = await runReport(
          pool,
          reg,
          def({ groupings, conversion_date: basis, filters: [forceRaw] }),
          all,
        );
        expect(r.source).toBe('rollup');
        expect(raw.source).toBe('raw');
        expect(raw.total).toBe(r.total);
        close(raw.totals, r.totals);
        const key = groupings.join('|');
        const k = (row: Record<string, unknown>) => groupings.map((g) => String(row[g])).join('|');
        const a = Object.fromEntries(r.rows.map((x) => [k(x), x]));
        for (const x of raw.rows) close(x, a[k(x)]!);
        expect(Object.keys(a).length, key).toBe(raw.rows.length);
      }
    }
  });

  it('adds up to the expected totals', async () => {
    const reg = await loadMetricRegistry(pool);
    const r = await runReport(pool, reg, def({ groupings: ['campaign'] }), all);
    expect(Number(r.totals.clicks)).toBe(48);
    expect(Number(r.totals.conv_sale)).toBe(5);
    expect(Number(r.totals.conv_lead)).toBe(1);
    // 3 sales at 10, one at 7, one more at 10 (cost param), plus 8 CPC clicks at 0.25.
    expect(Number(r.totals.revenue_confirmed)).toBeCloseTo(10 * 3 + 7 + 10 + 8 * 0.25, 6);
    expect(Number(r.totals.cost)).toBeCloseTo(47 * 0.1 + 1.5, 6);
    const alpha = r.rows.find((x) => x.campaign === ids.c1)!;
    expect(alpha.campaign__label).toBe('Alpha');
  });

  it('groups by raw dimensions, filters and sorts', async () => {
    const reg = await loadMetricRegistry(pool);
    const sub = await runReport(
      pool,
      reg,
      def({
        groupings: ['sub_id_2', 'os'],
        metrics: ['clicks', 'conversions'],
        filters: [{ field: 'sub_id_2', op: 'contains', value: 'NEWS' }],
        // A numeric sort: text order depends on the server's collation (it differs on the CI runner).
        sort: { column: 'clicks', dir: 'desc' },
      }),
      all,
    );
    expect(sub.source).toBe('raw');
    expect(sub.rows.every((x) => x.sub_id_2 === 'news-a')).toBe(true);
    const counts = sub.rows.map((x) => Number(x.clicks));
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(sub.rows.reduce((s, x) => s + Number(x.clicks), 0)).toBe(16);

    const having = await runReport(
      pool,
      reg,
      def({
        groupings: ['os'],
        metrics: ['clicks', 'conversions'],
        filters: [{ metric: 'conversions', op: '>=', value: 2 }],
      }),
      all,
    );
    expect(having.rows.every((x) => Number(x.conversions) >= 2)).toBe(true);
    expect(Number(having.totals.conversions)).toBe(
      having.rows.reduce((s, x) => s + Number(x.conversions), 0),
    );

    // Tree children: the parent's value becomes an equals filter.
    const kids = await runReport(
      pool,
      reg,
      def({
        groupings: ['country', 'os'],
        metrics: ['clicks'],
        filters: [{ field: 'country', op: 'equals', value: 'US' }],
      }),
      all,
    );
    expect(kids.rows.every((x) => x.country === 'US')).toBe(true);
    expect(kids.rows.reduce((s, x) => s + Number(x.clicks), 0)).toBe(16);

    const paged = await runReport(pool, reg, def({ groupings: ['sub_id_1'], metrics: ['clicks'] }), all, {
      page: 2,
      perPage: 3,
    });
    expect(paged.total).toBe(4);
    expect(paged.rows).toHaveLength(1);
  });

  it('limits rows to the campaigns a user may see and refuses hidden metrics', async () => {
    const reg = await loadMetricRegistry(pool);
    const r = await runReport(pool, reg, def({ groupings: ['campaign'] }), {
      campaigns: [ids.c2!],
      hidden: new Set(),
    });
    expect(r.rows.map((x) => x.campaign)).toEqual([ids.c2]);
    const raw = await runReport(pool, reg, def({ groupings: ['os'], metrics: ['clicks'] }), {
      campaigns: [ids.c2!],
      hidden: new Set(),
    });
    expect(Number(raw.totals.clicks)).toBe(12);
    await expect(
      runReport(pool, reg, def({ metrics: ['revenue_all'] }), {
        campaigns: 'all',
        hidden: new Set(['revenue_all']),
      }),
    ).rejects.toThrow(ReportError);
    await expect(
      runReport(pool, reg, def({ filters: [{ field: 'os', op: 'regex', value: '(' }] }), all),
    ).rejects.toThrow(/regular expression/);
    await expect(
      runReport(pool, reg, def({ filters: [{ field: 'date', op: 'contains', value: 'x' }] }), all),
    ).rejects.toThrow(/equals/);
    // Tree drill-down under a time grouping filters on its value.
    const day = await runReport(
      pool,
      reg,
      def({
        groupings: ['date', 'os'],
        metrics: ['clicks'],
        filters: [{ field: 'date', op: 'equals', value: '2026-12-10' }],
      }),
      all,
    );
    expect(day.rows.every((x) => x.date === '2026-12-10')).toBe(true);
    const hour = await runReport(
      pool,
      reg,
      def({
        groupings: ['hour_of_day'],
        metrics: ['clicks'],
        filters: [forceRaw, { field: 'hour_of_day', op: 'equals', value: '6' }],
      }),
      all,
    );
    expect(hour.rows.map((x) => x.hour_of_day)).toEqual([6]);
  });

  it('writes CSV, XLSX and HTML exports and cleans them up', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aft-exp-'));
    try {
      const user = await one(
        `insert into users (login, password_hash, role) values ('exp', 'x', 'admin') returning id`,
      );
      const definition = {
        report: def({ groupings: ['campaign'], metrics: ['clicks', 'revenue_confirmed'] }),
        campaigns: 'all',
        hidden: [],
      };
      for (const f of ['csv', 'xlsx', 'html'])
        await pool.query(`insert into exports (user_id, name, format, definition) values ($1, $2, $3, $4)`, [
          user,
          `By campaign`,
          f,
          definition,
        ]);
      expect(await processExports(pool, dir, 5)).toBe(3);
      const rows = await pool.query(`select format, status, rows, file_path, error from exports order by id`);
      expect(rows.rows.map((r) => r.status)).toEqual(['done', 'done', 'done']);
      const csv = await readFile(join(dir, 'exports', rows.rows[0].file_path), 'utf8');
      expect(csv).toContain('Campaign,Clicks,Revenue (confirmed)');
      expect(csv).toContain('Alpha,36,');
      expect(csv.trim().split('\n').at(-1)).toMatch(/^Total,48,/);
      const xlsx = await readFile(join(dir, 'exports', rows.rows[1].file_path));
      expect(xlsx.subarray(0, 2).toString()).toBe('PK');
      const htmlFile = await readFile(join(dir, 'exports', rows.rows[2].file_path), 'utf8');
      expect(htmlFile).toContain('<td>Alpha</td>');
      const notes = await pool.query(`select title from notifications where user_id = $1`, [user]);
      expect(notes.rows).toHaveLength(3);
      await pool.query(`update exports set created_at = now() - interval '8 days'`);
      expect(await cleanupExports(pool, dir)).toBe(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // Last: it deletes data the other tests read.
  it('deletes statistics and keeps the rollups equal to the raw data (Phase 7.6)', async () => {
    const H = 3600_000;
    // A conversion inside the range on a click made before it.
    const old = await pool.query<{ subid: string }>(
      `select subid from clicks where campaign_id = $1 and created_at < $2 and subid not in (select subid from conversions) limit 1`,
      [ids.c1, new Date(base + 2 * H)],
    );
    const ctx = await loadConvContext(pool);
    await processPostback(pool, ctx, {
      params: { subid: old.rows[0]!.subid, status: 'lead', payout: '4' },
      receivedAt: new Date(base + 15 * H + 120_000).toISOString(),
      ip: null,
      method: 'GET',
      source: 'postback',
    });
    /** Rollups vs raw rows, per table, campaign and hour (cpc revenue has no raw row). */
    const mismatches = async () =>
      (
        await pool.query(
          `with raw as (
             select 'stats_hourly' t, campaign_id, hour, sum(clicks) clicks, jsonb_strip_nulls(jsonb_object_agg(coalesce(k, '-'), n)) conv from (
               select campaign_id, date_trunc('hour', created_at, 'UTC') as hour, count(*) clicks, null::text k, null::bigint n from clicks group by 1, 2
               union all
               select campaign_id, date_trunc('hour', created_at, 'UTC'), 0, type_key, count(*) from conversions group by 1, 2, 4
             ) x group by 1, 2, 3
             union all
             select 'stats_hourly_by_click_date', campaign_id, hour, sum(clicks), jsonb_strip_nulls(jsonb_object_agg(coalesce(k, '-'), n)) from (
               select campaign_id, date_trunc('hour', created_at, 'UTC') as hour, count(*) clicks, null::text k, null::bigint n from clicks group by 1, 2
               union all
               select campaign_id, date_trunc('hour', click_created_at, 'UTC'), 0, type_key, count(*) from conversions group by 1, 2, 4
             ) x group by 1, 2, 3
           ),
           roll as (
             select 'stats_hourly' t, campaign_id, hour, sum(clicks) clicks, jsonb_num_add_agg(conv) conv from stats_hourly group by 1, 2, 3
             union all
             select 'stats_hourly_by_click_date', campaign_id, hour, sum(clicks), jsonb_num_add_agg(conv) from stats_hourly_by_click_date group by 1, 2, 3
           )
           select coalesce(r.t, o.t) t, coalesce(r.campaign_id, o.campaign_id) c, coalesce(r.hour, o.hour) h,
                  r.clicks raw_clicks, o.clicks roll_clicks, r.conv raw_conv, o.conv roll_conv
           from raw r full join roll o on o.t = r.t and o.campaign_id = r.campaign_id and o.hour = r.hour
           where coalesce(r.clicks, 0) <> coalesce(o.clicks, 0) or coalesce(r.conv, '{}') - '-' <> coalesce(o.conv, '{}')`,
        )
      ).rows;
    await pool.query(`create or replace function jsonb_num_add_agg_sf(a jsonb, b jsonb) returns jsonb language sql as
      $$ select jsonb_num_add(coalesce(a, '{}'), coalesce(b, '{}')) $$`);
    await pool.query(
      `create or replace aggregate jsonb_num_add_agg(jsonb) (sfunc = jsonb_num_add_agg_sf, stype = jsonb, initcond = '{}')`,
    );
    expect(await mismatches()).toEqual([]);

    const from = new Date(base + 12 * H);
    const to = new Date(base + 24 * H);
    const before = await pool.query<{ campaign_id: string; n: string }>(
      `select campaign_id::text, count(*)::text n from clicks group by 1 order by 1`,
    );
    const inRange = await pool.query<{ n: string }>(
      'select count(*)::text n from clicks where campaign_id = $1 and created_at >= $2 and created_at < $3',
      [ids.c1, from, to],
    );
    const res = await deleteStatistics(pool, { campaignIds: [ids.c1!], from, to });
    expect(res.clicks).toBe(Number(inRange.rows[0]!.n));
    expect(res.clicks).toBeGreaterThan(5);
    // Clicks 20 and 24 (converted later) and the in-range lead on an older click.
    expect(res.conversions).toBe(3);
    expect(await mismatches()).toEqual([]);
    const after = await pool.query<{ campaign_id: string; n: string }>(
      `select campaign_id::text, count(*)::text n from clicks group by 1 order by 1`,
    );
    expect(after.rows.find((r) => r.campaign_id === ids.c2)).toEqual(
      before.rows.find((r) => r.campaign_id === ids.c2),
    );
    await expect(
      deleteStatistics(pool, { campaignIds: [ids.c1!], from: new Date(base + 1000), to }),
    ).rejects.toThrow(/whole hours/);
  });
});
