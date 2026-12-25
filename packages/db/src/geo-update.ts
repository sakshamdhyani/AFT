import type pg from 'pg';
import { decryptText } from '@aft/config';
import {
  downloadGeoDb,
  dropOldCopies,
  FOLDER_DBS,
  folderFile,
  GEO_DB_BY_CODE,
  GEO_DBS,
  installFromFolder,
  type GeoDbDef,
} from '@aft/geo';

/** Geo DB rows for every database in the registry; keeps what the user set (key, files, status). */
export async function seedGeoDbs(pool: pg.Pool | pg.PoolClient): Promise<void> {
  for (const d of GEO_DBS) {
    await pool.query(
      `insert into geo_dbs (code, name, fields, status) values ($1, $2, $3, $4)
       on conflict (code) do update set name = excluded.name, fields = excluded.fields`,
      [d.code, d.name, d.fields, d.source === 'ip2location' ? 'no_key' : 'not_installed'],
    );
  }
}

interface GeoRow {
  code: string;
  status: string;
  license_key: string | null;
  file_path: string | null;
  updated_at: Date | null;
  checked_at: Date | null;
  update_requested_at: Date | null;
}

const DAY = 86_400_000;

/** Whether the worker should download this database now (docs/build/07 §5.4). */
export function geoUpdateDue(def: GeoDbDef, row: GeoRow, now: Date): boolean {
  if (row.status === 'downloading' || def.source === 'upload' || def.source === 'folder') return false;
  if (row.update_requested_at) return true;
  if (def.source === 'ip2location' && !row.license_key) return false;
  // After a failure, wait 6 hours before trying again on our own.
  if (row.status === 'error' && row.checked_at && now.getTime() - row.checked_at.getTime() < 6 * 3_600_000)
    return false;
  if (!row.file_path) return def.recommended === true || !!row.license_key;
  return !row.updated_at || now.getTime() - row.updated_at.getTime() >= def.updateDays * DAY;
}

/**
 * Downloads due databases, one at a time: verify, move into place, update the row; the router
 * picks the new file up through the config epoch. A failure keeps the old file in use, sets status
 * `error` and raises a notification.
 */
export async function runGeoUpdates(
  pool: pg.Pool,
  opts: {
    dataDir: string;
    key: Buffer;
    requestedOnly?: boolean;
    fetch?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: Date;
  },
): Promise<{ updated: string[]; failed: { code: string; error: string }[] }> {
  const now = opts.now ?? new Date();
  const rows = await pool.query<GeoRow>(
    `select code, status, license_key, file_path, updated_at, checked_at, update_requested_at from geo_dbs
      ${opts.requestedOnly ? 'where update_requested_at is not null' : ''} order by code`,
  );
  const updated: string[] = [];
  const failed: { code: string; error: string }[] = [];
  for (const row of rows.rows) {
    const def = GEO_DB_BY_CODE.get(row.code);
    if (!def || !geoUpdateDue(def, row, now)) continue;
    const claim = await pool.query(
      `update geo_dbs set status = 'downloading', update_requested_at = null, checked_at = now()
        where code = $1 and status <> 'downloading'`,
      [row.code],
    );
    if (!claim.rowCount) continue;
    const token = row.license_key ? decryptText(row.license_key, opts.key) : null;
    try {
      if (row.license_key && !token)
        throw new Error('The saved token cannot be read (ENCRYPTION_KEY changed). Enter it again.');
      const r = await downloadGeoDb(def, { dataDir: opts.dataDir, token, fetch: opts.fetch, now });
      await pool.query(
        `update geo_dbs set status = 'ok', error = null, file_path = $2, version = $3, file_size = $4, updated_at = now()
          where code = $1`,
        [row.code, r.file, r.version, r.size],
      );
      updated.push(row.code);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await pool.query(`update geo_dbs set status = 'error', error = $2 where code = $1`, [row.code, error]);
      await pool.query(
        `insert into notifications (user_id, level, title, body, link)
         values (null, 'error', $1, $2, '/settings/geo_dbs')`,
        [`Geo DB update failed: ${def.name}`, error],
      );
      failed.push({ code: row.code, error });
    }
  }
  return { updated, failed };
}

/** Folder files that failed, by code: tried again when the file, its .crc or its permissions change. */
const refused = new Map<string, string>();

/**
 * Installs new or changed files from the IP files folder. Routers switch to the copy through the
 * config epoch. A bad file leaves the installed one in use, and a deleted one too.
 */
export async function syncIpFiles(
  pool: pg.Pool,
  opts: { dataDir: string; filesDir: string; now?: number },
): Promise<{ updated: string[]; failed: { code: string; error: string }[] }> {
  const updated: string[] = [];
  const failed: { code: string; error: string }[] = [];
  const rows = await pool.query<{ code: string; version: string | null; file_path: string | null }>(
    'select code, version, file_path from geo_dbs where code = any($1::text[])',
    [FOLDER_DBS.map((d) => d.code)],
  );
  const installed = new Map(rows.rows.map((r) => [r.code, r.file_path ? r.version : null]));
  for (const def of FOLDER_DBS) {
    const file = await folderFile(opts.filesDir, def, opts.now);
    if (!file?.settled || !installed.has(def.code) || installed.get(def.code) === file.version) continue;
    if (refused.get(def.code) === file.stamp) continue;
    let res;
    try {
      res = await installFromFolder(def, file, opts);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await pool.query(
        `update geo_dbs set status = 'error', error = $2, checked_at = now() where code = $1`,
        [def.code, error],
      );
      await pool.query(
        `insert into notifications (user_id, level, title, body, link)
         values (null, 'error', $1, $2, '/settings/geo_dbs')`,
        [`IP file not used: ${def.name}`, error],
      );
      refused.set(def.code, file.stamp);
      failed.push({ code: def.code, error });
      continue;
    }
    await pool.query(
      `update geo_dbs set status = 'ok', error = null, file_path = $2, version = $3, file_size = $4,
              updated_at = now(), checked_at = now() where code = $1`,
      [def.code, res.file, res.version, res.size],
    );
    refused.delete(def.code);
    await dropOldCopies(opts.dataDir, def).catch(() => undefined);
    updated.push(def.code);
  }
  return { updated, failed };
}

/** A download cut short by a restart leaves `downloading`; put such rows back. */
export async function resetStuckGeoDownloads(pool: pg.Pool): Promise<void> {
  await pool.query(
    `update geo_dbs set status = case when file_path is not null then 'ok'
                                      when license_key is null and code like 'ip2%' then 'no_key'
                                      else 'not_installed' end,
            update_requested_at = coalesce(update_requested_at, now())
      where status = 'downloading'`,
  );
}
