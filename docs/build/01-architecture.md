# 01. Architecture

## 1. Services

AFT runs as five processes plus two data stores, all on one server by default as native systemd services (no Docker), splittable later.

```
                 Internet
                    │  :80 / :443
              ┌─────▼──────┐
              │   Caddy    │  TLS (Let's Encrypt, on-demand, gated by Domains table)
              └──┬──────┬──┘
   /admin, /api  │      │  everything else (campaign aliases, /postback, /lander, /?_lp=1)
        ┌────────▼─┐  ┌─▼─────────┐
        │   api    │  │  router   │  Node, hot path, no DB reads on happy path
        │ (Fastify)│  │ (uWS/Fastify)
        └──┬───┬───┘  └──┬───┬────┘
           │   │         │   │ XADD click/conversion events
           │   │   ┌─────▼───▼─────┐
           │   └──►│     Redis     │◄── config snapshots, counters, uniqueness, bindings, BullMQ
           │       └─────┬─────────┘
           │             │
           │       ┌─────▼─────┐
           │       │  worker   │  batch-insert clicks, process postbacks, rollups, S2S, cost sync,
           │       │ (BullMQ)  │  geo DB updates, domain/SSL checks, exports, retention
           │       └─────┬─────┘
           │             │
        ┌──▼─────────────▼──┐
        │   PostgreSQL 16   │
        └───────────────────┘
   web: static React build served by the api under /admin
```

| Service | Responsibility | Scaling |
|---|---|---|
| **caddy** | TLS termination, on-demand certificates, HTTP→HTTPS, reverse proxy | 1 |
| **web** | React SPA (built at release build time, served by the api so it can enforce per-domain admin access) | static |
| **api** | Admin REST API, auth, CRUD, grids, reports, settings | 1–N stateless |
| **router** | Click handling, landing serving, LP click, postback intake, Click API | N stateless (Node cluster, one per core) |
| **worker** | Queues and cron jobs | 1–N (jobs are idempotent) |
| **postgres** | Source of truth | 1 (+ replica later) |
| **redis** | Cache, counters, streams, queues | 1 (AOF on) |

### Why router and api are separate
The router must answer a click in a few milliseconds under bursts of thousands of requests per second. It never runs heavy SQL. The api can run slow report queries without slowing redirects.

## 2. Request paths

### 2.1 Click (hot path)
1. Caddy → router `GET /:alias?...`.
2. Router reads the domain → campaign map and the campaign's compiled config from an **in-process LRU**, falling back to Redis (`cfg:campaign:<id>`), falling back to Postgres (cold start only).
3. Enrich: geo lookup (mmdb/BIN files memory-mapped in-process), UA parse, bot checks.
4. Uniqueness, binding and limit counters in Redis (one pipelined round trip).
5. Pick flow, pick landing/offer, render macros, build the response.
6. `XADD clicks *` the click event to a Redis stream (non-blocking), respond.
7. Worker consumes the stream in batches of up to 5,000 or every 500 ms and `COPY`s into `clicks`, then updates rollups.

Target: **p50 < 3 ms, p99 < 15 ms** inside the router, excluding CURL/REMOTE redirect types.

### 2.2 Postback
Router `GET|POST /:postbackKey/postback` → validate key → `XADD conversions` → respond `200` immediately. The worker resolves the click, applies conversion-type rules, writes `conversions`, updates rollups, caps and fires S2S postbacks. Synchronous mode (`?sync=1` for testing) processes inline and returns the result.

### 2.3 Admin
Browser → Caddy `/admin/*` (static SPA) and `/admin/api/*` → api. Session cookie auth. API-key header for programmatic access.

### 2.4 Config propagation
Any write in api that affects routing (campaign, flow, landing, offer, domain, settings, bot lists, geo profiles, bw lists) → api recompiles the affected campaign configs → `SET cfg:campaign:<id>` + `PUBLISH cfg:invalidate <id>`. Routers subscribe and drop the LRU entry. Domain map is `HSET cfg:domains <host> <json>`.

## 3. Repository layout (npm workspaces monorepo, TypeScript everywhere)

