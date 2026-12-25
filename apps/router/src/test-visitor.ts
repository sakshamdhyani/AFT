import type { Enrichment } from '@aft/engine';
import type { GeoAnswer, GeoDb } from '@aft/geo';
import type { RouterConfig } from './config.js';
import { clickInput, clientIp, enrich } from './enrich.js';

/**
 * Settings → Geo DBs → Test IP: what a click from this visitor would be saved with. It runs the same
 * enrich() as a real click, but no campaign, and nothing is written anywhere.
 */
export interface TestVisitorRequest {
  ip: string;
  user_agent: string;
  referrer: string;
  language: string;
}

export interface TestVisitorResult {
  ip: string;
  details: Enrichment;
  /** Every installed file's own answer. */
  databases: { code: string; answer: GeoAnswer; error?: string }[];
}

export function testVisitor(
  cfg: RouterConfig,
  geo: GeoDb | null,
  req: TestVisitorRequest,
): TestVisitorResult {
  const headers = {
    'user-agent': req.user_agent,
    referer: req.referrer,
    'accept-language': req.language,
  };
  const ip = clientIp(req.ip, {}, false);
  const input = clickInput(ip, headers, {}, 'localhost', 'https://localhost', {});
  return { ip, details: enrich(input, headers, cfg, geo), databases: geo?.lookupEach(ip) ?? [] };
}
