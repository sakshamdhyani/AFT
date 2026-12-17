# AFT

AFT is a self-hosted ad tracker: campaigns, traffic sources, offers, affiliate networks, landing pages,
a click router with flows and filters, conversion postbacks, reports, domains with automatic SSL and geo databases.

Stack: React (admin UI), Node.js + TypeScript (api, click router, worker), PostgreSQL, Redis. **No Docker**:
every service runs natively, in development and in production.

- **Install and requirements**: [`docs/INSTALL.md`](docs/INSTALL.md) (server requirements, install, upgrade, backup, troubleshooting, local setup)
- **User guide**: [`docs/user/`](docs/user/README.md) (getting started, each section, API)
- Specs and build docs: [`docs/`](docs/) (start with [`docs/build/00-README.md`](docs/build/00-README.md))
- Phase plan and status: [`docs/AFT-Phase-Tracker.md`](docs/AFT-Phase-Tracker.md)

## Repository layout

```
apps/
  api/       Fastify admin API (/admin/api/v1: CRUD, grids, reports, settings, integrations)
  router/    click router (campaign links, landers, postbacks, Click API)
  worker/    ingest, S2S postbacks, exports, geo updates, integrations, retention
  web/       React + Vite admin panel, served under /admin
packages/
  config/    env parsing (zod), pino logger, error types
  db/        PostgreSQL pool, Kysely types, SQL migrations, seeds, Redis client
  shared/    enums and types shared by every app
  engine/    pure routing engine (flows, filters, macros)
  geo/       geo DB readers, UA parsing, bot checks
scripts/     dev runner, local DB setup, service check, release build, benchmark, API docs
e2e/         Playwright end-to-end suite
deploy/      install.sh, aft CLI, systemd units, Caddyfile template
clients/     Click API clients for your own server (Node.js, PHP)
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
| `npm run e2e`                     | end-to-end suite in Chromium (after `npm run build`; wipes the test database)          |
| `npm run lint` / `npm run format` | eslint / prettier                                                                      |
| `npm run db:reset`                | drop and recreate the dev schema, migrate, seed (refuses in production)                |

API probes: `GET /healthz`, `GET /readyz` (PostgreSQL + Redis), `GET /openapi.json`.

## Install on a server

On a clean Ubuntu 22.04/24.04 or Debian 12 VPS (2 GB RAM or more, ports 80 and 443 open):

```bash
curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh | sudo bash -s -- --acme-email you@example.com
```

It installs Node.js 22, PostgreSQL, Redis and Caddy as native services, downloads the latest release from
GitHub Releases, writes `/etc/aft/aft.env`, starts `aft-api`, `aft-router` and `aft-worker` under `aft.target`
and prints a one-time link to create the admin. Caddy issues certificates on demand for domains added in AFT.
Flags: `--version`, `--data-dir`, `--public-ip`, `--staging`, `--no-firewall`, `--yes` (see the script header).

On the server, `aft status`, `aft logs`, `aft backup`, `aft restore FILE` and `aft setup-token` cover daily work.
`sudo aft update` (or Maintenance → Update AFT) installs the latest release: it backs up, migrates, restarts, and
goes back to the previous release by itself if the new one is not healthy within 2 minutes.

Full guide, including requirements, servers that ran other apps, and troubleshooting: [`docs/INSTALL.md`](docs/INSTALL.md).

Releases: push a tag like `v1.0.0`; the Release workflow builds `aft-1.0.0.tar.gz` with
`node scripts/build-release.mjs` and publishes it.

## Notes for the Windows machine

An Application Control policy blocks native Node add-ons (`.node` files) loaded from the user profile. So the
toolchain avoids them: Vite 7 with Rollup's WASM build (`overrides` in `package.json`) instead of Vite 8's
Rolldown binary. Later phases must pick pure-JS or WASM libraries too (for example a WASM argon2 for passwords).

## Scope

AFT does not include cloaking (recognising ad-platform reviewers to show them a different page). It does include
ordinary bot and fraud filtering, IP blocking to a 404, and geo/device routing. See `docs/build/00-README.md`.
