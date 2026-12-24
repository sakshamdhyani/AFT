import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  RangeSet,
  appendQuery,
  compileCampaign,
  ipToBigInt,
  newSubid,
  parseIpRule,
  redirectResponse,
  renderMacros,
  runClick,
  runLpClick,
  signLpToken,
  subidTime,
  resetSubidCounter,
  setRouterId,
  unsafeRegex,
  validateFilter,
  verifyLpToken,
  weightedPick,
  type ClickInput,
  type EngineDeps,
  type Enrichment,
  type FilterDef,
  type RawCampaign,
} from './index.js';

/** Deterministic RNG. */
function seq(...vals: number[]) {
  let i = 0;
  return () => vals[i++ % vals.length]!;
}
function lcg(seed = 42) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

const enr = (over: Partial<Enrichment> = {}): Enrichment => ({
  country: 'US',
  region: 'California',
  city: 'Los Angeles',
  isp: 'Comcast',
  asn: 7922,
  operator: '',
  connectionType: '',
  isProxy: false,
  deviceType: 'mobile',
  deviceBrand: 'Apple',
  deviceModel: 'iPhone',
  os: 'iOS',
  osVersion: '17.1',
  browser: 'Mobile Safari',
  browserVersion: '17.1',
  language: 'en',
  searchEngine: '',
  seKeyword: '',
  site: '',
  isEmptyReferrer: true,
  isIpv6: false,
  isBot: false,
  botReason: null,
  ...over,
});

const input = (over: Partial<ClickInput> = {}): ClickInput => ({
  ip: '198.51.100.20',
  userAgent: 'Mozilla/5.0 (iPhone)',
  referrer: '',
  acceptLanguage: 'en-US',
  xRequestedWith: '',
  query: {},
  host: 'track.example.com',
  origin: 'https://track.example.com',
  cookies: {},
  ...over,
});

interface FlowSpec {
  id: number;
  name?: string;
  type?: 'forced' | 'regular' | 'default';
  position?: number;
  weight?: number;
  schema?: 'landings_offers' | 'redirect' | 'action';
  action?: string;
  action_payload?: string;
  redirect_url?: string;
  redirect_type?: string;
  filters?: FilterDef[];
  filter_mode?: 'and' | 'or';
  collect_clicks?: boolean;
  offer_select?: string;
  landings?: [number, number][];
  offers?: [number, number][];
  direct_share?: number;
}

function raw(
  flows: FlowSpec[],
  over: Record<string, unknown> = {},
  extra: Partial<RawCampaign> = {},
): RawCampaign {
  return {
    campaign: {
      id: '12',
      name: 'Main',
      alias: 'ab12cd',
      state: 'active',
      rotation: 'position',
      bind_mode: 'off',
      cost_model: 'cpc',
      cost_value: '0.05',
      cost_currency: 'USD',
      traffic_loss: '0',
      uniq_method: 'ip_ua',
      uniq_use_cookies: true,
      uniq_ttl_hours: 24,
      config_version: 3,
      parameters: {},
      ...over,
    },
    flows: flows.map((f) => ({
      id: String(f.id),
      name: f.name ?? `Flow ${f.id}`,
      type: f.type ?? 'regular',
      position: f.position ?? f.id,
      weight: f.weight ?? 100,
      collect_clicks: f.collect_clicks ?? true,
      schema: f.schema ?? 'landings_offers',
      offer_select: f.offer_select ?? 'after_click',
      redirect_url: f.redirect_url ?? null,
      redirect_type: f.redirect_type ?? 'http302',
      action: f.action ?? null,
      action_payload: f.action_payload ?? null,
      filter_mode: f.filter_mode ?? 'and',
      filters: f.filters ?? [],
      state: 'active',
      direct_share: f.direct_share ?? 0,
      landings: (f.landings ?? []).map(([id, share]) => ({ landing_id: String(id), share, state: 'active' })),
      offers: (f.offers ?? []).map(([id, share]) => ({ offer_id: String(id), share, state: 'active' })),
    })),
    landings: [
      {
        id: '5',
        name: 'Quiz',
        type: 'redirect',
        url: 'https://lp.example.com/quiz?c={country}',
        redirect_type: 'http302',
        state: 'active',
      },
      { id: '6', name: 'Local LP', type: 'local', folder: 'l_abc', state: 'active' },
    ],
    offers: [
      {
        id: '7',
        name: 'Keto',
        type: 'redirect',
        url: 'https://offer.example.com/keto',
        redirect_type: 'http302',
        state: 'active',
        affiliate_network_id: '2',
        network_offer_params: 'aff_sub={subid}&src={source}',
        payout: '30',
        currency: 'USD',
        values: { price: '$49' },
      },
      {
        id: '8',
        name: 'Capped',
        type: 'redirect',
        url: 'https://offer.example.com/capped',
        state: 'active',
        cap_enabled: true,
        cap_daily: 1,
        cap_timezone: 'UTC',
        cap_alt_offer_id: '9',
      },
      {
        id: '9',
        name: 'Fallback',
        type: 'redirect',
        url: 'https://offer.example.com/fallback',
        state: 'active',
      },
    ],
    source: {
      id: '2',
      name: 'Facebook',
      parameters: {
        external_id: { name: 'fbclid' },
        sub_id_1: { name: 'placement' },
        source: { name: 'utm_source' },
      },
    },
    lists: { '3': ['203.0.113.0/24'] },
    geoProfiles: { '1': ['DE', 'AT', 'CH'] },
    ...extra,
  };
}

