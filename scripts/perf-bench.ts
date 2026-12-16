/**
 * Performance pass (docs/build/11 task 9.2): fills a throwaway database with a large dataset and
 * times the report queries the panel runs.
 *
 *   PERF_DATABASE_URL=postgres://.../aft_perf npx tsx --conditions=@aft/source scripts/perf-bench.ts [--clicks 50000000] [--raw 5000000] [--keep]
 *
 * The database is wiped first (--reuse times an existing one; --keep leaves the data). Hourly rollups carry the full click count (what the dashboard, grids and
 * most reports read); raw clicks (sub IDs, OS, keyword…) are generated for the last 7 days.
 */
import { performance } from 'node:perf_hooks';
import {
  createPool,
  ensureClickPartitions,
  loadMetricRegistry,
  migrate,
  resetSchema,
  runReport,
  seed,
  type ReportDefinition,
} from '@aft/db';

const url = process.env.PERF_DATABASE_URL;
if (!url || !/perf/.test(url)) {
  console.error('Set PERF_DATABASE_URL to a database whose name contains "perf"; it is wiped.');
  process.exit(1);
}
const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const TOTAL = arg('clicks', 50_000_000);
const RAW = arg('raw', 5_000_000);
const DAYS = 30;
const CAMPAIGNS = 50;

const pool = createPool(url, 4);
const t0 = performance.now();
const reuse = process.argv.includes('--reuse');
const step = async (label: string, fn: () => Promise<unknown>) => {
  const s = performance.now();
  await fn();
  console.log(`${label.padEnd(44)} ${((performance.now() - s) / 1000).toFixed(1)} s`);
};

if (!reuse) {
  await step('reset, migrate, seed', async () => {
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
  });

  await step('catalogue', async () => {
    await pool.query(`insert into traffic_sources (name) select 'Source ' || g from generate_series(1, 5) g`);
    await pool.query(
      `insert into affiliate_networks (name) select 'Network ' || g from generate_series(1, 3) g`,
    );
    await pool.query(
      `insert into offers (name, type, url, payout, currency, affiliate_network_id)
     select 'Offer ' || g, 'redirect', 'https://o.test/' || g, 10, 'USD', 1 + g % 3 from generate_series(1, 20) g`,
    );
    await pool.query(
      `insert into landings (name, type, url) select 'Landing ' || g, 'redirect', 'https://l.test/' || g from generate_series(1, 10) g`,
    );
    await pool.query(
      `insert into campaigns (name, alias, source_id) select 'Campaign ' || g, 'perf' || g, 1 + g % 5 from generate_series(1, $1) g`,
      [CAMPAIGNS],
    );
  });

  // One rollup row per (hour, campaign, offer, landing, country): 4 offers × 2 landings × 3 countries.
  const combos = 24;
  const rows = DAYS * 24 * CAMPAIGNS * combos;
  const perRow = Math.max(1, Math.round(TOTAL / rows));
  await step(
    `rollups: ${rows.toLocaleString()} rows × 2 tables (${(rows * perRow).toLocaleString()} clicks)`,
    async () => {
      for (const table of ['stats_hourly', 'stats_hourly_by_click_date']) {
        await pool.query(
          `insert into ${table} (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country,
         clicks, uniq_campaign, uniq_flow, uniq_global, bots, proxies, empty_referrers, lp_views, lp_clicks, cost, conv, revenue)
       select h, c, c * 3, 1 + (c + l) % 10, 1 + (c + o) % 20, 1 + c % 5, 1 + (1 + (c + o) % 20) % 3,
         (array['US','DE','GB'])[k],
         n, n * 8 / 10, n * 8 / 10, n * 7 / 10, n / 20, n / 50, n / 10, n * 6 / 10, n * 3 / 10, n * 0.02,
         jsonb_build_object('sale', n / 100, 'lead', n / 40), jsonb_build_object('sale', n / 100 * 10.0, 'lead', n / 40 * 1.5)
       from generate_series(date_trunc('hour', now(), 'UTC') - interval '${DAYS} days', date_trunc('hour', now(), 'UTC'), interval '1 hour') h,
         generate_series(1, $1) c, generate_series(1, 4) o, generate_series(1, 2) l, generate_series(1, 3) k,
         lateral (select ($2 * (0.5 + random()))::bigint as n) x`,
          [CAMPAIGNS, perRow],
        );
      }
    },
  );

  await step('click partitions (8 days)', () =>
    ensureClickPartitions(pool, new Date(Date.now() - 7 * 86_400_000), 8),
  );
  await step(`raw clicks: ${RAW.toLocaleString()} over 7 days`, async () => {
    const batch = 1_000_000;
    for (let done = 0; done < RAW; done += batch) {
      await pool.query(
        `insert into clicks (subid, created_at, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id,
         ip, country, os, browser, device_type, language, user_agent, keyword, sub_ids, external_id, ad_campaign_id,
         is_unique_campaign, is_unique_global, is_bot, cost)
       select md5(g::text), now() - (g % 604800) * interval '1 second', c, c * 3, 1 + g % 10, 1 + g % 20, 1 + c % 5, 1 + g % 3,
         ('10.' || (g % 250) || '.' || (g / 250 % 250) || '.1')::inet, (array['US','DE','GB','FR','IN'])[1 + g % 5],
         (array['Android','iOS','Windows','macOS'])[1 + g % 4], 'Chrome', (array['mobile','desktop'])[1 + g % 2], 'en', 'UA',
         case when g % 7 = 0 then 'shoes ' || g % 100 else '' end,
         array['zone' || g % 500, 'site' || g % 40], 'x' || g, 'ad' || g % 30, g % 5 <> 0, g % 9 <> 0, g % 50 = 0, 0.02
       from generate_series($1::bigint, $2::bigint) g, lateral (select 1 + g % $3 as c) x`,
        [done + 1, Math.min(done + batch, RAW), CAMPAIGNS],
      );
    }
  });
  await step('analyze', () => pool.query('analyze'));
  console.log(`setup ${((performance.now() - t0) / 1000).toFixed(0)} s\n`);
}

