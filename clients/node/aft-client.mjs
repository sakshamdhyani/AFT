// AFT Click API v3 client for Node.js 18+ (no dependencies). docs/build/04 §11 "Server client".
//
//   import { AftClient } from './aft-client.mjs';
//   const aft = new AftClient('https://track.example.com', '<campaign API token>');
//   app.get('/landing', async (req, res) => {
//     const click = await aft.click(req);          // asks AFT where this visitor goes
//     if (!aft.execute(click, res)) res.send(myPage()); // redirect / page, or show your own page
//   });
//
// The token is on the campaign's Integration tab. Keep it on the server.

const COOKIE = '_aftv';

export class AftClient {
  /**
   * @param {string} trackerUrl  e.g. https://track.example.com (a domain whose status is OK)
   * @param {string} token       the campaign's API token
   * @param {{ timeoutMs?: number, trustProxy?: boolean, fetch?: typeof fetch }} [opts]
   */
  constructor(trackerUrl, token, opts = {}) {
    this.base = String(trackerUrl).replace(/\/+$/, '');
    this.token = token;
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.trustProxy = opts.trustProxy ?? false;
    this.fetch = opts.fetch ?? globalThis.fetch;
  }

  /** Visitor details from a Node/Express/Fastify request. */
  visitor(req) {
    const h = req.headers ?? {};
    const header = (n) => {
      const v = h[n];
      return Array.isArray(v) ? v[0] : (v ?? '');
    };
    let ip = req.ip ?? req.socket?.remoteAddress ?? '';
    if (this.trustProxy && header('x-forwarded-for')) ip = header('x-forwarded-for').split(',')[0].trim();
    ip = ip.replace(/^::ffff:/, '');
    const url = new URL(req.originalUrl ?? req.url ?? '/', 'http://x');
    const cookie = /(?:^|;\s*)_aftv=([^;]+)/.exec(header('cookie'));
    return {
      ip,
      user_agent: header('user-agent'),
      referrer: header('referer'),
      language: header('accept-language'),
      x_requested_with: header('x-requested-with'),
      visitor_code: cookie ? decodeURIComponent(cookie[1]) : '',
      query: Object.fromEntries(url.searchParams),
    };
  }

  /**
   * Asks AFT for this click. `input` is a request object or the visitor() shape. Returns the
   * Click API v3 answer, or null when AFT could not be reached in time (show your own page then).
   */
  async click(input, extraParams = {}) {
    const v = input && input.headers ? this.visitor(input) : input;
    const p = new URLSearchParams({ ...v.query, ...extraParams });
    p.set('token', this.token);
    for (const k of ['ip', 'user_agent', 'referrer', 'language', 'x_requested_with', 'visitor_code'])
      if (v[k]) p.set(k, v[k]);
    try {
      const r = await this.fetch(`${this.base}/click_api/v3?${p}`, {
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!r.ok) return null;
      return await r.json();
    } catch {
      return null;
    }
  }

  /**
   * Applies the answer to a Node/Express response: sets the visitor cookie, then redirects or
   * sends the page. Returns false when there is nothing to do (no answer or the "none" action).
   */
  execute(click, res) {
    if (!click) return false;
    if (click.visitor_code)
      res.setHeader(
        'set-cookie',
        `${COOKIE}=${encodeURIComponent(click.visitor_code)}; Max-Age=31536000; Path=/; SameSite=Lax; HttpOnly`,
      );
    const a = click.action ?? {};
    if (a.type === 'redirect' && a.url) {
      res.statusCode = a.redirect_type === 'http301' ? 301 : 302;
      res.setHeader('location', a.url);
      res.end();
      return true;
    }
    if ((a.type === 'html' || a.type === 'text') && typeof a.body === 'string') {
      res.setHeader(
        'content-type',
        a.type === 'html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
      );
      res.end(a.body);
      return true;
    }
    return false;
  }
}
