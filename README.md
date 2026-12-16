# AFT

AFT is a self-hosted ad tracker: campaigns, traffic sources, offers, affiliate networks, landing pages,
a click router with flows and filters, conversion postbacks, reports, domains with automatic SSL and geo databases.

Stack: React (admin UI), Node.js + TypeScript (api, click router, worker), PostgreSQL, Redis. **No Docker**:
every service runs natively, in development and in production.

- Specs and build docs: [`docs/`](docs/) (start with [`docs/build/00-README.md`](docs/build/00-README.md))
- Phase plan and status: [`docs/AFT-Phase-Tracker.md`](docs/AFT-Phase-Tracker.md)

## Repository layout

```
apps/
  api/       Fastify admin API (health, OpenAPI, later CRUD, grids, reports)
  router/    click router (hot path: campaign aliases, landers, postbacks)
  worker/    background jobs and stream consumers
  web/       React + Vite admin SPA, served under /admin
packages/
  config/    env parsing (zod), pino logger, error types
  db/        PostgreSQL pool, Kysely types, SQL migrations, seeds, Redis client
  shared/    enums and types shared by every app
  engine/    pure routing engine (Phase 3)
  geo/       geo DB readers, UA parsing, bot checks (Phases 3 and 6)
scripts/     dev runner, local DB setup, service check
```

## Local services, no Docker

You need, installed natively:

| Service        | Windows                                                                                                       | macOS                        | Ubuntu                     |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------- |
| Node.js 22+    | nodejs.org installer                                                                                          | `brew install node`          | NodeSource apt repo        |
| PostgreSQL 16+ | EDB installer (runs as the `postgresql-x64-NN` service)                                                       | `brew install postgresql@17` | PGDG apt repo              |
| Redis 7        | [Memurai Developer](https://www.memurai.com/) (Redis-compatible Windows service) or `redis-server` inside WSL | `brew install redis`         | `apt install redis-server` |

Check both are reachable:

```
npm run check:services
```

## First-time setup

```
npm install
npm run db:setup      # creates role + databases aft and aft_test, writes .env (asks for the postgres superuser password)
npm run db:migrate
npm run db:seed
```

## Everyday commands

| Command                           | What it does                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev`                     | api (:4000), router (:4100), worker and web (:5173/admin/) with reload                 |
| `npm test`                        | unit tests; DB integration tests run too when `TEST_DATABASE_URL` is set (it is wiped) |
| `npm run build`                   | type-checks and compiles every package, builds the web app                             |
| `npm run lint` / `npm run format` | eslint / prettier                                                                      |
| `npm run db:reset`                | drop and recreate the dev schema, migrate, seed (refuses in production)                |

API probes: `GET /healthz`, `GET /readyz` (PostgreSQL + Redis), `GET /openapi.json`.

## Notes for this Windows machine

An Application Control policy blocks native Node add-ons (`.node` files) loaded from the user profile. So the
toolchain avoids them: Vite 7 with Rollup's WASM build (`overrides` in `package.json`) instead of Vite 8's
Rolldown binary. Later phases must pick pure-JS or WASM libraries too (for example a WASM argon2 for passwords).

## Scope

AFT does not include cloaking (recognising ad-platform reviewers to show them a different page). It does include
ordinary bot and fraud filtering, IP blocking to a 404, and geo/device routing. See `docs/build/00-README.md`.