function deps(over: Partial<EngineDeps> = {}): EngineDeps {
  return {
    store: new MemoryStore(),
    settings: {
      paramAliases: { utm_term: 'keyword' },
      trackingCookies: true,
      gdpr: false,
      skipBotCost: false,
      globalUniqTtlH: 24,
      lpTokenTtlMin: 60,
    },
    secret: 'test-secret',
    rng: lcg(),
    now: () => new Date('2026-12-16T10:30:00Z'),
    ...over,
  };
}

describe('subid', () => {
  it('is 16 chars, sortable and carries its time', () => {
    const a = newSubid(Date.UTC(2026, 11, 16, 10, 0, 0));
    const b = newSubid(Date.UTC(2026, 11, 16, 10, 0, 5));
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{16}$/);
    expect(a.slice(0, 8) < b.slice(0, 8)).toBe(true);
    expect(subidTime(a)?.toISOString()).toBe('2026-12-16T10:00:00.000Z');
    expect(subidTime('nope')).toBeNull();
  });

  it('never repeats within a router, even across the counter wrap point', () => {
    const t = Date.UTC(2026, 11, 16, 11, 0, 0);
    resetSubidCounter(2 ** 34 - 50_000);
    const ids = new Set<string>();
    for (let i = 0; i < 100_000; i++) ids.add(newSubid(t));
    expect(ids.size).toBe(100_000);
    for (const id of ids) expect(subidTime(id)?.toISOString()).toBe('2026-12-16T11:00:00.000Z');
  });

  it('gives different routers different subids for the same counter and second', () => {
    const t = Date.UTC(2026, 11, 16, 12, 0, 0);
    resetSubidCounter(7);
    setRouterId(0);
    const a = newSubid(t);
    resetSubidCounter(7);
    setRouterId(63);
    const b = newSubid(t);
    setRouterId(0);
    expect(a).not.toBe(b);
    expect(a.slice(0, 8)).toBe(b.slice(0, 8));
    expect(() => setRouterId(64)).toThrow();
  });
});

describe('IP rules', () => {
  it('parses single, wildcard, range, CIDR and v6', () => {
    const set = new RangeSet(
      ['1.2.3.4', '10.0.0.*', '5.5.5.1-5.5.5.9', '192.168.0.0/16', '2001:db8::/32'].map((r) =>
        parseIpRule(r)!,
      ),
    );
    for (const ip of ['1.2.3.4', '10.0.0.200', '5.5.5.5', '192.168.44.1', '2001:db8::1'])
      expect(set.has(ipToBigInt(ip))).toBe(true);
    for (const ip of ['1.2.3.5', '10.0.1.1', '5.5.5.10', '2001:db9::1'])
      expect(set.has(ipToBigInt(ip))).toBe(false);
    expect(parseIpRule('garbage')).toBeNull();
    expect(ipToBigInt('::ffff:1.2.3.4')).toBe(ipToBigInt('1.2.3.4'));
  });
});

