# AFT Phase Tracker

Stack: React, Node, PostgreSQL. Full detail per phase: spec/build/11-roadmap.md.
Status values: Pending, In progress, Completed. Update this file as each phase moves.

| # | Phase | Scope | Est. days | Status | Started | Completed | Notes |
|---|-------|-------|-----------|--------|---------|-----------|-------|
| 0 | Foundations | Monorepo, local PostgreSQL and Redis (no Docker), CI, migrations | 7 | Completed | 2026-12-16 | 2026-12-16 | npm workspaces; 29 tables from schema §1–5 migrate and seed on PostgreSQL 18; 22 tests pass. Redis not yet installed on the dev machine; CI runs on first push |
| 1 | Auth, users, app shell | Login, sessions, roles, sidebar layout, branding | 9 | Completed | 2026-12-16 | 2026-12-16 | Setup wizard, sessions + CSRF, lockout, API keys, permissions, audit, shell, Users page; 44 tests pass |
| 2 | Catalogue entities + shared UI | Traffic sources, affiliate networks, offers, landings, groups, data table, column picker | 20 | Completed | 2026-12-16 | 2026-12-16 | Grid engine on hourly rollups, CRUD for the 4 entities, groups, archive API, ZIP uploads with zip-slip checks, DataGrid UI; 66 tests pass |
| 3 | Campaigns and click engine | Campaign editor, flows (forced/regular/default), filters, redirects, macros, bot/IP 404, uniqueness | 39.5 | Completed | 2026-12-16 | 2026-12-16 | Click engine (30 filter types, 9 redirect types, macros, caps, bindings), router, ingest worker, campaign editor with flows and traffic log; 106 tests pass |
| 4 | Conversions | Postbacks, custom statuses, conversion types, caps, currency, S2S postbacks | 12.5 | Completed | 2026-12-16 | 2026-12-16 | Postback endpoint, conversion processor (duplicates, tids, transitions, revenue, cost override, rollups, caps), S2S queue with retries, ECB rates, CPC revenue, settings and maintenance pages; 120 tests pass |
| 5 | Reporting | Dashboard, trends, click/conversion logs, report builder, custom metrics, exports | 17 | Completed | 2026-12-16 | 2026-12-16 | Report engine (hourly totals or raw clicks), dashboard, trends, report builder with tree view and saved reports, clicks and conversions logs, background exports (CSV, XLSX, HTML), notifications, Black and White lists; 131 tests pass |
| 6 | Domains, SSL, geo, installer | Custom domains, auto SSL, geo DBs, one-line VPS installer (native services, no Docker) | 14 | Completed | 2026-12-16 | 2026-12-16 | Domains page and checks, Caddy on-demand TLS with the ask endpoint, DB-IP and IP2Location geo DBs with field sources, geo profiles, release tarball and workflow, `install.sh`, `aft` CLI with backup and restore; 148 tests pass. Real certificate issuance and a VPS install still to be tried on a server |
| 7 | Settings, maintenance, tracking methods | Settings pages, bot lists, logs, archive, simulate traffic | 14.5 | Completed | 2026-12-16 | 2026-12-16 | Settings (Main, Bot lists, System, Privacy, Branding), Status and `/metrics`, Logs (System, Traffic, Audit with CSV), Archive, Simulate traffic, Delete statistics, Update AFT with rollback, Click API v3, JS script, Node and PHP clients, global search; 160 tests pass. `aft update` from the panel still to try on a server |
| 8 | Integrations | Facebook, Google, TikTok conversion and cost sync | 12 | Completed | 2026-12-16 | 2026-12-17 | Integrations page and accounts (encrypted credentials, proxy, status), cost import from Facebook, Google Ads and TikTok spread exactly over clicks, conversions to Facebook CAPI, Google Ads (Data Manager API) and TikTok Events API with retries, Cloudflare and Namecheap A records; 169 tests pass. Real platform accounts still to try |
| 9 | Hardening and launch | Security, performance, tests, docs, release | 10 | Completed | 2026-12-17 | 2026-12-17 | Two-factor sign-in, security headers, Click API limit, clean npm audit; reports 2–10× faster with a read replica option; reconciliation check and Playwright end-to-end suite with an accessibility sweep; user guide and API reference; version 1.0.0; 177 tests and 2 e2e tests pass. Server trials still open (see Phase 6–8 notes) |

