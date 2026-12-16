import { isIP } from 'node:net';

/** IPv4 and IPv6 as one bigint space: v4 is mapped to ::ffff:a.b.c.d. */
export function ipToBigInt(ip: string): bigint | null {
  const v = isIP(ip);
  if (v === 4) {
    const p = ip.split('.').map(Number);
    return 0xffff00000000n + BigInt(((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]!);
  }
  if (v === 6) {
    let s = ip.toLowerCase();
    const pct = s.indexOf('%');
    if (pct >= 0) s = s.slice(0, pct);
    // Embedded IPv4 tail.
    const m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
    if (m) {
      const v4 = ipToBigInt(m[1]!);
      if (v4 === null) return null;
      const n = v4 - 0xffff00000000n;
      s = s.slice(0, -m[1]!.length) + `${(n >> 16n).toString(16)}:${(n & 0xffffn).toString(16)}`;
    }
    const [l, r] = s.split('::');
    const left = l ? l.split(':') : [];
    const right = r !== undefined && r ? r.split(':') : [];
    const fill = s.includes('::') ? 8 - left.length - right.length : 0;
    const groups = [...left, ...Array(fill).fill('0'), ...right];
    if (groups.length !== 8) return null;
    let out = 0n;
    for (const g of groups) out = (out << 16n) | BigInt(parseInt(g || '0', 16));
    return out;
  }
  return null;
}

export type Range = [bigint, bigint];

/**
 * Parses one IP rule: `1.2.3.4`, `1.2.3.*`, `1.2.3.4-1.2.3.99`, `10.0.0.0/8`, `2001:db8::/32`.
 * Returns null for anything else (regex rules are handled by the caller).
 */
export function parseIpRule(rule: string): Range | null {
  const r = rule.trim();
  if (!r) return null;
  if (r.includes('-')) {
    const [a, b] = r.split('-').map((x) => ipToBigInt(x.trim()));
    if (a == null || b == null) return null;
    return a <= b ? [a, b] : [b, a];
  }
  if (r.includes('/')) {
    const [addr, bitsS] = r.split('/');
    const base = ipToBigInt(addr!);
    const bits = Number(bitsS);
    if (base === null || !Number.isInteger(bits)) return null;
    const v4 = isIP(addr!) === 4;
    const total = v4 ? 32 : 128;
    if (bits < 0 || bits > total) return null;
    const host = (1n << BigInt(total - bits)) - 1n;
    const start = base & ~host;
    return [start, start | host];
  }
  if (r.includes('*')) {
    const parts = r.split('.');
    if (parts.length !== 4) return null;
    const lo = parts.map((p) => (p === '*' ? '0' : p)).join('.');
    const hi = parts.map((p) => (p === '*' ? '255' : p)).join('.');
    const a = ipToBigInt(lo);
    const b = ipToBigInt(hi);
    return a !== null && b !== null ? [a, b] : null;
  }
  const one = ipToBigInt(r);
  return one === null ? null : [one, one];
}

/** Sorted, merged ranges searched with binary search. */
export class RangeSet {
  private starts: bigint[] = [];
  private ends: bigint[] = [];

  constructor(ranges: Range[]) {
    const sorted = [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [s, e] of sorted) {
      const last = this.ends.length - 1;
      if (last >= 0 && s <= this.ends[last]! + 1n) {
        if (e > this.ends[last]!) this.ends[last] = e;
      } else {
        this.starts.push(s);
        this.ends.push(e);
      }
    }
  }

  get size(): number {
    return this.starts.length;
  }

  has(ip: bigint | null): boolean {
    if (ip === null) return false;
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ip < this.starts[mid]!) hi = mid - 1;
      else if (ip > this.ends[mid]!) lo = mid + 1;
      else return true;
    }
    return false;
  }
}
