/**
 * Supported geo databases (docs/build/07 §5.1). Download URLs were checked on 2026-12-16:
 * DB-IP Lite files are public at download.db-ip.com/free (monthly, CC BY 4.0, attribution
 * required); IP2Location files need the download token from the user's ip2location.com account.
 */

export const GEO_FIELDS = [
  'country',
  'region',
  'city',
  'isp',
  'asn',
  'proxy',
  'operator',
  'connection_type',
] as const;
export type GeoField = (typeof GEO_FIELDS)[number];

/** What a database can hold. `bot` is not chosen per field: every file that has it is asked. */
export type GeoDbField = GeoField | 'bot';

export const GEO_FIELD_LABELS: Record<GeoField, string> = {
  country: 'Country',
  region: 'Region',
  city: 'City',
  isp: 'ISP',
  asn: 'ASN',
  proxy: 'Proxy',
  operator: 'Mobile operator',
  connection_type: 'Connection type',
};

export type GeoReaderKind =
  | 'mmdb'
  | 'ip2location'
  | 'ip2proxy'
  // ip-files.ts
  | 'gdbc'
  | 'gdbc_bots'
  | 'dbca_carriers'
  | 'dbca_bots'
  | 'ip2location_db3'
  | 'sypex'
  | 'geolite_city';

export interface GeoDbDef {
  code: string;
  name: string;
  fields: GeoDbField[];
  reader: GeoReaderKind;
  /** File extension on disk. */
  ext: 'mmdb' | 'bin' | 'dat' | 'gdbc';
  /**
   * Where updates come from: a public URL, an IP2Location account (token), uploads only, or the
   * IP files folder on the server (see folder.ts).
   */
  source: 'dbip' | 'ip2location' | 'upload' | 'folder';
  /** source 'folder': the file's place inside the IP files folder. */
  folderPath?: string;
  /** IP2Location package code for the download API. */
  ip2lPackage?: string;
  /** DB-IP file stem: dbip-city-lite → dbip-city-lite-YYYY-MM.mmdb.gz */
  dbipStem?: string;
  /** Days between automatic updates (monthly ≈ 30, twice a month ≈ 15). */
  updateDays: number;
  recommended?: boolean;
  paid?: boolean;
  /** Shown on the Geo DBs page. */
  note: string;
  attribution?: { text: string; url: string };
}

const DBIP_ATTR = { text: 'IP Geolocation by DB-IP', url: 'https://db-ip.com' };
const IP2L_ATTR = {
  text: 'This site or product includes IP2Location LITE data available from https://lite.ip2location.com',
  url: 'https://lite.ip2location.com',
};