**Total:** about 156 developer-days. MVP cut: about 100.

Constraint: no Docker anywhere (user decision 2026-12-16); install PostgreSQL, Redis, Node natively.

Out of scope: cloaking (detecting ad-platform reviewers to show them a different page).

## Phase 0 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 0.1 | Monorepo, TS project refs, eslint, prettier, Vitest | Done | npm workspaces instead of pnpm (no extra install needed) |
| 0.2 | Native dev stack (no Docker) | Done | `npm run dev`, `npm run db:setup`, `npm run check:services` |
| 0.3 | `packages/config`: env, logger, errors | Done | |
| 0.4 | `packages/db`: Kysely, migration runner, schema §1–5, seeds | Done | Plain SQL migrations with checksums and an advisory lock |
| 0.5 | Fastify api skeleton: health, errors, zod, OpenAPI | Done | `/healthz`, `/readyz`, `/openapi.json` |
| 0.6 | GitHub Actions CI | Done | Uses the runner's native PostgreSQL and apt Redis; not run until the repo is pushed |

## Phase 1 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 1.1 | Setup wizard + login/logout, sessions, CSRF, lockout | Done | Setup token logged by the api on start while no user exists; sessions in PostgreSQL with Redis cache |
| 1.2 | API keys | Done | `Api-Key: aft_<prefix>_<secret>`, shown once |
| 1.3 | Permission model `scope()` / `can()`, user permissions, hidden metrics | Done | In `@aft/shared`; group/item pickers in the editor wait for Phase 2 entities (ids typed for now) |
| 1.4 | Audit log | Done | `audit()` called by every mutation; secrets redacted. Tests check every mutation type is logged |
| 1.5 | Web shell: top bar, sidebar, routing, auth guard, toasts, profile menu | Done | Unbuilt sections show a "built in Phase N" page. Global search and notifications are Phase 7 |
| 1.6 | Users page + user editor (permissions, hidden metrics, API keys) | Done | Plus a Profile page (language, time zone, password, own API keys) |

## Phase 2 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 2.1 | Design-system components | Done | Tabs, segmented radio, toggle, combobox (search or create), country multi-select, date range presets, copy field, code tabs; demo at `/admin/ui-kit` (admins) |
| 2.2 | Metric registry | Done | `@aft/shared`: base metrics per conversion type, derived formulas compiled to SQL, custom metrics loaded from the DB |
| 2.3 | Grid API | Done | `POST /:entity/grid` over `stats_hourly` (migration 0007), permission scope, hidden metrics rejected with 403, totals, profitability; `GET /reports/metrics`; saved views in `grid_views` |
| 2.4–2.5 | DataGrid, columns selector, groups | Done | State in `?s=` plus per-user saved view; sort, resize, drag reorder, totals row, profit stripe, pager 25–1000, CSV export, bulk bar; Groups modal with rename, counts, delete |
| 2.6 | Traffic sources | Done | Templates, parameters table (fixed rows + Sub Id 1–30), S2S postback URL, method and statuses |
| 2.7 | Affiliate networks | Done | Templates, offer parameters, postback URL with copy, offers count column |
| 2.8 | Offers | Done | Main / Settings / Values / Notes tabs; countries, payout, conversion cap with fallback offer, local ZIP |
| 2.9 | Landings | Done | Local / Redirect / Preload / Action, ZIP upload (≤50 MB, ≤2000 files, no symlinks or `..`, static files only), file list, offer-link snippets |
| 2.10 | Archive | Done | Maintenance → Archive: restore, delete forever, restore all, empty (admin only) |

Not covered yet: previews of local landings open on the tracker host, which the click router serves from Phase 3. Money shows in USD until Settings → currency (Phase 7). XLSX export arrives with Reports (Phase 5).

