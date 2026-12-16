import { randomBytes } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import tls from 'node:tls';
import type pg from 'pg';
import { domainCheckAnswer } from '@aft/config';

/** Domain check job (docs/build/07 §1–2): DNS, Cloudflare HTTP check, certificate, back-off, ssl_log. */

export type DomainStatus = 'awaiting_dns' | 'requesting_cert' | 'ok' | 'error' | 'suspended';

export interface DomainRow {
  id: string;
  name: string;
  status: DomainStatus;
  error: string | null;
  cloudflare_proxy: boolean;
  dns_provider: string | null;
  cert_expires_at: Date | null;
  check_failures: number;
  ssl_failures: number;
  ssl_blocked_until: Date | null;
}

export interface CertProbe {
  valid: boolean;
  expires: Date | null;
  error?: string;
}

export interface DomainCheckDeps {
  /** This server's public addresses (PUBLIC_IP, comma-separated for IPv4 + IPv6). */
  publicIps: string[];
  secret: string;
  resolve4(name: string): Promise<string[]>;
  resolve6(name: string): Promise<string[]>;
  resolveNs(name: string): Promise<string[]>;
  /** GET http://<name>/.well-known/aft-check/<nonce>; returns the body or null. */
  httpGet(url: string): Promise<string | null>;
  /** TLS handshake with SNI = name against the local Caddy (which issues on demand). */
  probeCert(name: string): Promise<CertProbe>;
  now?: () => Date;
}

/** Failed certificate attempts before the ask endpoint holds a domain back for an hour. */
export const SSL_FAILURE_LIMIT = 5;
const MIN = 60_000;

/** Minutes until the next check (docs/build/07 §2.6). */
export function backoffMinutes(status: DomainStatus, failures: number): number {
  switch (status) {
    case 'awaiting_dns':
      return [1, 5, 30][failures] ?? 360;
    case 'requesting_cert':
      return failures < 3 ? 1 : 5;
    case 'ok':
      return 360;
    case 'error':
      return 30;
    case 'suspended':
      return 360;
  }
}

export function detectDnsProvider(ns: string[]): string | null {
  if (!ns.length) return null;
  const all = ns.join(' ').toLowerCase();
  if (all.includes('cloudflare.com')) return 'cloudflare';
  if (all.includes('registrar-servers.com') || all.includes('namecheaphosting.com')) return 'namecheap';
  return 'other';
}

const code = (err: unknown) => (err as { code?: string })?.code ?? '';
const NO_DATA = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN', 'ENONAME']);

async function lookupAll(
  deps: DomainCheckDeps,
  name: string,
): Promise<{ ips: string[]; servfail: boolean; nxdomain: boolean }> {
  let servfail = false;
  let missing = 0;
  const ips: string[] = [];
  for (const fn of [deps.resolve4, deps.resolve6]) {
    try {
      ips.push(...(await fn.call(deps, name)));
    } catch (err) {
      if (NO_DATA.has(code(err))) missing++;
      else servfail = true;
    }
  }
  return { ips, servfail: servfail && !ips.length, nxdomain: missing === 2 };
}

/** NS records of the name or its nearest parent that has them. */
async function nameServers(deps: DomainCheckDeps, name: string): Promise<string[]> {
  const labels = name.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    try {
      const ns = await deps.resolveNs(labels.slice(i).join('.'));
      if (ns.length) return ns;
    } catch {
      // try the parent
    }
  }
  return [];
}

export interface CheckOutcome {
  status: DomainStatus;
  error: string | null;
  dnsOk: boolean;
  ips: string[];
  dnsProvider: string | null;
  certExpires: Date | null;
  sslFailures: number;
  sslBlockedUntil: Date | null;
}

