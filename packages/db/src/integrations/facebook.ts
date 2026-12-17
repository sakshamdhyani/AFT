import { createHash } from 'node:crypto';
import { dayInZone, json, zonedHourToUtc } from './http.js';
import { ProviderError, type CostRow, type ProviderCtx, type ProviderDef } from './types.js';

export const GRAPH = 'https://graph.facebook.com';
const DEFAULT_VERSION = 'v26.0';

export const ver = (ctx: ProviderCtx) => {
  const v = String(ctx.values.api_version || DEFAULT_VERSION).trim();
  if (!/^v\d+\.\d+$/.test(v)) throw new ProviderError(`API version must look like ${DEFAULT_VERSION}`, true);
  return v;
};
export const account = (ctx: ProviderCtx) => {
  const id = String(ctx.values.ad_account_id ?? '')
    .trim()
    .replace(/^act_/, '');
  if (!/^\d+$/.test(id)) throw new ProviderError('Ad account ID must be digits (act_ is optional)', true);
  return `act_${id}`;
};
export const auth = (ctx: ProviderCtx) => ({
  authorization: `Bearer ${String(ctx.values.access_token ?? '')}`,
});

interface Insight {
  campaign_id: string;
  spend: string;
  date_start: string;
  hourly_stats_aggregated_by_advertiser_time_zone?: string;
}

export const facebookCosts: ProviderDef = {
  key: 'facebook_costs',
  label: 'Facebook costs',
  kinds: ['costs'],
  description:
    'Pulls spend per Facebook campaign every few minutes and replaces the cost of the linked AFT campaigns.',
  docs: 'https://developers.facebook.com/docs/marketing-api/insights',
  fields: [
    {
      key: 'ad_account_id',
      label: 'Ad account ID',
      type: 'text',
      required: true,
      placeholder: 'act_1234567890',
    },
    {
      key: 'access_token',
      label: 'Access token',
      type: 'text',
      secret: true,
      required: true,
      hint: 'A system user token with ads_read (ads_management too if ad set rules pause ad sets).',
    },
    { key: 'api_version', label: 'API version', type: 'text', default: DEFAULT_VERSION },
    { key: 'interval_min', label: 'Update costs every (minutes)', type: 'number', default: 20 },
  ],

  async test(ctx) {
    const a = await json<{ name: string; currency: string; timezone_name: string }>(
      await ctx.fetch(`${GRAPH}/${ver(ctx)}/${account(ctx)}?fields=name,currency,timezone_name`, {
        headers: auth(ctx),
      }),
      'Facebook',
    );
    return `${a.name} (${a.currency}, ${a.timezone_name})`;
  },

  /** Insights by campaign and hour; Facebook revises recent numbers, so callers re-read 3 days. */
  async syncCosts(ctx, since, until) {
    const v = ver(ctx);
    const act = account(ctx);
    const info = await json<{ currency: string; timezone_name: string }>(
      await ctx.fetch(`${GRAPH}/${v}/${act}?fields=currency,timezone_name`, { headers: auth(ctx) }),
      'Facebook account',
    );
    const tz = info.timezone_name || 'UTC';
    const params = new URLSearchParams({
      level: 'campaign',
      fields: 'campaign_id,spend,date_start',
      breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone',
      time_increment: '1',
      time_range: JSON.stringify({ since: dayInZone(since, tz), until: dayInZone(until, tz) }),
      limit: '500',
    });
    const rows: CostRow[] = [];
    let url: string | null = `${GRAPH}/${v}/${act}/insights?${params}`;
    for (let page = 0; url && page < 200; page++) {
      const r: { data: Insight[]; paging?: { next?: string } } = await json(
        await ctx.fetch(url, { headers: auth(ctx) }),
        'Facebook insights',
      );
      for (const x of r.data ?? []) {
        const hour = Number((x.hourly_stats_aggregated_by_advertiser_time_zone ?? '00').slice(0, 2));
        const amount = Number(x.spend);
        if (!amount) continue;
        rows.push({
          ad_campaign_id: String(x.campaign_id),
          hour: zonedHourToUtc(x.date_start, hour, tz),
          amount,
          currency: info.currency,
        });
      }
      url = r.paging?.next ?? null;
    }
    return rows;
  },
};

const sha256 = (s: string) => createHash('sha256').update(s.trim().toLowerCase()).digest('hex');

export const facebookCapi: ProviderDef = {
  key: 'facebook_capi',
  label: 'Facebook conversions',
  kinds: ['conversions'],
  description:
    'Sends conversions to a Facebook pixel through the Conversions API, with the fbclid of the click.',
  docs: 'https://developers.facebook.com/docs/marketing-api/conversions-api',
  fields: [
    { key: 'pixel_id', label: 'Pixel ID', type: 'text', required: true },
    { key: 'access_token', label: 'Conversion token', type: 'text', secret: true, required: true },
    { key: 'api_version', label: 'API version', type: 'text', default: DEFAULT_VERSION },
    {
      key: 'event_map',
      label: 'Events',
      type: 'event_map',
      default: { lead: 'Lead', sale: 'Purchase' },
      hint: 'Which conversion statuses are sent, and as which Facebook event.',
    },
    {
      key: 'click_id_param',
      label: 'fbclid parameter',
      type: 'text',
      default: 'fbclid',
      hint: 'Campaign parameter that holds the fbclid (the External ID field is used when it is empty).',
    },
    {
      key: 'test_event_code',
      label: 'Test event code',
      type: 'text',
      hint: 'From Events Manager → Test events. Remove it to send real events.',
    },
  ],

  async test(ctx) {
    const pixel = String(ctx.values.pixel_id ?? '').trim();
    if (!/^\d+$/.test(pixel)) throw new ProviderError('Pixel ID must be digits', true);
    const p = await json<{ name?: string; id: string }>(
      await ctx.fetch(`${GRAPH}/${ver(ctx)}/${pixel}?fields=name`, { headers: auth(ctx) }),
      'Facebook pixel',
    );
    return `Pixel ${p.name ?? p.id}`;
  },

  async sendConversion(ctx, c) {
    const pixel = String(ctx.values.pixel_id ?? '').trim();
    const url = `${GRAPH}/${ver(ctx)}/${pixel}/events`;
    const fbclid = c.params[String(ctx.values.click_id_param || 'fbclid')] || c.external_id || '';
    const user: Record<string, unknown> = { external_id: [sha256(c.subid)] };
    if (c.ip) user.client_ip_address = c.ip;
    if (c.user_agent) user.client_user_agent = c.user_agent;
    if (fbclid) user.fbc = `fb.1.${c.click_at.getTime()}.${fbclid}`;
    if (c.params._fbp) user.fbp = c.params._fbp;
    const body: Record<string, unknown> = {
      data: [
        {
          event_name: c.event,
          event_time: Math.floor(c.created_at.getTime() / 1000),
          event_id: `${c.subid}.${c.type_key}`,
          action_source: 'website',
          ...(c.referrer ? { event_source_url: c.referrer } : {}),
          user_data: user,
          custom_data: { value: Math.round(c.revenue * 100) / 100, currency: c.currency },
        },
      ],
      access_token: String(ctx.values.access_token ?? ''),
    };
    if (ctx.values.test_event_code) body.test_event_code = String(ctx.values.test_event_code);
    const res = await ctx.fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 1000);
    return {
      ok: res.ok,
      status: res.status,
      body: text,
      permanent: res.status === 400 || res.status === 401,
      url,
    };
  },
};
