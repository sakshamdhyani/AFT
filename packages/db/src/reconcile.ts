import type pg from 'pg';

/**
 * Rollups vs raw rows (docs/build/11 task 9.3): every hourly total must equal what the clicks and
 * conversions add up to, per table, campaign and hour. CPC revenue counts on clicks of CPC offers
 * at the payout of the time, so it is not checked here (it has no raw row).
 */

export interface Mismatch {
  table: 'stats_hourly' | 'stats_hourly_by_click_date';
  campaign_id: string;
  hour: string;
  metric: string;
  raw: number;
  rollup: number;
}

const COUNTS = [
  ['clicks', 'count(*)'],
  ['uniq_campaign', 'count(*) filter (where is_unique_campaign)'],
  ['uniq_flow', 'count(*) filter (where is_unique_flow)'],
  ['uniq_global', 'count(*) filter (where is_unique_global)'],
  ['bots', 'count(*) filter (where is_bot)'],
  ['proxies', 'count(*) filter (where is_proxy)'],
  ['empty_referrers', 'count(*) filter (where is_empty_referrer)'],
  ['lp_views', 'count(*) filter (where lp_viewed)'],
  ['lp_clicks', 'count(*) filter (where lp_clicked_at is not null)'],
  ['cost', 'sum(cost)'],
] as const;

export async function reconcileRollups(
  pool: pg.Pool,
  range: { from?: Date; to?: Date; campaignIds?: string[] } = {},
): Promise<Mismatch[]> {
  const params: unknown[] = [range.from ?? new Date(0), range.to ?? new Date('2999-01-01')];
  const camp = range.campaignIds?.length
    ? (params.push(range.campaignIds), `and campaign_id = any($3::bigint[])`)
    : '';
  const out: Mismatch[] = [];
  for (const table of ['stats_hourly', 'stats_hourly_by_click_date'] as const) {
    // Conversion time for stats_hourly, click time for the other.
    const convTime = table === 'stats_hourly' ? 'created_at' : 'click_created_at';
    const r = await pool.query<{
      campaign_id: string;
      hour: Date;
      metric: string;
      raw: string;
      rollup: string;
    }>(
      `with raw_c as (
         select campaign_id, date_trunc('hour', created_at, 'UTC') as hour,
           ${COUNTS.map(([k, e]) => `${e}::numeric as ${k}`).join(', ')}
         from clicks where created_at >= $1 and created_at < $2 ${camp} group by 1, 2
       ),
       raw_v as (
         select campaign_id, date_trunc('hour', ${convTime}, 'UTC') as hour, type_key, count(*)::numeric as n, sum(revenue) as rev
         from conversions where ${convTime} >= $1 and ${convTime} < $2 ${camp} group by 1, 2, 3
       ),
       roll as (
         select campaign_id, hour, ${COUNTS.map(([k]) => `sum(${k})::numeric as ${k}`).join(', ')}
         from ${table} where hour >= date_trunc('hour', $1::timestamptz, 'UTC') and hour < $2 ${camp} group by 1, 2
       ),
       roll_v as (
         select s.campaign_id, s.hour, e.key as type_key, sum(e.value::numeric) as n
         from ${table} s, jsonb_each_text(s.conv) e
         where s.hour >= date_trunc('hour', $1::timestamptz, 'UTC') and s.hour < $2 ${camp.replace('campaign_id', 's.campaign_id')}
         group by 1, 2, 3
       ),
       roll_r as (
         select s.campaign_id, s.hour, e.key as type_key, sum(e.value::numeric) as rev
         from ${table} s, jsonb_each_text(s.revenue) e
         where s.hour >= date_trunc('hour', $1::timestamptz, 'UTC') and s.hour < $2 ${camp.replace('campaign_id', 's.campaign_id')}
           and e.key <> 'cpc'
         group by 1, 2, 3
       ),
       pairs as (
         ${COUNTS.map(
           ([
             k,
           ]) => `select coalesce(a.campaign_id, b.campaign_id) as campaign_id, coalesce(a.hour, b.hour) as hour,
             '${k}' as metric, coalesce(a.${k}, 0) as raw, coalesce(b.${k}, 0) as rollup
           from raw_c a full join roll b on a.campaign_id = b.campaign_id and a.hour = b.hour`,
         ).join('\n union all ')}
         union all
         select coalesce(a.campaign_id, b.campaign_id), coalesce(a.hour, b.hour), 'conv.' || coalesce(a.type_key, b.type_key),
           coalesce(a.n, 0), coalesce(b.n, 0)
         from raw_v a full join roll_v b on a.campaign_id = b.campaign_id and a.hour = b.hour and a.type_key = b.type_key
         union all
         select coalesce(a.campaign_id, b.campaign_id), coalesce(a.hour, b.hour), 'revenue.' || coalesce(a.type_key, b.type_key),
           coalesce(a.rev, 0), coalesce(b.rev, 0)
         from raw_v a full join roll_r b on a.campaign_id = b.campaign_id and a.hour = b.hour and a.type_key = b.type_key
       )
       select campaign_id::text, hour, metric, raw::text, rollup::text from pairs
       where abs(raw - rollup) > 0.000001 order by hour, campaign_id, metric limit 1000`,
      params,
    );
    for (const x of r.rows)
      out.push({
        table,
        campaign_id: x.campaign_id,
        hour: x.hour.toISOString(),
        metric: x.metric,
        raw: Number(x.raw),
        rollup: Number(x.rollup),
      });
  }
  return out;
}
