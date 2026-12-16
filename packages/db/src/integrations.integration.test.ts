import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { newSubid, type ClickRecord } from '@aft/engine';
import { createPool } from './client.js';
import { clearRatesCache } from './currency.js';
import { loadConvContext, processPostback } from './conversions.js';
import { applyEvents } from './ingest.js';
import { migrate, resetSchema } from './migrate.js';
import { ensureConversionPartitions } from './partitions.js';
import { seed } from './seed.js';
import {
  accountValues,
  packValues,
  PROVIDERS,
  runDueCostSyncs,
  sendDueIntegrations,
  upsertDnsRecord,
  zonedHourToUtc,
} from './integrations/index.js';

/** Phase 8: cost import, conversion sending and DNS helpers against a real database, platforms faked. */
const url = process.env.TEST_DATABASE_URL;
const H = 3600_000;

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
const fakeFetch = (h: Handler, calls: { url: string; body: string }[] = []) =>
  (async (input: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(input));
    calls.push({
      url: u.toString(),
      body: typeof init.body === 'string' ? init.body : String(init.body ?? ''),
    });
    return h(u, init);
  }) as typeof fetch;
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe.skipIf(!url)('integrations (integration)', () => {
  let pool: pg.Pool;
  const key = randomBytes(32);
  const ids: Record<string, string> = {};
  const one = async (sql: string, params: unknown[] = []) =>
    String((await pool.query(sql, params)).rows[0]?.id);
  // Whole hours in the recent past, so the 3-day sync window covers them.
  const base = Math.floor((Date.now() - 30 * H) / H) * H;

  const click = (i: number, over: Partial<ClickRecord>): ClickRecord => {
    const at = base + Math.floor(i / 4) * H + (i % 4) * 60_000;
    return {
      subid: newSubid(at),
      created_at: new Date(at).toISOString(),
      campaign_id: ids.c1!,
      flow_id: '1',
      landing_id: null,
      offer_id: null,
      source_id: ids.src!,
      affiliate_network_id: null,
      parent_campaign_id: null,
      visitor_code: null,
      ip: `203.0.113.${i}`,
      country: i % 2 ? 'US' : 'DE',
      region: '',
      city: '',
      isp: '',
      asn: null,
      operator: '',
      connection_type: '',
      device_type: 'mobile',
      device_brand: '',
      device_model: '',
      os: 'iOS',
      os_version: '',
      browser: 'Safari',
      browser_version: '',
      language: 'en',
      user_agent: 'Mozilla/5.0 (iPhone)',
      referrer: 'https://lp.example/page',
      search_engine: '',
      keyword: '',
      site: '',
      external_id: '',
      creative_id: '',
      ad_campaign_id: '111',
      sub_ids: [],
      params: { fbclid: `FB${i}`, gclid: `G${i}`, ttclid: `T${i}` },
      is_bot: false,
      bot_reason: null,
      is_proxy: false,
      is_unique_campaign: true,
      is_unique_flow: true,
      is_unique_global: true,
      is_empty_referrer: false,
      lp_viewed: false,
      cost: 0.05,
      ...over,
    };
  };
  let clicks: ClickRecord[] = [];

  /** Clicks cost vs both rollups, per campaign and hour. */
  const costMismatches = async () =>
    (
      await pool.query(
        `with raw as (select campaign_id, date_trunc('hour', created_at, 'UTC') h, sum(cost) c from clicks group by 1, 2),
         r1 as (select campaign_id, hour h, sum(cost) c from stats_hourly group by 1, 2),
         r2 as (select campaign_id, hour h, sum(cost) c from stats_hourly_by_click_date group by 1, 2)
         select raw.campaign_id, raw.h, raw.c, r1.c c1, r2.c c2 from raw
         full join r1 using (campaign_id, h) full join r2 using (campaign_id, h)
         where coalesce(raw.c, 0) <> coalesce(r1.c, 0) or coalesce(raw.c, 0) <> coalesce(r2.c, 0)`,
      )
    ).rows;

  const addAccount = async (
    provider: keyof typeof PROVIDERS,
    values: Record<string, unknown>,
    campaigns: string[] = [],
  ) => {
    const { credentials, settings } = packValues(PROVIDERS[provider], values, key);
    return one(
      `insert into integration_accounts (provider, name, credentials, campaign_ids, settings) values ($1, $2, $3, $4, $5) returning id`,
      [provider, provider, credentials, campaigns, settings],
    );
  };

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    await ensureConversionPartitions(pool, new Date());
    ids.src = await one(`insert into traffic_sources (name) values ('FB') returning id`);
    ids.c1 = await one(
      `insert into campaigns (name, alias, source_id) values ('FB one', 'fb1', $1) returning id`,
      [ids.src],
    );
    ids.c2 = await one(
      `insert into campaigns (name, alias, source_id) values ('Other', 'fb2', $1) returning id`,
      [ids.src],
    );
    // Hour 0: 4 clicks of ad campaign 111; hour 1: 4 more; hour 2: 2 of 111 and 2 of 333; c2 has 111 too but is not linked.
    clicks = Array.from({ length: 12 }, (_, i) => click(i, i >= 10 ? { ad_campaign_id: '333' } : {}));
    clicks.push(click(1, { campaign_id: ids.c2!, subid: newSubid(base + 5000) }));
    await applyEvents(
      pool,
      clicks.map((c) => ({ t: 'click', click: c })),
    );
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('converts an advertiser-zone hour to UTC across DST', () => {
    expect(zonedHourToUtc('2026-07-01', 0, 'America/New_York').toISOString()).toBe(
      '2026-07-01T04:00:00.000Z',
    );
    expect(zonedHourToUtc('2026-01-01', 0, 'America/New_York').toISOString()).toBe(
      '2026-01-01T05:00:00.000Z',
    );
    expect(zonedHourToUtc('2026-03-08', 3, 'America/New_York').toISOString()).toBe(
      '2026-03-08T07:00:00.000Z',
    );
    expect(zonedHourToUtc('2026-12-01', 10, 'Asia/Kolkata').toISOString()).toBe('2026-12-01T04:30:00.000Z');
  });

  it('keeps saved secrets when a form leaves them empty', () => {
    const def = PROVIDERS.facebook_capi;
    const a = packValues(def, { pixel_id: '1', access_token: 'tok-1' }, key);
    const b = packValues(def, { pixel_id: '2', access_token: '' }, key, a.credentials);
    expect(accountValues(b, key)).toMatchObject({ pixel_id: '2', access_token: 'tok-1' });
    expect(a.credentials).not.toContain('tok-1');
    expect(b.settings).not.toHaveProperty('access_token');
  });

  it('imports Facebook spend, spreads it over the matching clicks and keeps the rollups exact', async () => {
    const day = new Date(base).toISOString().slice(0, 10);
    const hourOf = (k: number) => String(new Date(base + k * H).getUTCHours()).padStart(2, '0');
    let spend: {
      campaign_id: string;
      spend: string;
      date_start: string;
      hourly_stats_aggregated_by_advertiser_time_zone: string;
    }[] = [
      {
        campaign_id: '111',
        spend: '10.00',
        date_start: day,
        hourly_stats_aggregated_by_advertiser_time_zone: `${hourOf(0)}:00:00 - ${hourOf(0)}:59:59`,
      },
      {
        campaign_id: '111',
        spend: '1.00',
        date_start: day,
        hourly_stats_aggregated_by_advertiser_time_zone: `${hourOf(2)}:00:00 - ${hourOf(2)}:59:59`,
      },
      {
        campaign_id: '999',
        spend: '5.00',
        date_start: day,
        hourly_stats_aggregated_by_advertiser_time_zone: `${hourOf(1)}:00:00 - ${hourOf(1)}:59:59`,
      },
    ];
    // Facebook returns days in the advertiser zone; UTC keeps the test simple and the days aligned.
    if (new Date(base + 2 * H).toISOString().slice(0, 10) !== day) spend = spend.slice(0, 1);
    const calls: { url: string; body: string }[] = [];
    const f = fakeFetch((u) => {
      if (u.searchParams.get('page') === '2') return jsonRes({ data: spend.slice(2) });
      if (u.pathname.endsWith('/insights')) {
        expect(u.searchParams.get('breakdowns')).toBe('hourly_stats_aggregated_by_advertiser_time_zone');
        return jsonRes({ data: spend.slice(0, 2), paging: { next: `${u.origin}${u.pathname}?page=2` } });
      }
      return jsonRes({ name: 'Acc', currency: 'EUR', timezone_name: 'UTC' });
    }, calls);
    await pool.query(
      `insert into exchange_rates (currency, rate_to_base, fetched_at) values ('EUR', 2, now()) on conflict (currency) do update set rate_to_base = 2`,
    );
    clearRatesCache();
    const acc = await addAccount(
      'facebook_costs',
      { ad_account_id: 'act_42', access_token: 'secret-token' },
      [ids.c1!],
    );

    const r = await runDueCostSyncs(pool, { key, fetch: f });
    expect(r).toEqual({ synced: 1, failed: [] });
    expect(calls.every((c) => !c.url.includes('secret-token'))).toBe(true);

    const costs = await pool.query<{ h: Date; ad: string; campaign_id: string; total: string; n: string }>(
      `select date_trunc('hour', created_at, 'UTC') h, ad_campaign_id ad, campaign_id::text, sum(cost)::text total, count(*)::text n
       from clicks group by 1, 2, 3 order by 1, 2, 3`,
    );
    const at = (k: number, ad = '111', camp = ids.c1) =>
      costs.rows.find((x) => x.h.getTime() === base + k * H && x.ad === ad && x.campaign_id === camp);
    expect(Number(at(0)!.total)).toBeCloseTo(20, 6); // 10 EUR = 20 in the base currency
    expect(Number(at(1)!.total)).toBe(0); // 111 spent nothing in hour 1 (Facebook omits zero rows)
    if (spend.length > 1) {
      expect(Number(at(2)!.total)).toBeCloseTo(2, 6);
      expect(Number(at(2, '333')!.total)).toBeCloseTo(0.1, 6); // not reported by Facebook
    }
    expect(Number(at(0, '111', ids.c2)!.total)).toBeCloseTo(0.05, 6); // campaign not linked
    expect(await costMismatches()).toEqual([]);

    const imports = await pool.query<{ campaign_id: string; ad_campaign_id: string; amount: string }>(
      `select campaign_id::text, ad_campaign_id, amount::text from cost_imports where integration_account_id = $1 order by hour, ad_campaign_id`,
      [acc],
    );
    expect(imports.rows.map((x) => [x.campaign_id, x.ad_campaign_id, Number(x.amount)])).toEqual(
      spend.length > 1
        ? [
            [ids.c1, '111', 20],
            ['0', '999', 10],
            [ids.c1, '111', 2],
          ]
        : [[ids.c1, '111', 20]],
    );
    const status = await pool.query(
      `select status, next_update_at > now() as later from integration_accounts where id = $1`,
      [acc],
    );
    expect(status.rows[0]).toEqual({ status: 'success', later: true });

    // Facebook revises hour 0 down and drops hour 2: clicks follow, rollups stay exact.
    spend = [{ ...spend[0]!, spend: '3.00' }];
    await pool.query(`update integration_accounts set next_update_at = null where id = $1`, [acc]);
    await runDueCostSyncs(pool, { key, fetch: f });
    const again = await pool.query<{ total: string }>(
      `select sum(cost)::text total from clicks where campaign_id = $1 and ad_campaign_id = '111' and created_at >= $2 and created_at < $3`,
      [ids.c1, new Date(base), new Date(base + H)],
    );
    expect(Number(again.rows[0]!.total)).toBeCloseTo(6, 6);
    const h2 = await pool.query<{ total: string }>(
      `select sum(cost)::text total from clicks where campaign_id = $1 and ad_campaign_id = '111' and created_at >= $2 and created_at < $3`,
      [ids.c1, new Date(base + 2 * H), new Date(base + 3 * H)],
    );
    expect(Number(h2.rows[0]!.total)).toBe(0);
    expect(await costMismatches()).toEqual([]);

    // A bad token marks the account as failing, with Facebook's message.
    await pool.query(`update integration_accounts set next_update_at = null where id = $1`, [acc]);
    const bad = await runDueCostSyncs(pool, {
      key,
      fetch: fakeFetch(() => jsonRes({ error: { message: 'Invalid OAuth access token' } }, 400)),
    });
    expect(bad.failed[0]!.error).toMatch(/Invalid OAuth access token/);
    const st = await pool.query(`select status, last_error from integration_accounts where id = $1`, [acc]);
    expect(st.rows[0].status).toBe('error');
    await pool.query(`update integration_accounts set state = 'disabled' where id = $1`, [acc]);
  });

  it('sends conversions to the Facebook Conversions API with retries and a log', async () => {
    const acc = await addAccount('facebook_capi', {
      pixel_id: '777',
      access_token: 'capi-token',
      event_map: { sale: 'Purchase' },
    });
    const ctx = await loadConvContext(pool);
    const post = (subid: string, status: string) =>
      processPostback(pool, ctx, {
        params: { subid, status, payout: '12.5' },
        receivedAt: new Date().toISOString(),
        ip: null,
        method: 'GET',
        source: 'postback',
      });
    const lead = await post(clicks[0]!.subid, 'lead');
    expect(lead.message).not.toMatch(/ad platforms/); // lead is not mapped
    const sale = await post(clicks[0]!.subid, 'sale');
    expect(sale.message).toMatch(/1 queued for ad platforms/);

    let status = 500;
    const calls: { url: string; body: string }[] = [];
    const f = fakeFetch(
      () => jsonRes(status === 200 ? { events_received: 1 } : { error: { message: 'boom' } }, status),
      calls,
    );
    expect(await sendDueIntegrations(pool, { key, fetch: f })).toEqual({ sent: 0, retry: 1, failed: 0 });
    await pool.query(`update integration_jobs set next_at = now()`);
    status = 200;
    expect(await sendDueIntegrations(pool, { key, fetch: f })).toEqual({ sent: 1, retry: 0, failed: 0 });
    const body = JSON.parse(calls.at(-1)!.body);
    expect(calls.at(-1)!.url).toBe('https://graph.facebook.com/v26.0/777/events');
    expect(body.data[0]).toMatchObject({
      event_name: 'Purchase',
      action_source: 'website',
      event_id: `${clicks[0]!.subid}.sale`,
      custom_data: { value: 12.5 },
      user_data: { client_ip_address: '203.0.113.0', client_user_agent: 'Mozilla/5.0 (iPhone)' },
    });
    expect(body.data[0].user_data.fbc).toMatch(/^fb\.1\.\d+\.FB0$/);
    expect(body.data[0].user_data.external_id[0]).toMatch(/^[0-9a-f]{64}$/);
    const log = await pool.query(
      `select target, http_status from s2s_postback_log where target = $1 order by id`,
      [`integration:${acc}`],
    );
    expect(log.rows.map((x) => x.http_status)).toEqual([500, 200]);

    // A rejected payload (400) is not retried.
    await post(clicks[1]!.subid, 'sale');
    const r = await sendDueIntegrations(pool, {
      key,
      fetch: fakeFetch(() => jsonRes({ error: { message: 'Invalid parameter' } }, 400)),
    });
    expect(r).toEqual({ sent: 0, retry: 0, failed: 1 });
    await pool.query(`update integration_accounts set state = 'disabled' where id = $1`, [acc]);
  });

  it('sends to Google Ads (Data Manager) and TikTok only when they are set up', async () => {
    const g = await addAccount('google_ads', {
      customer_id: '123-456-7890',
      client_id: 'cid',
      client_secret: 'cs',
      refresh_token: 'rt',
      event_map: { sale: '555' },
    });
    const t = await addAccount('tiktok', {
      advertiser_id: '9',
      access_token: 'tt',
      event_map: { sale: 'CompletePayment' },
    });
    const ctx = await loadConvContext(pool);
    const res = await processPostback(pool, ctx, {
      params: { subid: clicks[2]!.subid, status: 'sale', payout: '3' },
      receivedAt: new Date().toISOString(),
      ip: null,
      method: 'GET',
      source: 'postback',
    });
    // TikTok has no pixel code yet, so only Google gets it.
    expect(res.message).toMatch(/1 queued for ad platforms/);
    const calls: { url: string; body: string }[] = [];
    const f = fakeFetch((u) => {
      if (u.hostname === 'oauth2.googleapis.com') return jsonRes({ access_token: 'at', expires_in: 3600 });
      return jsonRes({ requestId: 'r1' });
    }, calls);
    expect(await sendDueIntegrations(pool, { key, fetch: f })).toEqual({ sent: 1, retry: 0, failed: 0 });
    const ingest = calls.find((c) => c.url === 'https://datamanager.googleapis.com/v1/events:ingest')!;
    const body = JSON.parse(ingest.body);
    expect(body.destinations[0]).toMatchObject({
      operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '1234567890' },
      productDestinationId: '555',
    });
    expect(body.events[0]).toMatchObject({ adIdentifiers: { gclid: 'G2' }, conversionValue: 3 });

    // With a pixel code TikTok gets the next one; a non-zero code is a failure.
    await pool.query(
      `update integration_accounts set settings = settings || '{"pixel_code": "PX1"}' where id = $1`,
      [t],
    );
    await pool.query(`update integration_accounts set state = 'disabled' where id = $1`, [g]);
    await processPostback(pool, ctx, {
      params: { subid: clicks[3]!.subid, status: 'sale', payout: '3' },
      receivedAt: new Date().toISOString(),
      ip: null,
      method: 'GET',
      source: 'postback',
    });
    const ttCalls: { url: string; body: string }[] = [];
    const tf = fakeFetch(() => jsonRes({ code: 40002, message: 'Invalid pixel' }), ttCalls);
    expect(await sendDueIntegrations(pool, { key, fetch: tf })).toEqual({ sent: 0, retry: 0, failed: 1 });
    expect(JSON.parse(ttCalls[0]!.body)).toMatchObject({
      event_source: 'web',
      event_source_id: 'PX1',
      data: [{ event: 'CompletePayment', user: { ttclid: 'T3' } }],
    });
  });

  it('creates A records in Cloudflare and Namecheap without losing other records', async () => {
    const cf = await addAccount('cloudflare', { api_token: 'cf' });
    const cfCalls: { url: string; body: string }[] = [];
    const cff = fakeFetch((u, init) => {
      if (u.pathname === '/client/v4/zones')
        return jsonRes({
          success: true,
          result: u.searchParams.get('name') === 'example.com' ? [{ id: 'z1', name: 'example.com' }] : [],
        });
      if (u.pathname.endsWith('/dns_records') && init.method !== 'POST')
        return jsonRes({ success: true, result: [] });
      return jsonRes({ success: true, result: { id: 'r1' } });
    }, cfCalls);
    expect(await upsertDnsRecord(pool, cf, 'track.example.com', '198.51.100.7', { key, fetch: cff })).toMatch(
      /Created/,
    );
    expect(JSON.parse(cfCalls.at(-1)!.body)).toEqual({
      type: 'A',
      name: 'track.example.com',
      content: '198.51.100.7',
      ttl: 1,
      proxied: false,
    });

    const nc = await addAccount('namecheap', { api_user: 'u', api_key: 'k', client_ip: '198.51.100.7' });
    let setParams: URLSearchParams | null = null;
    const ncf = fakeFetch((u, init) => {
      const cmd = (init.method === 'POST' ? new URLSearchParams(String(init.body)) : u.searchParams).get(
        'Command',
      );
      if (cmd === 'namecheap.domains.getList')
        return new Response(
          `<ApiResponse Status="OK"><CommandResponse><DomainGetListResult><Domain ID="1" Name="shop.co.uk" /></DomainGetListResult></CommandResponse></ApiResponse>`,
        );
      if (cmd === 'namecheap.domains.dns.getHosts')
        return new Response(
          `<ApiResponse Status="OK"><CommandResponse><DomainDNSGetHostsResult Domain="shop.co.uk" EmailType="MX" IsUsingOurDNS="true">
            <host HostId="1" Name="@" Type="A" Address="1.1.1.1" MXPref="10" TTL="1800" />
            <host HostId="2" Name="go" Type="CNAME" Address="old.example." MXPref="10" TTL="1800" />
            <host HostId="3" Name="@" Type="MX" Address="mx.mail.example." MXPref="5" TTL="1800" />
          </DomainDNSGetHostsResult></CommandResponse></ApiResponse>`,
        );
      setParams = new URLSearchParams(String(init.body));
      return new Response(
        `<ApiResponse Status="OK"><CommandResponse><DomainDNSSetHostsResult IsSuccess="true" /></CommandResponse></ApiResponse>`,
      );
    });
    expect(await upsertDnsRecord(pool, nc, 'go.shop.co.uk', '198.51.100.7', { key, fetch: ncf })).toMatch(
      /Set the A record/,
    );
    const p = setParams!;
    expect(p.get('SLD')).toBe('shop');
    expect(p.get('TLD')).toBe('co.uk');
    expect(p.get('EmailType')).toBe('MX');
    const hosts = [1, 2, 3].map((i) => [
      p.get(`HostName${i}`),
      p.get(`RecordType${i}`),
      p.get(`Address${i}`),
    ]);
    expect(hosts).toEqual([
      ['@', 'A', '1.1.1.1'],
      ['@', 'MX', 'mx.mail.example.'],
      ['go', 'A', '198.51.100.7'],
    ]);
    expect(p.get('MXPref2')).toBe('5');
  });
});
