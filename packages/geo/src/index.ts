/**
 * Geo DB readers, user-agent parsing and bot checks.
 * Built out in Phases 3 and 6; see docs/build/07-domains-ssl-geo.md.
 */
import { isIP } from 'node:net';

/** Returns 4 or 6 for a valid IP address, 0 otherwise. */
export function ipVersion(ip: string): 0 | 4 | 6 {
  return isIP(ip) as 0 | 4 | 6;
}
