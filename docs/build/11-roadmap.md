# 11. Roadmap: phased, task by task

Estimates are **ideal developer-days** for one experienced full-stack TypeScript developer (1 d ≈ 6 focused hours), including tests for that task. Add 25 % for reviews, bugs and unknowns (already included in phase totals as "buffer").

Each task lists: id, what, estimate, depends on, done when.

---

## Phase 0. Foundations (≈ 7 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 0.1 | Monorepo (npm workspaces, TS project refs, eslint, prettier, Vitest), packages skeleton | 1 | — | `npm test` and `npm run build` green in CI |
| 0.2 | Native dev stack (local PostgreSQL + Redis, setup script, hot reload for api/router/worker/web) | 1 | 0.1 | `npm run dev` brings everything up |
| 0.3 | `packages/config` env parsing, pino logger, error types | 0.5 | 0.1 | |
| 0.4 | `packages/db`: Kysely setup, migration runner, all enum + core tables from 02 §1–5, seeds | 2 | 0.2 | fresh DB migrates + seeds |
| 0.5 | Fastify api skeleton: health, error handler, zod validation, OpenAPI generation | 1 | 0.3 | `/openapi.json` served |
| 0.6 | GitHub Actions CI (lint, typecheck, unit, integration with services) | 1 | 0.1 | PR checks run |
| 0.7 | Buffer | 0.5 | | |

## Phase 1. Auth, users, app shell (≈ 9 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 1.1 | Setup wizard (token) + login/logout, sessions, CSRF, lockout | 2 | 0.5 | first admin can log in |
| 1.2 | API keys (create once, hash, auth header) | 0.5 | 1.1 | scripted call works |
| 1.3 | Permission model: `scope()` + `can()` helpers, user_permissions CRUD, hidden metrics | 2 | 1.1 | member scoping tests pass |
| 1.4 | Audit log middleware | 0.5 | 1.1 | every mutation logged |
| 1.5 | Web: Vite app, tokens, layout (top bar, sidebar, collapsing), routing, auth guard, toasts, profile menu | 2 | 0.1 | matches screenshot shell |
| 1.6 | Web: Users page + user editor (permissions matrix, API keys) | 1.5 | 1.3, 1.5 | |
| 1.7 | Buffer | 0.5 | | |

## Phase 2. Catalogue entities + shared UI (≈ 20 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 2.1 | Design-system components (Button, inputs, Select, Combobox, Modal, Tabs, Toggle, DateRangePicker, CopyField, CodeBlock) | 3 | 1.5 | storybook-like demo page |
| 2.2 | Metric registry (base + derived) in `packages/shared` | 1 | 0.4 | unit tests on formulas |
| 2.3 | Grid query builder (api) + totals + permission filter + cache | 2.5 | 2.2, 1.3 | offers grid returns zeros with correct shape |
| 2.4 | DataGrid component (virtual, sticky totals, resize/reorder, URL state, saved views, export ≤10k) | 3 | 2.1 | |
| 2.5 | ColumnsSelector + Groups modal + groups API | 1 | 2.4 | |
| 2.6 | Traffic sources: API, templates (10 common sources), modal with ParametersTable | 1.5 | 2.4 | |
| 2.7 | Affiliate networks: API, templates, modal, postback URL display | 1 | 2.4 | |
| 2.8 | Offers: API, modal (Main/Settings/Values/Notes), countries, caps fields, local upload | 1.5 | 2.4 | |
| 2.9 | Landings: API, modal (Local/Redirect/Preload/Action), ZIP upload with safety checks, offer-link snippets, preview | 2 | 2.4 | zip-slip test passes |
| 2.10 | Soft delete + Archive API | 0.5 | 2.6–2.9 | |
| 2.11 | Buffer | 3 | | |

## Phase 3. Campaigns and click engine (≈ 39.5 d), the core

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 3.1 | Campaign + flow tables, campaign API (CRUD, clone, alias check, links, token) | 2 | 2.6 | |
| 3.2 | Campaign compiler → JSON snapshot, Redis publish/invalidate | 1.5 | 3.1 | snapshot test |
| 3.3 | `packages/geo`: DB-IP Lite readers, UA parser + client hints, search engines, LRU caches | 2 | 0.1 | lookups < 50 µs |
| 3.4 | Engine: params parsing + aliases | 1 | 3.2 | |
| 3.5 | Engine: filters (all 30 types), masks, re2, IP ranges, timetable, limits | 4 | 3.4 | per-filter tests |
| 3.6 | Engine: flow selection (forced/regular/default, position/weight, bindings, retry) | 1.5 | 3.5 | distribution tests |
| 3.7 | Engine: schema execution (landing/offer weights, caps chain, redirect types, actions, send-to-campaign) | 3 | 3.6 | |
| 3.8 | Engine: macro renderer (all macros, encoding contexts) | 2 | 3.4 | |
| 3.9 | Engine: bot flagging (crawler list, empty UA, IP ranges, spam referrers), uniqueness, visitor cookie | 1.5 | 3.3 | |
| 3.10 | Router service: resolve stage, robots, admin deny, prefetch, local lander serving, LP tokens + `/lp/` | 2.5 | 3.7 | |
| 3.11 | Click recording: Redis stream, spill file, worker consumer with COPY, partitions job, rollup upsert | 2.5 | 3.10, 0.4 | 100k clicks reconcile with rollups |
| 3.12 | Cost models on click | 0.5 | 3.11 | |
| 3.13 | Web: Campaigns list | 1 | 2.4 | |
| 3.14 | Web: Campaign editor (General, Tracking, Parameters, S2S, Notes tabs) + save/autosave | 3 | 3.1 | |
| 3.15 | Web: Flows pane (sortable, weights, equalize, bulk, stats) + Flow editor modal (Main, Schema, Filters) | 4 | 3.14 | |
| 3.16 | Traffic log + campaign Log drawer | 1 | 3.10 | |
| 3.17 | Load test router, fix hot spots | 1.5 | 3.11 | 2,000 rps p99 < 15 ms |
| 3.18 | Buffer | 5 | | |

