import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { newSubid } from '@aft/engine';
import { createPool } from './client.js';
import {
  handlePostback,
  loadConvContext,
  processPostback,
  retryPostbacks,
  type PostbackInput,
} from './conversions.js';
import { randomBytes } from 'node:crypto';
import { encryptText } from '@aft/config';
import { crossRates, parseEcb, refreshDailyRates, refreshRates } from './currency.js';
import { applyPostbacks, parseLines } from './ingest.js';
import { migrate, resetSchema } from './migrate.js';
import { ensureConversionPartitions } from './partitions.js';
import { sendDueS2s } from './s2s.js';
import { seed } from './seed.js';

/** Conversion pipeline against a real database (docs/build/05 §11 edge cases). */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('conversions (integration)', () => {
  let pool: pg.Pool;
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);

  const clickAt = new Date(Date.now() - 3600_000);
  let n = 0;
  /** Inserts a click (and its rollup row) the way the worker would. */
  const makeClick = async (opts: { offer?: string; campaign?: string; cost?: number } = {}) => {
    const subid = newSubid(clickAt.getTime() + n++ * 1000);
    const at = new Date(Math.floor((clickAt.getTime() + (n - 1) * 1000) / 1000) * 1000);
    await pool.query(
      `insert into clicks (subid, created_at, campaign_id, flow_id, offer_id, source_id, ip, country, cost, sub_ids, params)
       values ($1, $2, $3, 1, $4, $5, '203.0.113.9', 'US', $6, '{}', '{"gclid":"g-1"}')`,
      [subid, at, opts.campaign ?? ids.campaign, opts.offer ?? ids.offer, ids.source, opts.cost ?? 0.5],
    );
    return subid;
  };
  const pb = (
    params: Record<string, string>,
    source: PostbackInput['source'] = 'postback',
  ): PostbackInput => ({
    params,
    receivedAt: new Date().toISOString(),
    ip: '198.51.100.1',
    method: 'GET',
    source,
  });
  const post = async (params: Record<string, string>) =>
    processPostback(pool, await loadConvContext(pool), pb(params));
  const totals = async (campaign = ids.campaign) =>
    (
      await pool.query<{ conv: Record<string, number>; revenue: Record<string, number>; cost: string }>(
        `select coalesce(jsonb_object_agg(k, v) filter (where k is not null), '{}') as conv,
                (select coalesce(jsonb_object_agg(k2, v2), '{}') from (
                   select key k2, sum(value::numeric) v2 from stats_hourly s2, jsonb_each_text(s2.revenue)
                   where s2.campaign_id = $1 group by key) r) as revenue,
                (select sum(cost)::text from stats_hourly where campaign_id = $1) as cost
         from (select key k, sum(value::numeric) v from stats_hourly s, jsonb_each_text(s.conv) where s.campaign_id = $1 group by key) x`,
        [campaign],
      )
    ).rows[0]!;

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    await ensureConversionPartitions(pool);
    ids.source = await one(
      `insert into traffic_sources (name, s2s_postback_url, s2s_statuses, s2s_status_map)
       values ('Src', 'http://example.test/pb?cid={external_id}&s={status}&p={payout}&g={gclid}', '{sale,lead}', '{"sale":"Purchase"}') returning id`,
    );
    ids.campaign = await one(
      `insert into campaigns (name, alias, source_id, cost_model, cost_value) values ('C', 'conv1', $1, 'cpa', 2) returning id`,
      [ids.source],
    );
    ids.cpsCampaign = await one(
      `insert into campaigns (name, alias, source_id, cost_model, cost_value) values ('Cps', 'conv2', $1, 'revshare', 40) returning id`,
      [ids.source],
    );
    ids.offer = await one(
      `insert into offers (name, type, url, payout, currency, payout_from_param, cap_enabled, cap_daily)
       values ('O', 'redirect', 'https://x.test', 10, 'USD', false, true, 5) returning id`,
    );
    ids.eurOffer = await one(
      `insert into offers (name, type, url, payout, currency, payout_from_param) values ('E', 'redirect', 'https://x.test', 10, 'EUR', true) returning id`,
    );
    await pool.query(
      `insert into campaign_postbacks (campaign_id, url, statuses, status_map) values ($1, 'http://example.test/c?st={status}', '{sale}', '{}')`,
      [ids.campaign],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query('delete from s2s_jobs');
  });

  it('creates a conversion with offer payout, CPA cost, cap count and S2S jobs', async () => {
    const subid = await makeClick();
    const r = await post({ subid, status: 'approved', tid: 't1', payout: '99' });
    expect(r.result).toBe('created');
    expect(r.typeKey).toBe('sale');
    expect(r.revenue).toBe(10); // payout_from_param is off
    expect(r.s2s).toBe(2);
    const t = await totals();
    expect(Number(t.conv.sale)).toBe(1);
    expect(Number(t.revenue.sale)).toBe(10);
    expect(Number(t.cost)).toBeCloseTo(2 - 0.5 + 0); // cost rollup only holds the override delta here
    const click = await pool.query('select cost from clicks where subid = $1', [subid]);
    expect(Number(click.rows[0].cost)).toBe(2);
    const cap = await pool.query('select count from offer_caps where offer_id = $1', [ids.offer]);
    expect(cap.rows[0].count).toBe(1);
    const jobs = await pool.query<{ url: string; target: string }>(
      'select url, target from s2s_jobs order by id',
    );
    expect(jobs.rows[0]!.url).toBe('http://example.test/pb?cid=&s=Purchase&p=10&g=g-1');
    expect(jobs.rows[1]!.target).toMatch(/^campaign:/);
  });

  it('treats a repeat as duplicate, and a status change as an update that moves rollups', async () => {
    const subid = await makeClick();
    expect((await post({ subid, status: 'lead' })).result).toBe('created');
    expect((await post({ subid, status: 'lead' })).result).toBe('duplicate');
    const before = await totals();
    const up = await post({ subid, status: 'sale' });
    expect(up.result).toBe('updated');
    const after = await totals();
    expect(Number(after.conv.lead ?? 0)).toBe(Number(before.conv.lead) - 1);
    expect(Number(after.conv.sale)).toBe(Number(before.conv.sale ?? 0) + 1);
    // sale → S2S to source (sale in statuses) and campaign postback
    expect(up.s2s).toBe(2);
  });

  it('keeps many tids apart and blocks transitions that are not allowed', async () => {
    const subid = await makeClick();
    expect((await post({ subid, status: 'sale', tid: 'a' })).result).toBe('created');
    expect((await post({ subid, status: 'sale', tid: 'b' })).result).toBe('created');
    await pool.query(`update conversion_types set next_types = '{rejected}' where key = 'sale'`);
    try {
      const r = await post({ subid, status: 'lead', tid: 'a' });
      expect(r.result).toBe('rejected_transition');
      expect((await post({ subid, status: 'rejected', tid: 'a' })).result).toBe('updated');
    } finally {
      await pool.query(`update conversion_types set next_types = '{}' where key = 'sale'`);
    }
    const cnt = await pool.query('select count(*)::int as n from conversions where subid = $1', [subid]);
    expect(cnt.rows[0].n).toBe(2);
  });

  it('applies aliases, training params, custom types and negative payouts', async () => {
    await pool.query(
      `insert into conversion_types (key, name, match_values, revenue_bucket, send_s2s, position) values ('ftd', 'FTD', '{first_deposit}', 'custom', false, 20)`,
    );
    const subid = await makeClick({ offer: ids.eurOffer, campaign: ids.cpsCampaign });
    await pool.query(
      `insert into exchange_rates (currency, rate_to_base, fetched_at) values ('EUR', 1.1, now())
       on conflict (currency) do update set rate_to_base = 1.1`,
    );
    const { clearRatesCache } = await import('./currency.js');
    clearRatesCache();
    const r = await post({
      clickid: subid,
      type: 'first_deposit',
      revenue: '20',
      currency: 'EUR',
      sub_id_3: 'z',
    });
    expect(r.result).toBe('created');
    expect(r.typeKey).toBe('ftd');
    expect(r.revenue).toBeCloseTo(22);
    const c = await pool.query('select cost, sub_ids from clicks where subid = $1', [subid]);
    expect(Number(c.rows[0].cost)).toBeCloseTo(8.8); // revshare 40 %
    expect(c.rows[0].sub_ids).toEqual(['', '', 'z']);
    const s2 = await makeClick({ campaign: ids.cpsCampaign });
    const t = await post({ subid: s2, status: 'x9', lead_status: 'x9,y' });
    expect(t.typeKey).toBe('lead');
    const s3 = await makeClick({ offer: ids.eurOffer, campaign: ids.cpsCampaign });
    const neg = await post({ subid: s3, status: 'sale', payout: '-5', currency: 'USD' });
    expect(neg.revenue).toBe(-5);
  });

  it('keeps the revenue of a conversion when a later postback has no payout', async () => {
    // eurOffer takes its payout from the postback; its fixed payout (10 EUR) is only a fallback.
    const subid = await makeClick({ offer: ids.eurOffer, campaign: ids.cpsCampaign });
    const first = await post({ subid, status: 'lead', payout: '7', currency: 'USD', tid: 'k1' });
    expect(first).toMatchObject({ result: 'created', revenue: 7 });
    const up = await post({ subid, status: 'sale', tid: 'k1' });
    expect(up).toMatchObject({ result: 'updated', typeKey: 'sale', revenue: 7 });
    const row = await pool.query(
      'select revenue::float as revenue, revenue_original::float as original, currency_original from conversions where subid = $1',
      [subid],
    );
    expect(row.rows[0]).toMatchObject({ revenue: 7, original: 7, currency_original: 'USD' });
    // A postback that does carry a payout still changes it.
    const again = await post({ subid, status: 'sale', payout: '9', currency: 'USD', tid: 'k1' });
    expect(again).toMatchObject({ result: 'updated', revenue: 9 });
  });

  it('reports unknown status and subid, retries missing clicks and logs every postback', async () => {
    const ctx = await loadConvContext(pool);
    expect((await processPostback(pool, ctx, pb({ subid: 'X', status: 'nope' }))).result).toBe(
      'unknown_status',
    );
    expect((await processPostback(pool, ctx, pb({ subid: 'nope', status: 'sale' }))).result).toBe(
      'unknown_subid',
    );
    expect((await processPostback(pool, ctx, pb({ status: 'sale' }))).result).toBe('error');
    const future = newSubid(Date.now());
    const r = await handlePostback(pool, ctx, pb({ subid: future, status: 'sale' }));
    expect(r.result).toBe('unknown_subid');
    expect((await pool.query('select count(*)::int as n from postback_retry')).rows[0].n).toBe(1);
    // the click arrives, the retry finds it
    await pool.query(
      `insert into clicks (subid, created_at, campaign_id, ip, cost) values ($1, date_trunc('second', $2::timestamptz), $3, '203.0.113.1', 0)`,
      [future, new Date(Date.now() - 1000 * 0), ids.campaign],
    );
    await pool.query('update postback_retry set next_at = now()');
    const done = await retryPostbacks(pool);
    expect(done.done).toBe(1);
    const logs = await pool.query<{ result: string }>('select result from postback_log order by id');
    expect(logs.rows.map((x) => x.result)).toEqual(
      expect.arrayContaining(['unknown_status', 'unknown_subid', 'error', 'created']),
    );
  });

  it('logs a wrong postback key from the router queue', async () => {
    const { events } = parseLines(
      JSON.stringify({
        t: 'pb',
        at: new Date().toISOString(),
        ip: '1.2.3.4',
        method: 'GET',
        query: 'a=1',
        params: { a: '1' },
        badKey: true,
      }),
    );
    expect(await applyPostbacks(pool, events)).toBe(1);
    const last = await pool.query(`select result, message from postback_log order by id desc limit 1`);
    expect(last.rows[0]).toMatchObject({ result: 'error', message: 'Wrong postback key' });
  });

  it('sends S2S once, retries 5xx with back-off, gives up on 4xx', async () => {
    const subid = await makeClick();
    await post({ subid, status: 'sale' });
    const calls: string[] = [];
    let status = 503;
    const fetchImpl = (async (u: URL | string) => {
      calls.push(String(u));
      return new Response('nope', { status });
    }) as typeof fetch;
    let r = await sendDueS2s(pool, { fetchImpl, allowPrivate: true });
    expect(r.retry).toBe(2);
    const job = await pool.query(
      `select attempt, next_at > now() + interval '50 seconds' as later from s2s_jobs limit 1`,
    );
    expect(job.rows[0]).toMatchObject({ attempt: 1, later: true });
    await pool.query('update s2s_jobs set next_at = now()');
    status = 200;
    r = await sendDueS2s(pool, { fetchImpl, allowPrivate: true });
    expect(r.sent).toBe(2);
    // duplicate postback never re-sends
    expect((await post({ subid, status: 'sale' })).result).toBe('duplicate');
    r = await sendDueS2s(pool, { fetchImpl, allowPrivate: true });
    expect(r.sent + r.retry).toBe(0);
    const log = await pool.query('select count(*)::int as n from s2s_postback_log');
    expect(log.rows[0].n).toBe(4);
    // a 4xx fails at once; private addresses are refused unless allowed
    const s2 = await makeClick();
    await post({ subid: s2, status: 'sale' });
    status = 404;
    r = await sendDueS2s(pool, { fetchImpl, allowPrivate: true });
    expect(r.failed).toBe(2);
    expect(calls.length).toBe(6);
  });

  it('checks every S2S redirect hop, so a public server cannot bounce to a private address', async () => {
    const subid = await makeClick();
    await post({ subid, status: 'sale' });
    await pool.query(`update s2s_jobs set url = 'http://93.184.216.34/pb'`);
    const calls: string[] = [];
    const fetchImpl = (async (u: URL | string, init?: RequestInit) => {
      calls.push(`${String(u)} ${init?.redirect}`);
      return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/latest/' } });
    }) as typeof fetch;
    const r = await sendDueS2s(pool, { fetchImpl });
    expect(r.failed).toBe(2);
    expect(calls.every((c) => c.startsWith('http://93.184.216.34/pb manual'))).toBe(true);
    const log = await pool.query<{ error: string }>(
      'select error from s2s_postback_log order by id desc limit 1',
    );
    expect(log.rows[0]!.error).toMatch(/private or unresolvable/);
  });

  it('follows a redirect to another public address', async () => {
    const subid = await makeClick();
    await post({ subid, status: 'sale' });
    await pool.query(`update s2s_jobs set url = 'http://93.184.216.34/pb'`);
    const urls: string[] = [];
    const fetchImpl = (async (u: URL | string) => {
      urls.push(String(u));
      return urls.length % 2
        ? new Response('', { status: 301, headers: { location: 'https://93.184.216.35/final' } })
        : new Response('ok', { status: 200 });
    }) as typeof fetch;
    const r = await sendDueS2s(pool, { fetchImpl });
    expect(r.sent).toBe(2);
    expect(urls).toContain('https://93.184.216.35/final');
  });

  it('computes ECB cross rates', async () => {
    const xml = `<Cube currency='USD' rate='1.08'/><Cube currency='GBP' rate='0.85'/>`;
    const usd = crossRates(parseEcb(xml), 'USD')!;
    expect(usd.get('USD')).toBe(1);
    expect(usd.get('EUR')).toBeCloseTo(1.08);
    expect(usd.get('GBP')).toBeCloseTo(1.08 / 0.85);
    const written = await refreshRates(pool, async () => xml, true);
    expect(written).toBe(3);
    const eur = await pool.query(`select rate_to_base from exchange_rates where currency = 'EUR'`);
    expect(Number(eur.rows[0].rate_to_base)).toBeCloseTo(1.08);
  });

  it('takes rates from exchangerate.host once a day, and retries sparingly after an error', async () => {
    const key = randomBytes(32);
    await pool.query(`insert into settings (key, value) values ('rates.api_key', $1::jsonb)`, [
      JSON.stringify(encryptText('a'.repeat(32), key)),
    ]);
    let calls = 0;
    let body: unknown = { success: true, source: 'USD', quotes: { USDVND: 25000, USDINR: 90 } };
    const fakeFetch = (async () => {
      calls++;
      return new Response(JSON.stringify(body));
    }) as typeof fetch;
    const t0 = Date.now();
    const at = (h: number) =>
      refreshDailyRates(pool, { key, fetch: fakeFetch, now: new Date(t0 + h * 3_600_000) });

    expect(await at(0)).toEqual({ written: 3, error: null });
    const vnd = await pool.query(`select rate_to_base from exchange_rates where currency = 'VND'`);
    expect(Number(vnd.rows[0].rate_to_base)).toBeCloseTo(1 / 25000, 9);
    expect(await at(23)).toEqual({ written: 0, error: null });
    expect(calls).toBe(1);

    body = { success: false, error: { code: 104, info: 'Monthly limit reached' } };
    expect((await at(24)).error).toMatch(/Monthly limit reached/);
    await at(25);
    expect(calls).toBe(2);
    await at(32);
    expect(calls).toBe(3);
    await pool.query(`delete from settings where key in ('rates.api_key', 'rates.api_state')`);
  });
});