## Phase 3 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 3.1 | Migration 0008: clicks (daily partitions), traffic log, bindings, offer caps, config epoch | Done | Also `flows.direct_share` (share of visitors sent straight to an offer when landings exist) |
| 3.2 | `packages/engine`: subid, param mapping, matchers, IP ranges, filters, flow selection, schema, macros, redirects, LP tokens, caps, cost | Done | Pure functions plus a `ClickStore`; 21 unit tests |
| 3.3 | `packages/geo`: UA and client hints, search engines, crawler list, mmdb reader | Done | Reads DB-IP lite `.mmdb` from `DATA_DIR/geo` when present (download arrives in Phase 6) |
| 3.4 | Campaign API: CRUD, alias check, links, token, history, reset stats, postbacks | Done | Clone copies flows and postbacks |
| 3.5 | Flow API: CRUD, order, equalize, bulk (clone/enable/disable/delete/replace URL), export/import, favourites | Done | Validates filters, redirect URLs, send-to-campaign targets and one default flow |
| 3.6 | Router service | Done | Alias and index campaign, `/lp/:token` and `?_lp=1`, local landers and `/offer/` files, prefetch, robots, https-only, intercept 404; bot and blocked IP to 404; server fetch for CURL/Remote/Preload blocks private addresses |
| 3.7 | Worker: ingest, hourly rollups, partitions, retention | Done | LP clicks move the click's rollup to the chosen offer |
| 3.8 | Campaigns list | Done | Copy-link icon, source/group/state filters, 250 per page |
| 3.9 | Campaign editor | Done | Full page: General, Tracking, Integrations (Phase 8 note), Parameters (overrides the source), S2S postbacks, Notes; clone, export/import flows, clean stats, archive |
| 3.10 | Flows pane and flow editor | Done | Forced/regular/default cards with filter summaries, shares and per-flow stats for a date range; drag reorder, weights, bulk bar; editor with Main / Schema / Filters |
| 3.11 | Traffic log drawer | Done | Every click is logged while the drawer is open; otherwise about 1% are sampled |

Checked in the browser against live clicks sent through the router: bot and curl requests hit the forced 404 flow, a keyword flow redirected with macros, mobile clicks went to the landing and on to the offer via the LP token, flow stats and the campaigns grid updated from the worker, and the traffic log explained each decision.

## Phase 4 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 4.1 | Migration 0009: conversions (monthly partitions), conversion keys, postback and S2S logs, S2S job queue, postback retry set | Done | `jsonb_num_add` merges conversion and revenue maps in the rollups |
| 4.2 | Postback endpoint on the router | Done | `/<key>/postback`, GET or POST (form or JSON), `return` text, wrong key 404 and logged |
| 4.3 | Conversion processor | Done | Aliases, status training params and custom statuses; duplicate, update and transition rules; tid for many conversions per click; payout from param or offer; currency to base; cost override by campaign model; rollups at conversion and click hour; offer caps; click sub ids updated from the postback |
| 4.4 | S2S postbacks | Done | Traffic source and campaign postbacks with status renaming; queue with 5 attempts and backoff; every attempt logged |
| 4.5 | Currency | Done | ECB rates every 12 h, cross-computed to the base currency; click cost and revenue stored in base |
| 4.6 | Offer caps and CPC payout | Done | Router syncs cap counts from the database every 5 s; CPC offer payout counted as revenue on each click |
| 4.7 | API | Done | Conversion types, postback URL and aliases, key rotation, custom metrics with formula check, conversion import, postback and S2S logs |
| 4.8 | Web pages | Done | Settings: Conversion types, Postback URL, Custom metrics. Maintenance: Import conversions, Logs. S2S status pickers list custom statuses |

Checked in the browser and with real postbacks through the router: lead then sale upgraded one conversion, a POST postback answered the `return` text, an unknown status and an unknown subid were logged, a wrong key returned 404, S2S postbacks reached a local receiver with the status renamed, a new FTD status and a `aff_click` alias worked on the next postback, EUR payout converted at the live ECB rate, and an import updated, skipped and rejected rows as expected. The campaigns grid showed the new revenue and profit.