## Phase 4. Conversions (≈ 12.5 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 4.1 | Conversion types API + Settings page (built-ins, custom statuses per 05 §5a, value conflicts, transitions, status rename maps) | 2 | 2.2 | |
| 4.2 | Postback endpoint (router) + aliases settings page + postback log | 1 | 3.10 | |
| 4.3 | Conversion processor: type resolution, subid→partition, tid logic, transitions, cost overrides, rollup deltas (both date bases), advisory locks | 3.5 | 4.1, 3.11 | edge-case suite in 05 §11 passes |
| 4.4 | Offer caps live counters + durable table | 1 | 4.3 | |
| 4.5 | Currency rates job + conversion | 0.5 | 4.3 | |
| 4.6 | S2S sender (source + campaign postbacks), retries, dedup, log | 1.5 | 4.3 | mock source receives exactly once |
| 4.7 | Import conversions (Maintenance) | 0.5 | 4.3 | |
| 4.8 | Custom metrics (parser, validation, SQL compile, UI page) | 1.5 | 2.2 | |
| 4.9 | Buffer | 1 | | |

**Milestone M1 (end of phase 4, ≈ 88.5 d):** a working tracker. Sources → campaigns → flows → landings/offers, live clicks, postbacks, S2S, entity grids with correct numbers. Usable on a server IP without SSL.

## Phase 5. Reporting (≈ 17 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 5.1 | Dashboard API + page (tiles, chart, widgets, gear) | 2 | 2.3 | |
| 5.2 | StatsChart component | 1 | 2.1 | |
| 5.3 | Trends API + page | 1.5 | 5.2 | |
| 5.4 | Clicks log + Conversions log (keyset paging, subid search, column catalogue) | 2 | 3.11 | |
| 5.5 | Report builder engine (rollup vs raw planner, filters, HAVING, tree children) | 3.5 | 2.3 | reconciliation test passes |
| 5.6 | Report builder UI (dimension picker, metrics, filters, tree/table, save, sidebar list) | 3 | 5.5 | |
| 5.7 | Exports (job, CSV/XLSX/HTML, list page, notifications) | 1 | 5.5 | |
| 5.8 | Black and White lists (API, page, IP filter integration) | 1 | 3.5 | |
| 5.9 | Buffer | 2 | | |

## Phase 6. Domains, SSL, geo, installer (≈ 14 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 6.1 | Domains API + page + modal (bulk add, groups, index campaign, intercept 404, flags) | 1.5 | 2.4 | |
| 6.2 | Domain check job (DNS, Cloudflare HTTP check, statuses, back-off, ssl_log) | 2 | 6.1 | |
| 6.3 | Caddy on-demand TLS + ask endpoint + rate-limit guard + per-host admin deny | 1.5 | 6.2 | real domain gets cert on staging ACME |
| 6.4 | Geo DBs: registry, downloads, IP2Location/IP2Proxy readers, field sources, hot reload, test IP, settings page | 2.5 | 3.3 | |
| 6.5 | Geo profiles page + presets + filter integration | 0.5 | 3.5 | |
| 6.6 | Release tarball build (compiled apps, web build, prod deps) + GitHub Releases publish workflow | 1 | 0.6 | |
| 6.7 | `install.sh` (preflight, native Node/PostgreSQL/Redis/Caddy, secrets, tuning, systemd units, setup token, UFW) | 2 | 6.6 | fresh VPS to setup page in < 5 min |
| 6.8 | Backups + restore CLI | 1 | 6.7 | restore drill passes |
| 6.9 | Buffer | 2 | | |

**Milestone M2 (≈ 119.5 d):** installable product with domains, SSL and reports. Beta-ready.

