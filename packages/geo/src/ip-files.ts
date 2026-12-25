/* The search code of ip-lookup-api, kept as it was: one reader per database format. Each opens a file
 * once and searches it in place through the file's own index, so nothing is loaded into memory whole.
 * Changed for AFT only in types and in being able to close a file (a newer one replaces it). */
import fs from 'node:fs';
import net from 'node:net';

export interface ParsedIp {
  version: 4 | 6;
  value: bigint;
  text: string;
}
/** What a file says about an IP; the fields depend on the file. */
export interface Match {
  found: boolean;
  reason?: string;
  range?: [string, string];
  country?: string | null;
  region?: string | null;
  regionCode?: string | null;
  city?: string | null;
  isp?: string | null;
  carrier?: string | null;
  [extra: string]: unknown;
}
export interface IpFile {
  lookup(ip: ParsedIp): Match;
  close(): void;
}
type Describe<T> = (v: T) => Partial<Match>;

/** Parse an IP. Returns { version, value: BigInt, text } or null if it is not valid. */
export function parseIp(input: unknown): ParsedIp | null {
  const text = String(input ?? '').trim();
  if (net.isIPv4(text))
    return { version: 4, value: BigInt(text.split('.').reduce((n, p) => n * 256 + Number(p), 0)), text };
  if (!net.isIPv6(text) || text.includes('%')) return null;
  const canonical = new URL(`http://[${text}]`).hostname.slice(1, -1);
  const [left, right] = canonical.split('::') as [string, string?];
  const l = left ? left.split(':') : [];
  const r = right ? right.split(':') : [];
  const groups = [...l, ...Array(8 - l.length - r.length).fill('0'), ...r];
  const value = BigInt('0x' + groups.map((g) => g.padStart(4, '0')).join(''));
  // IPv4 written as IPv6 (::ffff:8.8.8.8 or ::ffff:808:808) is looked up as IPv4.
  if (value >> 32n === 0xffffn)
    return { version: 4, value: value & 0xffffffffn, text: formatIp(value & 0xffffffffn, 4) };
  return { version: 6, value, text: canonical };
}

export function formatIp(value: bigint, version: 4 | 6): string {
  if (version === 4) return [24n, 16n, 8n, 0n].map((s) => (value >> s) & 255n).join('.');
  const hex = value.toString(16).padStart(32, '0');
  return new URL(`http://[${hex.match(/.{4}/g)!.join(':')}]`).hostname.slice(1, -1);
}

const clean = (s: string) => (s === '' || s === '-' ? null : s);
const IPV4_ONLY: Match = { found: false, reason: 'This file has IPv4 addresses only' };
const NOT_FOUND: Match = { found: false };

type Open = ReturnType<typeof openFile>;
function openFile(path: string) {
  if (!fs.existsSync(path)) throw new Error(`Database file missing: ${path}`);
  const fd = fs.openSync(path, 'r');
  const { size } = fs.fstatSync(fd);
  const read = (pos: number, len: number): Buffer => {
    const buf = Buffer.alloc(len);
    const got = fs.readSync(fd, buf, 0, len, pos);
    return got === len ? buf : buf.subarray(0, got);
  };
  return {
    size,
    read,
    close: () => fs.closeSync(fd),
    u32: (pos: number) => read(pos, 4).readUInt32LE(0),
    /** String stored as one length byte followed by the text. */
    pstr(pos: number) {
      const b = read(pos, 256);
      return b.toString('utf8', 1, 1 + b[0]!);
    },
  };
}