/** Works out a domain's next state. Pure apart from DNS/HTTP/TLS calls in `deps`. */
export async function evaluateDomain(d: DomainRow, deps: DomainCheckDeps): Promise<CheckOutcome> {
  const now = deps.now?.() ?? new Date();
  const out: CheckOutcome = {
    status: d.status,
    error: null,
    dnsOk: false,
    ips: [],
    dnsProvider: d.dns_provider,
    certExpires: d.cert_expires_at,
    sslFailures: d.ssl_failures,
    sslBlockedUntil: d.ssl_blocked_until && d.ssl_blocked_until > now ? d.ssl_blocked_until : null,
  };
  const expected = deps.publicIps.length ? deps.publicIps.join(', ') : "this server's IP address";

  const dns = await lookupAll(deps, d.name);
  out.ips = dns.ips;
  out.dnsProvider = detectDnsProvider(await nameServers(deps, d.name)) ?? d.dns_provider;
  if (dns.servfail) {
    // A registrar hold (clientHold) or broken DNS: only call it suspended when it repeats.
    if (d.check_failures >= 1 || d.status === 'suspended') {
      return {
        ...out,
        status: 'suspended',
        error:
          'DNS servers fail for this domain. The registrar may have put it on hold (check the domain e-mail).',
      };
    }
    return {
      ...out,
      status: d.status === 'ok' ? 'ok' : 'awaiting_dns',
      error: 'DNS lookup failed, retrying',
    };
  }
  if (!dns.ips.length) {
    return {
      ...out,
      status: 'awaiting_dns',
      error: dns.nxdomain
        ? `The domain does not resolve yet. Add an A record pointing to ${expected}.`
        : `No A record yet. Add an A record pointing to ${expected}.`,
    };
  }

  // Cloudflare (or no known public IP): the router must answer our nonce through the domain.
  const mine = dns.ips.filter((ip) => deps.publicIps.includes(ip));
  if (d.cloudflare_proxy || !deps.publicIps.length) {
    const nonce = randomBytes(12).toString('base64url');
    const body = await deps.httpGet(`http://${d.name}/.well-known/aft-check/${nonce}`);
    if (body?.trim() !== domainCheckAnswer(deps.secret, nonce)) {
      return {
        ...out,
        status: 'awaiting_dns',
        error: d.cloudflare_proxy
          ? 'Cloudflare does not forward this domain to this server yet. Check the A record behind the proxy.'
          : `The domain resolves to ${dns.ips.join(', ')} but does not reach this server yet.`,
      };
    }
  } else if (!mine.length) {
    return {
      ...out,
      status: 'awaiting_dns',
      error: `The A record points to ${dns.ips.join(', ')}. Point it to ${expected}.`,
    };
  } else if (mine.length < dns.ips.length) {
    const others = dns.ips.filter((ip) => !deps.publicIps.includes(ip));
    return {
      ...out,
      status: 'error',
      error: `Domain has A records not pointing to this server: ${others.join(', ')}. Remove them.`,
    };
  }
  out.dnsOk = true;

  if (out.sslBlockedUntil) {
    return {
      ...out,
      status: 'error',
      error: `Request limits exceeded. Certificates are retried after ${out.sslBlockedUntil.toISOString().slice(11, 16)} UTC.`,
    };
  }

  const cert = await deps.probeCert(d.name);
  if (cert.valid) {
    return { ...out, status: 'ok', error: null, certExpires: cert.expires, sslFailures: 0 };
  }
  const failures = d.ssl_failures + 1;
  if (failures >= SSL_FAILURE_LIMIT) {
    return {
      ...out,
      status: 'error',
      error: `Request limits exceeded: no certificate after ${SSL_FAILURE_LIMIT} attempts (${cert.error ?? 'unknown error'}). Retrying in 1 hour.`,
      sslFailures: 0,
      sslBlockedUntil: new Date(now.getTime() + 60 * MIN),
      certExpires: null,
    };
  }
  return {
    ...out,
    status: 'requesting_cert',
    error: cert.error ? `Waiting for the certificate: ${cert.error}` : null,
    sslFailures: failures,
    certExpires: null,
  };
}

/** Checks one domain and stores the result, logging status changes. */
export async function checkDomain(pool: pg.Pool, d: DomainRow, deps: DomainCheckDeps): Promise<CheckOutcome> {
  let o: CheckOutcome;
  try {
    o = await evaluateDomain(d, deps);
  } catch (err) {
    o = {
      status: d.status,
      error: `Check failed: ${err instanceof Error ? err.message : String(err)}`,
      dnsOk: false,
      ips: [],
      dnsProvider: d.dns_provider,
      certExpires: d.cert_expires_at,
      sslFailures: d.ssl_failures,
      sslBlockedUntil: d.ssl_blocked_until,
    };
  }
  const changed = o.status !== d.status;
  const failures = changed || o.status === 'ok' ? 0 : d.check_failures + 1;
  const now = deps.now?.() ?? new Date();
  let next = new Date(now.getTime() + backoffMinutes(o.status, failures) * MIN);
  if (o.sslBlockedUntil && o.sslBlockedUntil > next) next = o.sslBlockedUntil;
  await pool.query(
    `update domains set status = $2, error = $3, dns_ok = $4, resolved_ips = $5::inet[], dns_provider = $6,
            cert_expires_at = $7, ssl_failures = $8, ssl_blocked_until = $9, check_failures = $10,
            next_check_at = $11, last_checked_at = now()
      where id = $1`,
    [
      d.id,
      o.status,
      o.error,
      o.dnsOk,
      o.ips.filter((ip) => isIP(ip)),
      o.dnsProvider,
      o.certExpires,
      o.sslFailures,
      o.sslBlockedUntil,
      failures,
      next,
    ],
  );
  const renewed =
    !changed && o.status === 'ok' && o.certExpires && d.cert_expires_at && o.certExpires > d.cert_expires_at;
  if (changed || renewed) {
    await pool.query('insert into ssl_log (domain_id, domain, event, message) values ($1, $2, $3, $4)', [
      d.id,
      d.name,
      renewed ? 'cert_renewed' : o.status,
      o.error ??
        (o.status === 'ok' ? `Certificate valid until ${o.certExpires?.toISOString().slice(0, 10)}` : null),
    ]);
  }
  if (changed && (o.status === 'error' || o.status === 'suspended')) {
    await pool.query(
      `insert into notifications (user_id, level, title, body, link) values (null, 'error', $1, $2, '/domains?status=error')`,
      [`Domain ${d.name}: ${o.status === 'error' ? 'error' : 'suspended'}`, o.error],
    );
  }
  return o;
}

