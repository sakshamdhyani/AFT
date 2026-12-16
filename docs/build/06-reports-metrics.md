# 06. Metrics, grids and reports

## 1. Metric registry (`packages/shared/metrics.ts`)

One registry feeds every grid, report, dashboard tile, trend chart, export and the Columns selector.

```ts
type Metric = {
  key: string;                 // 'roi_confirmed'
  label: string;               // 'ROI (confirmed)'
  kind: 'base' | 'derived' | 'custom';
  sql?: string;                // base: aggregate over rollup columns
  formula?: string;            // derived/custom: expression over other metric keys
  format: 'number' | 'percent' | 'money' | 'duration';
  decimals: number;
  colorize?: 'sign';           // green >0, red <0
  sensitive?: boolean;         // revenue-type metrics hideable per user
};
```

### Base metrics (aggregates over rollups)

| key | sql |
|---|---|
| clicks | `sum(clicks)` |
| uc_campaign / uc_flow / uc_global | `sum(uniq_campaign)` ... |
| bots | `sum(bots)` |
| proxies | `sum(proxies)` |
| empty_referrers | `sum(empty_referrers)` |
| lp_views / lp_clicks | `sum(lp_views)` / `sum(lp_clicks)` |
| cost | `sum(cost)` |
| conv_<type> | `sum((conv->>'<type>')::bigint)` for each conversion type |
| rev_<type> | `sum((revenue->>'<type>')::numeric)` |
| conversions | sum of conv_<type> where `in_conversions` |
| revenue_all / revenue_confirmed / revenue_hold / revenue_rejected / ... | sums by bucket |

### Derived metrics (formula strings over keys; computed in SQL as `nullif` safe expressions)

| key | formula |
|---|---|
| uc_campaign_pct | `uc_campaign / clicks * 100` |
| bot_pct | `bots / clicks * 100` |
| profit_all / profit_confirmed | `revenue_all - cost` / `revenue_confirmed - cost` |
| roi_all / roi_confirmed | `profit_all / cost * 100` ... |
| cr / cr_sales / cr_deposits / cr_hold / cr_registrations | `conversions / clicks * 100` ... |
| ucr | `conv_registration / uc_campaign * 100` |
| approve_pct | `conv_sale / (conv_sale + conv_lead + conv_rejected) * 100` |
| epc_* / uepc_* | `revenue_* / clicks` / `/ uc_campaign` |
| cpc / ucpc | `cost / clicks` / `cost / uc_campaign` |
| ecpc | `cost / clicks * 1000` |
| cpa / cps / cpl / cpr / cpd | `cost / conversions`, `/ conv_sale`, `/ conv_lead`, `/ conv_registration`, `/ conv_deposit` |
| ecpm_all / ecpm_confirmed | `profit_* / clicks * 1000` |
| ec_all / ec_confirmed | `revenue_* / conversions` |
| lp_ctr | `lp_clicks / lp_views * 100` |

Division by zero returns null (rendered as `0` or `—` per setting).

### Custom metrics
Formula language: numbers, metric keys (or their labels in the UI, converted to keys on save), `+ - * /`, parentheses. Parsed with a tiny Pratt parser into an AST; validated (unknown key, cycle) and compiled to SQL. Never `eval`.

## 2. Grid query builder

Input: entity, range, columns, filters, sort, page (03 §2). Steps:

1. Resolve entity attribute columns (id, name, group, state...) from the entity table with permission filter.
2. Resolve needed base metrics from requested derived metrics (dependency closure).
3. Build:
```sql
with s as (
  select offer_id as eid, sum(clicks) clicks, sum(cost) cost, ...
  from stats_hourly
  where hour >= $from and hour < $to
  group by offer_id
)
select o.id, o.name, g.name as "group", coalesce(s.clicks,0) clicks, ...,
       (coalesce(s.rev_confirmed,0) - coalesce(s.cost,0)) / nullif(s.cost,0) * 100 as roi_confirmed
from offers o
left join s on s.eid = o.id
left join groups g on g.id = o.group_id
where o.deleted_at is null and ($state is null or o.state = $state) and ...
order by roi_confirmed desc nulls last
limit $per_page offset $offset;
```
4. Totals: same CTE, one aggregated row.
5. Time zone: rollups are hourly UTC, so any whole-hour offset is exact. For half-hour zones (e.g. Asia/Kolkata +05:30) the range is aligned to the containing hours and a footnote is shown; v2 can add 30-minute rollups if needed.