/** Order matters: when a database has no answer for an IP, the next installed one is asked. */
export const GEO_DBS: GeoDbDef[] = [
  {
    code: 'main_geo',
    name: 'Main geo (GEO-DB)',
    fields: ['country', 'region', 'city', 'isp'],
    reader: 'gdbc',
    ext: 'dat',
    source: 'folder',
    folderPath: 'geoip/MainGeo/GEO-DB.dat',
    updateDays: 0,
    note: 'Your main file. IPv4 and IPv6.',
  },
  {
    code: 'ip2l_lite_db3',
    name: 'IP2Location LITE DB3 (your file)',
    fields: ['country', 'region', 'city'],
    reader: 'ip2location_db3',
    ext: 'bin',
    source: 'folder',
    folderPath: 'geoip/IP2Location/lite/IP2LOCATION-LITE-DB3.BIN',
    updateDays: 0,
    note: 'Asked when the main file does not know an IP. IPv4 and IPv6.',
    attribution: IP2L_ATTR,
  },
  {
    code: 'sypex_city',
    name: 'Sypex Geo City',
    fields: ['country', 'region', 'city'],
    reader: 'sypex',
    ext: 'dat',
    source: 'folder',
    folderPath: 'geoip/SxGeoCity.dat',
    updateDays: 0,
    note: 'Asked after IP2Location. IPv4 only.',
  },
  {
    code: 'geolite_city',
    name: 'GeoLite City (old .dat format)',
    // It has region codes only, which would not match the region names of the other files.
    fields: ['country', 'city'],
    reader: 'geolite_city',
    ext: 'dat',
    source: 'folder',
    folderPath: 'geoip/GeoLiteCity.dat',
    updateDays: 0,
    note: 'Asked last of your files. IPv4 only.',
  },
  {
    code: 'carriers',
    name: 'Mobile carriers',
    fields: ['operator'],
    reader: 'dbca_carriers',
    ext: 'dat',
    source: 'folder',
    folderPath: 'geoip/carriers.dat',
    updateDays: 0,
    note: 'Mobile operator of an IP. IPv4 only.',
  },
  {
    code: 'bots_v2',
    name: 'Bot IPs (botsV2)',
    fields: ['bot'],
    reader: 'dbca_bots',
    ext: 'dat',
    source: 'folder',
    folderPath: 'bots/botsV2.dat',
    updateDays: 0,
    note: 'Clicks from these IPs are marked as bots (Settings → Bot lists turns this off). IPv4 only.',
  },
  {
    code: 'bots_user',
    name: 'Bot IPs (user_bot1)',
    fields: ['bot'],
    reader: 'gdbc_bots',
    ext: 'gdbc',
    source: 'folder',
    folderPath: 'bots/user_bot1.gdbc',
    updateDays: 0,
    note: 'Your own bot ranges, used together with botsV2.',
  },
  {
    code: 'dbip_city_lite',
    name: 'DB-IP IP to City Lite',
    fields: ['country', 'region', 'city'],
    reader: 'mmdb',
    ext: 'mmdb',
    source: 'dbip',
    dbipStem: 'dbip-city-lite',
    updateDays: 30,
    recommended: true,
    note: 'Free, no key needed. Updated monthly.',
    attribution: DBIP_ATTR,
  },
  {
    code: 'dbip_asn_lite',
    name: 'DB-IP IP to ASN Lite',
    fields: ['isp', 'asn'],
    reader: 'mmdb',
    ext: 'mmdb',
    source: 'dbip',
    dbipStem: 'dbip-asn-lite',
    updateDays: 15,
    recommended: true,
    note: 'Free, no key needed. Updated twice a month.',
    attribution: DBIP_ATTR,
  },
  {
    code: 'ip2l_lite_db11',
    name: 'IP2Location LITE DB11',
    fields: ['country', 'region', 'city'],
    reader: 'ip2location',
    ext: 'bin',
    source: 'ip2location',
    ip2lPackage: 'DB11LITEBIN',
    updateDays: 30,
    note: 'Free with an ip2location.com account: paste the download token.',
    attribution: IP2L_ATTR,
  },
  {
    code: 'ip2l_lite_asn',
    name: 'IP2Location LITE ASN',
    fields: ['isp', 'asn'],
    reader: 'ip2location',
    ext: 'bin',
    source: 'ip2location',
    ip2lPackage: 'DBASNLITEBIN',
    updateDays: 15,
    note: 'Free with an ip2location.com account: paste the download token.',
    attribution: IP2L_ATTR,
  },
  {
    code: 'ip2proxy_lite_px2',
    name: 'IP2Proxy LITE PX2',
    fields: ['proxy'],
    reader: 'ip2proxy',
    ext: 'bin',
    source: 'ip2location',
    ip2lPackage: 'PX2LITEBIN',
    updateDays: 30,
    recommended: true,
    note: 'Free with an ip2location.com account. Flags open proxies, VPNs and Tor exits.',
    attribution: {
      text: 'This site or product includes IP2Proxy LITE data available from https://lite.ip2location.com',
      url: 'https://lite.ip2location.com',
    },
  },
  {
    code: 'ip2l_db23',
    name: 'IP2Location DB23',
    fields: ['country', 'region', 'city', 'isp', 'operator', 'connection_type'],
    reader: 'ip2location',
    ext: 'bin',
    source: 'ip2location',
    ip2lPackage: 'DB23BIN',
    updateDays: 30,
    paid: true,
    note: 'Commercial. Adds mobile operators and connection types (from the usage type).',
  },
  {
    code: 'ip2proxy_px10',
    name: 'IP2Proxy PX10',
    fields: ['proxy'],
    reader: 'ip2proxy',
    ext: 'bin',
    source: 'ip2location',
    ip2lPackage: 'PX10BIN',
    updateDays: 30,
    paid: true,
    note: 'Commercial proxy database with daily updates at the provider.',
  },
  {
    code: 'custom_mmdb',
    name: 'Custom MMDB file',
    fields: ['country', 'region', 'city', 'isp', 'asn', 'connection_type'],
    reader: 'mmdb',
    ext: 'mmdb',
    source: 'upload',
    updateDays: 0,
    note: 'Upload any .mmdb file you hold a licence for (for example MaxMind GeoIP2). Fields it lacks stay empty.',
  },
];

export const GEO_DB_BY_CODE = new Map(GEO_DBS.map((d) => [d.code, d]));

export type FieldSources = Partial<Record<GeoField, string | null>>;

export const DEFAULT_FIELD_SOURCES: FieldSources = {
  country: 'main_geo',
  region: 'main_geo',
  city: 'main_geo',
  isp: 'main_geo',
  asn: 'dbip_asn_lite',
  proxy: 'ip2proxy_lite_px2',
  operator: 'carriers',
  connection_type: null,
};

/** DB-IP download URL for a month (UTC). */
export function dbipUrl(stem: string, d: Date): string {
  return `https://download.db-ip.com/free/${stem}-${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}.mmdb.gz`;
}

/** IP2Location download URL (the token is the user's). */
export function ip2lUrl(pkg: string, token: string): string {
  return `https://www.ip2location.com/download/?token=${encodeURIComponent(token)}&file=${encodeURIComponent(pkg)}`;
}