describe('regex safety and filter validation', () => {
  it('rejects nested repetition and bad input', () => {
    expect(unsafeRegex('(a+)+$')).toMatch(/Nested/);
    expect(unsafeRegex('^news.*')).toBeNull();
    expect(validateFilter({ type: 'referrer', values: ['/(x*)*/'] })).toMatch(/Nested/);
    expect(validateFilter({ type: 'ip', values: ['1.2.3'] })).toMatch(/cannot read/);
    expect(validateFilter({ type: 'sub_id', index: 31, values: [] })).toMatch(/1–30/);
    expect(validateFilter({ type: 'nope' })).toMatch(/Unknown/);
    expect(validateFilter({ type: 'country', values: ['US'] })).toBeNull();
  });
});

describe('macros', () => {
  const data = {
    values: { subid: 'S1', country: 'DE', keyword: 'a b&c', is_bot: false },
    params: { gclid: 'G1' },
    offerValues: { price: '$49' },
    rng: seq(0.5),
    now: new Date('2026-12-16T10:30:00Z'),
  };
  it('encodes per context and leaves unknown macros', () => {
    expect(renderMacros('https://x.com/?s={subid}&k={keyword}&g={gclid}&u={unknown}', data, 'url')).toBe(
      'https://x.com/?s=S1&k=a%20b%26c&g=G1&u={unknown}',
    );
    expect(renderMacros('<b>{keyword}</b>', data, 'html')).toBe('<b>a b&amp;c</b>');
    expect(
      renderMacros(
        '{country:en} {offer_value:price} {is_bot} {date:yyyy-MM-dd HH} {random:1,10} {sample:a,b}',
        data,
        'text',
      ),
    ).toBe('Germany $49 0 2026-12-16 10 6 b');
  });
  it('{param:NAME} reads the incoming param even when NAME is a built-in macro', () => {
    const d = { ...data, values: { ...data.values, campaign_id: 12 }, params: { campaign_id: '1234' } };
    expect(renderMacros('{campaign_id}|{param:campaign_id}|{param:none}', d, 'text')).toBe('12|1234|');
  });
  it('appends network params', () => {
    expect(appendQuery('https://o.com/x', 'a=1')).toBe('https://o.com/x?a=1');
    expect(appendQuery('https://o.com/x?b=2#h', '&a=1')).toBe('https://o.com/x?b=2&a=1#h');
  });
});

describe('redirect types', () => {
  it('builds each response and refuses non-http targets', () => {
    expect(redirectResponse('http302', 'https://a.com/')).toEqual({
      kind: 'redirect',
      url: 'https://a.com/',
    });
    expect(redirectResponse('meta', 'https://a.com/?x="1"')).toMatchObject({
      kind: 'html',
      body: expect.stringContaining('url=https://a.com/?x=&quot;1&quot;'),
    });
    expect(redirectResponse('js', 'https://a.com/</script>')).toMatchObject({
      body: expect.stringContaining('\\u003c/script>'),
    });
    expect(redirectResponse('blank_referrer', 'https://a.com/')).toMatchObject({ noReferrer: true });
    expect(redirectResponse('form_submit', 'https://a.com/p?x=1')).toMatchObject({
      body: expect.stringContaining('name="x" value="1"'),
    });
    expect(redirectResponse('curl', 'https://a.com/')).toEqual({
      kind: 'fetch',
      mode: 'curl',
      url: 'https://a.com/',
    });
    expect(redirectResponse('http302', 'javascript:alert(1)')).toEqual({ kind: 'not_found' });
  });
});

describe('LP tokens', () => {
  it('verifies signature and expiry', () => {
    const t = signLpToken({ subid: 'S', campaign: '1', flow: '2', landing: '3', exp: 2000 }, 'k');
    expect(verifyLpToken(t, 'k', 1000)?.flow).toBe('2');
    expect(verifyLpToken(t, 'other', 1000)).toBeNull();
    expect(verifyLpToken(t, 'k', 3000)).toBeNull();
    expect(verifyLpToken(t.slice(0, -2) + 'AA', 'k', 1000)).toBeNull();
  });
});

describe('weightedPick', () => {
  it('follows weights and never picks weight 0', () => {
    const items = [
      { id: 'a', weight: 75 },
      { id: 'b', weight: 25 },
      { id: 'z', weight: 0 },
    ];
    const rng = lcg(7);
    const n: Record<string, number> = { a: 0, b: 0, z: 0 };
    for (let i = 0; i < 20000; i++) n[weightedPick(items, rng)!.id]!++;
    expect(n.z).toBe(0);
    expect(n.a! / 20000).toBeGreaterThan(0.72);
    expect(n.a! / 20000).toBeLessThan(0.78);
  });
});

