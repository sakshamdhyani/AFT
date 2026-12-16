import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ForbiddenError, NotFoundError, ValidationError } from '@aft/config';
import { can, scope, type ResourceRef } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAuth, requireUser } from '../auth/plugin.js';
import type { AuthUser } from '../auth/user.js';
import { scopeSql } from '../grid/scope-sql.js';
import { idParam, okOut } from './schemas.js';

/**
 * Domains (docs/build/07 §1–4, docs/AFT-UI-spec.md §4.14 and §8.7): bulk add, settings, groups,
 * index campaign, re-check, SSL log. Status columns are written by the worker's check job.
 */

const tags = ['domains'];
const SECTION = 'domains' as const;
const MAX_BULK = 500;

const idStr = z.union([z.string().regex(/^\d+$/), z.number().int().positive()]).transform(String);

const settingsShape = {
  group_id: idStr.nullable(),
  allow_indexing: z.boolean(),
  admin_access: z.boolean(),
  https_only: z.boolean(),
  index_campaign_id: idStr.nullable(),
  intercept_404: z.boolean(),
  cloudflare_proxy: z.boolean(),
  notes: z.string().max(10_000).nullable(),
};
const createBody = z.object({ names: z.string().min(1).max(100_000), ...settingsShape }).partial({
  group_id: true,
  allow_indexing: true,
  admin_access: true,
  https_only: true,
  index_campaign_id: true,
  intercept_404: true,
  cloudflare_proxy: true,
  notes: true,
});
const patchBody = z.object(settingsShape).partial();

const HOST_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** Lower-cases, strips a pasted scheme/path/port, converts IDN to punycode; null if not a hostname. */
export function normalizeDomain(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '');
  s = s.replace(/:\d+$/, '').replace(/\.$/, '');
  if (isIP(s)) return null;
  const ascii = domainToASCII(s);
  return ascii && HOST_RE.test(ascii) ? ascii : null;
}

/** Splits a comma, space or newline separated list into unique valid hostnames. */
export function parseDomainList(text: string): { names: string[]; bad: string[] } {
  const names: string[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    if (!raw.trim()) continue;
    const n = normalizeDomain(raw);
    if (!n) bad.push(raw.trim().slice(0, 80));
    else if (!names.includes(n)) names.push(n);
  }
  return { names, bad };
}

type Row = Record<string, unknown> & {
  id: string;
  name: string;
  group_id: string | null;
  created_by: string | null;
};
const ref = (r: Row): ResourceRef => ({ id: r.id, group_id: r.group_id, created_by: r.created_by });

const SELECT = `
  select e.id::text, e.name::text, e.group_id::text, g.name as "group", e.allow_indexing, e.admin_access, e.https_only,
         e.index_campaign_id::text, c.name as index_campaign, e.intercept_404, e.cloudflare_proxy, e.dns_provider,
         e.status, e.error, e.dns_ok, array(select host(x) from unnest(e.resolved_ips) x) as resolved_ips,
         e.cert_expires_at, e.next_check_at, e.last_checked_at, e.ssl_blocked_until, e.notes, e.created_by::text,
         e.created_at, e.updated_at,
         (select count(*) from campaigns k where k.domain_id = e.id and k.deleted_at is null)::int as campaigns_count
    from domains e
    left join groups g on g.id = e.group_id
    left join campaigns c on c.id = e.index_campaign_id and c.deleted_at is null`;

