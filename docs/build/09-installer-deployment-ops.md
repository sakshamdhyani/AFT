# 09. Installer, deployment and operations

## 1. Server requirements

- Clean KVM VPS, Ubuntu 22.04 or 24.04 LTS (Debian 12 also tested), x86_64 or arm64, no control panel, ports 80/443 open.
- Sizing (from Keitaro's published guidance, adjusted for Node + PG):

| Daily clicks | CPU / RAM | Disk (SSD/NVMe) |
|---|---|---|
| < 100k | 2 / 4 GB | 40 GB |
| 100k–500k | 4 / 8 GB | 80 GB |
| 0.5–1M | 4 / 16 GB | 160 GB |
| 1–5M | 8 / 32 GB | 400 GB |
| 5–10M | 16 / 64 GB | 800 GB+, consider split DB |

Raw click row ≈ 600–900 bytes with indexes; 1M clicks/day × 365 days ≈ 300 GB. Retention setting drives disk.

## 2. One-line install

```bash
curl -fsSL https://raw.githubusercontent.com/<owner>/aft/main/deploy/install.sh | sudo bash
```

`install.sh` steps (idempotent, re-runnable):

1. Preflight: root, OS/arch, RAM ≥ 2 GB, free disk ≥ 20 GB, ports 80/443 free, no existing web server (offer to stop it).
2. Install Node.js 22 LTS (NodeSource apt repo), PostgreSQL (PGDG apt repo), Redis 7 and Caddy 2 natively from their apt repos. No Docker.
3. Create the `aft` system user, `/opt/aft/releases`, `/etc/aft/aft.env` and `/etc/caddy/Caddyfile`; download the release tarball and point `/opt/aft/current` at it.
4. Generate secrets (`APP_SECRET`, `ENCRYPTION_KEY`, the `aft` database password) with `openssl rand`, create the `aft` database role and database.
5. Detect public IPv4/IPv6 (`ip route get`, fallback to an echo-IP service) and confirm.
6. Tune: swap file if RAM < 4 GB; `vm.overcommit_memory=1` for Redis; `net.core.somaxconn`; Postgres settings computed from RAM (shared_buffers 25%, effective_cache_size 70%, work_mem, max_wal_size).
7. Install the systemd units (`aft-api`, `aft-router`, `aft-worker`, `aft.target`) and `systemctl enable --now postgresql redis-server caddy aft.target`.
8. Run migrations (`aft migrate`), then wait for health (`/healthz` on api and router).
9. Create a one-time setup token, print:
   ```
   AFT is running.
   Open http://<ip>/admin/setup?token=<token> to create your admin account.
   ```
10. Install the `aft` CLI in `/usr/local/bin` and a daily systemd timer for backups.
11. Configure UFW: allow 22, 80, 443; deny the rest.

Flags: `--version=x.y.z`, `--data-dir=/var/lib/aft`, `--no-firewall`, `--acme-email=`.

## 3. Native services (no Docker)

AFT does not use Docker anywhere. Every component runs as a native service managed by systemd:

| Unit | What it runs |
|---|---|
| `postgresql` | PostgreSQL 16+ from the PGDG apt repo |
| `redis-server` | Redis 7 from the official apt repo (`appendonly yes`, `maxmemory-policy noeviction`) |
| `caddy` | Caddy 2 from its apt repo, config at `/etc/caddy/Caddyfile` |
| `aft-api` | `node /opt/aft/current/apps/api/dist/main.js` |
| `aft-router` | `node /opt/aft/current/apps/router/dist/main.js` (Node cluster, one process per core) |
| `aft-worker` | `node /opt/aft/current/apps/worker/dist/main.js` |

All three AFT units read `/etc/aft/aft.env`, run as the unprivileged `aft` user, and have `Restart=always`. `aft.target` groups them so `systemctl restart aft.target` restarts the app.

Releases are tarballs built by GitHub Actions on tag (`aft-<version>.tar.gz`: compiled JS for every app, the web build, migrations, production `node_modules`). They unpack to `/opt/aft/releases/<version>` and `/opt/aft/current` is a symlink to the live one. The web build is served by the api under `/admin`.

For local development on Windows or macOS, install PostgreSQL and Redis (or Memurai, a Redis-compatible server for Windows, or Redis inside WSL) natively and run `npm run dev`. See the repository README.

## 4. Updates

- Maintenance → Update AFT shows current vs latest (GitHub releases API) and changelog.
- "Update" runs the `aft update` CLI as root through a narrowly scoped sudo rule: download the release tarball, verify its checksum, unpack to `/opt/aft/releases/<version>`, run migrations, switch the `/opt/aft/current` symlink, `systemctl restart aft.target`, and switch the symlink back to the previous release if health checks fail within 2 minutes.
- Migrations are forward-only and must be backward compatible for one release (expand → migrate → contract) so router processes can roll.

## 5. Backups and restore

- Nightly `pg_dump -Fc` (excluding raw click partitions older than N days if configured) + `DATA_DIR/landers`, geo keys, `.env` → `/var/backups/aft/<date>.tar.zst`, keep 7.
- Optional S3-compatible upload (endpoint, bucket, keys in Settings → System), encrypted with age/gpg.
- `aft restore <file>` stops services, restores, restarts.
- Redis loss is tolerable: uniqueness/bindings/caps rebuild from DB tables (`bindings`, `offer_caps`); click stream unflushed events are the only exposure, limited by AOF.

## 6. Monitoring and the Status page

Status page (`GET /maintenance/status`) shows: version, total clicks/conversions, click stream lag (Redis `XPENDING` / `XLEN`), BullMQ queue sizes, last cron run per job (warn if > 2× interval), disk free, DB size, export/log/cache dir sizes, uptime, load average, CPU steal (`/proc/stat`), free RAM, Redis memory, certificates expiring in < 14 days.

Also:
- `/healthz` (liveness) and `/readyz` (DB + Redis reachable) per service.
- Prometheus `/metrics` on an internal port (click rate, latency histogram, postback rate, S2S failures, stream lag).
- Notification bell entries for: geo DB update failed, domain error, SSL failure, S2S failure rate > 20 %, disk < 10 %, stream lag > 60 s, integration sync error.

## 7. Default settings (seed)

| key | default |
|---|---|
| main.lander_path | `/lander` |
| main.currency | `USD` |
| main.s2s_timeout_s | 10 |
| main.campaign_autosave | false |
| main.admin_by_ip | true |
| main.tracking_cookies | true |
| main.ignore_prefetch | true |
| main.param_aliases | `{}` |
| bots.extra_ua_list | true |
| bots.ip_list | true |
| bots.empty_ua_is_bot | false |
| bots.spam_referrers | false |
| bots.skip_cost | false |
| system.audit_retention_days | 180 |
| system.lp_token_ttl_min | 60 |
| system.archive_retention_days | 60 |
| system.report_display | `tree` |
| system.report_conversion_date | `conversion` |
| system.stats_enabled | true |
| system.stats_retention_days | 365 |
| privacy.gdpr_mode | false |
| postback.key | random 8 chars |
| postback.aliases | `{"subid":["sub_id","clickid"],"status":["type"],"payout":["revenue"],"tid":["transaction_id"],"date":["conversion_time"]}` |
| geo.field_sources | see 07 §5.2 |
| branding | `{"app_name":"AFT","logo":null,"primary_color":"#4cc15a"}` |

## 8. Worker job schedule

| Job | Schedule |
|---|---|
| click stream consumer | continuous |
| conversion stream consumer | continuous |
| S2S sender | queue |
| integration cost sync | per account interval (default 20 min) |
| domain checks | every minute (due rows) |
| partition maintenance | hourly |
| retention purge | daily 03:00 |
| archive purge | daily 03:30 |
| geo DB update | monthly / twice monthly |
| exchange rates | 06:00 and 18:00 UTC |
| bindings mirror | hourly |
| rollup consistency check | daily 04:00 |
| backups | daily 02:00 |
| version check | daily |

Every job writes its last run time to Redis `cron:last:<job>` for the Status page.

## 9. Maintenance pages (behaviour)

- **Logs**: tabs System (pino logs tailed from file, last 1,000 lines, level filter), Traffic, Postbacks, S2S, SSL, Audit.
- **Archive**: per-section tables of soft-deleted items with Restore / Delete forever; Restore all; Purge all.
- **Simulate traffic**: runs the pure engine against the campaign's current compiled config with synthetic contexts built from the input lists (geo resolved from the given IPs, UA parsed). Output per simulated click: flow chosen, landing, offer, final URL, and the engine's reasoning lines. Nothing is recorded. This is a routing debugger for targeting rules (country, device, language, schedule, limits).
- **Import conversions**: 05 §10.
- **Delete statistics**: campaign multi-select + date range → deletes clicks/conversions in range, rebuilds rollups; confirmation requires typing the campaign count.
- **Update AFT**: §4.

## 10. CI/CD

- GitHub Actions: lint (eslint, prettier), typecheck, unit tests (Vitest), DB integration tests (native PostgreSQL + Redis), Playwright e2e against natively started services, k6 smoke load test, build release tarballs on tags, publish release notes.
- Branching: trunk-based, PRs required, conventional commits, semantic-release for versions.
