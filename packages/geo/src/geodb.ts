import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { Reader } from 'mmdb-lib';
import { IP2Location } from 'ip2location-nodejs';
import { IP2Proxy } from 'ip2proxy-nodejs';
import {
  DEFAULT_FIELD_SOURCES,
  GEO_DB_BY_CODE,
  GEO_DBS,
  GEO_FIELDS,
  type FieldSources,
  type GeoDbDef,
  type GeoField,
  type GeoReaderKind,
} from './registry.js';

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
};

/** One field set as a reader answers it (fields it does not have are left out). */
export type GeoAnswer = Partial<Record<GeoField, string | number | boolean | null>>;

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

export function openReader(kind: GeoReaderKind, file: string): GeoReader {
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
 * database chosen for it in Settings (`geo.field_sources`); when that one is not installed, the
 * first installed database that has the field answers instead. `sync()` swaps readers when a
 * new file is installed and closes the old ones 30 s later, so lookups in flight finish.
 */
export class GeoDb {
  private readers = new Map<string, { file: string; reader: GeoReader }>();
  private sources: FieldSources = { ...DEFAULT_FIELD_SOURCES };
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
    return { city: !!this.readerFor('country'), asn: !!this.readerFor('asn') };
  }

  private readerFor(field: GeoField): { code: string; reader: GeoReader } | null {
    const chosen = this.sources[field];
    if (chosen === null) return null; // turned off in Settings
    if (chosen && this.readers.has(chosen)) return { code: chosen, reader: this.readers.get(chosen)!.reader };
    for (const def of GEO_DBS) {
      if (def.fields.includes(field) && this.readers.has(def.code))
        return { code: def.code, reader: this.readers.get(def.code)!.reader };
    }
    return null;
  }

  lookup(ip: string): GeoInfo {
    if (!isIP(ip) || !this.readers.size) return EMPTY;
    const answers = new Map<string, GeoAnswer>();
    const ask = (field: GeoField) => {
      const r = this.readerFor(field);
      if (!r) return undefined;
      let a = answers.get(r.code);
      if (!a) {
        try {
          a = r.reader.lookup(ip);
        } catch {
          a = {};
        }
        answers.set(r.code, a);
      }
      return a[field];
    };
    const asn = ask('asn');
    const proxy = ask('proxy');
    return {
      country: String(ask('country') ?? '').toUpperCase(),
      region: String(ask('region') ?? ''),
      city: String(ask('city') ?? ''),
      isp: String(ask('isp') ?? ''),
      asn: typeof asn === 'number' ? asn : null,
      operator: String(ask('operator') ?? ''),
      connectionType: String(ask('connection_type') ?? ''),
      proxy: typeof proxy === 'boolean' ? proxy : null,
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
