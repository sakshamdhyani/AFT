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

const V4_BASE = 0xffff00000000n;
const V4_END = 0xffffffffffffn;

/** Inverse of ipToBigInt: v4-mapped values print as dotted IPv4, the rest as compressed IPv6. */
export function bigIntToIp(n: bigint): string {
  if (n >= V4_BASE && n <= V4_END) {
    const v = Number(n - V4_BASE);
    return [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
  }
  const groups: string[] = [];
  for (let i = 7; i >= 0; i--) groups.push(((n >> BigInt(i * 16)) & 0xffffn).toString(16));
  // Compress the longest run of zero groups.
  let best = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== '0') {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === '0') j++;
    if (j - i > bestLen && j - i > 1) {
      best = i;
      bestLen = j - i;
    }
    i = j;
  }
  if (best < 0) return groups.join(':');
  return `${groups.slice(0, best).join(':')}::${groups.slice(best + bestLen).join(':')}`;
}

/** Sorts and joins overlapping or touching ranges. */
export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const out: Range[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + 1n) {
      if (e > last[1]) last[1] = e;
    } else out.push([s, e]);
  }
  return out;
}

/** Removes every address in `remove` from `ranges`. */
export function subtractRanges(ranges: Range[], remove: Range[]): Range[] {
  let cur = mergeRanges(ranges);
  for (const [rs, re] of mergeRanges(remove)) {
    const next: Range[] = [];
    for (const [s, e] of cur) {
      if (re < s || rs > e) {
        next.push([s, e]);
        continue;
      }
      if (s < rs) next.push([s, rs - 1n]);
      if (e > re) next.push([re + 1n, e]);
    }
    cur = next;
  }
  return cur;
}

/** The fewest CIDR blocks covering exactly [start, end]. A range never mixes IPv4 and IPv6 here. */
export function rangeToCidrs([start, end]: Range): string[] {
  const v4 = start >= V4_BASE && end <= V4_END;
  const total = v4 ? 32 : 128;
  const out: string[] = [];
  let s = start;
  while (s <= end) {
    let size = 0; // host bits
    while (size < total) {
      const block = 1n << BigInt(size + 1);
      const aligned = ((v4 ? s - V4_BASE : s) & (block - 1n)) === 0n;
      if (!aligned || s + block - 1n > end) break;
      size++;
    }
    out.push(`${bigIntToIp(s)}/${total - size}`);
    s += 1n << BigInt(size);
  }
  return out;
}
