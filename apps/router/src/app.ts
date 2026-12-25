import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { domainCheckAnswer, type Logger } from '@aft/config';
import {
  MemoryStore,
  renderMacros,
  runClick,
  runLpClick,
  verifyLpToken,
  type ClickStore,
  type CompiledCampaign,
  type EngineDeps,
  type MacroData,
  type RouterResponse,
} from '@aft/engine';
import type { GeoDb } from '@aft/geo';
import type { RouterConfig, DomainCfg } from './config.js';
import { clickInput, clientIp, enrich } from './enrich.js';
import { injectBase, safeFetch, type FetchedPage } from './safe-fetch.js';
import { simulate, verifySimulate, type SimulateRequest } from './simulate.js';
import { testVisitor, type TestVisitorRequest } from './test-visitor.js';
import { TRACKING_SCRIPT } from './tracking-script.js';
import type { RouterEvent } from './spill.js';

export interface RouterOptions {
  logger?: Logger | boolean;
  checks: { db: () => Promise<boolean>; redis: () => Promise<boolean> };
  /** Click handling; without it the router only answers probes (tests of Phase 0). */
  engine?: {
    config: RouterConfig;
    store?: ClickStore;
    sink: { write(ev: RouterEvent): void };
    dataDir: string;
    secret: string;
    geo?: GeoDb | null;
    fetchPage?: (url: string, ua: string) => Promise<FetchedPage | null>;
    rng?: () => number;
    /** Share of clicks whose routing explanation is logged when nobody watches (default 1%). */
    logSample?: number;
    /** Click API calls per token per minute (0 = no limit; default 6000). */
    clickApiRate?: number;
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.map': 'application/json',
  '.xml': 'application/xml',
};

const FOLDER_RE = /^[lo]_[0-9a-f]{12}$/;

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const raw = part.slice(i + 1).trim();
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // malformed %-escape: keep the raw text instead of failing the click
    }
    out[part.slice(0, i).trim()] = value;
  }
  return out;
}

/**
 * Click router (hot path, docs/build/04-click-engine.md). Resolves domain + path, runs the
 * engine, queues the click for the worker and answers with a redirect, page or 404.
 */
