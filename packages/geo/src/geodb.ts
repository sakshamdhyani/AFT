import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { Reader } from 'mmdb-lib';
import { IP2Location } from 'ip2location-nodejs';
import { IP2Proxy } from 'ip2proxy-nodejs';
import {
  openDbca,
  openGdbc,
  openGeoLiteCity,
  openIp2Location,
  openSypex,
  parseIp,
  type IpFile,
  type Match,
} from './ip-files.js';
import { Lru } from './lru.js';
import {
  DEFAULT_FIELD_SOURCES,
  GEO_DB_BY_CODE,
  GEO_DBS,
  GEO_FIELDS,
  type FieldSources,
  type GeoDbDef,
  type GeoDbField,
  type GeoField,
  type GeoReaderKind,
} from './registry.js';

/** Details whose database is saved with each click. */
export type GeoSources = Partial<Record<'country' | 'isp' | 'asn' | 'operator' | 'bot', string>>;

export interface GeoInfo {
  country: string;
  region: string;
  city: string;
  isp: string;
  asn: number | null;
  operator: string;
  connectionType: string;
  /** null when no proxy database answered. */
  proxy: boolean | null;
  /** Code of the database that gave each detail; region and city normally follow the country. */
  from: GeoSources;
  /** The IP is in one of the installed bot files. */
  bot: boolean;
}

const EMPTY: GeoInfo = {
  country: '',
  region: '',
  city: '',
  isp: '',
  asn: null,
  operator: '',
  connectionType: '',
  proxy: null,
  from: {},
  bot: false,
};

/** One field set as a reader answers it (fields it does not have are left out). */
export type GeoAnswer = Partial<Record<GeoDbField, string | number | boolean | null>>;

export interface GeoReader {
  readonly kind: GeoReaderKind;
  lookup(ip: string): GeoAnswer;
  close(): void;
}

/** IP2Location answers messages instead of empty strings for fields a file lacks. */
function clean(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s === '-' || /^(NOT SUPPORTED|INVALID|MISSING|IPV6|This parameter|This method)/i.test(s))
    return '';
  return s;
}

/** IP2Location usage type → connection type (docs/build/07 §5.1, DB23). */
function connectionFromUsage(usage: string): string {
  const parts = usage.split('/');
  if (parts.includes('MOB')) return 'cellular';
  if (parts.includes('ISP')) return 'broadband';
  if (parts.includes('DCH') || parts.includes('CDN') || parts.includes('SES')) return 'hosting';
  if (parts.some((p) => ['COM', 'ORG', 'EDU', 'GOV', 'MIL', 'LIB'].includes(p))) return 'corporate';
  return '';
}

interface MmdbRecord {
  country?: { iso_code?: string };
  registered_country?: { iso_code?: string };
  subdivisions?: { names?: { en?: string } }[];
  city?: { names?: { en?: string } };
  autonomous_system_number?: number;
  autonomous_system_organization?: string;
  isp?: string;
  organization?: string;
  mobile_country_code?: string;
  connection_type?: string;
  traits?: { isp?: string; autonomous_system_number?: number; connection_type?: string };
}

/** Any MaxMind-format file: DB-IP Lite, GeoIP2/GeoLite2 City, ASN, ISP or Connection-Type. */
class MmdbReader implements GeoReader {
  readonly kind = 'mmdb' as const;
  private reader: Reader<never>;
  constructor(file: string) {
    this.reader = new Reader<never>(readFileSync(file));
  }
  lookup(ip: string): GeoAnswer {
    const r = this.reader.get(ip) as MmdbRecord | null;
    if (!r) return {};
    const out: GeoAnswer = {};
    const country = r.country?.iso_code ?? r.registered_country?.iso_code;
    if (country) out.country = country;
    const region = r.subdivisions?.[0]?.names?.en;
    if (region) out.region = region;
    const city = r.city?.names?.en;
    if (city) out.city = city;
    const asn = r.autonomous_system_number ?? r.traits?.autonomous_system_number;
    if (asn) out.asn = asn;
    const isp = r.isp ?? r.traits?.isp ?? r.autonomous_system_organization ?? r.organization;
    if (isp) out.isp = isp;
    const ct = r.connection_type ?? r.traits?.connection_type;
    if (ct) out.connection_type = ct.toLowerCase();
    return out;
  }
  close(): void {
    // In-memory buffer: nothing to release.
  }
}

