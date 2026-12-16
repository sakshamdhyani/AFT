# Reports

All reports use the time zone of your profile and the period picker at the top.

- **Dashboard**: metric tiles, a chart and top-10 widgets (campaigns, offers, landings, sources,
  networks, countries).
- **Trends**: the same metrics by month, weekday, day or hour of day, as a chart and a table.
- **Report builder** (Reports → New): group by up to several dimensions (campaign, flow, offer,
  landing, source, network, date, hour, country, region, city, device, OS, browser, language, ISP,
  sub IDs, keyword…), pick metrics, filter by dimensions or metrics, sort, open rows as a tree, and
  save the report.
- **Clicks** and **Conversions** logs: every click and conversion with all fields, filters and paging.
- **Exports**: run any report as CSV, XLSX or HTML in the background; you get a notification.
- **Black and White lists**: named lists of IPs or values (sites, sub IDs…) to use in flow filters.

## Conversion time or click time

A report can count conversions at the time they arrived (default) or at the time of their click
(useful for ROI by day when conversions come later).

## Metrics

Clicks, unique clicks, bots, landing views and clicks, conversions by type, revenue (confirmed,
pending, all), cost, profit, ROI, CR, EPC, CPC and more. **Settings → Custom metrics** adds your own
formulas. Members can have revenue and other metrics hidden.

## Speed

Reports grouped by campaign, offer, landing, source, network, country and time read hourly totals
and stay fast on large trackers (under half a second for 30 days of 50 million clicks in our
benchmark). Grouping by click-only fields such as sub IDs reads raw clicks: use a shorter period or
an export for big ranges. Large installations can send reports to a read replica; see
`docs/ops/performance.md`.