## Phase 5 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 5.1 | Migration 0010: saved reports, exports job table, notifications | Done | Conversions index by campaign and time for the log |
| 5.2 | Report engine | Done | 12 dimensions answer from the hourly totals (by conversion or click date); the other 40+ (OS, city, sub IDs, keyword…) read raw clicks and conversions in the same row shape, so every metric works in both. Dimension filters (12 operators), metric filters, totals, paging, sorting, campaign scope, hidden metrics, read-only transaction with a time limit |
| 5.3 | API | Done | Dimensions, report run, dashboard (tiles, chart series, top-10 widgets), clicks and conversions logs with keyset paging and subid search, saved reports, exports, notifications, Black and White lists |
| 5.4 | Exports | Done | Worker job every 3 s, up to 1,000,000 rows, CSV with formula-injection guard, streamed XLSX, HTML; files and records kept 7 days; "Export ready" notification |
| 5.5 | Dashboard and Trends | Done | Coloured KPI tiles, two-axis chart with clickable legend, widget tables, tile and widget choice saved per user; Trends by months, weekdays, days or hours with filters and CSV |
| 5.6 | Report builder | Done | Up to 5 groupings, metrics, dimension and metric filters, conversion or click date, tree (25 rows a level, children on demand) or table, save and save as (listed under Reports in the sidebar), export |
| 5.7 | Logs and lists | Done | Clicks log and Conversions log with column choice, filters, Load more and CSV; Exported reports page; Black and White Lists page and a list picker on flow filters |
| 5.8 | Notifications | Done | Bell in the top bar with unread count, mark read, link to the page |

Checked with live traffic through the router (160 clicks, 27 postbacks): the dashboard tiles, widgets and every report matched, hourly-total and raw-click reports gave the same totals, both logs paged, and an XLSX export finished in the worker and raised the notification. Checked in the browser: dashboard tiles, chart and widgets; trends by days and hours; report builder tree drill-down, table view, save to the sidebar and Excel export with download; the bell; both logs with Load more and subid search; a Black and White list with line validation, picked in a flow's IP filter.

## Phase 6 task status

| id | Task | Status | Notes |
|---|---|---|---|
| 6.1 | Domains API, page and modal | Done | Bulk add (up to 500, IDN to punycode, scheme and path stripped, archived names revived), groups, index campaign, intercept 404, crawler, admin access, HTTPS-only and Cloudflare flags; bulk check, move and delete; DNS records shown after adding; campaign editor picks from these domains |
| 6.2 | Domain check job | Done | Worker every 15 s claims due domains: A/AAAA against `PUBLIC_IP`, NS-based DNS provider, an HTTP check with a signed nonce for Cloudflare-proxied domains, back-off 1→5→30→360 min, SERVFAIL suspends, certificate probe over TLS, `ssl_log`, a notification when a domain goes to error |
| 6.3 | Caddy on-demand TLS | Done (server test pending) | `/_caddy/ask` on the router (loopback only) approves only domains with DNS ok and not blocked; 5 certificate failures block a domain for an hour; `/admin` returns 404 on domains with admin access denied; `deploy/Caddyfile.template` validated with Caddy 2.11. Real issuance on staging ACME needs a public server |
| 6.4 | Geo databases | Done | Registry (DB-IP City and ASN Lite, IP2Location LITE DB11 and ASN, IP2Proxy LITE PX2, paid DB23 and PX10, custom MMDB upload), each download verified by opening it, encrypted download tokens, field sources per attribute, hot reload in the router, Test IP page; DB-IP downloads checked live |
| 6.5 | Geo profiles | Done | 12 presets, admin create and edit, in-use guard, profile picker on the flow Country filter |
| 6.6 | Release tarball and workflow | Done | `scripts/build-release.mjs` (compiled apps, web build, migrations, deploy files, production `node_modules`, 17 MB) and `.github/workflows/release.yml` on `v*` tags; a built tarball ran api, router and worker in production mode |
| 6.7 | `install.sh` | Done (server test pending) | Preflight, NodeSource Node 22, PGDG PostgreSQL 17, Redis and Caddy apt repos, `aft` user, release download with sha256 check, secrets, public IP detection, swap/sysctl/PostgreSQL/Redis tuning, systemd units, Caddyfile, migrations, health wait, UFW, setup link. Shellcheck clean and helpers tested; not yet run on a real VPS |
| 6.8 | Backups and restore | Done | `aft backup` (pg_dump, landers, env, zstd, keeps 7, nightly timer) and `aft restore`; restore drill passed |

Checked in the browser: adding three domains (one IDN) with the DNS help, the domain editor with status and SSL log, Geo DBs with both DB-IP databases downloaded by the worker and a Test IP lookup, geo profiles, the SSL tab in Logs.

## Phase 7 task status