class Ip2LocationReader implements GeoReader {
  readonly kind = 'ip2location' as const;
  private db = new IP2Location();
  constructor(file: string) {
    this.db.open(file);
    if (!this.db.getDatabaseVersion()) throw new Error('Not an IP2Location BIN file');
  }
  lookup(ip: string): GeoAnswer {
    const r = this.db.getAll(ip) as unknown as Record<string, unknown>;
    const out: GeoAnswer = {};
    const country = clean(r.countryShort);
    if (country) out.country = country;
    const region = clean(r.region);
    if (region) out.region = region;
    const city = clean(r.city);
    if (city) out.city = city;
    const isp = clean(r.isp) || clean(r.as);
    if (isp) out.isp = isp;
    const asn = Number(clean(r.asn));
    if (asn) out.asn = asn;
    const op = clean(r.mobileBrand);
    if (op) out.operator = op;
    const ct = connectionFromUsage(clean(r.usageType));
    if (ct) out.connection_type = ct;
    return out;
  }
  close(): void {
    this.db.close();
  }
}

class Ip2ProxyReader implements GeoReader {
  readonly kind = 'ip2proxy' as const;
  private db = new IP2Proxy();
  constructor(file: string) {
    if (this.db.open(file) !== 0 || !this.db.getDatabaseVersion())
      throw new Error('Not an IP2Proxy BIN file');
  }
  lookup(ip: string): GeoAnswer {
    const r = this.db.getAll(ip);
    // isProxy: 0 no, 1 proxy, 2 data-centre range, -1 error.
    if (r.isProxy < 0) return {};
    return { proxy: r.isProxy > 0 };
  }
  close(): void {
    this.db.close();
  }
}

/** Codes that are not a country: anonymous proxy, satellite, Europe, Asia/Pacific, unknown. */
const NOT_A_COUNTRY = new Set(['AP', 'EU', 'XX', 'ZZ']);

/** Files searched by ip-files.ts, answered in AFT's field names. */
class IpFileReader implements GeoReader {
  constructor(
    readonly kind: GeoReaderKind,
    private readonly file: IpFile,
    private readonly toAnswer: (m: Match) => GeoAnswer,
  ) {}
  lookup(ip: string): GeoAnswer {
    const parsed = parseIp(ip);
    const m = parsed && this.file.lookup(parsed);
    return m?.found ? this.toAnswer(m) : {};
  }
  close(): void {
    this.file.close();
  }
}

function placeAnswer(m: Match): GeoAnswer {
  const out: GeoAnswer = {};
  const country = m.country?.toUpperCase() ?? '';
  if (/^[A-Z]{2}$/.test(country) && !NOT_A_COUNTRY.has(country)) out.country = country;
  if (m.region) out.region = m.region;
  if (m.city) out.city = m.city;
  if (m.isp) out.isp = m.isp;
  return out;
}
const botAnswer = (): GeoAnswer => ({ bot: true });

export function openReader(kind: GeoReaderKind, file: string): GeoReader {
  switch (kind) {
    case 'gdbc':
      return new IpFileReader(
        kind,
        openGdbc(file, (r) => ({ ...r })),
        placeAnswer,
      );
    case 'gdbc_bots':
      return new IpFileReader(
        kind,
        openGdbc(file, () => ({})),
        botAnswer,
      );
    case 'dbca_bots':
      return new IpFileReader(
        kind,
        openDbca(file, () => ({})),
        botAnswer,
      );
    case 'dbca_carriers':
      return new IpFileReader(
        kind,
        openDbca(file, (carrier) => ({ carrier })),
        (m) => (m.carrier ? { operator: m.carrier } : {}),
      );
    case 'ip2location_db3':
      return new IpFileReader(kind, openIp2Location(file), placeAnswer);
    case 'sypex':
      return new IpFileReader(kind, openSypex(file), placeAnswer);
    case 'geolite_city':
      return new IpFileReader(kind, openGeoLiteCity(file), placeAnswer);
  }
  if (kind === 'mmdb') return new MmdbReader(file);
  if (kind === 'ip2location') return new Ip2LocationReader(file);
  return new Ip2ProxyReader(file);
}

