# AFT Phase Tracker

Stack: React, Node, PostgreSQL. Full detail per phase: spec/build/11-roadmap.md.
Status values: Pending, In progress, Completed. Update this file as each phase moves.

| # | Phase | Scope | Est. days | Status | Started | Completed | Notes |
|---|-------|-------|-----------|--------|---------|-----------|-------|
| 0 | Foundations | Monorepo, local PostgreSQL and Redis (no Docker), CI, migrations | 7 | Completed | 2026-12-16 | 2026-12-16 | npm workspaces; 29 tables from schema §1–5 migrate and seed on PostgreSQL 18; 22 tests pass. Redis not yet installed on the dev machine; CI runs on first push |
| 1 | Auth, users, app shell | Login, sessions, roles, sidebar layout, branding | 9 | Completed | 2026-12-16 | 2026-12-16 | Setup wizard, sessions + CSRF, lockout, API keys, permissions, audit, shell, Users page; 44 tests pass |
| 2 | Catalogue entities + shared UI | Traffic sources, affiliate networks, offers, landings, groups, data table, column picker | 20 | Completed | 2026-12-16 | 2026-12-16 | Grid engine on hourly rollups, CRUD for the 4 entities, groups, archive API, ZIP uploads with zip-slip checks, DataGrid UI; 66 tests pass |
| 3 | Campaigns and click engine | Campaign editor, flows (forced/regular/default), filters, redirects, macros, bot/IP 404, uniqueness | 39.5 | Pending | | | Core phase |
| 4 | Conversions | Postbacks, custom statuses, conversion types, caps, currency, S2S postbacks | 12.5 | Pending | | | |
| 5 | Reporting | Dashboard, trends, click/conversion logs, report builder, custom metrics, exports | 17 | Pending | | | |
| 6 | Domains, SSL, geo, installer | Custom domains, auto SSL, geo DBs, one-line VPS installer (native services, no Docker) | 14 | Pending | | | |
| 7 | Settings, maintenance, tracking methods | Settings pages, bot lists, logs, archive, simulate traffic | 14.5 | Pending | | | |
| 8 | Integrations | Facebook, Google, TikTok conversion and cost sync | 12 | Pending | | | |
| 9 | Hardening and launch | Security, performance, tests, docs, release | 10 | Pending | | | |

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

## Deviations from the docs
- npm workspaces instead of pnpm.
- React 19 instead of 18 (current stable).
- Vite 7 with Rollup's WASM build: this Windows machine's Application Control policy blocks native `.node` add-ons, so Vite 8 (Rolldown binary) cannot load. Later phases must use pure-JS/WASM libraries (e.g. WASM argon2).
- argon2id runs through WebAssembly (`hash-wasm`) because native add-ons are blocked.
- No Tailwind: its v4 engine is a native binary. Plain CSS with the design tokens instead.
- React Router 7 (library mode) instead of 6.
- Uploaded ZIPs keep only static file types; PHP and other server code is skipped and listed back to the user.
- Docs in `docs/` were edited to remove Docker: native systemd services, release tarballs, `aft update` CLI.

## Log
- 2026-12-16: Plan and docs completed.
- 2026-12-16: Phase 0 completed and pushed.
- 2026-12-16: Phase 1 completed: verified in the browser (setup, create member with access + hidden metrics, API key, member sees only permitted sections).
- 2026-12-16 (Phase 0 note): Local setup still needs `npm run db:setup` (PostgreSQL superuser password) and a native Redis (Memurai or WSL).
- 2026-12-16: Phase 2 completed: API tests for CRUD, grid math, scope, hidden metrics, bulk, archive and ZIP safety; checked in the browser (offer edit with validation, columns, totals and profit colours, landing editor, source templates, network postback URL, archive).
