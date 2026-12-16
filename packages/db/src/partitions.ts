import { rm } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/**
 * Daily `clicks` partitions (docs/build/02 §6.1): creates today − 1 … today + 7. When rows
 * for a day already sit in the default partition, they are moved into the new partition.
 */
export async function ensureClickPartitions(pool: pg.Pool, now = new Date(), ahead = 7): Promise<string[]> {
  const created: string[] = [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = -1; i <= ahead; i++) {
    const from = addDays(today, i);
    const name = `clicks_${day(from).replace(/-/g, '_')}`;
    const exists = await pool.query('select 1 from pg_class where relname = $1', [name]);
    if (exists.rowCount) continue;
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`create table ${name} (like clicks including defaults)`);
      await client.query(
        `with moved as (delete from clicks_default where created_at >= $1 and created_at < $2 returning *) insert into ${name} select * from moved`,
        [from.toISOString(), addDays(from, 1).toISOString()],
      );
      await client.query(
        `alter table clicks attach partition ${name} for values from ('${from.toISOString()}') to ('${addDays(from, 1).toISOString()}')`,
      );
      await client.query('commit');
      created.push(name);
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
  return created;
}

/** Monthly `conversions` partitions: last month … next month (`conversions_YYYY_MM`). */
export async function ensureConversionPartitions(pool: pg.Pool, now = new Date()): Promise<string[]> {
  const created: string[] = [];
  for (let i = -1; i <= 1; i++) {
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1));
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const name = `conversions_${from.toISOString().slice(0, 7).replace('-', '_')}`;
    const exists = await pool.query('select 1 from pg_class where relname = $1', [name]);
    if (exists.rowCount) continue;
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`create table ${name} (like conversions including defaults including constraints)`);
      await client.query(
        `with moved as (delete from conversions_default where created_at >= $1 and created_at < $2 returning *)
         insert into ${name} overriding system value select * from moved`,
        [from.toISOString(), to.toISOString()],
      );
      await client.query(
        `alter table conversions attach partition ${name} for values from ('${from.toISOString()}') to ('${to.toISOString()}')`,
      );
      await client.query('commit');
      created.push(name);
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
  return created;
}

/** Drops click partitions older than the retention setting; trims short-lived logs. */
export async function retention(
  pool: pg.Pool,
  now = new Date(),
): Promise<{ dropped: string[]; logs: number }> {
  const s = await pool.query<{ value: number }>(
    `select value from settings where key = 'system.stats_retention_days'`,
  );
  const days = Number(s.rows[0]?.value ?? 365) || 365;
  const cutoff = day(addDays(now, -days)).replace(/-/g, '_');
  const parts = await pool.query<{ name: string }>(
    `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid join pg_class p on p.oid = i.inhparent
     where p.relname = 'clicks' and c.relname ~ '^clicks_\\d{4}_\\d{2}_\\d{2}$'`,
  );
  const dropped: string[] = [];
  for (const { name } of parts.rows) {
    if (name.slice(7) < cutoff) {
      await pool.query(`drop table ${name}`);
      dropped.push(name);
    }
  }
  const convCutoff = addDays(now, -days).toISOString().slice(0, 7).replace('-', '_');
  const convParts = await pool.query<{ name: string }>(
    `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid join pg_class p on p.oid = i.inhparent
     where p.relname = 'conversions' and c.relname ~ '^conversions_\\d{4}_\\d{2}$'`,
  );
  for (const { name } of convParts.rows) {
    if (name.slice(12) < convCutoff) {
      await pool.query(`drop table ${name}`);
      dropped.push(name);
    }
  }
  await pool.query('delete from conversion_keys where conversion_created_at < $1', [
    addDays(now, -days).toISOString(),
  ]);
  await pool.query(`delete from postback_log where received_at < now() - interval '30 days'`);
  await pool.query(`delete from s2s_postback_log where created_at < now() - interval '30 days'`);
  await pool.query(`delete from ssl_log where created_at < now() - interval '30 days'`);
  await pool.query(
    `delete from s2s_jobs where status <> 'pending' and updated_at < now() - interval '30 days'`,
  );
  const audit = await pool.query<{ value: number }>(
    `select value from settings where key = 'system.audit_retention_days'`,
  );
  await pool.query('delete from audit_log where created_at < $1', [
    addDays(now, -(Number(audit.rows[0]?.value ?? 180) || 180)).toISOString(),
  ]);
  const logs = await pool.query(`delete from traffic_log where created_at < now() - interval '2 days'`);
  await pool.query('delete from traffic_log_watch where until < now()');
  return { dropped, logs: logs.rowCount ?? 0 };
}

const ARCHIVE_TABLES = [
  'flows',
  'campaigns',
  'landings',
  'offers',
  'traffic_sources',
  'affiliate_networks',
  'domains',
];

/**
 * Deletes archived (soft-deleted) records older than Settings → System → "Archive retention".
 * A record another row still points at (say an offer used in a flow) is skipped and retried later.
 * Landing and offer folders go with their rows.
 */
export async function purgeArchive(pool: pg.Pool, dataDir: string, now = new Date()): Promise<number> {
  const s = await pool.query<{ value: number }>(
    `select value from settings where key = 'system.archive_retention_days'`,
  );
  const cutoff = addDays(now, -(Number(s.rows[0]?.value ?? 60) || 60)).toISOString();
  let n = 0;
  for (const t of ARCHIVE_TABLES) {
    const ids = await pool.query<{ id: string }>(
      `select id::text from ${t} where deleted_at is not null and deleted_at < $1 limit 1000`,
      [cutoff],
    );
    const hasFolder = t === 'landings' || t === 'offers';
    for (const { id } of ids.rows) {
      try {
        const r = await pool.query<{ folder?: string | null }>(
          `delete from ${t} where id = $1 and deleted_at is not null${hasFolder ? ' returning folder' : ''}`,
          [id],
        );
        n += r.rowCount ?? 0;
        const folder = r.rows[0]?.folder;
        if (hasFolder && typeof folder === 'string' && /^[a-z]_[0-9a-f]{12}$/.test(folder))
          await rm(path.join(dataDir, t === 'offers' ? 'offers' : 'landers', folder), {
            recursive: true,
            force: true,
          });
      } catch (e) {
        if ((e as { code?: string }).code !== '23503') throw e; // still referenced: keep for now
      }
    }
  }
  return n;
}
