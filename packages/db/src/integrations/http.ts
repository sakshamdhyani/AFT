import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { ProviderError } from './types.js';

const agents = new Map<string, ProxyAgent>();

/**
 * fetch for integrations: a timeout, a plain user agent and, when the account uses it, the
 * proxy from Settings → System (http://user:pass@host:port).
 */
export function integrationFetch(
  proxyUrl: string | null,
  timeoutMs = 30_000,
  base: typeof fetch = fetch,
): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has('user-agent')) headers.set('user-agent', 'AFT-Integrations/1.0');
    const opts = { ...init, headers, signal: init.signal ?? AbortSignal.timeout(timeoutMs) };
    try {
      if (!proxyUrl) return await base(url, opts);
      let agent = agents.get(proxyUrl);
      if (!agent) {
        agent = new ProxyAgent(proxyUrl);
        agents.set(proxyUrl, agent);
      }
      return (await undiciFetch(url, {
        ...(opts as Parameters<typeof undiciFetch>[1]),
        dispatcher: agent,
      })) as unknown as Response;
    } catch (e) {
      const msg =
        e instanceof Error
          ? e.name === 'TimeoutError'
            ? `timed out after ${timeoutMs / 1000} s`
            : e.message
          : String(e);
      throw new ProviderError(`${new URL(url).host}: ${msg}`);
    }
  };
}

/** Reads a JSON answer; non-2xx becomes a ProviderError with the platform's message. */
export async function json<T>(res: Response, what: string): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  if (!res.ok) {
    const b = body as { error?: { message?: string } | string; message?: string } | null;
    const msg =
      (typeof b?.error === 'object' ? b.error?.message : typeof b?.error === 'string' ? b.error : null) ??
      b?.message ??
      text.slice(0, 300);
    throw new ProviderError(
      `${what}: ${res.status} ${msg}`,
      res.status === 400 || res.status === 401 || res.status === 403,
    );
  }
  return body as T;
}

/** UTC instant of a wall-clock `YYYY-MM-DD` + hour in an IANA zone. */
export function zonedHourToUtc(day: string, hour: number, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour);
  const offset = (t: number) => {
    let parts: Intl.DateTimeFormatPart[];
    try {
      parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(new Date(t));
    } catch {
      return 0;
    }
    const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - t;
  };
  // Two passes settle DST edges.
  let t = guess - offset(guess);
  t = guess - offset(t);
  return new Date(t);
}

/** `YYYY-MM-DD` of an instant in a zone. */
export function dayInZone(d: Date, tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
