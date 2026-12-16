import { ProviderError, type ProviderCtx, type ProviderDef } from './types.js';

const CF = 'https://api.cloudflare.com/client/v4';

async function cf<T>(ctx: ProviderCtx, path: string, init: RequestInit = {}): Promise<T> {
  const r = await ctx.fetch(`${CF}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${String(ctx.values.api_token ?? '')}`,
      'content-type': 'application/json',
    },
  });
  const text = await r.text();
  let b: { success: boolean; errors?: { message: string }[]; result: T } | null = null;
  try {
    b = JSON.parse(text);
  } catch {
    // not JSON
  }
  if (!r.ok || !b?.success) {
    const msg = b?.errors?.map((e) => e.message).join('; ') || text.slice(0, 200);
    throw new ProviderError(`Cloudflare: ${msg}`, r.status === 401 || r.status === 403);
  }
  return b.result;
}

/** The zone of `name`: the longest suffix Cloudflare knows. */
async function zoneFor(ctx: ProviderCtx, name: string): Promise<{ id: string; name: string }> {
  const labels = name.toLowerCase().split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const z = await cf<{ id: string; name: string }[]>(
      ctx,
      `/zones?name=${encodeURIComponent(labels.slice(i).join('.'))}`,
    );
    if (z[0]) return z[0];
  }
  throw new ProviderError(`No Cloudflare zone for ${name} in this account`, true);
}

export const cloudflare: ProviderDef = {
  key: 'cloudflare',
  label: 'Cloudflare',
  kinds: ['dns'],
  description: 'Creates the A record of a new domain in Cloudflare and can turn its proxy on or off.',
  docs: 'https://developers.cloudflare.com/api/resources/dns/subresources/records/',
  fields: [
    {
      key: 'api_token',
      label: 'API token',
      type: 'text',
      secret: true,
      required: true,
      hint: 'A token with Zone → DNS → Edit for the zones you use.',
    },
    { key: 'proxied', label: 'Proxy through Cloudflare (orange cloud)', type: 'checkbox', default: false },
  ],

  async test(ctx) {
    const t = await cf<{ status: string }>(ctx, '/user/tokens/verify');
    const zones = await cf<unknown[]>(ctx, '/zones?per_page=50');
    return `Token ${t.status}, ${zones.length} zone${zones.length === 1 ? '' : 's'}`;
  },

  async upsertARecord(ctx, name, ip) {
    const zone = await zoneFor(ctx, name);
    const proxied = ctx.values.proxied === true;
    const found = await cf<{ id: string; content: string }[]>(
      ctx,
      `/zones/${zone.id}/dns_records?type=A&name=${encodeURIComponent(name)}`,
    );
    const body = JSON.stringify({ type: 'A', name, content: ip, ttl: 1, proxied });
    if (found[0]) {
      await cf(ctx, `/zones/${zone.id}/dns_records/${found[0].id}`, { method: 'PUT', body });
      return found[0].content === ip
        ? `A record for ${name} already pointed to ${ip}`
        : `Updated the A record of ${name} to ${ip}`;
    }
    await cf(ctx, `/zones/${zone.id}/dns_records`, { method: 'POST', body });
    return `Created an A record ${name} → ${ip} in Cloudflare${proxied ? ' (proxied)' : ''}`;
  },
};

// ---------------------------------------------------------------------------------------------

const NC = 'https://api.namecheap.com/xml.response';

interface NcHost {
  name: string;
  type: string;
  address: string;
  mx: string;
  ttl: string;
}

const attr = (tag: string, a: string) => {
  const m = new RegExp(`\\b${a}="([^"]*)"`, 'i').exec(tag);
  return m
    ? m[1]!
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
    : '';
};

async function nc(
  ctx: ProviderCtx,
  command: string,
  params: Record<string, string>,
  post = false,
): Promise<string> {
  const q = new URLSearchParams({
    ApiUser: String(ctx.values.api_user ?? ''),
    ApiKey: String(ctx.values.api_key ?? ''),
    UserName: String(ctx.values.api_user ?? ''),
    ClientIp: String(ctx.values.client_ip ?? ''),
    Command: command,
    ...params,
  });
  const r = post
    ? await ctx.fetch(NC, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: q,
      })
    : await ctx.fetch(`${NC}?${q}`);
  const xml = await r.text();
  if (!/Status="OK"/i.test(xml)) {
    const err = /<Error[^>]*>([^<]*)<\/Error>/i.exec(xml)?.[1] ?? `HTTP ${r.status}`;
    throw new ProviderError(`Namecheap: ${err.trim()}`, /api key|ip|user/i.test(err));
  }
  return xml;
}

