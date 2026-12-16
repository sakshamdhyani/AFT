import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Reader, type CityResponse, type AsnResponse } from 'mmdb-lib';
import { isIP } from 'node:net';

export interface GeoInfo {
  country: string;
  region: string;
  city: string;
  isp: string;
  asn: number | null;
}

const EMPTY: GeoInfo = { country: '', region: '', city: '', isp: '', asn: null };

type CityRecord = CityResponse;
type AsnRecord = AsnResponse;

/** Newest `.mmdb` in DATA_DIR/geo/<code>/, or null. */
function newest(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.mmdb'))
    .sort();
  return files.length ? path.join(dir, files[files.length - 1]!) : null;
}

/**
 * Geo lookups from DB-IP Lite mmdb files (docs/build/07 §5). Missing files just yield empty
 * fields; downloads and the Geo DBs page arrive in Phase 6.
 */
export class GeoDb {
  private city: Reader<CityRecord> | null = null;
  private asn: Reader<AsnRecord> | null = null;

  constructor(dataDir: string) {
    this.reload(dataDir);
  }

  reload(dataDir: string): void {
    const geo = path.join(dataDir, 'geo');
    const c = newest(path.join(geo, 'dbip_city_lite')) ?? newest(path.join(geo, 'custom_mmdb'));
    const a = newest(path.join(geo, 'dbip_asn_lite'));
    this.city = c ? new Reader<CityRecord>(readFileSync(c)) : null;
    this.asn = a ? new Reader<AsnRecord>(readFileSync(a)) : null;
  }

  get loaded(): { city: boolean; asn: boolean } {
    return { city: !!this.city, asn: !!this.asn };
  }

  lookup(ip: string): GeoInfo {
    if (!isIP(ip) || (!this.city && !this.asn)) return EMPTY;
    const out = { ...EMPTY };
    try {
      const c = this.city?.get(ip);
      if (c) {
        out.country = c.country?.iso_code ?? '';
        out.region = c.subdivisions?.[0]?.names?.en ?? '';
        out.city = c.city?.names?.en ?? '';
      }
      const a = this.asn?.get(ip);
      if (a) {
        out.asn = a.autonomous_system_number ?? null;
        out.isp = a.autonomous_system_organization ?? '';
      }
    } catch {
      /* malformed entry: keep what we have */
    }
    return out;
  }
}

/** Proxy hints from headers (a proxy DB adds to this in Phase 6). */
export function proxyFromHeaders(headers: Record<string, string | string[] | undefined>): boolean {
  return !!(headers['via'] || headers['forwarded'] || headers['x-proxy-id'] || headers['proxy-connection']);
}
