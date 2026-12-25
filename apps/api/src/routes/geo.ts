import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  appSecret,
  ConflictError,
  encryptionKey,
  encryptText,
  env,
  ForbiddenError,
  NotFoundError,
  resolveIpFilesDir,
  ValidationError,
} from '@aft/config';
import {
  DEFAULT_FIELD_SOURCES,
  folderFile,
  GEO_DB_BY_CODE,
  GEO_DBS,
  GEO_FIELD_LABELS,
  GEO_FIELDS,
  GeoDb,
  GeoInstallError,
  installGeoFile,
  type FieldSources,
  type GeoDbEntry,
} from '@aft/geo';
import { sectionPermission } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth, requireUser } from '../auth/plugin.js';
import { signSimulate } from './maintenance.js';
import { idParam, okOut } from './schemas.js';

/**
 * Settings → Geo DBs (docs/build/07 §5, UI spec §4.16 and §8.8) and Maintenance → Geo profiles
 * (07 §5.5, UI spec §4.17). Downloads run in the worker; uploads are checked and installed here.
 */

const codeParam = z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/) });
const UPLOAD_LIMIT = 2 * 1024 ** 3;

interface GeoRowOut {
  code: string;
  status: string;
  error: string | null;
  version: string | null;
  file_path: string | null;
  file_size: string | null;
  updated_at: string | null;
  checked_at: string | null;
  update_requested_at: string | null;
  has_key: boolean;
}

async function fieldSources(deps: AppDeps): Promise<FieldSources> {
  const r = await deps.pool.query<{ value: FieldSources }>(
    `select value from settings where key = 'geo.field_sources'`,
  );
  return { ...DEFAULT_FIELD_SOURCES, ...(r.rows[0]?.value ?? {}) };
}