const reg = await loadMetricRegistry(pool);
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const metrics = [
  'clicks',
  'uc_campaign',
  'conversions',
  'revenue_all',
  'cost',
  'profit_confirmed',
  'roi_confirmed',
  'cr',
];
const all = { campaigns: 'all' as const, hidden: new Set<string>() };
const some = { campaigns: ['1', '2', '3', '4', '5'], hidden: new Set<string>() };
const def = (over: Partial<ReportDefinition>): ReportDefinition => ({
  range: { from: daysAgo(30), to: today, tz: 'America/New_York' },
  groupings: ['campaign'],
  metrics,
  filters: [],
  conversion_date: 'conversion',
  ...over,
});

const cases: [string, ReportDefinition, typeof all | typeof some][] = [
  ['30 d by campaign (rollups)', def({}), all],
  ['30 d by day (dashboard chart)', def({ groupings: ['date'] }), all],
  ['30 d by campaign, offer (tree level 2)', def({ groupings: ['campaign', 'offer'] }), all],
  [
    '30 d by country, filter offer (rollups)',
    def({ groupings: ['country'], filters: [{ field: 'offer', op: 'in', value: ['3', '4'] }] }),
    all,
  ],
  ['30 d by campaign, member with 5 campaigns', def({}), some],
  ['30 d by campaign, click date', def({ conversion_date: 'click' }), all],
  [
    '7 d by sub ID 1 (raw clicks)',
    def({ range: { from: daysAgo(7), to: today, tz: 'UTC' }, groupings: ['sub_id_1'] }),
    all,
  ],
  [
    '7 d by OS, keyword contains (raw)',
    def({
      range: { from: daysAgo(7), to: today, tz: 'UTC' },
      groupings: ['os'],
      filters: [{ field: 'keyword', op: 'contains', value: 'shoes' }],
    }),
    all,
  ],
  [
    '1 d by sub ID 2, one campaign (raw)',
    def({
      range: { from: daysAgo(1), to: today, tz: 'UTC' },
      groupings: ['sub_id_2'],
      filters: [{ field: 'campaign', op: 'in', value: ['7'] }],
    }),
    all,
  ],
];

const results: { name: string; ms: number; rows: number; planner: string }[] = [];
for (const [name, d, scope] of cases) {
  let best = Infinity;
  let res: Awaited<ReturnType<typeof runReport>> | null = null;
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    res = await runReport(pool, reg, d, scope, { timeoutMs: 30_000, perPage: 100 });
    best = Math.min(best, performance.now() - s);
  }
  const planner = res!.source;
  results.push({ name, ms: Math.round(best), rows: res!.rows.length, planner });
  console.log(
    `${name.padEnd(44)} ${String(Math.round(best)).padStart(6)} ms  ${res!.rows.length} rows ${planner}`,
  );
}

const slow = results.filter((r) => r.ms > 3000);
console.log(slow.length ? `\nOver 3 s: ${slow.map((r) => r.name).join(', ')}` : '\nEvery report under 3 s.');
if (!process.argv.includes('--keep') && !reuse) await resetSchema(pool);
await pool.end();
