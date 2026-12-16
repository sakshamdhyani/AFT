import { json, zonedHourToUtc, dayInZone } from './http.js';
import { ProviderError, type CostRow, type ProviderCtx, type ProviderDef } from './types.js';

const ADS = 'https://googleads.googleapis.com';
const DEFAULT_VERSION = 'v26';
const tokens = new Map<string, { token: string; until: number }>();

const digits = (v: unknown, what: string, optional = false) => {
  const s = String(v ?? '')
    .replace(/-/g, '')
    .trim();
  if (!s && optional) return '';
  if (!/^\d{6,12}$/.test(s))
    throw new ProviderError(`${what} must be the 10-digit ID (dashes are fine)`, true);
  return s;
};

/** OAuth access token from the refresh token (cached for 50 minutes). */
async function accessToken(ctx: ProviderCtx): Promise<string> {
  const refresh = String(ctx.values.refresh_token ?? '');
  const hit = tokens.get(refresh);
  if (hit && hit.until > Date.now()) return hit.token;
  const r = await json<{ access_token: string; expires_in: number }>(
    await ctx.fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: String(ctx.values.client_id ?? ''),
        client_secret: String(ctx.values.client_secret ?? ''),
        refresh_token: refresh,
        grant_type: 'refresh_token',
      }),
    }),
    'Google sign-in',
  );
  tokens.set(refresh, {
    token: r.access_token,
    until: Date.now() + Math.min(r.expires_in - 300, 3000) * 1000,
  });
  return r.access_token;
}

async function gaql<T>(ctx: ProviderCtx, query: string): Promise<T[]> {
  const v = String(ctx.values.api_version || DEFAULT_VERSION).trim();
  if (!/^v\d+$/.test(v)) throw new ProviderError(`API version must look like ${DEFAULT_VERSION}`, true);
  const cid = digits(ctx.values.customer_id, 'Customer ID');
  const login = digits(ctx.values.login_customer_id, 'Manager account ID', true);
  const headers: Record<string, string> = {
    authorization: `Bearer ${await accessToken(ctx)}`,
    'developer-token': String(ctx.values.developer_token ?? ''),
    'content-type': 'application/json',
  };
  if (login) headers['login-customer-id'] = login;
  const batches = await json<{ results?: T[] }[]>(
    await ctx.fetch(`${ADS}/${v}/customers/${cid}/googleAds:searchStream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query }),
    }),
    'Google Ads',
  );
  return (batches ?? []).flatMap((b) => b.results ?? []);
}

export const googleAds: ProviderDef = {
  key: 'google_ads',
  label: 'Google Ads',
  kinds: ['costs', 'conversions'],
  description:
    'Imports spend per Google Ads campaign and sends conversions with the gclid back to Google (Data Manager API).',
  docs: 'https://developers.google.com/data-manager/api/devguides/events/google-ads/offline/send-events',
  fields: [
    { key: 'customer_id', label: 'Customer ID', type: 'text', required: true, placeholder: '123-456-7890' },
    {
      key: 'login_customer_id',
      label: 'Manager account ID',
      type: 'text',
      hint: 'Only when access goes through a manager account.',
    },
    { key: 'client_id', label: 'OAuth client ID', type: 'text', required: true },
    { key: 'client_secret', label: 'OAuth client secret', type: 'text', secret: true, required: true },
    {
      key: 'refresh_token',
      label: 'Refresh token',
      type: 'text',
      secret: true,
      required: true,
      hint: 'Granted the adwords and datamanager scopes.',
    },
    {
      key: 'developer_token',
      label: 'Developer token',
      type: 'text',
      secret: true,
      hint: 'Needed for cost import.',
      for: 'costs',
    },
    {
      key: 'api_version',
      label: 'Google Ads API version',
      type: 'text',
      default: DEFAULT_VERSION,
      for: 'costs',
    },
    { key: 'import_costs', label: 'Import costs', type: 'checkbox', default: true, for: 'costs' },
    { key: 'interval_min', label: 'Update costs every (minutes)', type: 'number', default: 30, for: 'costs' },
    {
      key: 'event_map',
      label: 'Conversions',
      type: 'event_map',
      default: {},
      hint: 'Conversion status → conversion action ID (type "Import from clicks"). Leave empty to send nothing.',
      for: 'conversions',
    },
    { key: 'click_id_param', label: 'gclid parameter', type: 'text', default: 'gclid', for: 'conversions' },
  ],

  async test(ctx) {
    await accessToken(ctx);
    if (!ctx.values.developer_token) return 'Signed in to Google (add a developer token to import costs)';
    const r = await gaql<{ customer: { descriptiveName?: string; currencyCode: string; timeZone: string } }>(
      ctx,
      'SELECT customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer',
    );
    const c = r[0]?.customer;
    return c ? `${c.descriptiveName ?? 'Account'} (${c.currencyCode}, ${c.timeZone})` : 'Signed in';
  },

  async syncCosts(ctx, since, until) {
    if (ctx.values.import_costs === false || !ctx.values.developer_token) return null;
    const info = (
      await gaql<{ customer: { currencyCode: string; timeZone: string } }>(
        ctx,
        'SELECT customer.currency_code, customer.time_zone FROM customer',
      )
    )[0]?.customer;
    const tz = info?.timeZone || 'UTC';
    const rows = await gaql<{
      campaign: { id: string };
      segments: { date: string; hour: number };
      metrics: { costMicros?: string };
    }>(
      ctx,
      `SELECT campaign.id, segments.date, segments.hour, metrics.cost_micros FROM campaign
       WHERE segments.date BETWEEN '${dayInZone(since, tz)}' AND '${dayInZone(until, tz)}' AND metrics.cost_micros > 0`,
    );
    return rows.map((r): CostRow => ({
      ad_campaign_id: String(r.campaign.id),
      hour: zonedHourToUtc(r.segments.date, Number(r.segments.hour ?? 0), tz),
      amount: Number(r.metrics.costMicros ?? 0) / 1e6,
      currency: info?.currencyCode ?? 'USD',
    }));
  },

  async sendConversion(ctx, c) {
    const url = 'https://datamanager.googleapis.com/v1/events:ingest';
    const gclid = c.params[String(ctx.values.click_id_param || 'gclid')] || '';
    if (!gclid) return { ok: false, status: null, body: 'The click has no gclid', permanent: true, url };
    if (!/^\d+$/.test(c.event))
      return {
        ok: false,
        status: null,
        body: `Conversion action "${c.event}" is not an ID`,
        permanent: true,
        url,
      };
    const cid = digits(ctx.values.customer_id, 'Customer ID');
    const login = digits(ctx.values.login_customer_id, 'Manager account ID', true);
    const body = {
      destinations: [
        {
          operatingAccount: { accountType: 'GOOGLE_ADS', accountId: cid },
          ...(login ? { loginAccount: { accountType: 'GOOGLE_ADS', accountId: login } } : {}),
          productDestinationId: c.event,
        },
      ],
      events: [
        {
          adIdentifiers: { gclid },
          conversionValue: Math.round(c.revenue * 100) / 100,
          currency: c.currency,
          eventTimestamp: c.created_at.toISOString(),
          transactionId: `${c.subid}.${c.type_key}`,
          eventSource: 'WEB',
        },
      ],
    };
    const res = await ctx.fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken(ctx)}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = (await res.text()).slice(0, 1000);
    return {
      ok: res.ok,
      status: res.status,
      body: text,
      permanent: res.status === 400 || res.status === 403,
      url,
    };
  },
};
