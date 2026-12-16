import type { RedirectType, RouterResponse } from './types.js';

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const jsString = (s: string) => JSON.stringify(s).replace(/</g, '\\u003c');

/** Only http(s) targets are followed; anything else (javascript:, data:) becomes a 404. */
export function safeUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * Response for a redirect type (docs/build/04 §7.3). `doubleMetaUrl` is the tracker's own
 * intermediate URL used by `double_meta`.
 */
export function redirectResponse(type: RedirectType, url: string, doubleMetaUrl?: string): RouterResponse {
  if (!safeUrl(url)) return { kind: 'not_found' };
  const u = attr(url);
  switch (type) {
    case 'meta':
      return {
        kind: 'html',
        body: `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${u}"></head><body></body></html>`,
      };
    case 'js':
      return {
        kind: 'html',
        body: `<!doctype html><html><head><script>location.replace(${jsString(url)})</script><noscript><meta http-equiv="refresh" content="0;url=${u}"></noscript></head><body></body></html>`,
      };
    case 'blank_referrer':
      return {
        kind: 'html',
        noReferrer: true,
        body: `<!doctype html><html><head><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${u}"></head><body></body></html>`,
      };
    case 'double_meta':
      return {
        kind: 'html',
        body: `<!doctype html><html><head><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${attr(doubleMetaUrl ?? url)}"></head><body></body></html>`,
      };
    case 'form_submit': {
      const parsed = new URL(url);
      const inputs = [...parsed.searchParams]
        .map(([k, v]) => `<input type="hidden" name="${attr(k)}" value="${attr(v)}">`)
        .join('');
      parsed.search = '';
      return {
        kind: 'html',
        body: `<!doctype html><html><body><form id="f" method="POST" action="${attr(parsed.toString())}">${inputs}</form><script>document.getElementById('f').submit()</script></body></html>`,
      };
    }
    case 'iframe':
      return {
        kind: 'html',
        body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,iframe{margin:0;padding:0;border:0;width:100%;height:100%;overflow:hidden}</style></head><body><iframe src="${u}"></iframe></body></html>`,
      };
    case 'curl':
      return { kind: 'fetch', mode: 'curl', url };
    case 'remote':
      return { kind: 'fetch', mode: 'remote', url };
    case 'http302':
    default:
      return { kind: 'redirect', url };
  }
}
