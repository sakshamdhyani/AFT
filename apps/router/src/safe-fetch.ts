import { hostAllowed } from '@aft/engine';

export interface FetchedPage {
  status: number;
  url: string;
  body: string;
  contentType: string;
}

let active = 0;
const MAX_ACTIVE = 32;

/**
 * Server-side GET for curl / remote / preload (docs/build/04 §7.3): 10 s timeout, 5 MB cap,
 * up to 3 redirects, public addresses only, 32 at a time per process.
 */
export async function safeFetch(url: string, ua: string): Promise<FetchedPage | null> {
  if (active >= MAX_ACTIVE) return null;
  active++;
  try {
    let current = url;
    for (let hop = 0; hop <= 3; hop++) {
      const u = new URL(current);
      if (!/^https?:$/.test(u.protocol) || !(await hostAllowed(u.hostname))) return null;
      const res = await fetch(u, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
        headers: { 'user-agent': ua || 'Mozilla/5.0', accept: '*/*' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location')!, u).toString();
        continue;
      }
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 5 * 1024 * 1024) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
      }
      return {
        status: res.status,
        url: current,
        body: Buffer.concat(chunks).toString('utf8'),
        contentType: res.headers.get('content-type') ?? 'text/html',
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    active--;
  }
}

/** Adds `<base href>` so relative links on a proxied page keep working. */
export function injectBase(html: string, url: string): string {
  const tag = `<base href="${url.replace(/"/g, '&quot;')}">`;
  if (/<base\s/i.test(html)) return html;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${tag}`);
  return tag + html;
}
