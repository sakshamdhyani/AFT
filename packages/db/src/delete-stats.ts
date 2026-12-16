import type pg from 'pg';
import { Rollup } from './ingest.js';

export interface DeleteStatsInput {
  campaignIds: string[];
  /** Whole UTC hours: rollups are hourly, so a range must not split an hour. */
  from: Date;
  to: Date;
}

export interface DeleteStatsResult {
  clicks: number;
  conversions: number;
  rollup_rows: number;
}

export const isWholeHour = (d: Date) => d.getTime() % 3_600_000 === 0;

/**
 * Maintenance → Delete statistics (docs/build/09 §9). Removes the campaigns' clicks made in
 * [from, to) together with their conversions, and conversions recorded in [from, to). Rollups
 * stay exact: rows of those hours are dropped (they only held deleted data), and conversions
 * counted outside the range (a later conversion of a deleted click, or a conversion of an older
 * click by click date) are subtracted the same way the ingest added them.
 */
export async function deleteStatistics(pool: pg.Pool, input: DeleteStatsInput): Promise<DeleteStatsResult> {
  const { campaignIds, from, to } = input;
  if (!isWholeHour(from) || !isWholeHour(to) || to <= from) throw new Error('range must be whole hours');
  const client = await pool.connect();
  try {
    await client.query('begin');
    const ids = campaignIds;
    const convs = await client.query<{
      id: string;
      subid: string;
      tid: string | null;
      created_at: Date;
      click_created_at: Date;
      type_key: string;
      revenue: string;
      campaign_id: string;
      flow_id: string | null;
      landing_id: string | null;
      offer_id: string | null;
      source_id: string | null;
      affiliate_network_id: string | null;
      country: string | null;
    }>(
      `delete from conversions
       where campaign_id = any($1::bigint[])
         and ((created_at >= $2 and created_at < $3) or (click_created_at >= $2 and click_created_at < $3))
       returning id::text, subid, tid, created_at, click_created_at, type_key, revenue, campaign_id::text, flow_id::text,
         landing_id::text, offer_id::text, source_id::text, affiliate_network_id::text, country`,
      [ids, from, to],
    );
    // Subtract every deleted conversion the way the ingest added it. The part that lands in the
    // range's hours does not matter: those rows are dropped whole after the flush.
    const rollup = new Rollup();
    for (const c of convs.rows) {
      const dims = { ...c, country: c.country?.trim() || null };
      rollup.addConversion(c.created_at, c.click_created_at, dims, c.type_key, -1, -Number(c.revenue));
    }
    await rollup.flush(client);
    if (convs.rowCount) {
      await client.query(
        `delete from conversion_keys k using unnest($1::text[], $2::bigint[]) as d(subid, id)
         where k.subid = d.subid and k.conversion_id = d.id`,
        [convs.rows.map((c) => c.subid), convs.rows.map((c) => c.id)],
      );
      await client.query(
        `delete from s2s_jobs where status = 'pending' and conversion_id = any($1::bigint[])`,
        [convs.rows.map((c) => c.id)],
      );
      await client.query(
        `delete from integration_jobs where status = 'pending' and conversion_id = any($1::bigint[])`,
        [convs.rows.map((c) => c.id)],
      );
    }
    await client.query(
      'delete from cost_imports where campaign_id = any($1::bigint[]) and hour >= $2 and hour < $3',
      [ids, from, to],
    );
    const clicks = await client.query(
      'delete from clicks where campaign_id = any($1::bigint[]) and created_at >= $2 and created_at < $3',
      [ids, from, to],
    );
    let rows = 0;
    for (const t of ['stats_hourly', 'stats_hourly_by_click_date']) {
      const r = await client.query(
        `delete from ${t} where campaign_id = any($1::bigint[]) and hour >= $2 and hour < $3`,
        [ids, from, to],
      );
      rows += r.rowCount ?? 0;
    }
    // A subtraction can leave an all-zero row behind; drop those.
    for (const t of ['stats_hourly', 'stats_hourly_by_click_date']) {
      await client.query(
        `delete from ${t} where campaign_id = any($1::bigint[]) and clicks = 0 and lp_clicks = 0 and cost = 0
           and conv = '{}'::jsonb and revenue = '{}'::jsonb`,
        [ids],
      );
    }
    await client.query('commit');
    return { clicks: clicks.rowCount ?? 0, conversions: convs.rowCount ?? 0, rollup_rows: rows };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