Cache: grid responses cached in Redis 30 s keyed by a hash of the request + user permission fingerprint.

## 3. Dashboard

`POST /dashboard` returns:
- Tiles: clicks, uc_campaign, conversions, cost, revenue_confirmed, profit_confirmed, roi_confirmed (gear lets users choose from the catalogue).
- Hourly (range ≤ 2 days) or daily series for the same metrics.
- Widgets: top 10 campaigns / landings / offers / sources / countries by clicks, each with clicks, UC, conversions and totals.

## 4. Report builder

### 4.1 Definition (stored in `saved_reports.definition`)
```json
{
  "range": {"preset": "last_7_days", "tz": "Europe/Berlin"},
  "groupings": ["source", "campaign", "country"],
  "metrics": ["clicks","uc_campaign","conversions","revenue_confirmed","cost","profit_confirmed","roi_confirmed"],
  "filters": [
    {"field": "country", "op": "equals", "value": ["DE","AT"]},
    {"field": "sub_id_2", "op": "contains", "value": "news"},
    {"metric": "clicks", "op": ">", "value": 100}
  ],
  "display": "tree",
  "conversion_date": "conversion",
  "sort": {"column": "profit_confirmed", "dir": "desc"}
}
```

### 4.2 Dimensions and where they come from

| Dimensions | Source |
|---|---|
| campaign, flow, landing, offer, source, affiliate network, country, hour, date, weekday, month | `stats_hourly` (fast) |
| region, city, isp, operator, connection type, device type/brand/model, os, os version, browser, browser version, language, referrer, site, search engine, keyword, external_id, creative_id, ad_campaign_id, sub_id_1..30, parameter:<name>, is_bot, is_unique, ip | raw `clicks` + `conversions` |

The builder picks the rollup when every grouping and filter is covered; otherwise it runs against raw tables:

```sql
select c.sub_ids[3] as sub_id_3, c.os,
       count(*) clicks, count(*) filter (where c.is_unique_campaign) uc_campaign,
       sum(c.cost) cost,
       coalesce(sum(cv.revenue) filter (where ct.revenue_bucket='confirmed'),0) rev_confirmed, ...
from clicks c
left join conversions cv on cv.subid = c.subid and cv.created_at >= c.created_at   -- conversion_date=click
left join conversion_types ct on ct.key = cv.type_key
where c.created_at >= $from and c.created_at < $to and c.campaign_id = any($campaigns)
group by 1, 2
```

Guardrails for raw queries: `statement_timeout = 60s` for interactive; larger requests go to an export job. A read replica can serve these later.

### 4.3 Display
- **Table**: flat, all groupings as columns, paginated.
- **Tree**: first level only on load (top 25 by sort); expanding a node calls `/reports/tree-children` with the parent path as filters. "Full report" switches to table.

### 4.4 Filter operators
Dimension: `equals`, `not_equals`, `contains`, `not_contains`, `starts_with`, `ends_with`, `regex`, `not_regex`, `in`, `not_in`, `is_empty`. Metric: `>`, `>=`, `<`, `<=`, `=` (applied as `HAVING`).

## 5. Clicks log and conversions log
Paged queries over raw tables, newest first, keyset pagination on `(created_at, subid)`. Search by exact subid hits the partition derived from the subid. Columns from a fixed catalogue of click fields + joined entity names.

## 6. Trends
Period buckets: hours (0–23), weekdays (Mon–Sun), days (dates), months. Uses `stats_hourly` with `extract(hour from hour at time zone $tz)` etc. Filters: campaign, source, offer, landing, country. Chart + table with totals.

## 7. Exports
`exports` row → BullMQ job → streams query results with a server-side cursor into CSV (`fast-csv`) / XLSX (`exceljs` streaming writer) / HTML to `DATA_DIR/exports/<id>.<ext>` → status `done`, notification bell entry. Files auto-delete after 7 days. Grid "Export" with ≤ 10k rows downloads directly.

## 8. Rollup maintenance
- Worker click consumer: after each `COPY` batch, aggregates the batch in memory by rollup key and runs one `INSERT ... ON CONFLICT DO UPDATE SET clicks = stats_hourly.clicks + excluded.clicks, ...`.
- Conversion processor applies deltas (05 §4 step 6).
- LP view / LP click events update `lp_views` / `lp_clicks`.
- **Rebuild** job (Maintenance or after Delete statistics/Import): recompute rollups for a campaign and range from raw tables.
- Nightly consistency check: compare rollup clicks vs raw counts for yesterday; log drift.
