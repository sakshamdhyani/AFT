import { createHash } from 'node:crypto';
import { dayInZone, json, zonedHourToUtc } from './http.js';
import { ProviderError, type CostRow, type ProviderCtx, type ProviderDef } from './types.js';

const API = 'https://business-api.tiktok.com/open_api/v1.3';

/** TikTok answers HTTP 200 with `code` ≠ 0 for errors. */
async function tt<T>(res: Response, what: string): Promise<T> {
  const b = await json<{ code: number; message: string; data: T }>(res, what);
  if (b.code !== 0)
    throw new ProviderError(
      `${what}: ${b.message} (code ${b.code})`,
      [40001, 40002, 40100, 40105].includes(b.code),
    );
  return b.data;
}
const hdr = (ctx: ProviderCtx) => ({ 'Access-Token': String(ctx.values.access_token ?? '') });
const advertiser = (ctx: ProviderCtx) => {
  const id = String(ctx.values.advertiser_id ?? '').trim();
  if (!/^\d+$/.test(id)) throw new ProviderError('Advertiser ID must be digits', true);
  return id;
};

async function advertiserInfo(ctx: ProviderCtx) {
  const q = new URLSearchParams({
    advertiser_ids: JSON.stringify([advertiser(ctx)]),
    fields: JSON.stringify(['name', 'currency', 'timezone', 'display_timezone']),
  });
  const d = await tt<{
    list: { name: string; currency: string; timezone?: string; display_timezone?: string }[];
  }>(await ctx.fetch(`${API}/advertiser/info/?${q}`, { headers: hdr(ctx) }), 'TikTok advertiser');
  const a = d.list?.[0];
  if (!a) throw new ProviderError('TikTok did not return this advertiser; check the ID and the token', true);
  return a;
}

/** "Etc/GMT-5"-style or IANA names come back; anything Intl rejects falls back to UTC. */
const zone = (a: { timezone?: string; display_timezone?: string }) => {
  for (const z of [a.display_timezone, a.timezone]) {
    if (!z) continue;
    try {
      new Intl.DateTimeFormat('en', { timeZone: z });
      return z;
    } catch {
      // next
    }
  }
  return 'UTC';
};

export const tiktok: ProviderDef = {
  key: 'tiktok',
  label: 'TikTok',
  kinds: ['costs', 'conversions'],
  description:
    'Imports spend per TikTok campaign and sends conversions to a TikTok pixel (Events API) with the ttclid.',
  docs: 'https://business-api.tiktok.com/portal/docs',
  fields: [
    { key: 'advertiser_id', label: 'Advertiser ID', type: 'text', required: true },
    { key: 'access_token', label: 'Access token', type: 'text', secret: true, required: true },
    { key: 'import_costs', label: 'Import costs', type: 'checkbox', default: true, for: 'costs' },
    { key: 'interval_min', label: 'Update costs every (minutes)', type: 'number', default: 30, for: 'costs' },
    {
      key: 'pixel_code',
      label: 'Pixel code',
      type: 'text',
      for: 'conversions',
      hint: 'Needed to send conversions.',
    },
    {
      key: 'event_map',
      label: 'Events',
      type: 'event_map',
      default: { lead: 'SubmitForm', sale: 'CompletePayment' },
      for: 'conversions',
    },
    { key: 'click_id_param', label: 'ttclid parameter', type: 'text', default: 'ttclid', for: 'conversions' },
    { key: 'test_event_code', label: 'Test event code', type: 'text', for: 'conversions' },
  ],

  async test(ctx) {
    const a = await advertiserInfo(ctx);
    return `${a.name} (${a.currency}, ${zone(a)})`;
  },

  async syncCosts(ctx, since, until) {
    if (ctx.values.import_costs === false) return null;
    const a = await advertiserInfo(ctx);
    const tz = zone(a);
    const rows: CostRow[] = [];
    // Hourly reports cover one day per request.
    for (let d = new Date(since); d <= until; d = new Date(d.getTime() + 86_400_000)) {
      const day = dayInZone(d, tz);
      for (let page = 1; page <= 50; page++) {
        const q = new URLSearchParams({
          advertiser_id: advertiser(ctx),
          report_type: 'BASIC',
          data_level: 'AUCTION_CAMPAIGN',
          dimensions: JSON.stringify(['campaign_id', 'stat_time_hour']),
          metrics: JSON.stringify(['spend']),
          start_date: day,
          end_date: day,
          page: String(page),
          page_size: '1000',
        });
        const r = await tt<{
          list: { dimensions: { campaign_id: string; stat_time_hour: string }; metrics: { spend: string } }[];
          page_info?: { total_page?: number };
        }>(await ctx.fetch(`${API}/report/integrated/get/?${q}`, { headers: hdr(ctx) }), 'TikTok report');
        for (const x of r.list ?? []) {
          const amount = Number(x.metrics.spend);
          if (!amount) continue;
          const [date, time] = x.dimensions.stat_time_hour.split(' ');
          rows.push({
            ad_campaign_id: String(x.dimensions.campaign_id),
            hour: zonedHourToUtc(date!, Number((time ?? '00').slice(0, 2)), tz),
            amount,
            currency: a.currency,
          });
        }
        if (!r.page_info?.total_page || page >= r.page_info.total_page) break;
      }
    }
    return rows;
  },

  async sendConversion(ctx, c) {
    const url = `${API}/event/track/`;
    const pixel = String(ctx.values.pixel_code ?? '').trim();
    if (!pixel)
      return { ok: false, status: null, body: 'No pixel code on this account', permanent: true, url };
    const ttclid = c.params[String(ctx.values.click_id_param || 'ttclid')] || '';
    const body: Record<string, unknown> = {
      event_source: 'web',
      event_source_id: pixel,
      data: [
        {
          event: c.event,
          event_time: Math.floor(c.created_at.getTime() / 1000),
          event_id: `${c.subid}.${c.type_key}`,
          user: {
            external_id: createHash('sha256').update(c.subid).digest('hex'),
            ...(c.ip ? { ip: c.ip } : {}),
            ...(c.user_agent ? { user_agent: c.user_agent } : {}),
            ...(ttclid ? { ttclid } : {}),
          },
          properties: { value: Math.round(c.revenue * 100) / 100, currency: c.currency },
          ...(c.referrer ? { page: { url: c.referrer } } : {}),
        },
      ],
    };
    if (ctx.values.test_event_code) body.test_event_code = String(ctx.values.test_event_code);
    const res = await ctx.fetch(url, {
      method: 'POST',
      headers: { ...hdr(ctx), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 1000);
    let code = -1;
    try {
      code = (JSON.parse(text) as { code: number }).code;
    } catch {
      // not JSON
    }
    return {
      ok: res.ok && code === 0,
      status: res.status,
      body: text,
      permanent: code >= 40000 && code < 41000,
      url,
    };
  },
};
