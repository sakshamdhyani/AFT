# Performance

AFT answers most reports from hourly rollups (`stats_hourly` and `stats_hourly_by_click_date`), so
their cost depends on the number of hour × campaign × offer × landing × country combinations, not on
the number of clicks. Reports that group or filter by a click-only field (sub IDs, OS, keyword, IP…)
read raw clicks for the chosen period.

## Benchmark

`scripts/perf-bench.ts` fills a throwaway database and times the reports the panel runs:

```bash
createdb aft_perf
PERF_DATABASE_URL=postgres://USER@127.0.0.1:5432/aft_perf \
  npx tsx --conditions=@aft/source scripts/perf-bench.ts --clicks 50000000 --raw 5000000
```

Results on a MacBook Air (Apple silicon, PostgreSQL 16, default settings), 2026-12-17:
50 million clicks over 30 days in the rollups (864,000 rows per table) and 5 million raw clicks over
the last 7 days.

| Report | Before | After |
|---|---|---|
| 30 days by campaign (rollups) | 661 ms | 339 ms |
| 30 days by day (dashboard chart) | 906 ms | 450 ms |
| 30 days by campaign and offer | 673 ms | 337 ms |
| 30 days by country, filtered by offer | 210 ms | 105 ms |
| 30 days by campaign, member limited to 5 campaigns | 134 ms | 66 ms |
| 30 days by campaign, conversions by click date | 638 ms | 318 ms |
| 7 days by sub ID 1 (5 M raw clicks) | 7,833 ms | 777 ms |
| 7 days by OS, keyword contains (raw) | 3,647 ms | 565 ms |
| 1 day by sub ID 2, one campaign (raw) | 181 ms | 74 ms |

What changed (Phase 9.2):

- The page of rows and the totals come from one query, so the data is read once instead of twice.
- Raw-click reports sum clicks per group before joining them with conversions, so the jsonb metric
  maps are built once per group instead of once per click.

Raw-click reports grow with the clicks in the period: about 0.15 s per million clicks here. On
30 days of a 50 million-click tracker, prefer rollup groupings (campaign, offer, landing, source,
network, country, time) and add raw groupings on a shorter period, or run an export.

## Read replica

Set `REPORTS_DATABASE_URL` to a PostgreSQL streaming replica and the report builder, dashboard,
trends, click and conversion logs and exports read from it, keeping the primary free for clicks
and postbacks. Everything else (editing, the router, the worker queues) stays on `DATABASE_URL`.
A replica is a few seconds behind; reports show that delay.

## Tuning notes

- `shared_buffers` about 25 % of RAM and `work_mem` 32–64 MB help raw-click reports; the installer
  leaves PostgreSQL's defaults.
- Reports stop after 30 s (`statement_timeout`) and ask to narrow the period or export.
- Click partitions are daily, so a period only scans its own days.
