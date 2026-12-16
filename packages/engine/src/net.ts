import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { RangeSet, ipToBigInt, parseIpRule } from './ip.js';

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

/** True when every address the host resolves to is public (SSRF guard for server-side requests). */
export async function hostAllowed(host: string): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, '');
  const addrs = isIP(h) ? [h] : (await lookup(h, { all: true }).catch(() => [])).map((a) => a.address);
  return addrs.length > 0 && addrs.every((a) => !BLOCKED.has(ipToBigInt(a)));
}