const c0 = (r: RawCampaign) => compileCampaign(r);

describe('runClick', () => {
  it('parses params, picks an offer and appends network params', async () => {
    const c = compileCampaign(raw([{ id: 1, offers: [[7, 100]] }]));
    const r = await runClick(
      c,
      input({ query: { fbclid: 'FB1', placement: 'feed', utm_source: 'fb', utm_term: 'shoes', extra: 'x' } }),
      enr(),
      deps(),
    );
    expect(r.response.kind).toBe('redirect');
    const url = (r.response as { url: string }).url;
    expect(url).toBe(`https://offer.example.com/keto?aff_sub=${r.click!.subid}&src=fb`);
    expect(r.click).toMatchObject({
      flow_id: '1',
      offer_id: '7',
      affiliate_network_id: '2',
      external_id: 'FB1',
      keyword: 'shoes',
      source_id: '2',
      cost: 0.05,
      is_unique_campaign: true,
    });
    expect(r.click!.sub_ids[0]).toBe('feed');
    expect(r.click!.params).toEqual({ extra: 'x' });
    expect(r.visitorCode).toMatch(/^[0-9A-Z]{16}$/);
  });

  it('worked example: forced flow sends bots and blocked IPs to 404 (docs 04 §5.4)', async () => {
    const flows: FlowSpec[] = [
      {
        id: 41,
        name: 'Block bots & banned IPs',
        type: 'forced',
        position: 1,
        schema: 'action',
        action: 'not_found',
        filter_mode: 'or',
        filters: [{ type: 'bot' }, { type: 'ip', values: [], lists: [3] }],
      },
      {
        id: 42,
        name: 'US mobile',
        filters: [
          { type: 'country', values: ['US'] },
          { type: 'device_type', values: ['mobile'] },
        ],
        offers: [[7, 100]],
      },
    ];
    const c = compileCampaign(raw(flows));
    const bot = await runClick(
      c,
      input({ userAgent: 'python-requests/2.31' }),
      enr({ isBot: true, botReason: 'ua_list' }),
      deps(),
    );
    expect(bot.response).toEqual({ kind: 'not_found' });
    expect(bot.click!.flow_id).toBe('41');
    expect(bot.log.join('\n')).toContain('bot is passed');
    const banned = await runClick(c, input({ ip: '203.0.113.9' }), enr(), deps());
    expect(banned.response).toEqual({ kind: 'not_found' });
    const real = await runClick(c, input(), enr(), deps());
    expect(real.click!.flow_id).toBe('42');
    expect(real.log.some((l) => l.includes('Flow #41') && l.endsWith('-> skipped'))).toBe(true);
  });

  it('position rotation falls through to the default flow, then do nothing', async () => {
    const c = compileCampaign(
      raw([
        { id: 1, filters: [{ type: 'country', values: ['DE'] }], offers: [[7, 100]] },
        {
          id: 2,
          filters: [
            { type: 'country', geo_profile_ids: [1], negate: true },
            { type: 'language', values: ['fr'] },
          ],
          offers: [[7, 100]],
        },
        { id: 3, type: 'default', schema: 'action', action: 'show_text', action_payload: 'Hi {country}' },
      ]),
    );
    const r = await runClick(c, input(), enr(), deps());
    expect(r.response).toEqual({ kind: 'text', body: 'Hi US' });
    const none = compileCampaign(raw([{ id: 1, filters: [{ type: 'country', values: ['DE'] }] }]));
    expect((await runClick(none, input(), enr(), deps())).response).toEqual({ kind: 'empty' });
  });

  it('weight rotation distributes by weight and retries failed filters', async () => {
    const c = compileCampaign(
      raw(
        [
          { id: 1, weight: 70, schema: 'redirect', redirect_url: 'https://a.com/' },
          { id: 2, weight: 30, schema: 'redirect', redirect_url: 'https://b.com/' },
          {
            id: 3,
            weight: 1000,
            schema: 'redirect',
            redirect_url: 'https://never.com/',
            filters: [{ type: 'bot' }],
          },
        ],
        { rotation: 'weight' },
      ),
    );
    const d = deps();
    const n: Record<string, number> = {};
    for (let i = 0; i < 3000; i++) {
      const r = await runClick(c, input({ ip: `10.0.${i >> 8}.${i & 255}` }), enr(), d);
      n[r.click!.flow_id!] = (n[r.click!.flow_id!] ?? 0) + 1;
    }
    expect(n['3']).toBeUndefined();
    expect(n['1']! / 3000).toBeGreaterThan(0.65);
    expect(n['1']! / 3000).toBeLessThan(0.75);
  });

  it('binds repeat visitors to the same flow, landing and offer', async () => {
    const c = compileCampaign(
      raw(
        [
          {
            id: 1,
            weight: 50,
            offers: [
              [7, 50],
              [9, 50],
            ],
          },
          {
            id: 2,
            weight: 50,
            offers: [
              [7, 50],
              [9, 50],
            ],
          },
        ],
        { rotation: 'weight', bind_mode: 'flows_landings_offers' },
      ),
    );
    const d = deps({ rng: lcg(3) });
    const first = await runClick(c, input(), enr(), d);
    for (let i = 0; i < 10; i++) {
      const again = await runClick(c, input(), enr(), d);
      expect([again.click!.flow_id, again.click!.offer_id]).toEqual([
        first.click!.flow_id,
        first.click!.offer_id,
      ]);
      expect(again.click!.is_unique_campaign).toBe(false);
    }
  });

  it('landing: issues an LP token, renders macros, LP click picks the offer', async () => {
    const c = compileCampaign(raw([{ id: 1, landings: [[5, 100]], offers: [[7, 100]] }]));
    const d = deps();
    const r = await runClick(c, input(), enr(), d);
    expect((r.response as { url: string }).url).toMatch(
      /^https:\/\/lp\.example\.com\/quiz\?c=US&_token=[\w.-]+$/,
    );
    expect(r.click).toMatchObject({ landing_id: '5', offer_id: null, lp_viewed: true });
    const link = r.macros.values.offer as string;
    expect(link).toMatch(/^https:\/\/track\.example\.com\/lp\//);
    const tok = verifyLpToken(
      link.split('/lp/')[1]!,
      'test-secret',
      Math.floor(Date.parse('2026-12-16T10:31:00Z') / 1000),
    )!;
    expect(tok).toMatchObject({ subid: r.click!.subid, flow: '1', landing: '5' });
    const lp = await runLpClick(c, tok, r.lpContext!, d);
    expect(lp.offer?.id).toBe('7');
    expect(lp.response).toEqual({
      kind: 'redirect',
      url: `https://offer.example.com/keto?aff_sub=${r.click!.subid}&src=`,
    });
  });

  it('landing URL: a source parameter named campaign_id wins over the built-in (Keitaro)', async () => {
    const base = raw([{ id: 1, landings: [[5, 100]], offers: [[7, 100]] }]);
    base.landings[0]!.url =
      'https://lp.example.com/?cid={campaign_id}&fb={param:campaign_id}&acid={ad_campaign_id}' +
      '&click_id={fbclid}&adset={adset_id}&missing={param:nope}';
    base.offers[0]!.network_offer_params = 'c={campaign_id}&a={adset_id}';
    base.source!.parameters = { ...base.source!.parameters, ad_campaign_id: { name: 'campaign_id' } };
    const c = compileCampaign(base);
    const d = deps();
    const r = await runClick(
      c,
      input({ query: { campaign_id: '1234', adset_id: '777', fbclid: 'FB1' } }),
      enr(),
      d,
    );
    const url = (r.response as { url: string }).url;
    expect(url).toMatch(
      /^https:\/\/lp\.example\.com\/\?cid=1234&fb=1234&acid=1234&click_id=FB1&adset=777&missing=&_token=/,
    );
    expect(r.click).toMatchObject({ campaign_id: '12', ad_campaign_id: '1234', external_id: 'FB1' });
    const link = r.macros.values.offer as string;
    const tok = verifyLpToken(
      link.split('/lp/')[1]!,
      'test-secret',
      Math.floor(Date.parse('2026-12-16T10:31:00Z') / 1000),
    )!;
    const lp = await runLpClick(c, tok, r.lpContext!, d);
    expect((lp.response as { url: string }).url).toBe('https://offer.example.com/keto?c=1234&a=777');
  });

  it('landing URL: without a parameter named campaign_id, {campaign_id} is the AFT campaign', async () => {
    const base = raw([{ id: 1, landings: [[5, 100]], offers: [[7, 100]] }]);
    base.landings[0]!.url = 'https://lp.example.com/?cid={campaign_id}&fb={param:campaign_id}';
    const r = await runClick(c0(base), input({ query: { campaign_id: '1234' } }), enr(), deps());
    expect((r.response as { url: string }).url).toMatch(
      /^https:\/\/lp\.example\.com\/\?cid=12&fb=1234&_token=/,
    );
  });

  it('a parameter named subid never replaces {subid}', async () => {
    const base = raw([{ id: 1, landings: [[5, 100]], offers: [[7, 100]] }]);
    base.landings[0]!.url = 'https://lp.example.com/?s={subid}';
    base.source!.parameters = { ...base.source!.parameters, sub_id_2: { name: 'subid' } };
    const r = await runClick(c0(base), input({ query: { subid: 'X' } }), enr(), deps());
    expect((r.response as { url: string }).url).toContain(`?s=${r.click!.subid}&`);
    expect(r.click!.sub_ids[1]).toBe('X');
  });

  it('before-click offer selection and local landers', async () => {
    const c = compileCampaign(
      raw([{ id: 1, landings: [[6, 100]], offers: [[7, 100]], offer_select: 'before_click' }]),
    );
    const r = await runClick(c, input(), enr(), deps());
    expect(r.response).toEqual({ kind: 'local', root: 'landers', folder: 'l_abc' });
    expect(r.click!.offer_id).toBe('7');
    expect(renderMacros('{offer_name} costs {offer_value:price}', r.macros, 'html')).toBe('Keto costs $49');
  });

  it('daily cap falls back to the alternative offer', async () => {
    const c = compileCampaign(raw([{ id: 1, offers: [[8, 100]] }]));
    const d = deps();
    expect((await runClick(c, input(), enr(), d)).click!.offer_id).toBe('8');
    await d.store.incr('cap:8:2026-12-16', 86400);
    const r = await runClick(c, input(), enr(), d);
    expect(r.click!.offer_id).toBe('9');
    expect(r.log.join('\n')).toContain('over its daily cap');
  });

  it('limit filter caps a flow, then traffic moves on', async () => {
    const c = compileCampaign(
      raw([
        {
          id: 1,
          filters: [{ type: 'limit', period: 'hour', max: 2 }],
          schema: 'redirect',
          redirect_url: 'https://a.com/',
        },
        { id: 2, schema: 'redirect', redirect_url: 'https://b.com/' },
      ]),
    );
    const d = deps();
    const flows = [];
    for (let i = 0; i < 4; i++) flows.push((await runClick(c, input(), enr(), d)).click!.flow_id);
    expect(flows).toEqual(['1', '1', '2', '2']);
  });

  it('a click turned away by one limit does not use up the other limits', async () => {
    const c = compileCampaign(
      raw([
        {
          id: 1,
          filters: [
            { type: 'limit', period: 'hour', max: 5 },
            { type: 'limit', period: 'day', max: 1 },
          ],
          schema: 'redirect',
          redirect_url: 'https://a.com/',
        },
        { id: 2, schema: 'redirect', redirect_url: 'https://b.com/' },
      ]),
    );
    const d = deps();
    const flows = [];
    for (let i = 0; i < 4; i++) flows.push((await runClick(c, input(), enr(), d)).click!.flow_id);
    expect(flows).toEqual(['1', '2', '2', '2']);
    // Only the one accepted click was counted against the hourly limit.
    const hourKeys = [...(d.store as MemoryStore)['kv'].keys()].filter((k) => k.includes('T'));
    expect(await d.store.get(hourKeys[0]!)).toBe(1);
  });

  it('uniqueness, cookies and cost models', async () => {
    const c = compileCampaign(
      raw([{ id: 1, schema: 'action', action: 'do_nothing' }], {
        cost_model: 'cpuc',
        cost_value: '0.10',
        traffic_loss: '50',
      }),
    );
    const d = deps();
    const a = await runClick(c, input(), enr(), d);
    expect(a.click).toMatchObject({ is_unique_campaign: true, is_unique_flow: true, cost: 0.2 });
    const b = await runClick(c, input({ cookies: { _aftv: a.visitorCode! } }), enr(), d);
    expect(b.click).toMatchObject({ is_unique_campaign: false, cost: 0 });
    expect(b.visitorCode).toBe(a.visitorCode);
    const gdpr = await runClick(
      c,
      input({ ip: '1.1.1.1' }),
      enr(),
      deps({ settings: { ...deps().settings, gdpr: true } }),
    );
    expect(gdpr.visitorCode).toBeNull();
    const auto = compileCampaign(
      raw([{ id: 1, schema: 'action', action: 'do_nothing' }], {
        cost_model: 'auto',
        parameters: { cost: { name: 'cost' } },
      }),
    );
    expect((await runClick(auto, input({ query: { cost: '0.31' } }), enr(), deps())).click!.cost).toBe(0.31);
    const bot = await runClick(
      c,
      input({ ip: '9.9.9.9' }),
      enr({ isBot: true, botReason: 'ua_list' }),
      deps({ settings: { ...deps().settings, skipBotCost: true } }),
    );
    expect(bot.click!.cost).toBe(0);
  });

  it('collect clicks off records nothing; send to campaign chains', async () => {
    const off = compileCampaign(
      raw([{ id: 1, collect_clicks: false, schema: 'action', action: 'not_found' }]),
    );
    const r = await runClick(off, input(), enr(), deps());
    expect(r.click).toBeNull();
    expect(r.response).toEqual({ kind: 'not_found' });

    const target = compileCampaign(
      raw([{ id: 9, schema: 'redirect', redirect_url: 'https://t.com/?c={campaign_id}' }], {
        id: '99',
        name: 'Target',
      }),
    );
    const src = compileCampaign(
      raw([{ id: 1, schema: 'action', action: 'send_to_campaign', action_payload: '99' }]),
    );
    const s = await runClick(
      src,
      input(),
      enr(),
      deps({ loadCampaign: async (id) => (id === '99' ? target : null) }),
    );
    expect(s.response).toEqual({ kind: 'redirect', url: 'https://t.com/?c=99' });
    expect(s.click).toMatchObject({ campaign_id: '99', parent_campaign_id: '12', flow_id: '9' });
  });

  it('filters: masks, regex, sub id, versions, timetable, date between', async () => {
    const pass = async (
      filters: FilterDef[],
      e: Partial<Enrichment> = {},
      q: Record<string, string> = {},
    ) => {
      const c = compileCampaign(raw([{ id: 1, filters, schema: 'action', action: 'do_nothing' }]));
      return (
        (await runClick(c, input({ query: q, referrer: 'https://news.site.com/a' }), enr(e), deps())).click!
          .flow_id === '1'
      );
    };
    expect(await pass([{ type: 'referrer', values: ['*news.site.com*'] }])).toBe(true);
    expect(await pass([{ type: 'referrer', values: ['/^https:\\/\\/other/'] }])).toBe(false);
    expect(await pass([{ type: 'sub_id', index: 1, values: ['feed*'] }], {}, { placement: 'feed_top' })).toBe(
      true,
    );
    expect(await pass([{ type: 'sub_id', index: 2, values: ['@empty'] }])).toBe(true);
    expect(await pass([{ type: 'os_version', op: '>=', version: '17' }])).toBe(true);
    expect(await pass([{ type: 'browser_version', op: '<', version: '17.0.9' }])).toBe(false);
    expect(await pass([{ type: 'device_model', values: ['iphone'] }])).toBe(true);
    expect(
      await pass(
        [{ type: 'parameter', name: 'gclid', values: ['@empty'], negate: true }],
        {},
        { gclid: 'x' },
      ),
    ).toBe(true);
    // 10:30 UTC on Wednesday = 05:30 in New York.
    expect(await pass([{ type: 'timetable', tz: 'America/New_York', schedule: { wed: [[5, 6]] } }])).toBe(
      true,
    );
    expect(await pass([{ type: 'timetable', tz: 'UTC', schedule: { wed: [[11, 12]] } }])).toBe(false);
    expect(await pass([{ type: 'date_between', from: '2026-12-16', to: '2026-12-16', tz: 'UTC' }])).toBe(
      true,
    );
    expect(await pass([{ type: 'date_between', from: '2026-12-17 00:00', tz: 'UTC' }])).toBe(false);
    expect(await pass([{ type: 'proxy' }], { isProxy: true })).toBe(true);
    expect(await pass([{ type: 'uniqueness', scope: 'flow' }])).toBe(true);
  });
});