## Phase 7. Settings, maintenance, tracking methods (≈ 14.5 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 7.1 | Settings pages: Main, Bot lists, System, Privacy (GDPR mode), Postback URL | 2 | 1.5 | |
| 7.2 | Maintenance: Status page + metrics endpoint | 1.5 | 6.7 | |
| 7.3 | Maintenance: Logs tabs (system, traffic, postbacks, s2s, ssl, audit + CSV) | 1.5 | 4.2 | |
| 7.4 | Maintenance: Archive page | 1 | 2.10 | |
| 7.5 | Maintenance: Simulate traffic (engine reuse, reasoning output) | 1.5 | 3.7 | golden fixtures match |
| 7.6 | Maintenance: Delete statistics + rollup rebuild | 1 | 3.11 | |
| 7.7 | Update AFT (version check, `aft update` CLI with symlink switch, rollback) | 1.5 | 6.7 | |
| 7.8 | Click API v3 + JS tracking script + server client libs (Node, PHP) | 2 | 3.10 | |
| 7.9 | Global search + notifications (API, bell, producers in jobs) + Help links | 1.5 | 1.5 | |
| 7.10 | Branding settings (name, logo, colour, favicon) | 1 | 7.1 | |

## Phase 8. Integrations (≈ 12 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 8.1 | Integration framework (encrypted creds, scheduler, status, proxy option), Integrations page + account tables | 2 | 4.6 | |
| 8.2 | Facebook costs (Marketing API insights, mapping, cost replacement) | 2.5 | 8.1 | costs appear in grids |
| 8.3 | Facebook Conversions API (pixel, event mapping) | 1.5 | 8.1 | test event visible in Events Manager |
| 8.4 | Google Ads offline conversions + cost import | 2.5 | 8.1 | |
| 8.5 | TikTok Events API + cost import | 2 | 8.1 | |
| 8.6 | Cloudflare + Namecheap DNS helpers (create A record) | 1 | 6.1 | |
| 8.7 | Buffer | 0.5 | | |

## Phase 9. Hardening and launch (≈ 10 d)

| id | Task | Est | Dep | Done when |
|---|---|---|---|---|
| 9.1 | Security pass (08 §6 checklist, ZAP, 2FA) | 2 | all | |
| 9.2 | Performance pass: report queries on 50M-click dataset, indexes, read-replica option | 2 | 5.5 | interactive reports < 3 s for 30 days |
| 9.3 | Reconciliation + e2e suites complete | 2 | all | |
| 9.4 | User docs (getting started, each section, API reference) | 2 | all | |
| 9.5 | i18n extraction, polish, empty/error states, accessibility pass | 1.5 | all | |
| 9.6 | Release 1.0 | 0.5 | | |

---

## Totals

| Phase | Days |
|---|---|
| 0 Foundations | 7 |
| 1 Auth & shell | 9 |
| 2 Catalogue & shared UI | 20 |
| 3 Campaigns & click engine | 39.5 |
| 4 Conversions | 12.5 |
| 5 Reporting | 17 |
| 6 Domains, SSL, geo, installer | 14 |
| 7 Settings, maintenance, tracking | 14.5 |
| 8 Integrations | 12 |
| 9 Hardening & launch | 10 |
| **Total** | **≈ 156 dev-days** |

- **1 developer:** ≈ 7.5–8 months calendar (≈ 21 working days a month).
- **3 developers** (backend/engine, frontend, full-stack/devops), working in parallel after phase 1: ≈ 3–3.5 months. Suggested split: Dev A phases 3 (engine/router), 4, 6.2–6.4; Dev B phases 2.1–2.5, 3.13–3.15, 5 UI, 7 UI; Dev C 0, 1, 2.6–2.9, 6.6–6.8, 8.

## Suggested MVP cut (≈ 100 dev-days)
If you want something usable sooner, ship M1 plus: 5.1, 5.2, 5.4, 6.1–6.3, 6.6–6.7 (≈ 4.5 months for one developer). That gives tracking, postbacks, grids, dashboard, logs, domains with SSL and the installer. Report builder, integrations and most maintenance tools follow.

## Risks
| Risk | Mitigation |
|---|---|
| Report queries on raw clicks get slow at scale | rollup-first planner, statement timeouts, export jobs, read replica, consider adding ClickHouse for raw analytics in v2 |
| Number mismatches between grids, reports and exports | single metric registry + reconciliation test |
| Let's Encrypt rate limits on bulk domain adds | ask-endpoint gating, staggered issuance, staging ACME in tests |
| Geo DB licence or URL changes | pluggable DB registry, upload fallback |
| Ad platform API changes (FB/Google/TikTok) | integrations isolated as plugins with versioned API setting |
| Redis loss | AOF, durable mirrors for caps/bindings, spill file for clicks |

## Later (v2 candidates, not estimated above)
- **Flow Monitoring tab** (watch an external signal and switch a flow automatically).
- **MCP server** (Settings → MCP): read-only or edit access to AFT for AI agents through the admin API with an API key.
- 30-minute rollups for half-hour time zones.
- ClickHouse for raw-click analytics at very high volume.
- Bulk actions inside the report builder (pause campaign / disable offer from a report row).