| # | Task | Status | Notes |
|---|---|---|---|
| 7.1 | Settings pages and API | Done | Main (currency, autosave, report defaults, global parameter aliases, admin by IP), Bot lists (merged CIDR ranges, signatures, spam referrers), System (stats, retention for archive and audit), Privacy (GDPR mode); every change audited |
| 7.2 | Status page | Done | Services, traffic totals, queues, storage, server load and CPU steal, job heartbeats (`job_runs`, stale when over 2× interval); Prometheus `/metrics` on loopback |
| 7.3 | Logs | Done | System (journald, or `DATA_DIR/logs` files), Traffic (1 % sample plus "log every click for 10 minutes"), Postbacks, S2S, SSL, Audit (filters, payload search, before/after, CSV) |
| 7.4 | Archive | Done | Flows added; retention shown; hourly purge after `archive_retention_days` |
| 7.5 | Simulate traffic | Done | Router runs the real engine on the live compiled campaign with a throwaway store; signed loopback call from the api; golden test (phone → landing, desktop → default, blocked range → 404) |
| 7.6 | Delete statistics | Done | Clicks and conversions of chosen campaigns in a period; rollups corrected exactly (checked against raw data per hour); range widened to whole UTC hours; typed campaign count to confirm; audited |
| 7.7 | Update AFT | Done (server test pending) | Daily GitHub release check (`UPDATE_CHECK`, `AFT_RELEASE_REPO`), `aft update [VERSION] [--tarball]` with checksum, backup, migrate, symlink switch, 2-minute health wait and rollback, status file; the panel asks through `aft-update.path` |
| 7.8 | Click API v3, JS script, clients | Done | `/click_api/v3` with `token` (server clients) or `alias` (JS script, CORS); `/js/aft.js` (redirect, links mode, page replace); `clients/node` and `clients/php`; Integration tab snippets |
| 7.9 | Search and help | Done | Top bar search (campaigns by name, alias or id, offers, landings, sources, networks, domains, menu pages, a click by subid; `/` to focus), Help menu, keyboard shortcuts |
| 7.10 | Branding | Done | Name, primary colour, logo and favicon |

The PHP client was written without a PHP runtime here; it has not been run yet.

## Phase 8 task status

| # | Task | Status | Notes |
|---|---|---|---|
| 8.1 | Integration framework | Done | `integration_accounts` (credentials AES-256-GCM, never returned), `cost_imports`, `integration_jobs`; worker loop every 10 s; status, last error, next update; one HTTP proxy for "Use proxy" accounts; Integrations page, platform pages, connect modal, campaign Integrations tab |
| 8.2 | Facebook costs | Done | Marketing API insights by campaign and advertiser-zone hour, last 3 days re-read each run, converted to the base currency; spend per (ad campaign ID, hour) is split over the matching clicks and the rollups get the exact difference; spend without clicks is kept and shown |
| 8.3 | Facebook Conversions API | Done | Event map per status, `fbc` from the click's fbclid, hashed external ID (the subid), IP and user agent, event ID for deduplication, test event code; 5 tries with backoff; every attempt in the S2S log as `integration:<id>` |
| 8.4 | Google Ads | Done | Costs through Google Ads API `searchStream` (developer token needed); offline conversions through the Data Manager API `events:ingest` with the gclid, since Google closed Google Ads API conversion upload to new users on 2026-06-15 |
| 8.5 | TikTok | Done | Costs from the hourly integrated report; conversions to the Events API 2.0 (`event/track`, web pixel) with the ttclid |
| 8.6 | Cloudflare and Namecheap | Done | Create or update the A record of a domain from the domain dialog or the account page; Namecheap keeps every other host record and the mail setting |

Not tried against real platform accounts yet: each integration is tested with recorded-style fake answers.

## Phase 9 task status

