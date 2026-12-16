import { createIsbotFromList, isbotMatch, list as isbotList } from 'isbot';

/**
 * Generic crawler detection for stats hygiene (docs/build/04 §5.1): search-engine crawlers,
 * uptime monitors, SEO tools, HTTP libraries and headless browsers.
 *
 * Out of scope by design: no lists aimed at ad-platform review or moderation systems. The
 * two platform-specific entries in the isbot list are removed so the bundled list stays generic.
 */
const PLATFORM_SPECIFIC = new Set(['^facebook', '^snapchat']);
const BASE = isbotList.filter((p) => !PLATFORM_SPECIFIC.has(p));

/** Extra generic HTTP-client / headless signatures. */
const EXTRA = [
  '^python-requests',
  '^go-http-client',
  '^okhttp',
  '^axios/',
  '^node-fetch',
  '^undici',
  'phantomjs',
  'puppeteer',
  'playwright',
];

export interface BotChecker {
  /** Returns the reason (`ua_list`, `empty_ua`) or null. */
  check(ua: string): string | null;
  /** The pattern that matched, for the traffic log. */
  match(ua: string): string | null;
}

export function createBotChecker(
  opts: { userSignatures?: string[]; emptyUaIsBot?: boolean; additionalList?: boolean } = {},
): BotChecker {
  const user = (opts.userSignatures ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const patterns = [...(opts.additionalList === false ? [] : [...BASE, ...EXTRA]), ...user];
  const isBot = patterns.length ? createIsbotFromList(patterns) : () => false;
  const re = patterns.length ? new RegExp(patterns.join('|'), 'i') : null;
  return {
    check(ua) {
      if (!ua.trim()) return opts.emptyUaIsBot ? 'empty_ua' : null;
      return isBot(ua) ? 'ua_list' : null;
    },
    match(ua) {
      if (!re) return null;
      return ua.match(re)?.[0] ?? isbotMatch(ua);
    },
  };
}
