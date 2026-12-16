/**
 * Referrer spam: sites that fake referrers to advertise themselves (Settings → Bot lists →
 * "Enable Spambot list"). A short generic list of long-known offenders; a click whose referrer
 * host is one of these, or a subdomain of one, counts as a bot.
 */
const SPAM_HOSTS = [
  'semalt.com',
  'semalt.semalt.com',
  'buttons-for-website.com',
  'buttons-for-your-website.com',
  'best-seo-offer.com',
  'best-seo-solution.com',
  'darodar.com',
  'econom.co',
  'ilovevitaly.com',
  'ilovevitaly.ru',
  'blackhatworth.com',
  'hulfingtonpost.com',
  'priceg.com',
  'savetubevideo.com',
  'kambasoft.com',
  'social-buttons.com',
  'free-share-buttons.com',
  'get-free-traffic-now.com',
  'trafficmonetize.org',
  'webmonetizer.net',
  'floating-share-buttons.com',
  'event-tracking.com',
  'free-social-buttons.com',
  'success-seo.com',
  'videos-for-your-business.com',
  'rank-checker.online',
  'site-auditor.online',
  'traffic2money.com',
  'o-o-6-o-o.com',
  'o-o-8-o-o.com',
  'simple-share-buttons.com',
  'forum69.info',
  'ranksonic.info',
  'seo-platform.com',
  'website-analyzer.info',
  'cenoval.ru',
  'bestwebsitesawards.com',
  'googlsucks.com',
  'sanjosestartups.com',
  'guardlink.org',
];
const SET = new Set(SPAM_HOSTS);

/** True when the host (or a parent domain of it) is on the referrer spam list. */
export function isSpamReferrer(host: string): boolean {
  let h = host.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('www.')) h = h.slice(4);
  for (;;) {
    if (SET.has(h)) return true;
    const dot = h.indexOf('.');
    if (dot < 0) return false;
    h = h.slice(dot + 1);
    if (!h.includes('.')) return false;
  }
}

export const SPAM_REFERRER_COUNT = SPAM_HOSTS.length;