| # | Task | Status | Notes |
|---|---|---|---|
| 9.1 | Security pass | Done | TOTP two-factor sign-in with recovery codes and admin reset; CSP, HSTS (on https), frame, referrer and content-type headers; Click API limit per token (`CLICK_API_RATE`, default 6000/min); npm audit clean after overriding exceljs's zip and glob dependencies |
| 9.2 | Performance pass | Done | Benchmark `scripts/perf-bench.ts`: 50M clicks in rollups and 5M raw clicks; 30-day rollup reports 66–450 ms, 7-day raw-click reports 0.6–0.8 s (were 3.6–7.8 s). Page and totals now come from one query, and raw reports pre-aggregate clicks per group. `REPORTS_DATABASE_URL` sends reports, logs and exports to a read replica. No index was missing. Results in `docs/ops/performance.md` |
| 9.3 | Reconciliation and end-to-end | Done | `reconcileRollups` and `aft reconcile [days]` compare each hourly total with raw clicks and conversions; a seeded random test checks them after clicks, LP clicks, 300 postbacks, cost imports and deleted statistics. Playwright suite (`npm run e2e`, in CI): setup, offer in the panel, campaign, click through the router, postback through the worker, report and logs |
| 9.4 | User docs | Done | `docs/user/`: getting started and one page per area; API page plus an endpoint list generated from OpenAPI (`scripts/gen-api-docs.mjs`). Help links in the panel open this guide instead of the Keitaro docs |
| 9.5 | Polish | Done | Page error boundary, skip link, focusable scroll regions, WCAG AA contrast (button shade derived from the branding colour too); e2e sweep of 34 pages: renders, no console errors or 5xx, no serious or critical axe findings |
| 9.6 | Release 1.0 | Done locally | Version 1.0.0 and `CHANGELOG.md`. Pushing and the `v1.0.0` tag (which builds the release) wait for the owner's go-ahead |

## Deviations from the docs
- npm workspaces instead of pnpm.
- React 19 instead of 18 (current stable).
- Vite 7 with Rollup's WASM build: this Windows machine's Application Control policy blocks native `.node` add-ons, so Vite 8 (Rolldown binary) cannot load. Later phases must use pure-JS/WASM libraries (e.g. WASM argon2).
- argon2id runs through WebAssembly (`hash-wasm`) because native add-ons are blocked.
- No Tailwind: its v4 engine is a native binary. Plain CSS with the design tokens instead.
- React Router 7 (library mode) instead of 6.
- Uploaded ZIPs keep only static file types; PHP and other server code is skipped and listed back to the user.
- Docs in `docs/` were edited to remove Docker: native systemd services, release tarballs, `aft update` CLI.
- Phase 3: router events go through NDJSON spill files in `DATA_DIR/spill` that the worker ingests every second, instead of a Redis stream; config changes reach the router through a `config_epoch` table it polls every 2 s, instead of Redis pub/sub. Both still work without Redis.
- Phase 3: without Redis the router keeps uniqueness, bindings and limits in process memory and runs as one process (no cluster yet). The Redis store is written but not yet tested against a real Redis.
- Phase 3: regex filters are checked for nested quantifiers and run on inputs up to 2 KB, instead of re2 (native add-on blocked).
- Phase 3: no bundled data-centre IP ranges yet; bot detection uses the crawler user-agent list, user signatures and bot IP lists. Ad-platform reviewer lists are left out on purpose (no cloaking).
- Phase 3: Click API v3 and the `/js/aft.js` tracking script are deferred to Phase 7; CPC-payout revenue on click and cost currency conversion to Phase 4.
- Phase 3: load test not run yet (Phase 9).
- Phase 3: a relative `DATA_DIR` is resolved from the repository root so the api, router and worker share one folder.
- Phase 4: postbacks travel through the same spill files as clicks and are processed after the batch's clicks are stored; S2S sends and postback retries use PostgreSQL queue tables instead of Redis.
- Phase 4: CPC offer payout is counted as revenue on each click under its own rollup key (`cpc`), included in Revenue and Revenue (confirmed).
- Phase 4: offer cap counts live in the `offer_caps` table and the router syncs them every 5 s, so counts can trail by a few seconds.
- Phase 4: S2S postbacks to private or local addresses are blocked unless `S2S_ALLOW_PRIVATE=true`.
- Phase 4: conversion sync to ad platforms (Facebook, Google, TikTok) and cost import are left for Phase 8; the custom metrics page arrived here instead of Phase 5 because conversion types feed it.

- Phase 5: exports run in the worker from a PostgreSQL job table instead of BullMQ (no Redis on the machine).
- Phase 5: raw-click reports count CPC revenue from the offer's current payout; hourly-total reports use the payout at click time.
- Phase 5: tree view children reuse the report endpoint with "equals" filters on the parent values instead of a separate tree endpoint.
- Phase 5: Black and White value lists also apply to text filters (sub ID, keyword, site, ISP…), not only IP.
- Phase 5: no Redis cache for grids and reports yet; reports run with a 30 s time limit.

