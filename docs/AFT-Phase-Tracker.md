# AFT Phase Tracker

Stack: React, Node, PostgreSQL. Full detail per phase: spec/build/11-roadmap.md.
Status values: Pending, In progress, Completed. Update this file as each phase moves.

| # | Phase | Scope | Est. days | Status | Started | Completed | Notes |
|---|-------|-------|-----------|--------|---------|-----------|-------|
| 0 | Foundations | Monorepo, local PostgreSQL and Redis (no Docker), CI, migrations | 7 | Completed | 2026-12-16 | 2026-12-16 | npm workspaces; 29 tables from schema §1–5 migrate and seed on PostgreSQL 18; 22 tests pass. Redis not yet installed on the dev machine; CI runs on first push |
| 1 | Auth, users, app shell | Login, sessions, roles, sidebar layout, branding | 9 | In progress | 2026-12-16 | | |
| 2 | Catalogue entities + shared UI | Traffic sources, affiliate networks, offers, landings, groups, data table, column picker | 20 | Pending | | | |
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

## Deviations from the docs
- npm workspaces instead of pnpm.
- React 19 instead of 18 (current stable).
- Vite 7 with Rollup's WASM build: this Windows machine's Application Control policy blocks native `.node` add-ons, so Vite 8 (Rolldown binary) cannot load. Later phases must use pure-JS/WASM libraries (e.g. WASM argon2).
- Docs in `docs/` were edited to remove Docker: native systemd services, release tarballs, `aft update` CLI.

## Log
- 2026-12-16: Plan and docs completed.
- 2026-12-16: Phase 0 completed. Local setup still needs `npm run db:setup` (PostgreSQL superuser password) and a native Redis (Memurai or WSL).