export async function buildRouter(opts: RouterOptions): Promise<FastifyInstance> {
  const loggerInstance = typeof opts.logger === 'object' ? (opts.logger as FastifyBaseLogger) : undefined;
  const app = Fastify({
    loggerInstance,
    logger: loggerInstance ? undefined : (opts.logger ?? false),
    // Only the local reverse proxy (Caddy) may set X-Forwarded-For.
    trustProxy: ['127.0.0.1', '::1'],
    routerOptions: { maxParamLength: 2048 },
  });

  // Postbacks may arrive form-encoded or as plain text; keep the raw string.
  app.addContentTypeParser(
    ['application/x-www-form-urlencoded', 'text/plain'],
    { parseAs: 'string', bodyLimit: 65_536 },
    (_req, body, done) => done(null, body),
  );

  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async (_req, reply) => {
    const [db, redis] = await Promise.all([opts.checks.db(), opts.checks.redis()]);
    // With the engine on, clicks still work without Redis (process memory), so that is
    // reported as degraded but stays ready.
    const ok = db && (redis || !!opts.engine);
    const status = ok ? (redis ? 'ok' : 'degraded') : 'degraded';
    return reply.status(ok ? 200 : 503).send({ status, checks: { db, redis } });
  });

  const e = opts.engine;
  if (!e) {
    app.get('/robots.txt', async (_req, reply) =>
      reply.type('text/plain').send('User-agent: *\nDisallow: /\n'),
    );
    app.setNotFoundHandler((_req, reply) => reply.status(404).type('text/plain').send('Not Found'));
    return app;
  }

  const store = e.store ?? new MemoryStore();
  const fetchPage = e.fetchPage ?? safeFetch;
  const sample = e.logSample ?? 0.01;
  const rng = e.rng ?? Math.random;
  const deps = (): EngineDeps => ({
    store,
    settings: e.config.settings.engine,
    secret: e.secret,
    rng,
    loadCampaign: (id) => e.config.campaignById(id),
  });

  const notFound = (reply: FastifyReply) =>
    reply.status(404).type('text/plain').header('cache-control', 'no-store').send('');

  const hostOf = (req: FastifyRequest) => req.hostname.toLowerCase().replace(/:\d+$/, '');
  const originOf = (req: FastifyRequest) => `${req.protocol}://${req.host}`;

  /** Reads a local page file, refusing anything outside its folder. */
  async function localFile(
    root: 'landers' | 'offers',
    folder: string,
    rel: string,
  ): Promise<{ file: string; body: Buffer } | null> {
    if (!FOLDER_RE.test(folder)) return null;
    const base = path.resolve(e!.dataDir, root, folder);
    const file = path.resolve(base, rel || 'index.html');
    if (file !== base && !file.startsWith(base + path.sep)) return null;
    try {
      const s = await stat(file);
      const target = s.isDirectory() ? path.join(file, 'index.html') : file;
      return { file: target, body: await readFile(target) };
    } catch {
      return null;
    }
  }

  const pagePath = (root: 'landers' | 'offers', folder: string) =>
    `${root === 'offers' ? '/offer' : e.config.settings.landerPath.replace(/\/+$/, '')}/${folder}/`;

  /** Sends an engine response. */
  async function send(
    req: FastifyRequest,
    reply: FastifyReply,
    res: RouterResponse,
    macros: MacroData | null,
    ua: string,
  ): Promise<FastifyReply> {
    reply.header('cache-control', 'no-store, no-cache, must-revalidate');
    switch (res.kind) {
      case 'redirect':
        return reply
          .status(res.status ?? 302)
          .header('location', res.url)
          .send('');
      case 'html':
        if (res.noReferrer) reply.header('referrer-policy', 'no-referrer');
        return reply.type('text/html; charset=utf-8').send(res.body);
      case 'text':
        return reply.type('text/plain; charset=utf-8').send(res.body);
      case 'not_found':
        return notFound(reply);
      case 'empty':
        return reply.status(200).type('text/plain').send('');
      case 'local': {
        const f = await localFile(res.root, res.folder, 'index.html');
        if (!f) return notFound(reply);
        let html = injectBase(f.body.toString('utf8'), pagePath(res.root, res.folder));
        if (macros) html = renderMacros(html, macros, 'html');
        return reply.type('text/html; charset=utf-8').send(html);
      }
      case 'fetch': {
        const page = await fetchPage(res.url, ua);
        if (!page) return notFound(reply);
        if (res.mode === 'remote') {
          const target = page.body.trim().split(/\s/)[0] ?? '';
          return /^https?:\/\//i.test(target)
            ? reply.status(302).header('location', target).send('')
            : notFound(reply);
        }
        let body = page.body;
        if (/html/i.test(page.contentType)) {
          body = injectBase(body, page.url);
          if (res.mode === 'preload' && macros) body = renderMacros(body, macros, 'html');
        }
        return reply.type(page.contentType).send(body);
      }
    }
    return notFound(reply);
  }

  /** Domain lookup; unknown hosts behave as the server IP (default domain). */
  const domainFor = (req: FastifyRequest): DomainCfg | null => e.config.domains.get(hostOf(req)) ?? null;

  async function indexCampaign(d: DomainCfg | null): Promise<CompiledCampaign | null> {
    if (!d?.index_campaign_id) return null;
    const c = await e!.config.campaignById(d.index_campaign_id);
    return c?.state === 'active' ? c : null;
  }

  /** Runs the engine and queues the click, the traffic log lines and the LP context. */
  async function recordClick(
    campaign: CompiledCampaign,
    input: ReturnType<typeof clickInput>,
    headers: FastifyRequest['headers'],
    extraAliases?: Record<string, string>,
  ) {
    const enr = enrich(input, headers, e!.config, e!.geo ?? null);
    const d = deps();
    if (extraAliases)
      d.settings = { ...d.settings, paramAliases: { ...d.settings.paramAliases, ...extraAliases } };
    const result = await runClick(campaign, input, enr, d);
    const click = result.click;
    if (click && e!.config.settings.statsEnabled) e!.sink.write({ t: 'click', click });
    const subid = click?.subid ?? '';
    const campaignId = click?.campaign_id ?? campaign.id;
    // '0' is the global watch from Maintenance → Logs → Traffic.
    if (e!.config.watched.has(campaignId) || e!.config.watched.has('0') || rng() < sample) {
      e!.sink.write({
        t: 'tlog',
        campaign_id: campaignId,
        subid,
        at: new Date().toISOString(),
        lines: result.log,
      });
    }
    if (result.lpContext && click) {
      await store.putJson(
        `lpc:${click.subid}`,
        result.lpContext,
        e!.config.settings.engine.lpTokenTtlMin * 60,
      );
    }
    return { result, enr };
  }

  /** Click API v3 action: what a server client or the JS script should do with the visitor. */
  async function apiAction(
    res: RouterResponse,
    macros: MacroData | null,
    ua: string,
  ): Promise<Record<string, unknown>> {
    switch (res.kind) {
      case 'redirect':
        return { type: 'redirect', redirect_type: `http${res.status ?? 302}`, url: res.url };
      case 'html':
        return { type: 'html', body: res.body };
      case 'text':
        return { type: 'text', body: res.body };
      case 'local': {
        const f = await localFile(res.root, res.folder, 'index.html');
        if (!f) return { type: 'none' };
        let html = injectBase(f.body.toString('utf8'), pagePath(res.root, res.folder));
        if (macros) html = renderMacros(html, macros, 'html');
        return { type: 'html', body: html };
      }
      case 'fetch': {
        if (res.mode !== 'remote' && res.mode !== 'preload' && res.mode !== 'curl') return { type: 'none' };
        const page = await fetchPage(res.url, ua);
        if (!page) return { type: 'none' };
        if (res.mode === 'remote') {
          const target = page.body.trim().split(/\s/)[0] ?? '';
          return /^https?:\/\//i.test(target)
            ? { type: 'redirect', redirect_type: 'http302', url: target }
            : { type: 'none' };
        }
        let body = page.body;
        if (/html/i.test(page.contentType)) {
          body = injectBase(body, page.url);
          if (res.mode === 'preload' && macros) body = renderMacros(body, macros, 'html');
        }
        return { type: 'html', body };
      }
      default:
        // 404 and empty answers: the visitor stays where they are.
        return { type: 'none' };
    }
  }

  const CONTROL = new Set([
    'token',
    'alias',
    'ip',
    'user_agent',
    'referrer',
    'language',
    'x_requested_with',
    'visitor_code',
    'title',
    'query',
    'page',
    'v',
  ]);

  /**
   * Click API v3 (docs/build/03 §4, 04 §11). `token` = a server client reporting its visitor
   * (ip, user_agent, ... as parameters); `alias` = the JS tracking script, called from the
   * visitor's browser. Clicks are recorded like redirect-link clicks.
   */
  // Fixed one-minute window per Click API token (docs/build/08 §6).
  const apiRate = e?.clickApiRate ?? 6000;
  const apiCalls = new Map<string, { minute: number; n: number }>();
  const tokenAllowed = (token: string) => {
    if (!apiRate) return true;
    const minute = Math.floor(Date.now() / 60_000);
    const c = apiCalls.get(token);
    if (!c || c.minute !== minute) {
      if (apiCalls.size > 10_000) apiCalls.clear();
      apiCalls.set(token, { minute, n: 1 });
      return true;
    }
    return ++c.n <= apiRate;
  };

  async function handleClickApi(req: FastifyRequest, reply: FastifyReply, d: DomainCfg | null) {
    reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow');
    const raw = {
      ...(req.query as Record<string, unknown>),
      ...(typeof req.body === 'object' && req.body
        ? (req.body as Record<string, unknown>)
        : typeof req.body === 'string'
          ? Object.fromEntries(new URLSearchParams(req.body))
          : {}),
    };
    const p: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      const s = Array.isArray(v) ? v[0] : v;
      if (typeof s === 'string' && k.length <= 100) p[k] = s.slice(0, 4000);
    }
    const fail = (status: number, error: string) => reply.status(status).send({ error });
    let campaign: CompiledCampaign | null;
    let input: ReturnType<typeof clickInput>;
    let headers: FastifyRequest['headers'];
    if (p.token) {
      campaign = await e!.config.campaignByToken(p.token);
      if (!campaign) return fail(401, 'unknown token');
      if (!tokenAllowed(p.token)) {
        reply.header('retry-after', 60 - new Date().getUTCSeconds());
        return fail(429, 'rate limit for this token reached');
      }
      if (!p.ip || !isIP(p.ip)) return fail(400, 'ip is required');
      headers = {
        'user-agent': p.user_agent ?? '',
        referer: p.referrer ?? '',
        'accept-language': p.language ?? '',
        'x-requested-with': p.x_requested_with ?? '',
      };
      const query = Object.fromEntries(Object.entries(p).filter(([k]) => !CONTROL.has(k)));
      input = clickInput(
        p.ip,
        headers,
        query,
        hostOf(req),
        originOf(req),
        p.visitor_code ? { _aftv: p.visitor_code } : {},
      );
    } else if (p.alias) {
      reply.header('access-control-allow-origin', '*');
      campaign = await e!.config.campaignByAlias(p.alias);
      if (!campaign || campaign.tracking.method !== 'js_script') return fail(404, 'unknown campaign');
      const t = campaign.tracking;
      const ip = clientIp(req.ip, req.headers, !!d?.cloudflare_proxy);
      headers = {
        'user-agent': String(req.headers['user-agent'] ?? ''),
        referer: '',
        'accept-language': String(req.headers['accept-language'] ?? ''),
        'x-requested-with': '',
      };
      const query: Record<string, string> = {};
      if (t.sendQuery && p.query)
        for (const [k, v] of new URLSearchParams(p.query)) if (!CONTROL.has(k)) query[k] = v;
      if (t.sendSeReferrer && p.referrer) query.se_referrer = p.referrer;
      // The page title fills the keyword unless the query already has one (engine alias rule).
      if (t.titleAsKeyword && p.title) query._aft_title = p.title.slice(0, 200);
      input = clickInput(
        ip,
        headers,
        query,
        hostOf(req),
        originOf(req),
        p.visitor_code ? { _aftv: p.visitor_code } : {},
      );
    } else return fail(400, 'token or alias is required');
    if (campaign.state !== 'active')
      return reply.send({ action: { type: 'none' }, campaign_id: campaign.id, subid: null });

    const { result, enr } = await recordClick(campaign, input, headers, { _aft_title: 'keyword' });
    const c = result.click;
    return reply.send({
      subid: c?.subid ?? null,
      campaign_id: c?.campaign_id ?? campaign.id,
      flow_id: c?.flow_id ?? null,
      landing_id: c?.landing_id ?? null,
      offer_id: c?.offer_id ?? null,
      action: await apiAction(result.response, result.macros, input.userAgent),
      is_bot: enr.isBot,
      is_unique_campaign: c?.is_unique_campaign ?? false,
      visitor_code: result.visitorCode ?? (p.visitor_code || null),
      info: {
        country: enr.country,
        region: enr.region,
        city: enr.city,
        isp: enr.isp,
        device_type: enr.deviceType,
        os: enr.os,
        browser: enr.browser,
        language: enr.language,
      },
    });
  }

  async function handleClick(
    req: FastifyRequest,
    reply: FastifyReply,
    campaign: CompiledCampaign,
    d: DomainCfg | null,
  ) {
    const cookies = parseCookies(req.headers.cookie);
    const ip = clientIp(req.ip, req.headers, !!d?.cloudflare_proxy);
    const input = clickInput(
      ip,
      req.headers,
      req.query as Record<string, unknown>,
      hostOf(req),
      originOf(req),
      cookies,
    );
    const { result } = await recordClick(campaign, input, req.headers);
    if (result.visitorCode) {
      const secure = req.protocol === 'https' ? '; Secure' : '';
      reply.header(
        'set-cookie',
        `_aftv=${result.visitorCode}; Max-Age=31536000; Path=/; SameSite=Lax; HttpOnly${secure}`,
      );
    }
    reply.header('x-robots-tag', 'noindex, nofollow');
    return send(req, reply, result.response, result.macros, input.userAgent);
  }

  async function handleLp(req: FastifyRequest, reply: FastifyReply, token: string) {
    const data = verifyLpToken(token, e!.secret);
    if (!data) return notFound(reply);
    const campaign = await e!.config.campaignById(data.campaign);
    if (!campaign) return notFound(reply);
    const saved = (await store.getJson<Record<string, string>>(`lpc:${data.subid}`)) ?? {
      subid: data.subid,
      campaign_id: data.campaign,
    };
    const r = await runLpClick(campaign, data, saved, deps());
    e!.sink.write({
      t: 'lp',
      subid: data.subid,
      at: new Date().toISOString(),
      campaign_id: data.campaign,
      offer_id: r.offer?.id ?? null,
      affiliate_network_id: r.offer?.networkId ?? null,
    });
    return send(req, reply, r.response, null, String(req.headers['user-agent'] ?? ''));
  }

  /**
   * Conversion postback (docs/build/05 §1): queued for the worker and answered at once with
   * 200 "OK" (or the `return` param) so networks do not retry. A wrong key answers 404.
   */
  async function handlePostback(req: FastifyRequest, reply: FastifyReply, key: string) {
    const url = new URL(req.url, 'http://x');
    const params: Record<string, string> = {};
    for (const [k, v] of url.searchParams) params[k] = v;
    let body: string | undefined;
    if (typeof req.body === 'string') {
      body = req.body;
      const trimmed = body.trim();
      if (trimmed.startsWith('{')) {
        try {
          for (const [k, v] of Object.entries(JSON.parse(trimmed) as Record<string, unknown>))
            params[k] = typeof v === 'string' ? v : JSON.stringify(v);
        } catch {
          // not JSON: treated as form data below
        }
      } else for (const [k, v] of new URLSearchParams(trimmed)) params[k] = v;
    } else if (req.body && typeof req.body === 'object') {
      body = JSON.stringify(req.body);
      for (const [k, v] of Object.entries(req.body as Record<string, unknown>))
        params[k] = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
    }
    const expected = e!.config.settings.postbackKey;
    const badKey = !expected || key !== expected;
    e!.sink.write({
      t: 'pb',
      at: new Date().toISOString(),
      ip: req.ip ?? null,
      method: req.method,
      query: url.search.slice(1),
      body: body?.slice(0, 8000),
      params,
      badKey: badKey || undefined,
    });
    if (badKey) return notFound(reply);
    const ret = params.return;
    return reply
      .status(200)
      .type('text/plain; charset=utf-8')
      .header('x-content-type-options', 'nosniff')
      .send(ret ? ret.slice(0, 200) : 'OK');
  }

  async function handle(req: FastifyRequest, reply: FastifyReply) {
    const d = domainFor(req);
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const purpose = String(req.headers['sec-purpose'] ?? req.headers['purpose'] ?? '');
    if (e!.config.settings.ignorePrefetch && /prefetch/i.test(purpose)) return reply.status(204).send();

    // Domain check (docs/build/07 §2): proves the domain reaches this server, also behind Cloudflare.
    const chk = /^\/\.well-known\/aft-check\/([A-Za-z0-9_-]{8,64})$/.exec(p);
    if (chk) {
      return reply
        .type('text/plain')
        .header('cache-control', 'no-store')
        .send(domainCheckAnswer(e!.secret, chk[1]!));
    }
    // Caddy on-demand TLS ask endpoint: answered only to the local Caddy, never through it.
    if (p === '/_caddy/ask') {
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
      if (!local || req.headers['x-forwarded-for']) return notFound(reply);
      const name = String((req.query as Record<string, unknown>).domain ?? '').toLowerCase();
      const ok = /^[a-z0-9.-]{1,253}$/.test(name) && (await e!.config.canIssueCert(name));
      return reply
        .status(ok ? 200 : 403)
        .type('text/plain')
        .send(ok ? 'ok' : 'unknown domain');
    }

    if (d?.https_only && req.protocol === 'http' && hostOf(req) !== 'localhost') {
      return reply.status(301).header('location', `https://${req.host}${req.url}`).send('');
    }

    if (p === '/robots.txt') {
      return reply.type('text/plain').send(`User-agent: *\n${d?.allow_indexing ? 'Allow' : 'Disallow'}: /\n`);
    }
    if (p === '/admin' || p.startsWith('/admin/')) return notFound(reply);

    if (p === '/click_api/v3' || p === '/click_api/v3/') return handleClickApi(req, reply, d);
    if (p === '/js/aft.js') {
      return reply
        .type('application/javascript; charset=utf-8')
        .header('cache-control', 'public, max-age=3600')
        .header('access-control-allow-origin', '*')
        .send(TRACKING_SCRIPT);
    }

    const pb = /^\/([^/]{1,64})\/postback\/?$/.exec(p);
    if (pb) return handlePostback(req, reply, pb[1]!);

    const q = req.query as Record<string, string>;
    if (p === '/' && q._lp && q._token) return handleLp(req, reply, q._token);
    if (p.startsWith('/lp/')) return handleLp(req, reply, p.slice(4));

    const lander = e!.config.settings.landerPath.replace(/\/+$/, '');
    for (const [prefix, root] of [
      [`${lander}/`, 'landers'],
      ['/offer/', 'offers'],
    ] as const) {
      if (p.startsWith(prefix)) {
        const [folder, ...rest] = p.slice(prefix.length).split('/');
        if (!rest.length) return reply.status(301).header('location', `${prefix}${folder}/`).send('');
        const f = await localFile(root, folder ?? '', rest.join('/'));
        if (!f) return notFound(reply);
        return reply
          .type(MIME[path.extname(f.file).toLowerCase()] ?? 'application/octet-stream')
          .header('x-content-type-options', 'nosniff')
          .header('cache-control', 'public, max-age=300')
          .send(f.body);
      }
    }

    let campaign: CompiledCampaign | null = null;
    if (p === '/') {
      campaign = await indexCampaign(d);
    } else {
      const alias = p.slice(1).replace(/\/+$/, '');
      if (alias && !alias.includes('/')) campaign = await e!.config.campaignByAlias(alias);
      if (campaign && campaign.state !== 'active') campaign = await indexCampaign(d);
      else if (!campaign && d?.intercept_404) campaign = await indexCampaign(d);
    }
    if (!campaign) return notFound(reply);
    return handleClick(req, reply, campaign, d);
  }

  app.get('/', handle);
  /** Body of a request signed by the local api, or null when it came from anyone else. */
  const fromLocalApi = (req: FastifyRequest): unknown => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const sig = String(req.headers['x-aft-signature'] ?? '');
    if (!local || req.headers['x-forwarded-for'] || !verifySimulate(e.secret, raw, sig)) return null;
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  };
  // Ask Chrome for the device model and exact OS version, which its user agent hides. Browsers send them
  // from the next request on; Critical-CH would bring them at once but repeats the click.
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('accept-ch', 'Sec-CH-UA-Model, Sec-CH-UA-Platform-Version');
  });
  // Settings → Geo DBs → Test IP.
  app.post('/_aft/test-visitor', async (req, reply) => {
    const body = fromLocalApi(req) as TestVisitorRequest | null;
    if (!body) return notFound(reply);
    return reply.header('cache-control', 'no-store').send(testVisitor(e.config, e.geo ?? null, body));
  });
  // Maintenance → Simulate traffic.
  app.post('/_aft/simulate', async (req, reply) => {
    const body = fromLocalApi(req) as SimulateRequest | null;
    if (!body) return notFound(reply);
    const r = await simulate(e.config, e.geo ?? null, e.secret, body);
    return r ? reply.send(r) : reply.status(404).send({ error: 'campaign not found' });
  });

  app.get('/*', handle);
  app.post('/*', handle);
  app.setNotFoundHandler((_req, reply) => notFound(reply));
  app.setErrorHandler((err, req, reply) => {
    req.log.error({ err }, 'click failed');
    return reply.status(500).type('text/plain').send('');
  });
  return app;
}