/** Index of the last item in [0, count) whose start is <= value, or -1. */
function lastAtOrBelow<T extends number | bigint>(
  count: number,
  startOf: (i: number) => T,
  value: T,
): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (startOf(mid) <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

const be = (buf: Buffer, pos: number, len: number) => BigInt('0x' + buf.toString('hex', pos, pos + len));
const le16 = (buf: Buffer, pos: number) => be(Buffer.from(buf.subarray(pos, pos + 16)).reverse(), 0, 16);

/** DBCA format (botsV2.dat, carriers.dat): a label for each IPv4 range. */
/** Opens a file and reads its header; a header that does not fit closes the file again. */
function withFile(path: string, setup: (f: Open) => IpFile['lookup']): IpFile {
  const f = openFile(path);
  try {
    return { lookup: setup(f), close: f.close };
  } catch (err) {
    f.close();
    throw err;
  }
}

export function openDbca(path: string, describe: Describe<string>): IpFile {
  return withFile(path, (f) => {
    if (f.read(0, 4).toString('latin1') !== 'DBCA') throw new Error(`${path}: not a DBCA file`);
    const [min, max, step] = [12, 8, 4].map((o) => f.u32(f.size - o)) as [number, number, number];
    const buckets = Math.floor((max - min) / step);
    const index = f.size - 12 - 4 * buckets;
    return (ip) => {
      if (ip.version !== 4) return IPV4_ONLY;
      const n = Number(ip.value);
      if (n < min) return NOT_FOUND;
      const bucket = Math.min(Math.floor((n - min) / step), buckets - 1);
      const pos = f.u32(index + 4 * bucket);
      const count = f.u32(pos);
      const rows = f.read(pos + 4, 12 * count);
      const i = lastAtOrBelow(count, (k) => rows.readUInt32LE(12 * k), n);
      if (i < 0 || n > rows.readUInt32LE(12 * i + 4)) return NOT_FOUND;
      const label = rows.readUInt32LE(12 * i + 8);
      return {
        found: true,
        range: [
          formatIp(BigInt(rows.readUInt32LE(12 * i)), 4),
          formatIp(BigInt(rows.readUInt32LE(12 * i + 4)), 4),
        ],
        ...describe(f.read(label + 4, f.u32(label)).toString('utf8')),
      };
    };
  });
}

/** GDBC format (GEO-DB.dat, user_bot1.gdbc): country, region, city and ISP for each range. */
export interface GeoRecord {
  country: string | null;
  region: string | null;
  city: string | null;
  isp: string | null;
}

export function openGdbc(path: string, describe: Describe<GeoRecord>): IpFile {
  return withFile(path, (f) => {
    const h = f.read(0, 112);
    if (h.toString('latin1', 0, 4) !== 'GDBC') throw new Error(`${path}: not a GDBC file`);
    const u = (o: number) => h.readUInt32LE(o);
    const [records, regions, cities, isps] = [20, 24, 28, 32].map(u) as [number, number, number, number];
    const sections = {
      4: {
        rows: u(12),
        data: u(36),
        index: u(104),
        end: u(108),
        min: BigInt(u(40)),
        step: BigInt(u(48)),
        size: 12,
        width: 4,
        num: (b: Buffer, p: number) => BigInt(b.readUInt32LE(p)),
      },
      6: {
        rows: u(16),
        data: u(52),
        index: u(108),
        end: f.size,
        min: be(h, 56, 16),
        step: be(h, 88, 16),
        size: 36,
        width: 16,
        num: (b: Buffer, p: number) => be(b, p, 16),
      },
    };
    return (ip) => {
      const s = sections[ip.version];
      if (!s.rows || ip.value < s.min) return NOT_FOUND;
      const buckets = (s.end - s.index) / 4;
      const wanted = (ip.value - s.min) / s.step;
      const bucket = wanted < BigInt(buckets) ? Number(wanted) : buckets - 1;
      const pos = s.data + f.u32(s.index + 4 * bucket);
      const count = f.u32(pos) / s.size;
      const i = lastAtOrBelow(count, (k) => s.num(f.read(pos + 4 + s.size * k, s.width), 0), ip.value);
      if (i < 0) return NOT_FOUND;
      const row = f.read(pos + 4 + s.size * i, s.size);
      const end = s.num(row, s.width);
      if (ip.value > end) return NOT_FOUND;
      const rec = f.read(records + row.readUInt32LE(2 * s.width), 14);
      return {
        found: true,
        range: [formatIp(s.num(row, 0), ip.version), formatIp(end, ip.version)],
        ...describe({
          country: clean(rec.toString('latin1', 0, 2).replace(/\0/g, '')),
          region: clean(f.pstr(regions + rec.readUInt32LE(2))),
          city: clean(f.pstr(cities + rec.readUInt32LE(6))),
          isp: clean(f.pstr(isps + rec.readUInt32LE(10))),
        }),
      };
    };
  });
}

/** IP2Location BIN, type DB3: country, region, city. */
export function openIp2Location(path: string): IpFile {
  return withFile(path, (f) => {
    const h = f.read(0, 21);
    if (h[0] !== 3) throw new Error(`${path}: expected an IP2Location DB3 file`);
    const columns = h[1]!;
    const sections = {
      4: {
        rows: h.readUInt32LE(5),
        base: h.readUInt32LE(9) - 1,
        width: 4,
        num: (b: Buffer) => BigInt(b.readUInt32LE(0)),
      },
      6: {
        rows: h.readUInt32LE(13),
        base: h.readUInt32LE(17) - 1,
        width: 16,
        num: (b: Buffer) => le16(b, 0),
      },
    };
    return (ip) => {
      const s = sections[ip.version];
      const size = s.width + 4 * (columns - 1);
      const start = (k: number) => s.num(f.read(s.base + size * k, s.width));
      const i = lastAtOrBelow(s.rows, start, ip.value);
      if (i < 0) return NOT_FOUND;
      const row = f.read(s.base + size * i + s.width, 12);
      const country = clean(f.pstr(row.readUInt32LE(0)));
      if (!country) return NOT_FOUND;
      const end = i + 1 < s.rows ? start(i + 1) - 1n : (1n << BigInt(8 * s.width)) - 1n;
      return {
        found: true,
        range: [formatIp(start(i), ip.version), formatIp(end, ip.version)],
        country,
        countryName: clean(f.pstr(row.readUInt32LE(0) + 3)),
        region: clean(f.pstr(row.readUInt32LE(4))),
        city: clean(f.pstr(row.readUInt32LE(8))),
      };
    };
  });
}

/** Sypex Geo City: country, region, city, coordinates (IPv4 only). */
type Field = [type: string, name: string];

export function openSypex(path: string): IpFile {
  return withFile(path, (f) => {
    const h = f.read(0, 40);
    if (h.toString('latin1', 0, 3) !== 'SxG') throw new Error(`${path}: not a Sypex Geo file`);
    const octets = h[10]!;
    const items = h.readUInt32BE(15);
    const idSize = h[19]!;
    const regionSize = h.readUInt32BE(24);
    const countrySize = h.readUInt32BE(34);
    const packSize = h.readUInt16BE(38);
    const packs = f
      .read(40, packSize)
      .toString('utf8')
      .split('\0')
      .map((p) => p.split('/').map((x) => x.split(':') as Field)) as [Field[], Field[], Field[]];
    const octetIndex = f.read(40 + packSize, 4 * octets);
    const db = 40 + packSize + 4 * octets + 4 * h.readUInt16BE(11);
    const size = 3 + idSize;
    const regions = db + items * size;
    const cities = regions + regionSize;

    const text = (v: unknown) => clean(typeof v === 'string' ? v : '');

    function record(pos: number, pack: Field[]) {
      const buf = f.read(pos, 1024);
      const out: Record<string, number | string> = {};
      let q = 0;
      for (const [type, name] of pack) {
        const width = { T: 1, S: 2, M: 3, I: 4 }[type[0]!];
        if (width) {
          out[name] = buf.readUIntLE(q, width);
          q += width;
        } else if (type[0] === 'n') {
          out[name] = buf.readInt16LE(q) / 10 ** Number(type.slice(1));
          q += 2;
        } else if (type[0] === 'N') {
          out[name] = buf.readInt32LE(q) / 10 ** Number(type.slice(1));
          q += 4;
        } else if (type[0] === 'c') {
          const n = Number(type.slice(1));
          out[name] = buf.toString('utf8', q, q + n);
          q += n;
        } else if (type[0] === 'b') {
          const e = buf.indexOf(0, q);
          out[name] = buf.toString('utf8', q, e);
          q = e + 1;
        } else throw new Error(`${path}: unknown field type ${type}`);
      }
      return { out, length: q };
    }

    const countries = new Map<unknown, Record<string, number | string>>();
    for (let q = 1; q < countrySize;) {
      // the first byte is filler
      const { out, length } = record(cities + q, packs[0]);
      countries.set(out.id, out);
      q += length;
    }

    return (ip) => {
      if (ip.version !== 4) return IPV4_ONLY;
      const n = Number(ip.value);
      const octet = Math.floor(n / 2 ** 24);
      if (octet === 0 || octet === 10 || octet === 127 || octet >= octets) return NOT_FOUND;
      const from = octetIndex.readUInt32BE(4 * (octet - 1));
      const to = octetIndex.readUInt32BE(4 * octet);
      const low = n % 2 ** 24;
      const i =
        from + lastAtOrBelow(to - from, (k) => f.read(db + size * (from + k), 3).readUIntBE(0, 3), low);
      if (i < 0) return NOT_FOUND;
      const id = f.read(db + size * i + 3, idSize).readUIntBE(0, idSize);
      if (id === 0) return NOT_FOUND;
      if (id < countrySize) {
        const c = record(cities + id, packs[0]).out;
        return {
          found: true,
          country: text(c.iso),
          countryName: text(c.name_en),
          region: null,
          city: null,
          latitude: c.lat,
          longitude: c.lon,
        };
      }
      const city = record(cities + id, packs[2]).out;
      const region = city.region_seek ? record(regions + Number(city.region_seek), packs[1]).out : null;
      const country = region?.country_seek
        ? record(cities + Number(region.country_seek), packs[0]).out
        : countries.get(city.country_id);
      return {
        found: true,
        country: text(country?.iso),
        countryName: text(country?.name_en),
        region: text(region?.name_en),
        city: text(city.name_en),
        latitude: city.lat,
        longitude: city.lon,
      };
    };
  });
}

// MaxMind's fixed country order for the old .dat format.
const GEOIP_COUNTRIES =
  '-- AP EU AD AE AF AG AI AL AM CW AO AQ AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR SX GA GB GD GE GF GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IN IO IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR ST SV SY SZ TC TD TF TG TH TJ TK TM TN TO TL TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT RS ZA ZM ME ZW A1 A2 O1 AX GG IM JE BL MF BQ SS O1'.split(
    ' ',
  );

/** Old MaxMind GeoLite City .dat: country, region code, city, postcode, coordinates (IPv4 only). */
export function openGeoLiteCity(path: string): IpFile {
  return withFile(path, (f) => {
    const tail = f.read(f.size - 200, 200);
    const mark = tail.lastIndexOf(Buffer.from([255, 255, 255]));
    if (mark < 0 || tail[mark + 3] !== 2) throw new Error(`${path}: expected a GeoLite City file`);
    const segments = tail.readUIntLE(mark + 4, 3);
    return (ip) => {
      if (ip.version !== 4) return IPV4_ONLY;
      let node = 0;
      for (let bit = 31n; bit >= 0n && node < segments; bit--) {
        node = f.read(6 * node + ((ip.value >> bit) & 1n ? 3 : 0), 3).readUIntLE(0, 3);
      }
      if (node <= segments) return NOT_FOUND;
      const buf = f.read(node + 5 * segments, 512);
      let q = 1;
      const text = () => {
        const e = buf.indexOf(0, q);
        const s = buf.toString('latin1', q, e);
        q = e + 1;
        return clean(s);
      };
      const [regionCode, city, postalCode] = [text(), text(), text()];
      const coord = (p: number) => Number((buf.readUIntLE(p, 3) / 10000 - 180).toFixed(4));
      return {
        found: true,
        country: GEOIP_COUNTRIES[buf[0]!] ?? null,
        regionCode,
        city,
        postalCode,
        latitude: coord(q),
        longitude: coord(q + 3),
      };
    };
  });
}