```
aft/
├─ apps/
│  ├─ web/              React 18 + Vite
│  ├─ api/              Fastify admin API
│  ├─ router/           click router
│  └─ worker/           BullMQ jobs + stream consumers
├─ packages/
│  ├─ db/               Kysely types, migrations (node-pg-migrate or Kysely migrator), seeds
│  ├─ shared/           zod schemas, enums, metric registry, macro list, filter catalogue
│  ├─ engine/           pure routing engine: filters, flow selection, macro renderer (no I/O)
│  ├─ geo/              geo DB readers + UA parser + bot checker
│  └─ config/           env parsing, logger (pino)
├─ deploy/
│  ├─ systemd/          aft-api, aft-router, aft-worker units, aft.target
│  ├─ caddy/            Caddyfile template
│  └─ install.sh        one-line installer
├─ docs/                these files
└─ .github/workflows/   CI
```

`packages/engine` is pure and fully unit-tested; router, Simulate traffic and the campaign Log all call the same code, so the simulator always agrees with live traffic.

## 4. Libraries

| Concern | Choice | Note |
|---|---|---|
| Language | TypeScript 5, Node 22 LTS | |
| HTTP (api) | Fastify 5 + @fastify/cookie, @fastify/rate-limit, @fastify/multipart | |
| HTTP (router) | Fastify 5 (start), option to move to uWebSockets.js if profiling shows need | |
| Validation | zod (shared with web) | |
| DB access | Kysely (typed SQL builder) + `pg`; `pg-copy-streams` for bulk inserts | Raw SQL is needed for reports, an ORM gets in the way |
| Migrations | Kysely migrator, plain SQL files | |
| Queue | BullMQ on Redis | |
| Redis client | ioredis | |
| Geo | `maxmind` (reads DB-IP Lite / any mmdb), `ip2location-nodejs`, `ip2proxy-nodejs` | |
| UA parsing | **ua-parser-js 1.x (MIT)** or `@ua-parser-js` v2 only if AGPL is acceptable | v2 changed licence to AGPL-3.0 |
| Crawler detection | `isbot` (pattern list of known crawlers) + own lists | |
| Passwords | argon2 (argon2id) | |
| Logging | pino | |
| Web framework | React 18, React Router 6, TanStack Query, TanStack Table + react-virtual, Zustand for UI state | |
| Forms | react-hook-form + zod resolver | |
| Charts | Recharts (or ECharts if dual-axis gets fiddly) | |
| Drag and drop | dnd-kit | flows, columns |
| Styling | CSS variables + Tailwind (dark tokens) | |
| Tests | Vitest, Playwright, k6 for load | |

## 5. Configuration (env)

```
NODE_ENV=production
DATABASE_URL=postgres://aft:***@127.0.0.1:5432/aft
REDIS_URL=redis://127.0.0.1:6379/0
APP_SECRET=<64 random bytes, base64>          # signs sessions, LP tokens
ENCRYPTION_KEY=<32 bytes, base64>             # AES-256-GCM for integration credentials
PUBLIC_IP=<server ip>                          # detected by installer
ADMIN_PATH=/admin
DATA_DIR=/var/lib/aft                          # landers, geo DBs, exports, uploads
LOG_LEVEL=info
ROUTER_WORKERS=auto
```

All other settings live in the `settings` table and are editable in the UI.

## 6. Cross-cutting rules

- **Money**: `numeric(18,6)` in DB, strings in JSON, decimal.js in Node. Never JS floats for revenue.
- **Time**: everything stored `timestamptz` UTC. Reports take a `tz` param (user's time zone) and group with `AT TIME ZONE`.
- **IDs**: `bigint generated always as identity` for entities; click `subid` is a 16-char sortable id (see 04 §9).
- **Soft delete**: entities have `deleted_at`; Archive lists them; a retention job hard-deletes.
- **State**: `state` enum `active | disabled` on entities.
- **Audit**: every api mutation writes `audit_log` (who, what, before/after diff).
- **i18n**: UI strings in JSON catalogues (en first), user's language from profile.
