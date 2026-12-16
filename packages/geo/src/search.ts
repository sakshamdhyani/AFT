/** Search engines: host pattern → name + keyword param (docs/build/07 §7). */
const ENGINES: { re: RegExp; name: string; param: string }[] = [
  { re: /(^|\.)google\.[a-z.]+$/, name: 'Google', param: 'q' },
  { re: /(^|\.)bing\.com$/, name: 'Bing', param: 'q' },
  { re: /(^|\.)search\.yahoo\.[a-z.]+$/, name: 'Yahoo', param: 'p' },
  { re: /(^|\.)yandex\.[a-z.]+$/, name: 'Yandex', param: 'text' },
  { re: /(^|\.)duckduckgo\.com$/, name: 'DuckDuckGo', param: 'q' },
  { re: /(^|\.)baidu\.com$/, name: 'Baidu', param: 'wd' },
  { re: /(^|\.)naver\.com$/, name: 'Naver', param: 'query' },
  { re: /(^|\.)ecosia\.org$/, name: 'Ecosia', param: 'q' },
  { re: /(^|\.)search\.brave\.com$/, name: 'Brave', param: 'q' },
  { re: /(^|\.)seznam\.cz$/, name: 'Seznam', param: 'q' },
  { re: /(^|\.)ask\.com$/, name: 'Ask', param: 'q' },
  { re: /(^|\.)sogou\.com$/, name: 'Sogou', param: 'query' },
];

export interface ReferrerInfo {
  host: string;
  searchEngine: string;
  keyword: string;
}

export function parseReferrer(referrer: string): ReferrerInfo {
  if (!referrer) return { host: '', searchEngine: '', keyword: '' };
  let u: URL;
  try {
    u = new URL(referrer);
  } catch {
    return { host: '', searchEngine: '', keyword: '' };
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  for (const e of ENGINES) {
    if (e.re.test(host)) return { host, searchEngine: e.name, keyword: u.searchParams.get(e.param) ?? '' };
  }
  return { host, searchEngine: '', keyword: '' };
}

export const SEARCH_ENGINES = ENGINES.map((e) => e.name);