export const geoRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['geo'];
  const key = () => encryptionKey(deps.dataDir);

  // One set of readers for Test IP, brought in line with the installed files on each use.
  let geo: GeoDb | null = null;
  const lookupDb = async () => {
    const rows = await deps.pool.query<GeoDbEntry>(
      'select code, file_path from geo_dbs where file_path is not null',
    );
    geo ??= new GeoDb(deps.dataDir, 5000, false);
    geo.sync(rows.rows, await fieldSources(deps));
    return geo;
  };
  app.addHook('onClose', async () => geo?.close());

  r.get('/geo-dbs', { preValidation: requireAdmin, schema: { tags } }, async () => {
    const rows = await deps.pool.query<GeoRowOut>(
      `select code, status, error, version, file_path, file_size::text, updated_at, checked_at, update_requested_at,
              license_key is not null as has_key
         from geo_dbs`,
    );
    const byCode = new Map(rows.rows.map((x) => [x.code, x]));
    const sources = await fieldSources(deps);
    return {
      items: GEO_DBS.map((d) => {
        const row = byCode.get(d.code);
        return {
          code: d.code,
          name: d.name,
          fields: d.fields,
          source: d.source,
          folder_path: d.folderPath ? path.join(resolveIpFilesDir(deps.dataDir), d.folderPath) : null,
          needs_key: d.source === 'ip2location',
          recommended: !!d.recommended,
          paid: !!d.paid,
          note: d.note,
          attribution: d.attribution ?? null,
          update_days: d.updateDays,
          used_for: GEO_FIELDS.filter((f) => sources[f] === d.code),
          status: row?.status ?? 'not_installed',
          error: row?.error ?? null,
          version: row?.version ?? null,
          file_path: row?.file_path ?? null,
          file_size: row?.file_size ? Number(row.file_size) : null,
          updated_at: row?.updated_at ?? null,
          checked_at: row?.checked_at ?? null,
          update_requested: !!row?.update_requested_at,
          has_key: !!row?.has_key,
        };
      }),
      ip_files_dir: resolveIpFilesDir(deps.dataDir),
      fields: GEO_FIELDS.map((f) => ({ key: f, label: GEO_FIELD_LABELS[f] })),
    };
  });

  const def = (code: string) => {
    const d = GEO_DB_BY_CODE.get(code);
    if (!d) throw new NotFoundError('Geo database');
    return d;
  };

  r.patch(
    '/geo-dbs/:code',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        params: codeParam,
        body: z.object({ license_key: z.string().trim().max(500).nullable() }),
      },
    },
    async (req) => {
      const d = def(req.params.code);
      if (d.source !== 'ip2location') throw new ValidationError('This database needs no key');
      const k = req.body.license_key || null;
      await deps.pool.query(
        `update geo_dbs set license_key = $2,
                status = case when $2::text is null and file_path is null then 'no_key'
                              when status = 'no_key' then 'not_installed' else status end,
                error = null,
                update_requested_at = case when $2::text is not null then now() else null end
          where code = $1`,
        [d.code, k ? encryptText(k, key()) : null],
      );
      await audit(deps, req, {
        action: 'update',
        resource: 'geo_db',
        resource_id: null,
        after: { code: d.code, key: k ? 'set' : 'removed' },
      });
      return { ok: true as const };
    },
  );

  r.post(
    '/geo-dbs/:code/update',
    { preValidation: requireAdmin, schema: { tags, params: codeParam, response: { 200: okOut } } },
    async (req) => {
      const d = def(req.params.code);
      if (d.source === 'folder')
        throw new ValidationError('Copy the new file into the IP files folder; AFT picks it up by itself');
      if (d.source === 'upload') throw new ValidationError('Upload a file to install this database');
      const row = await deps.pool.query<{ has_key: boolean; status: string }>(
        'select license_key is not null as has_key, status from geo_dbs where code = $1',
        [d.code],
      );
      if (d.source === 'ip2location' && !row.rows[0]?.has_key)
        throw new ValidationError('Add your IP2Location download token first');
      if (row.rows[0]?.status === 'downloading') throw new ConflictError('A download is already running');
      await deps.pool.query('update geo_dbs set update_requested_at = now() where code = $1', [d.code]);
      await audit(deps, req, { action: 'update_now', resource: 'geo_db', after: { code: d.code } });
      return { ok: true as const };
    },
  );

  r.post(
    '/geo-dbs/:code/upload',
    { preValidation: requireAdmin, schema: { tags, params: codeParam } },
    async (req) => {
      const d = def(req.params.code);
      if (d.source === 'folder')
        throw new ValidationError('Copy this file into the IP files folder on the server instead');
      if (!req.isMultipart())
        throw new ValidationError('Send the file as multipart/form-data (field "file")');
      const file = await req.file({ limits: { fileSize: UPLOAD_LIMIT, files: 1 } });
      if (!file) throw new ValidationError('No file uploaded');
      const dir = path.join(deps.dataDir, 'geo', d.code);
      await mkdir(dir, { recursive: true });
      const tmp = path.join(dir, `.up-${randomBytes(6).toString('hex')}`);
      try {
        await pipeline(file.file, createWriteStream(tmp));
        if (file.file.truncated) throw new ValidationError('The file is larger than 2 GB');
        const res = await installGeoFile(d, tmp, {
          dataDir: deps.dataDir,
          version: `upload ${new Date().toISOString().slice(0, 10)}`,
        });
        await deps.pool.query(
          `update geo_dbs set status = 'ok', error = null, file_path = $2, version = $3, file_size = $4, updated_at = now()
            where code = $1`,
          [d.code, res.file, res.version, res.size],
        );
        await audit(deps, req, {
          action: 'upload',
          resource: 'geo_db',
          after: { code: d.code, file: res.file, size: res.size },
        });
        return { ok: true as const, ...res };
      } catch (err) {
        if (err instanceof GeoInstallError) throw new ValidationError(err.message, { file: err.message });
        throw err;
      } finally {
        await rm(tmp, { force: true });
      }
    },
  );

  r.delete(
    '/geo-dbs/:code/file',
    { preValidation: requireAdmin, schema: { tags, params: codeParam, response: { 200: okOut } } },
    async (req) => {
      const d = def(req.params.code);
      if (d.source === 'folder' && (await folderFile(resolveIpFilesDir(deps.dataDir), d)))
        throw new ConflictError('Delete the file from the IP files folder first, or AFT installs it again');
      await deps.pool.query(
        `update geo_dbs set file_path = null, version = null, file_size = null, error = null, update_requested_at = null,
                status = case when $2 and license_key is null then 'no_key' else 'not_installed' end
          where code = $1`,
        [d.code, d.source === 'ip2location'],
      );
      // Files stay on disk for 30 s worth of open readers; the next install prunes them.
      await audit(deps, req, { action: 'remove_file', resource: 'geo_db', after: { code: d.code } });
      return { ok: true as const };
    },
  );

  r.get('/geo-dbs/settings', { preValidation: requireAdmin, schema: { tags } }, async () => ({
    field_sources: await fieldSources(deps),
  }));

  r.put(
    '/geo-dbs/settings',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          field_sources: z.partialRecord(z.enum(GEO_FIELDS), z.string().max(40).nullable()),
        }),
      },
    },
    async (req) => {
      const next: FieldSources = { ...(await fieldSources(deps)) };
      for (const [field, code] of Object.entries(req.body.field_sources) as [
        keyof FieldSources,
        string | null,
      ][]) {
        if (code !== null && !GEO_DB_BY_CODE.get(code)?.fields.includes(field))
          throw new ValidationError(`${code} has no ${field} data`, {
            [field]: 'This database has no such field',
          });
        next[field] = code;
      }
      await deps.pool.query(
        `insert into settings (key, value) values ('geo.field_sources', $1::jsonb)
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [JSON.stringify(next)],
      );
      await audit(deps, req, {
        action: 'update',
        resource: 'settings',
        after: { 'geo.field_sources': next },
      });
      return { field_sources: next };
    },
  );

  r.get(
    '/geo-lookup',
    {
      preValidation: requireAdmin,
      schema: { tags, querystring: z.object({ ip: z.string().trim().max(64) }) },
    },
    async (req) => {
      const ip = req.query.ip;
      if (!isIP(ip)) throw new ValidationError('Enter an IPv4 or IPv6 address', { ip: 'Invalid IP' });
      const g = await lookupDb();
      return {
        ip,
        result: g.lookup(ip),
        databases: g.lookupEach(ip).map((x) => ({ ...x, name: GEO_DB_BY_CODE.get(x.code)?.name ?? x.code })),
        errors: Object.fromEntries(g.errors),
      };
    },
  );

  // Test IP: what a click from this visitor would be saved with. The router answers, so it is the same
  // code, files and bot settings as for real clicks. Nothing is stored; the IP stays out of the URL.
  r.post(
    '/geo-test',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          ip: z.string().trim().max(64),
          user_agent: z.string().trim().max(1024).default(''),
          referrer: z.string().trim().max(2048).default(''),
          language: z.string().trim().max(200).default(''),
        }),
      },
    },
    async (req, reply) => {
      if (!isIP(req.body.ip) || req.body.ip.includes('%'))
        throw new ValidationError('Enter an IPv4 or IPv6 address', { ip: 'Invalid IP' });
      const payload = JSON.stringify(req.body);
      const cfg = env();
      const res = await fetch(`http://${cfg.ROUTER_HOST}:${cfg.ROUTER_PORT}/_aft/test-visitor`, {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          'x-aft-signature': signSimulate(appSecret(deps.dataDir, cfg.APP_SECRET), payload),
        },
        body: payload,
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (!res) throw new ValidationError('The click router is not running; start it and try again');
      if (!res.ok) throw new ValidationError(`The router answered ${res.status}`);
      const out = (await res.json()) as {
        ip: string;
        details: Record<string, unknown> & { geoSources?: Record<string, string> | null };
        databases: { code: string; answer: Record<string, unknown>; error?: string }[];
      };
      const name = (code: string) => {
        const d = GEO_DB_BY_CODE.get(code);
        return d?.folderPath?.split('/').at(-1) ?? d?.name ?? code;
      };
      void reply.header('cache-control', 'no-store');
      return {
        ip: out.ip,
        details: out.details,
        from: Object.fromEntries(Object.entries(out.details.geoSources ?? {}).map(([k, c]) => [k, name(c)])),
        databases: out.databases.map((d) => ({ ...d, name: name(d.code) })),
      };
    },
  );

  // ---- Geo profiles: named country sets used by the Country flow filter.

  const profileBody = z.object({
    name: z.string().trim().min(1, 'Required').max(100),
    countries: z
      .array(
        z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .transform((c) => c.toUpperCase()),
      )
      .min(1, 'Pick at least one country')
      .max(250)
      .transform((a) => [...new Set(a)].sort()),
  });

  const canReadProfiles = (req: { user?: unknown }) => {
    const user = requireUser(req as never);
    if (user.role !== 'admin' && sectionPermission(user, 'campaigns').level === 'none')
      throw new ForbiddenError();
  };

  /** Flows whose filters use the profile. */
  const profileUsers = async (id: string) =>
    (
      await deps.pool.query<{ id: string; name: string; campaign: string }>(
        `select f.id::text, f.name, c.name as campaign from flows f join campaigns c on c.id = f.campaign_id
          where f.deleted_at is null and c.deleted_at is null and exists (
            select 1 from jsonb_array_elements(f.filters) x, jsonb_array_elements_text(coalesce(x->'geo_profile_ids', '[]')) p
             where p = $1)
          limit 20`,
        [id],
      )
    ).rows;

  r.get('/geo-profiles', { preValidation: requireAuth, schema: { tags } }, async (req) => {
    canReadProfiles(req);
    const rows = await deps.pool.query(
      `select id::text, name, array(select trim(x) from unnest(countries) x) as countries, is_preset
         from geo_profiles order by is_preset desc, lower(name)`,
    );
    return { items: rows.rows };
  });

  r.get(
    '/geo-profiles/:id',
    { preValidation: requireAuth, schema: { tags, params: idParam } },
    async (req) => {
      canReadProfiles(req);
      const row = await deps.pool.query(
        `select id::text, name, array(select trim(x) from unnest(countries) x) as countries, is_preset from geo_profiles where id = $1`,
        [req.params.id],
      );
      if (!row.rows[0]) throw new NotFoundError('Geo profile');
      return { ...row.rows[0], used_by: await profileUsers(req.params.id) };
    },
  );

  const nameTaken = async (name: string, id?: string) => {
    const r2 = await deps.pool.query(
      'select 1 from geo_profiles where lower(name) = lower($1) and ($2::bigint is null or id <> $2)',
      [name, id ?? null],
    );
    if (r2.rowCount) throw new ValidationError('A profile with this name exists', { name: 'Already used' });
  };

  r.post(
    '/geo-profiles',
    { preValidation: requireAdmin, schema: { tags, body: profileBody } },
    async (req, reply) => {
      await nameTaken(req.body.name);
      const row = await deps.pool.query<{ id: string }>(
        'insert into geo_profiles (name, countries) values ($1, $2) returning id::text',
        [req.body.name, req.body.countries],
      );
      await audit(deps, req, {
        action: 'create',
        resource: 'geo_profile',
        resource_id: row.rows[0]!.id,
        after: req.body,
      });
      return reply.status(201).send({ id: row.rows[0]!.id, ...req.body, is_preset: false });
    },
  );

  r.patch(
    '/geo-profiles/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, body: profileBody } },
    async (req) => {
      const before = await deps.pool.query(
        'select id::text, name, countries from geo_profiles where id = $1',
        [req.params.id],
      );
      if (!before.rows[0]) throw new NotFoundError('Geo profile');
      await nameTaken(req.body.name, req.params.id);
      // Campaigns compile profiles into their country lists; the config epoch makes routers recompile.
      await deps.pool.query('update geo_profiles set name = $2, countries = $3 where id = $1', [
        req.params.id,
        req.body.name,
        req.body.countries,
      ]);
      await audit(deps, req, {
        action: 'update',
        resource: 'geo_profile',
        resource_id: req.params.id,
        before: before.rows[0],
        after: req.body,
      });
      return { id: req.params.id, ...req.body };
    },
  );

  r.delete(
    '/geo-profiles/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const used = await profileUsers(req.params.id);
      if (used.length)
        throw new ConflictError(
          `Used by ${used.map((u) => `${u.campaign} › ${u.name}`).join(', ')}. Remove it from those filters first.`,
        );
      const del = await deps.pool.query('delete from geo_profiles where id = $1 returning name', [
        req.params.id,
      ]);
      if (!del.rowCount) throw new NotFoundError('Geo profile');
      await audit(deps, req, {
        action: 'delete',
        resource: 'geo_profile',
        resource_id: req.params.id,
        before: del.rows[0],
      });
      return { ok: true as const };
    },
  );
};