/** Newest installed file in DATA_DIR/geo/<code>/, or null. */
export function newestGeoFile(dataDir: string, def: GeoDbDef): string | null {
  const dir = path.join(dataDir, 'geo', def.code);
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(`.${def.ext}`) && !f.startsWith('.'))
    .sort(
      (a, b) =>
        statSync(path.join(dir, a)).mtimeMs - statSync(path.join(dir, b)).mtimeMs || a.localeCompare(b),
    );
  return files.length ? path.join(dir, files[files.length - 1]!) : null;
}

export interface GeoDbEntry {
  code: string;
  file_path: string | null;
}

/**
 * Geo lookups across the installed databases (docs/build/07 §5). Each field is answered by the
 * database chosen for it in Settings (`geo.field_sources`); when that one is not installed or does
 * not know the IP, the other installed databases are asked in registry order. Region and city come
 * from the database that gave the country, so they always belong together. `sync()` swaps readers when a
 * new file is installed and closes the old ones 30 s later, so lookups in flight finish.
 */
export class GeoDb {
  private readers = new Map<string, { file: string; reader: GeoReader }>();
  private sources: FieldSources = { ...DEFAULT_FIELD_SOURCES };
  /** Answers for recent IPs; dropped whenever files or sources change. */
  private cache = new Lru<GeoInfo>(20_000);
  /** code → error opening its file */
  readonly errors = new Map<string, string>();

  constructor(
    private readonly dataDir: string,
    private readonly closeDelayMs = 30_000,
    /** Open whatever is on disk at start (the router); off when rows say what is installed. */
    scan = true,
  ) {
    if (scan) this.reload();
  }

  /** Opens the newest file of every database found on disk (no database rows needed). */
  reload(): void {
    this.sync(
      GEO_DBS.map((d) => ({ code: d.code, file_path: newestGeoFile(this.dataDir, d) })),
      this.sources,
    );
  }

  /** Brings the open readers in line with the installed files; returns the codes that changed. */
  sync(entries: GeoDbEntry[], sources?: FieldSources | null): string[] {
    if (sources) this.sources = { ...DEFAULT_FIELD_SOURCES, ...sources };
    this.cache = new Lru(20_000);
    const changed: string[] = [];
    const wanted = new Map(entries.filter((e) => e.file_path).map((e) => [e.code, e.file_path!]));
    for (const [code, cur] of this.readers) {
      if (wanted.get(code) !== cur.file) {
        this.readers.delete(code);
        this.retire(cur.reader);
        changed.push(code);
      }
    }
    for (const [code, file] of wanted) {
      if (this.readers.has(code)) continue;
      const def = GEO_DB_BY_CODE.get(code);
      if (!def) continue;
      const abs = path.isAbsolute(file) ? file : path.join(this.dataDir, file);
      try {
        this.readers.set(code, { file, reader: openReader(def.reader, abs) });
        this.errors.delete(code);
        if (!changed.includes(code)) changed.push(code);
      } catch (err) {
        this.errors.set(code, err instanceof Error ? err.message : String(err));
      }
    }
    return changed;
  }

  private retire(r: GeoReader): void {
    if (this.closeDelayMs <= 0) return r.close();
    setTimeout(() => r.close(), this.closeDelayMs).unref();
  }

  get installed(): string[] {
    return [...this.readers.keys()];
  }

  /** Back-compat summary used by the router's start-up warning. */
  get loaded(): { city: boolean; asn: boolean } {
    return { city: this.candidates('country').length > 0, asn: this.candidates('asn').length > 0 };
  }

  /** Installed databases that hold a field: the chosen one first, then the rest in registry order. */
  private candidates(field: GeoField): string[] {
    const chosen = this.sources[field];
    if (chosen === null) return []; // turned off in Settings
    const rest = GEO_DBS.filter((d) => d.code !== chosen && d.fields.includes(field)).map((d) => d.code);
    return [...(chosen ? [chosen] : []), ...rest].filter((c) => this.readers.has(c));
  }

