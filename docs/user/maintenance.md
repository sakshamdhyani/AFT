# Maintenance

| Page | What it does |
|---|---|
| Status | Services, queues, disk, database size, versions. `/metrics` has the same for Prometheus. |
| Logs | Postbacks, S2S calls, audit log, errors. |
| Archive | Restore or permanently delete archived items. |
| Simulate | Run a test click through the router. |
| Delete statistics | Remove clicks and conversions for campaigns and a period (rollups follow). |
| Import conversions | CSV import. |
| Geo profiles | Saved country/region groups for filters. |
| Update AFT | Install the latest release from the panel. |

## On the server

```bash
aft status                 # services, health, versions
aft logs [api|router|worker]
aft backup                 # database, landing pages and secrets; keeps the last 7
aft restore FILE           # stop, restore, migrate, start
sudo aft update            # back up, install the latest release, migrate, restart; rolls back if unhealthy
aft reconcile [DAYS]       # check report totals against the raw clicks and conversions
```

`aft reconcile` compares every hourly total with the clicks and conversions it was built from and
prints any difference (there should be none). It is safe to run at any time.