/** Claims due domains (other workers skip them) and checks them a few at a time. */
export async function checkDueDomains(
  pool: pg.Pool,
  deps: DomainCheckDeps,
  limit = 20,
): Promise<{ checked: number; ok: number }> {
  const due = await pool.query<DomainRow>(
    `update domains set next_check_at = now() + interval '5 minutes'
      where id in (select id from domains where deleted_at is null and next_check_at <= now()
                    order by next_check_at limit $1 for update skip locked)
      returning id::text, name::text, status, error, cloudflare_proxy, dns_provider, cert_expires_at,
                check_failures, ssl_failures, ssl_blocked_until`,
    [limit],
  );
  let ok = 0;
  const queue = [...due.rows];
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        if ((await checkDomain(pool, d, deps)).status === 'ok') ok++;
      }
    }),
  );
  return { checked: due.rows.length, ok };
}

/** Real DNS, HTTP and TLS calls. DNS goes to public resolvers, not the system cache (07 §2.1). */
export function defaultDomainCheckDeps(opts: {
  publicIps: string[];
  secret: string;
  /** Where Caddy listens for TLS, default 127.0.0.1:443. */
  tlsAddr?: string;
}): DomainCheckDeps {
  const resolver = new Resolver({ timeout: 4000, tries: 2 });
  resolver.setServers(['1.1.1.1', '8.8.8.8']);
  const [tlsHost, tlsPort] = (opts.tlsAddr ?? '127.0.0.1:443').split(/:(?=\d+$)/);
  return {
    publicIps: opts.publicIps,
    secret: opts.secret,
    resolve4: (n) => resolver.resolve4(n),
    resolve6: (n) => resolver.resolve6(n),
    resolveNs: (n) => resolver.resolveNs(n),
    async httpGet(url) {
      try {
        const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) });
        return res.ok ? (await res.text()).slice(0, 500) : null;
      } catch {
        return null;
      }
    },
    probeCert: (name) => probeCert(name, tlsHost || '127.0.0.1', Number(tlsPort) || 443),
  };
}

/**
 * Handshakes with SNI = name. Caddy's on-demand TLS issues the certificate during this first
 * handshake (it may take ~30 s), so this both triggers issuance and reads the result.
 */
export function probeCert(name: string, host: string, port: number, timeoutMs = 60_000): Promise<CertProbe> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: name, rejectUnauthorized: false, timeout: timeoutMs });
    const done = (r: CertProbe) => {
      sock.destroy();
      resolve(r);
    };
    sock.once('secureConnect', () => {
      const cert = sock.getPeerCertificate();
      if (!cert || !cert.valid_to) return done({ valid: false, expires: null, error: 'no certificate' });
      const expires = new Date(cert.valid_to);
      const nameOk = !tls.checkServerIdentity(name, cert);
      const issuer = String(cert.issuer?.CN ?? cert.issuer?.O ?? '');
      // Let's Encrypt staging certificates are untrusted but fine for testing.
      const trusted = sock.authorized || /STAGING/i.test(issuer);
      if (!nameOk) return done({ valid: false, expires, error: 'certificate does not match the domain' });
      if (expires.getTime() < Date.now())
        return done({ valid: false, expires, error: 'certificate expired' });
      if (!trusted)
        return done({
          valid: false,
          expires,
          error: `untrusted certificate from ${issuer || 'unknown issuer'}`,
        });
      done({ valid: true, expires });
    });
    sock.once('timeout', () => done({ valid: false, expires: null, error: 'TLS handshake timed out' }));
    sock.once('error', (err) =>
      done({
        valid: false,
        expires: null,
        error:
          code(err) === 'ECONNREFUSED'
            ? `nothing listens on ${host}:${port} (is Caddy running?)`
            : `TLS handshake failed (${code(err) || err.message})`,
      }),
    );
  });
}