- Phase 6: geo file changes reach the router through the `config_epoch` table (like other config) instead of Redis pub/sub.
- Phase 6: the certificate failure limit is kept on the domain row (`ssl_failures`, `ssl_blocked_until`) instead of Redis, so it survives restarts.
- Phase 6: the domain check proves a Cloudflare-proxied domain reaches this server with an HMAC-signed `/.well-known/aft-check/<nonce>` answer.
- Phase 6: the installer installs PostgreSQL 17 (keeps 16+ when present); a backup restores only with a matching or newer `pg_restore`.
- Phase 6: in production the api no longer issues a setup token on each start; `aft setup-token` does, so the link the installer prints stays valid.
- Phase 6: `aft update` (switch release, roll back) stays in Phase 7.7; re-running `install.sh --version X` upgrades meanwhile.
- Phase 7: the panel's Update button cannot use sudo (the services run with `NoNewPrivileges`); it writes `DATA_DIR/update/request` and the root `aft-update.path` unit runs `aft update --requested`.
- Phase 7: the latest-release info lives in a new `app_state` table, not in settings, so the daily check does not reload router configs.
- Phase 7: Delete statistics widens the period to whole UTC hours (rollups are hourly); half-hour time zones lose or keep up to 30 minutes at each end, and the confirmation shows the exact range.
- Phase 7: Click API rate limiting per token was not built in Phase 7; it came in Phase 9.1.
- Phase 8: credentials are stored as encrypted text (`v1.<iv>.<tag>.<data>`) instead of bytea, like the geo DB tokens.
- Phase 8: Google Ads conversions use the Data Manager API instead of the Google Ads API `uploadClickConversions` (closed to new adopters since 2026-06-15).
- Phase 8: imported spend replaces the cost of the clicks that carry the platform's campaign ID (Ad campaign ID parameter); spend with no such click is stored under campaign 0 and shown on the account, not added to a campaign.
- Phase 8: the proxy is one setting for all integrations instead of one per account.
- Phase 9: the load test of the router (spec 12) is not run; the performance pass measured reports, which were the 3 s target.
- Phase 9: the e2e suite runs on the test database and Redis database 9; locally `E2E_CHROME_PATH` can point at an installed Chromium.
- Phase 9: the primary button colour is a darker shade of the brand green (`--primary-strong`) so white text meets WCAG AA; the bright green stays for accents.

## Log
- 2026-12-16: Plan and docs completed.
- 2026-12-16: Phase 0 completed and pushed.
- 2026-12-16: Phase 1 completed: verified in the browser (setup, create member with access + hidden metrics, API key, member sees only permitted sections).
- 2026-12-16 (Phase 0 note): Local setup still needs `npm run db:setup` (PostgreSQL superuser password) and a native Redis (Memurai or WSL).
- 2026-12-16: Phase 2 completed: API tests for CRUD, grid math, scope, hidden metrics, bulk, archive and ZIP safety; checked in the browser (offer edit with validation, columns, totals and profit colours, landing editor, source templates, network postback URL, archive).
- 2026-12-16: Phase 3 completed: engine, router and API tests (106 pass); verified in the browser with live clicks (forced bot flow, keyword redirect, landing to offer, flow stats, traffic log).
- 2026-12-16: Phase 4 completed: 120 tests pass; verified with real postbacks, S2S delivery to a local receiver, a custom status, aliases, EUR conversion and CSV import.
- 2026-12-16: Phase 5 completed: 131 tests pass; checked with live router traffic and in the browser.
- 2026-12-16: Moved development to macOS (Homebrew PostgreSQL 16 and Redis).
- 2026-12-16: Phase 6 completed: 148 tests pass; release tarball run locally, backup and restore drill passed, pages checked in the browser. Still to try on a real server: certificate issuance and `install.sh`.
- 2026-12-16: Phase 7 completed: 160 tests pass; new pages checked in the browser. Still to try on a server: the panel-driven `aft update` and the PHP client.
- 2026-12-17: Phase 8 completed: 169 tests pass; Integrations pages checked in the browser. Real ad accounts still to connect.
- 2026-12-17: Phase 9 completed: 177 tests and the e2e suite pass; benchmark and accessibility sweep recorded. Version 1.0.0 ready; push and tag wait for the owner.
