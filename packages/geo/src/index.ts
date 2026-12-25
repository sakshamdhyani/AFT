/**
 * Geo DB readers, downloads, user-agent parsing, search engines and generic bot checks.
 * See docs/build/07-domains-ssl-geo.md §5–7 and docs/build/04-click-engine.md §5.1.
 */
import { isIP } from 'node:net';

export { Lru } from './lru.js';
export { parseUa, primaryLanguage, DEVICE_TYPES, type UaInfo, type ClientHints } from './ua.js';
export { parseReferrer, SEARCH_ENGINES, type ReferrerInfo } from './search.js';
export { createBotChecker, type BotChecker } from './bots.js';
export {
  GeoDb,
  newestGeoFile,
  openReader,
  proxyFromHeaders,
  verifyReader,
  type GeoAnswer,
  type GeoDbEntry,
  type GeoInfo,
  type GeoReader,
} from './geodb.js';
export * from './registry.js';
export { downloadGeoDb, installGeoFile, GeoInstallError, type InstallResult } from './install.js';

/** Returns 4 or 6 for a valid IP address, 0 otherwise. */
export function ipVersion(ip: string): 0 | 4 | 6 {
  return isIP(ip) as 0 | 4 | 6;
}
export * from './folder.js';
export { isSpamReferrer, SPAM_REFERRER_COUNT } from './spam-referrers.js';