  lookup(ip: string): GeoInfo {
    if (!isIP(ip) || !this.readers.size) return EMPTY;
    let info = this.cache.get(ip);
    if (!info) {
      info = this.search(ip);
      this.cache.set(ip, info);
    }
    return info;
  }

  private search(ip: string): GeoInfo {
    const answers = new Map<string, GeoAnswer>();
    const ask = (code: string): GeoAnswer => {
      let a = answers.get(code);
      if (!a) {
        try {
          a = this.readers.get(code)!.reader.lookup(ip);
        } catch {
          a = {};
        }
        answers.set(code, a);
      }
      return a;
    };
    const first = (field: GeoField) => {
      for (const code of this.candidates(field)) {
        const v = ask(code)[field];
        if (v !== undefined && v !== null && v !== '') return { code, v };
      }
      return null;
    };
    const country = first('country');
    const place = (field: 'region' | 'city') =>
      String(
        (country && this.sources[field] === this.sources.country
          ? ask(country.code)[field]
          : first(field)?.v) ?? '',
      );
    const isp = first('isp');
    const asnHit = first('asn');
    const asn = asnHit?.v;
    const operator = first('operator');
    const bot = GEO_DBS.find(
      (d) => d.fields.includes('bot') && this.readers.has(d.code) && ask(d.code).bot === true,
    );
    const from: GeoSources = {};
    if (country) from.country = country.code;
    if (isp) from.isp = isp.code;
    if (asnHit) from.asn = asnHit.code;
    if (operator) from.operator = operator.code;
    if (bot) from.bot = bot.code;
    const proxy = first('proxy')?.v;
    return {
      country: String(country?.v ?? '').toUpperCase(),
      region: place('region'),
      city: place('city'),
      isp: String(isp?.v ?? ''),
      asn: typeof asn === 'number' ? asn : null,
      operator: String(operator?.v ?? ''),
      // Without a database for it: an IP of a mobile operator is a mobile data connection.
      connectionType: String(first('connection_type')?.v ?? (operator ? 'cellular' : '')),
      proxy: typeof proxy === 'boolean' ? proxy : null,
      from,
      bot: !!bot,
    };
  }

  /** Every installed database's own answer, for Settings → Geo DBs → Test IP. */
  lookupEach(ip: string): { code: string; answer: GeoAnswer; error?: string }[] {
    return [...this.readers.entries()].map(([code, { reader }]) => {
      try {
        return { code, answer: reader.lookup(ip) };
      } catch (err) {
        return { code, answer: {}, error: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  close(): void {
    for (const { reader } of this.readers.values()) reader.close();
    this.readers.clear();
  }
}

/** Fields a database answers, for checks after a download. */
export function verifyReader(def: GeoDbDef, reader: GeoReader): string | null {
  const probes = ['8.8.8.8', '1.1.1.1', '9.9.9.9'];
  const answers = probes.map((ip) => reader.lookup(ip));
  if (def.fields.includes('country') && def.code !== 'custom_mmdb' && !answers.some((a) => a.country))
    return 'The file gave no country for well-known addresses';
  if (def.fields.includes('asn') && !def.fields.includes('country') && !answers.some((a) => a.asn || a.isp))
    return 'The file gave no ASN or ISP for well-known addresses';
  if (def.code === 'custom_mmdb' && !answers.some((a) => Object.keys(a).length))
    return 'The file gave no data for well-known addresses';
  return null;
}

export { GEO_FIELDS };

/**
 * `Via` without the hop our own Caddy adds (2.10+ appends e.g. `1.1 Caddy` to every request it
 * passes on). Only the last hop is ours; anything before it came with the visitor's request.
 */
function visitorVia(via: string | string[] | undefined): string {
  const hops = (Array.isArray(via) ? via.join(',') : (via ?? ''))
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  if (/^\S+ caddy$/i.test(hops.at(-1) ?? '')) hops.pop();
  return hops.join(', ');
}

/** Proxy hints from headers (a proxy DB adds to this). */
export function proxyFromHeaders(headers: Record<string, string | string[] | undefined>): boolean {
  return !!(
    visitorVia(headers['via']) ||
    headers['forwarded'] ||
    headers['x-proxy-id'] ||
    headers['proxy-connection']
  );
}
