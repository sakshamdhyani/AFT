import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { newSubid } from '@aft/engine';
import { createPool } from './client.js';
import { ingestSpill, isDataError, requeueFailedSpill } from './ingest.js';
import { migrate, resetSchema } from './migrate.js';
import { reconcileRollups } from './reconcile.js';
import { seed } from './seed.js';

/** The click queue must survive outages, crashes and bad values without losing events. */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('click queue (integration)', () => {
  let pool: pg.Pool;
  let dir: string;
  let campaign: string;
  const T = Date.now() - 600_000;

  const click = (over: Record<string, unknown> = {}) => ({
    t: 'click',
    click: {
      subid: newSubid(T),
      created_at: new Date(T).toISOString(),
      campaign_id: campaign,
      ip: '198.51.100.7',
      country: 'US',
      sub_ids: [],
      params: {},
      is_bot: false,
      is_proxy: false,
      is_unique_campaign: true,
      is_unique_flow: true,
      is_unique_global: true,
      is_empty_referrer: true,
      lp_viewed: false,
      cost: 0.1,
      ...over,
    },
  });
  const pb = (subid: string, status: string, at: number) => ({
    t: 'pb',
    at: new Date(at).toISOString(),
    ip: '198.51.100.9',
    method: 'GET',
    query: '',
    params: { subid, status, payout: '5' },
  });
  const put = (name: string, events: unknown[]) =>
    writeFile(path.join(dir, name), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
  const stored = async () => Number((await pool.query('select count(*) as n from clicks')).rows[0].n);

  beforeAll(async () => {
    pool = createPool(url!, 4);
    await resetSchema(pool);
    await migrate(pool);
    await seed(pool);
    campaign = String(
      (await pool.query(`insert into campaigns (name, alias) values ('C', 'c') returning id`)).rows[0].id,
    );
  });
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'aft-spill-'));
    await pool.query(
      'truncate clicks, conversions, conversion_keys, postback_log, postback_retry, stats_hourly, stats_hourly_by_click_date',
    );
    return () => rm(dir, { recursive: true, force: true });
  });
  afterAll(async () => {
    await pool?.end();
  });

  it('keeps files through an outage of any length and loads them afterwards', async () => {
    await put('1-1-0.ndjson', [click(), click()]);
    await put('2-1-1.ndjson', [click()]);
    const down = createPool('postgres://aft:x@127.0.0.1:1/none', 1);
    for (let i = 0; i < 6; i++) await expect(ingestSpill(down, dir)).rejects.toThrow();
    await down.end();
    expect((await readdir(dir)).sort()).toEqual(['1-1-0.ndjson', '2-1-1.ndjson']);
    expect(await ingestSpill(pool, dir)).toMatchObject({ files: 2, clicks: 3, setAside: 0 });
    expect(await readdir(dir)).toEqual([]);
    expect(await reconcileRollups(pool)).toEqual([]);
  });

  it('survives PostgreSQL closing idle and busy connections', async () => {
    const p = createPool(url!, 2);
    const kill = (pid: number) => pool.query('select pg_terminate_backend($1)', [pid]);
    const pidOf = async (c: pg.PoolClient) =>
      (await c.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
    const busy = await p.connect();
    const idle = await p.connect();
    const pids = [await pidOf(busy), await pidOf(idle)];
    idle.release();
    // Without the listeners in createPool these are uncaught errors, which fail the test run.
    for (const pid of pids) await kill(pid);
    await new Promise((r) => setTimeout(r, 200));
    await expect(busy.query('select 1')).rejects.toThrow();
    busy.release(true);
    expect((await p.query('select 1 as ok')).rows).toEqual([{ ok: 1 }]);
    await p.end();
  });

  it('sets aside only the refused event, and tries it again after a restart', async () => {
    const bad = click({ ip: 'not-an-ip' });
    const good = click();
    await put('1-1-0.ndjson', [good, bad, click(), pb(good.click.subid, 'lead', T + 1000)]);
    expect(await ingestSpill(pool, dir)).toMatchObject({ files: 1, clicks: 2, postbacks: 1, setAside: 1 });
    expect(await readdir(dir)).toEqual(['1-1-0.ndjson.failed']);
    expect(JSON.parse(await readFile(path.join(dir, '1-1-0.ndjson.failed'), 'utf8'))).toEqual(bad);
    expect(await requeueFailedSpill(dir)).toBe(1);
    expect(await ingestSpill(pool, dir)).toMatchObject({ clicks: 0, setAside: 1 });
    expect(await stored()).toBe(2);
    expect(await reconcileRollups(pool)).toEqual([]);
  });

  it('loads whole files an older version set aside', async () => {
    await put('1-1-0.ndjson.failed', [click(), click()]);
    expect(await ingestSpill(pool, dir)).toMatchObject({ files: 0 });
    await requeueFailedSpill(dir);
    expect(await ingestSpill(pool, dir)).toMatchObject({ clicks: 2, setAside: 0 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('stores clicks with NUL characters and cut emoji', async () => {
    const c = click({ keyword: 'a\0b', params: { 'x\0': '\0', y: 'hi\ud83d', z: '😀' } });
    await put('1-1-0.ndjson', [c]);
    expect(await ingestSpill(pool, dir)).toMatchObject({ clicks: 1, setAside: 0 });
    const r = await pool.query('select keyword, params from clicks');
    expect(r.rows).toEqual([{ keyword: 'ab', params: { x: '', y: 'hi\ufffd', z: '😀' } }]);
  });

  it('loads a .part file only when its router stopped writing', async () => {
    await put('1-1-0.part', [click()]);
    expect(await ingestSpill(pool, dir)).toMatchObject({ files: 0 });
    const old = new Date(Date.now() - 60_000);
    await utimes(path.join(dir, '1-1-0.part'), old, old);
    expect(await ingestSpill(pool, dir)).toMatchObject({ files: 1, clicks: 1 });
    expect(await readdir(dir)).toEqual([]);
  });

  it('does not let a late postback undo a newer one', async () => {
    const c = click();
    await put('1-1-0.ndjson', [c, pb(c.click.subid, 'sale', T + 9000)]);
    await ingestSpill(pool, dir);
    await put('2-1-0.ndjson', [pb(c.click.subid, 'lead', T + 1000)]);
    await ingestSpill(pool, dir);
    expect((await pool.query('select type_key from conversions')).rows).toEqual([{ type_key: 'sale' }]);
  });

  it('tells refused data from an unavailable database', () => {
    const e = (code: string) => Object.assign(new Error('x'), { code });
    for (const c of ['22P02', '22P05', '23514']) expect(isDataError(e(c)), c).toBe(true);
    for (const c of ['ECONNREFUSED', '57P01', '08006', '53100', '40P01', '42P01'])
      expect(isDataError(e(c)), c).toBe(false);
    expect(isDataError(new Error('Connection terminated unexpectedly'))).toBe(false);
  });
});