export function publicIps(): string[] {
  return (process.env.PUBLIC_IP ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const domainRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  const load = async (id: string, user: AuthUser): Promise<Row> => {
    const res = await deps.pool.query<Row>(`${SELECT} where e.id = $1 and e.deleted_at is null`, [id]);
    const row = res.rows[0];
    if (!row || !can(user, 'read', SECTION, ref(row))) throw new NotFoundError('Domain');
    return row;
  };

  const checkRefs = async (data: Record<string, unknown>, before?: Row) => {
    if (data.group_id) {
      const g = await deps.pool.query(`select 1 from groups where id = $1 and kind = 'domain'`, [
        data.group_id,
      ]);
      if (!g.rowCount) throw new ValidationError('Group not found', { group_id: 'Not found' });
    }
    if (data.index_campaign_id) {
      const c = await deps.pool.query('select 1 from campaigns where id = $1 and deleted_at is null', [
        data.index_campaign_id,
      ]);
      if (!c.rowCount) throw new ValidationError('Campaign not found', { index_campaign_id: 'Not found' });
    }
    const idx = 'index_campaign_id' in data ? data.index_campaign_id : before?.index_campaign_id;
    const intercept = 'intercept_404' in data ? data.intercept_404 : before?.intercept_404;
    if (intercept && !idx) {
      throw new ValidationError('Intercept 404 needs an index page campaign', {
        intercept_404: 'Choose an index page first',
      });
    }
  };

  r.get('/domains/server-ip', { preValidation: requireAuth, schema: { tags } }, async () => ({
    ips: publicIps(),
  }));

  r.get(
    '/domains',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        querystring: z.object({
          search: z.string().max(200).optional(),
          group_id: z.string().regex(/^\d+$/).optional(),
          status: z.enum(['awaiting_dns', 'requesting_cert', 'ok', 'error', 'suspended']).optional(),
          dns_provider: z.string().max(40).optional(),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      const s = scope(user, SECTION);
      if (s.kind === 'none') throw new ForbiddenError();
      const params: unknown[] = [];
      const where = ['e.deleted_at is null', scopeSql(s, params, { hasGroup: true, hasCreatedBy: true })];
      const q = req.query;
      if (q.search) {
        params.push(q.search.toLowerCase());
        where.push(`(strpos(e.name::text, $${params.length}) > 0 or e.id::text = $${params.length})`);
      }
      if (q.group_id) {
        params.push(q.group_id);
        where.push(`e.group_id = $${params.length}::bigint`);
      }
      if (q.status) {
        params.push(q.status);
        where.push(`e.status = $${params.length}::domain_status`);
      }
      if (q.dns_provider) {
        params.push(q.dns_provider);
        where.push(`coalesce(e.dns_provider, 'unknown') = $${params.length}`);
      }
      const rows = await deps.pool.query(
        `${SELECT} where ${where.join(' and ')} order by e.name limit 5000`,
        params,
      );
      return { items: rows.rows, server_ips: publicIps() };
    },
  );

  // For pickers (campaign editor): every visible domain with its status.
  r.get('/domains/options', { preValidation: requireAuth, schema: { tags } }, async (req) => {
    const user = requireUser(req);
    // Campaign editors pick domains even without the Domains section.
    if (scope(user, SECTION).kind === 'none' && scope(user, 'campaigns').kind === 'none')
      throw new ForbiddenError();
    const rows = await deps.pool.query(
      `select id::text, name::text as name, status, https_only from domains where deleted_at is null order by name`,
    );
    return { items: rows.rows };
  });

  r.get('/domains/:id', { preValidation: requireAuth, schema: { tags, params: idParam } }, async (req) =>
    load(req.params.id, requireUser(req)),
  );

  r.get(
    '/domains/:id/ssl-log',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req) => {
      await load(req.params.id, requireUser(req));
      const rows = await deps.pool.query(
        `select id::text, created_at, event, message from ssl_log where domain_id = $1 order by id desc limit 100`,
        [req.params.id],
      );
      return { items: rows.rows };
    },
  );

  r.post(
    '/domains',
    { preValidation: requireAuth, schema: { tags, body: createBody } },
    async (req, reply) => {
      const user = requireUser(req);
      if (!can(user, 'create', SECTION)) throw new ForbiddenError();
      const { names: text, ...settings } = req.body;
      const { names, bad } = parseDomainList(text);
      if (bad.length) {
        throw new ValidationError(`Not a valid domain: ${bad.slice(0, 5).join(', ')}`, {
          names: 'Invalid domain',
        });
      }
      if (!names.length) throw new ValidationError('Enter at least one domain', { names: 'Required' });
      if (names.length > MAX_BULK) throw new ValidationError(`Add up to ${MAX_BULK} domains at a time`);
      await checkRefs(settings);
      const existing = await deps.pool.query<{ name: string; deleted: boolean }>(
        `select name::text, deleted_at is not null as deleted from domains where name = any($1::citext[])`,
        [names],
      );
      const active = existing.rows.filter((x) => !x.deleted).map((x) => x.name);
      const archived = new Set(existing.rows.filter((x) => x.deleted).map((x) => x.name));
      const created: Row[] = [];
      const client = await deps.pool.connect();
      try {
        await client.query('begin');
        for (const name of names) {
          if (active.includes(name)) continue;
          const vals = [
            name,
            settings.group_id ?? null,
            settings.allow_indexing ?? false,
            settings.admin_access ?? false,
            settings.https_only ?? true,
            settings.index_campaign_id ?? null,
            settings.intercept_404 ?? false,
            settings.cloudflare_proxy ?? false,
            settings.notes ?? null,
            user.id,
          ];
          // A domain in the archive is brought back with the new settings and a fresh check.
          const res = archived.has(name)
            ? await client.query<{ id: string }>(
                `update domains set deleted_at = null, group_id = $2, allow_indexing = $3, admin_access = $4, https_only = $5,
                 index_campaign_id = $6, intercept_404 = $7, cloudflare_proxy = $8, notes = $9, created_by = $10,
                 status = 'awaiting_dns', error = null, dns_ok = false, check_failures = 0, ssl_failures = 0,
                 ssl_blocked_until = null, next_check_at = now(), updated_at = now()
               where name = $1 returning id::text`,
                vals,
              )
            : await client.query<{ id: string }>(
                `insert into domains (name, group_id, allow_indexing, admin_access, https_only, index_campaign_id,
                 intercept_404, cloudflare_proxy, notes, created_by)
               values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id::text`,
                vals,
              );
          created.push({ id: res.rows[0]!.id, name } as Row);
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
      for (const c of created) {
        await audit(deps, req, {
          action: 'create',
          resource: 'domain',
          resource_id: c.id,
          after: { name: c.name, ...settings },
        });
      }
      return reply
        .status(201)
        .send({ created: created.map((c) => ({ id: c.id, name: c.name })), skipped: active });
    },
  );

  r.patch(
    '/domains/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, body: patchBody } },
    async (req) => {
      const user = requireUser(req);
      const before = await load(req.params.id, user);
      if (!can(user, 'update', SECTION, ref(before))) throw new ForbiddenError();
      const data = { ...(req.body as Record<string, unknown>) };
      // Removing the index page turns Intercept 404 off with it.
      if ('index_campaign_id' in data && !data.index_campaign_id && !('intercept_404' in data))
        data.intercept_404 = false;
      await checkRefs(data, before);
      const cols = Object.keys(data).filter((k) => data[k] !== undefined);
      if (cols.length) {
        const sets = cols.map((c, i) => `"${c}" = $${i + 2}`);
        // Turning the Cloudflare proxy on or off changes how DNS is checked: check again now.
        if ('cloudflare_proxy' in data && data.cloudflare_proxy !== before.cloudflare_proxy)
          sets.push(`next_check_at = now(), check_failures = 0`);
        await deps.pool.query(`update domains set ${sets.join(', ')}, updated_at = now() where id = $1`, [
          before.id,
          ...cols.map((c) => data[c]),
        ]);
      }
      const after = await load(before.id, user);
      await audit(deps, req, { action: 'update', resource: 'domain', resource_id: before.id, before, after });
      return after;
    },
  );

  r.delete(
    '/domains/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const user = requireUser(req);
      const row = await load(req.params.id, user);
      if (!can(user, 'delete', SECTION, ref(row))) throw new ForbiddenError();
      await deps.pool.query('update domains set deleted_at = now() where id = $1', [row.id]);
      await audit(deps, req, { action: 'delete', resource: 'domain', resource_id: row.id, before: row });
      return { ok: true as const };
    },
  );

  r.post(
    '/domains/bulk',
    {
      preValidation: requireAuth,
      schema: {
        tags,
        body: z.object({
          ids: z.array(idStr).min(1).max(1000),
          action: z.enum(['delete', 'check', 'move_group']),
          group_id: idStr.nullable().optional(),
        }),
      },
    },
    async (req) => {
      const user = requireUser(req);
      const { ids, action } = req.body;
      const rows = await deps.pool.query<Row>(
        `select id::text, name::text, group_id::text, created_by::text from domains where id = any($1::bigint[]) and deleted_at is null`,
        [ids],
      );
      if (rows.rows.length !== new Set(ids).size) throw new NotFoundError('Domain');
      const perm = action === 'delete' ? 'delete' : action === 'check' ? 'read' : 'update';
      for (const row of rows.rows) if (!can(user, perm, SECTION, ref(row))) throw new ForbiddenError();
      const list = rows.rows.map((x) => x.id);
      if (action === 'delete') {
        await deps.pool.query('update domains set deleted_at = now() where id = any($1::bigint[])', [list]);
      } else if (action === 'check') {
        await deps.pool.query(
          'update domains set next_check_at = now(), check_failures = 0 where id = any($1::bigint[])',
          [list],
        );
      } else {
        const gid = req.body.group_id ?? null;
        await checkRefs({ group_id: gid });
        await deps.pool.query(
          'update domains set group_id = $2, updated_at = now() where id = any($1::bigint[])',
          [list, gid],
        );
      }
      if (action !== 'check')
        await audit(deps, req, {
          action: `bulk_${action}`,
          resource: 'domain',
          after: { ids: list, group_id: req.body.group_id },
        });
      return { ok: true as const, affected: list.length };
    },
  );
};

/**
 * Per-domain admin access (docs/build/07 §3): a request for /admin on a domain whose
 * "Admin dashboard" is set to Deny gets 404. The server IP and unknown hosts always allow it,
 * so the user cannot lock themselves out.
 */
export function adminHostGuard(deps: AppDeps): (host: string) => Promise<boolean> {
  let cache: { at: number; denied: Set<string>; byIp: boolean } | null = null;
  return async (host: string) => {
    const name = host
      .toLowerCase()
      .replace(/:\d+$/, '')
      .replace(/^\[|\]$/g, '');
    if (!name || name === 'localhost' || isLoopback(name)) return true;
    if (!cache || Date.now() - cache.at > 5000) {
      const [r, s] = await Promise.all([
        deps.pool.query<{ name: string }>(
          'select name::text from domains where deleted_at is null and not admin_access',
        ),
        deps.pool.query<{ value: unknown }>(`select value from settings where key = 'main.admin_by_ip'`),
      ]);
      cache = {
        at: Date.now(),
        denied: new Set(r.rows.map((x) => x.name)),
        byIp: s.rows[0]?.value !== false,
      };
    }
    // Settings → Main → "Admin dashboard accessible by IP"; loopback always works (SSH tunnel).
    if (isIP(name)) return cache.byIp;
    return !cache.denied.has(name);
  };
}

export function isLoopback(host: string): boolean {
  return host === '::1' || /^127\./.test(host) || host === '::ffff:127.0.0.1';
}
