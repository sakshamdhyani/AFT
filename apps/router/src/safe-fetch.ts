import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { RangeSet, ipToBigInt, parseIpRule } from '@aft/engine';

/** Loopback, private, link-local, CGNAT, multicast and reserved ranges (SSRF guard). */
const BLOCKED = new RangeSet(
  [
    '0.0.0.0/8',
    '10.0.0.0/8',
    '100.64.0.0/10',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.0.0.0/24',
    '192.168.0.0/16',
    '198.18.0.0/15',
    '224.0.0.0/3',
    '::/128',
    '::1/128',
    'fc00::/7',
    'fe80::/10',
    'ff00::/8',
  ].map((r) => parseIpRule(r)!),
);

export async function hostAllowed(host: string): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, '');
  const addrs = isIP(h) ? [h] : (await lookup(h, { all: true }).catch(() => [])).map((a) => a.address);
  return addrs.length > 0 && addrs.every((a) => !BLOCKED.has(ipToBigInt(a)));
}

export interface FetchedPage {
  status: number;
  url: string;
  body: string;
  contentType: string;
}

let active = 0;
const MAX_ACTIVE = 32;

/**
 * Server-side GET for curl / remote / preload (docs/build/04 §7.3): 10 s timeout, 5 MB cap,
 * up to 3 redirects, public addresses only, 32 at a time per process.
 */
export async function safeFetch(url: string, ua: string): Promise<FetchedPage | null> {
  if (active >= MAX_ACTIVE) return null;
  active++;
  try {
    let current = url;
    for (let hop = 0; hop <= 3; hop++) {
      const u = new URL(current);
      if (!/^https?:$/.test(u.protocol) || !(await hostAllowed(u.hostname))) return null;
      const res = await fetch(u, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: { 'user-agent': ua || 'Mozilla/5.0', accept: '*/*' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location')!, u).toString();
        continue;
      }
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 5 * 1024 * 1024) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
      }
      return {
        status: res.status,
        url: current,
        body: Buffer.concat(chunks).toString('utf8'),
        contentType: res.headers.get('content-type') ?? 'text/html',
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    active--;
  }
}

/** Adds `<base href>` so relative links on a proxied page keep working. */
export function injectBase(html: string, url: string): string {
  const tag = `<base href="${url.replace(/"/g, '&quot;')}">`;
  if (/<base\s/i.test(html)) return html;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`);
  return tag + html;
}