/** Splits `a.b.example.co.uk` into SLD/TLD with Namecheap's own list of the account's domains. */
async function splitDomain(
  ctx: ProviderCtx,
  name: string,
): Promise<{ sld: string; tld: string; host: string }> {
  const labels = name.toLowerCase().split('.');
  const xml = await nc(ctx, 'namecheap.domains.getList', { PageSize: '100' });
  const owned = new Set([...xml.matchAll(/<Domain\s[^>]*>/gi)].map((m) => attr(m[0], 'Name').toLowerCase()));
  for (let i = 0; i < labels.length - 1; i++) {
    const d = labels.slice(i).join('.');
    if (owned.has(d)) {
      const [sld, ...tld] = d.split('.');
      return { sld: sld!, tld: tld.join('.'), host: labels.slice(0, i).join('.') || '@' };
    }
  }
  throw new ProviderError(`${name} is not a domain in this Namecheap account (first 100 checked)`, true);
}

export const namecheap: ProviderDef = {
  key: 'namecheap',
  label: 'Namecheap',
  kinds: ['dns'],
  description: 'Creates the A record of a new domain at Namecheap (the domain must use Namecheap BasicDNS).',
  docs: 'https://www.namecheap.com/support/api/methods/domains-dns/set-hosts/',
  fields: [
    { key: 'api_user', label: 'API user', type: 'text', required: true },
    { key: 'api_key', label: 'API key', type: 'text', secret: true, required: true },
    {
      key: 'client_ip',
      label: 'Whitelisted IP',
      type: 'text',
      required: true,
      hint: "This server's public IP, added under Profile → Tools → API Access.",
    },
  ],

  async test(ctx) {
    const xml = await nc(ctx, 'namecheap.domains.getList', { PageSize: '100' });
    const n = [...xml.matchAll(/<Domain\s/gi)].length;
    return `${n} domain${n === 1 ? '' : 's'} in the account`;
  },

  /** setHosts replaces every record, so the current ones are read and sent back with the change. */
  async upsertARecord(ctx, name, ip) {
    const { sld, tld, host } = await splitDomain(ctx, name);
    const xml = await nc(ctx, 'namecheap.domains.dns.getHosts', { SLD: sld, TLD: tld });
    if (/IsUsingOurDNS="false"/i.test(xml))
      throw new ProviderError(
        `${sld}.${tld} does not use Namecheap DNS; set the A record where its DNS is hosted`,
        true,
      );
    const hosts: NcHost[] = [...xml.matchAll(/<host\s[^>]*\/?>/gi)].map((m) => ({
      name: attr(m[0], 'Name'),
      type: attr(m[0], 'Type'),
      address: attr(m[0], 'Address'),
      mx: attr(m[0], 'MXPref'),
      ttl: attr(m[0], 'TTL'),
    }));
    const same = (h: NcHost) =>
      h.name.toLowerCase() === host &&
      ['A', 'CNAME', 'URL', 'URL301', 'FRAME'].includes(h.type.toUpperCase());
    const before = hosts.find((h) => same(h) && h.type.toUpperCase() === 'A' && h.address === ip);
    if (before && hosts.filter(same).length === 1) return `A record for ${name} already pointed to ${ip}`;
    const next = [
      ...hosts.filter((h) => !same(h)),
      { name: host, type: 'A', address: ip, mx: '', ttl: '300' },
    ];
    const params: Record<string, string> = { SLD: sld, TLD: tld };
    next.forEach((h, i) => {
      params[`HostName${i + 1}`] = h.name;
      params[`RecordType${i + 1}`] = h.type;
      params[`Address${i + 1}`] = h.address;
      params[`TTL${i + 1}`] = h.ttl || '1800';
      if (h.type.toUpperCase() === 'MX') params[`MXPref${i + 1}`] = h.mx || '10';
    });
    const emailType = attr(/<DomainDNSGetHostsResult\s[^>]*>/i.exec(xml)?.[0] ?? '', 'EmailType');
    if (emailType) params.EmailType = emailType;
    await nc(ctx, 'namecheap.domains.dns.setHosts', params, true);
    return `Set the A record ${name} → ${ip} at Namecheap`;
  },
};
