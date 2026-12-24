# AFT – Complete Build Documentation

Stack: React, Node, PostgreSQL. Generated 2026-12-16.


---

# AFT build documentation

AFT is a self-hosted ad tracker: campaigns, traffic sources, offers, affiliate networks, landing pages, a click router with flows and filters, conversion postbacks, reports, domains with automatic SSL, geo databases, users and permissions, and a one-line installer.

Stack: **React** (web admin), **Node.js** (API, click router, background worker), **PostgreSQL** (all data), **Redis** (hot cache, counters, job queue), **Caddy** (HTTPS and automatic certificates).

The UI follows the reference screenshots: dark theme, green primary buttons, left sidebar, dense data grids. Screen-by-screen detail is in [`../AFT-UI-spec.md`](../AFT-UI-spec.md). These documents cover how to build it.

## Documents

| # | File | What it covers |
|---|---|---|
| 01 | [01-architecture.md](01-architecture.md) | Services, repo layout, libraries, request paths, performance targets |
| 02 | [02-database-schema.md](02-database-schema.md) | Full PostgreSQL DDL, partitioning, rollups, indexes, retention |
| 03 | [03-api.md](03-api.md) | Admin REST API: auth, conventions, every endpoint |
| 04 | [04-click-engine.md](04-click-engine.md) | Click routing pipeline, flows, filters, schemas, redirects, macros, uniqueness, binding, bot and fraud filtering |
| 05 | [05-conversions-postbacks.md](05-conversions-postbacks.md) | Postback endpoint, conversion types, caps, currency, S2S postbacks, ad platform conversion APIs |
| 06 | [06-reports-metrics.md](06-reports-metrics.md) | Metric registry, grid queries, report builder, trends, dashboard, exports |
| 07 | [07-domains-ssl-geo.md](07-domains-ssl-geo.md) | Domains, DNS checks, SSL, Geo DBs, geo profiles, UA parsing |
| 08 | [08-users-permissions-security.md](08-users-permissions-security.md) | Roles, per-section access, API keys, sessions, audit, security checklist |
| 09 | [09-installer-deployment-ops.md](09-installer-deployment-ops.md) | Installer, native services (no Docker), updates, backups, monitoring, sizing, maintenance pages |
| 10 | [10-frontend.md](10-frontend.md) | React app structure, design tokens, shared components, screen build order |
| 11 | [11-roadmap.md](11-roadmap.md) | Phased task-by-task plan with estimates and acceptance criteria |
| 12 | [12-testing-qa.md](12-testing-qa.md) | Test strategy, load testing, release checklist |

## Scope note: what is deliberately left out

AFT does **not** include cloaking: there is no feature, data list or design here for recognising ad-platform reviewers or moderation systems (by IP list, ASN, user agent, referrer, headers or anything else) in order to show them a different page from the one real visitors see. That is built to deceive ad platforms' review processes, and this plan does not cover it.

What AFT does include, because every legitimate tracker needs it:

- **Bot and fraud filtering**: flag known crawlers, spam bots, data-centre and proxy traffic so they don't pollute stats or get billed as real clicks; let the user block or drop that traffic.
- **Targeting and routing**: send visitors to different offers by country, region, language, device, OS, browser, time of day, sub ID and so on, with the same page logic applied to every visitor who matches.
- **Testing**: weight-based A/B splits of landings and offers.

The UI spec's wording for flows (4.3) and Simulate traffic (4.17) was updated on 2026-12-16 to match this: ordinary routing and a routing debugger. A worked example of blocking bots and banned IPs with a 404 is in [04 §5.4](04-click-engine.md).

## Glossary

| Term | Meaning |
|---|---|
| Campaign | A tracking URL (`domain/alias`) plus an ordered set of flows |
| Flow | A routing rule inside a campaign: filters + what to do with matching visitors (Keitaro calls it "stream") |
| Forced / Regular / Default flow | Evaluation tiers: forced checked first, then regular, then default |
| Schema | What a flow does: landing+offer rotation, a redirect, or an action |
| Landing (LP) | Pre-sell page shown before the offer |
| Offer | Advertiser destination, belongs to an affiliate network |
| Subid | AFT's unique click id, passed to the network and returned in the postback |
| Postback | Server-to-server call from a network to AFT reporting a conversion |
| S2S postback | Call from AFT to a traffic source reporting a conversion |
| UC | Unique clicks |
| Rollup | Pre-aggregated stats table used by grids and reports |

## Coverage check against the UI spec

Every section of [`../AFT-UI-spec.md`](../AFT-UI-spec.md) and where it is specified (checked 2026-12-16):

| UI spec | Covered in |
|---|---|
| 1 Layout, top bar, sidebar, URL state | 10 §3–4 (TopBar, DataGrid URL state), 03 Top bar endpoints (search, notifications, help) |
| 2 Shared components (grid, columns, groups, combobox, modals, parameters table, chart, toasts) | 10 §4, 03 §2 grid endpoint, 02 `grid_views` |
| 3 Metric catalogue, custom metrics, custom conversion types | 06 §1, 05 §5a |
| 4.1 Dashboard | 06 §3 |
| 4.2–4.3 Campaigns list and editor (all tabs, flows pane) | 03 Campaigns/Flows, 04, 10 §5 |
| 4.4–4.5 Landings | 03, 04 §7.1, 08 §6 uploads |
| 4.6–4.7 Affiliate networks | 03, 05 §1 |
| 4.8–4.9 Offers (caps, values) | 03, 04 §7.2 |
| 4.10–4.11 Traffic sources (templates, parameters, S2S) | 03, 02 §9, 05 §6 |
| 4.12 Trends | 06 §6 |
| 4.13 Reports (builder, clicks/conversions logs, exports, B/W lists) | 06 §4–7, 03 Reports |
| 4.14 Domains | 07 §1–4 |
| 4.15 Users | 08 |
| 4.16 Settings: Main, Bot lists, System, Privacy, Branding, Postback URL, Custom metrics, Conversion types, Geo DBs | 09 §7, 04 §5.1, 08 §7, 10 Branding, 05, 06 §1, 07 §5 |
| 4.16 Settings: MCP | v2 (11 "Later") |
| 4.17 Maintenance (geo profiles, status, logs, archive, import, simulate, delete stats, update) | 07 §5.5, 09 §6, §9, 05 §10 |
| 4.18 Integrations (FB costs/CAPI, Google, TikTok, Cloudflare, Namecheap) | 05 §7–8, 07 §4, 11 phase 8 |
| 8.1–8.2 Routing engine, flow editor, filters | 04 §1–7, 10 §5 |
| 8.2 Flow Monitoring tab | v2 (11 "Later") |
| 8.4 Postback endpoint | 05 §1–4 |
| 8.6 Macros | 04 §8 |
| 8.13 Installer | 09 §1–4 |

Deliberate differences from the reference:
- "Allow PHP in local landing pages": AFT never executes server-side code from uploaded landings (security, 08 §6). Macros in HTML cover the same need.
- User limit warning on Users: self-hosted AFT has no seat limit.
- Licence key step after install: not needed.

---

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

---

# 02. PostgreSQL schema

All DDL in this file was run end to end on PostgreSQL 16 without errors (44 tables) on 2026-12-16.

Target: PostgreSQL 16. Extensions: `pgcrypto` (gen_random_bytes), `citext`, `btree_gist` (IP range lookups), `pg_partman` optional (or AFT's own partition job).

Conventions: every entity table has `id bigint generated always as identity primary key`, `created_at`, `updated_at`, `deleted_at` (soft delete) and `state`. Money is `numeric(18,6)`. Times are `timestamptz` (UTC).

## 1. Enums

```sql
create extension if not exists pgcrypto;
create extension if not exists citext;
create extension if not exists btree_gist;

create type entity_state      as enum ('active','disabled');
create type group_kind        as enum ('campaign','landing','offer','domain');
create type user_role         as enum ('admin','member');
create type flow_type         as enum ('forced','regular','default');
create type flow_schema       as enum ('landings_offers','redirect','action');
create type rotation_mode     as enum ('position','weight');
create type bind_mode         as enum ('off','flows','flows_landings','flows_landings_offers');
create type cost_model        as enum ('cpc','cpuc','cpm','cpa','cps','revshare','auto','none');
create type uniq_method       as enum ('ip','ip_ua','param');
create type page_type         as enum ('local','redirect','preload','action');
create type redirect_type     as enum ('http302','meta','js','blank_referrer','curl','double_meta','form_submit','iframe','remote');
create type action_type       as enum ('send_to_campaign','not_found','show_text','show_html','do_nothing');
create type offer_select      as enum ('after_click','before_click');
create type payout_type       as enum ('cpa','cpc');
create type tracking_method   as enum ('redirect','js_script','server_client');
create type domain_status     as enum ('awaiting_dns','requesting_cert','ok','error','suspended');
create type http_method       as enum ('GET','POST');
create type access_level      as enum ('none','full','read_only','selected','created_and_selected');
create type cap_capacity      as enum ('increase','decrease','none');
create type job_status        as enum ('queued','running','done','failed');
```

## 2. Users, auth, settings

```sql
create table users (
  id            bigint generated always as identity primary key,
  login         citext not null unique,
  password_hash text   not null,                 -- argon2id
  role          user_role not null default 'member',
  language      text not null default 'en',
  timezone      text not null default 'UTC',
  totp_secret   text,                            -- encrypted, optional 2FA
  last_login_at timestamptz,
  state         entity_state not null default 'active',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create table user_permissions (
  user_id        bigint not null references users(id) on delete cascade,
  section        text   not null check (section in ('campaigns','offers','landings','sources','networks','domains','reports')),
  level          access_level not null default 'none',
  group_ids      bigint[] not null default '{}',   -- read-only/selected by group
  resource_ids   bigint[] not null default '{}',   -- selected items
  primary key (user_id, section)
);

create table user_hidden_metrics (
  user_id    bigint not null references users(id) on delete cascade,
  metric_key text   not null,
  primary key (user_id, metric_key)
);

create table api_keys (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references users(id) on delete cascade,
  name        text not null,
  prefix      text not null,                       -- first 8 chars, shown in UI
  key_hash    text not null unique,                -- sha256 of full key
  last_used_at timestamptz,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create table sessions (
  id          text primary key,                    -- random 32 bytes base64url
  user_id     bigint not null references users(id) on delete cascade,
  ip          inet,
  user_agent  text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index on sessions (user_id);

create table settings (
  key        text primary key,                     -- e.g. 'main.currency', 'bots.empty_ua_is_bot'
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create table audit_log (
  id          bigint generated always as identity primary key,
  user_id     bigint references users(id),
  api_key_id  bigint references api_keys(id),
  action      text not null,                       -- create|update|delete|restore|login|...
  resource    text not null,                       -- 'campaign','flow',...
  resource_id bigint,
  diff        jsonb,                               -- {before, after}
  ip          inet,
  created_at  timestamptz not null default now()
);
create index on audit_log (resource, resource_id);
create index on audit_log (created_at);
```

## 3. Catalogue entities

```sql
create table groups (
  id         bigint generated always as identity primary key,
  kind       group_kind not null,
  name       text not null,
  created_at timestamptz not null default now(),
  unique (kind, name)
);

create table traffic_sources (
  id                bigint generated always as identity primary key,
  name              text not null,
  template          text,
  traffic_loss      numeric(5,2) not null default 0,
  s2s_postback_url  text,
  s2s_method        http_method not null default 'GET',
  s2s_statuses      text[] not null default '{sale}',
  s2s_status_map    jsonb not null default '{}',   -- rename statuses sent to the source, e.g. {"ftd":"Purchase"}
  parameters        jsonb not null default '{}',   -- see §9
  notes             text,
  created_by        bigint references users(id),
  state             entity_state not null default 'active',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);

create table affiliate_networks (
  id            bigint generated always as identity primary key,
  name          text not null,
  template      text,
  offer_params  text,                              -- appended to every offer URL, e.g. 'aff_sub={subid}'
  notes         text,
  created_by    bigint references users(id),
  state         entity_state not null default 'active',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);

create table landings (
  id            bigint generated always as identity primary key,
  name          text not null,
  group_id      bigint references groups(id),
  type          page_type not null default 'redirect',
  url           text,                              -- redirect/preload
  redirect_type redirect_type default 'http302',
  action        action_type,
  action_payload text,                             -- text/html for show_text/show_html
  folder        text unique,                       -- local: /lander/<folder>/
  archive_sha256 text,                             -- uploaded zip hash
  notes         text,
  created_by    bigint references users(id),
  state         entity_state not null default 'active',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);

create table offers (
  id                   bigint generated always as identity primary key,
  name                 text not null,
  group_id             bigint references groups(id),
  affiliate_network_id bigint references affiliate_networks(id),
  type                 page_type not null default 'redirect',
  url                  text,
  redirect_type        redirect_type default 'http302',
  action               action_type,
  action_payload       text,
  folder               text unique,
  countries            char(2)[] not null default '{}',
  payout_type          payout_type not null default 'cpa',
  payout               numeric(18,6) not null default 0,
  currency             char(3) not null default 'USD',
  payout_from_param    boolean not null default true,
  cap_enabled          boolean not null default false,
  cap_daily            integer,
  cap_timezone         text default 'UTC',
  cap_alt_offer_id     bigint references offers(id),
  "values"             jsonb not null default '{}', -- up to 10 named values
  notes                text,
  created_by           bigint references users(id),
  state                entity_state not null default 'active',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index on offers (affiliate_network_id);

create table domains (
  id                 bigint generated always as identity primary key,
  name               citext not null unique check (name = lower(name)),
  group_id           bigint references groups(id),
  allow_indexing     boolean not null default false,
  admin_access       boolean not null default false,
  https_only         boolean not null default true,
  index_campaign_id  bigint,                       -- fk added after campaigns
  intercept_404      boolean not null default false,
  cloudflare_proxy   boolean not null default false,
  dns_provider       text,
  status             domain_status not null default 'awaiting_dns',
  error              text,
  resolved_ips       inet[] not null default '{}',
  cert_expires_at    timestamptz,
  next_check_at      timestamptz not null default now(),
  check_failures     integer not null default 0,
  notes              text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
```

## 4. Campaigns and flows

```sql
create table campaigns (
  id                 bigint generated always as identity primary key,
  name               text not null,
  alias              text not null,
  domain_id          bigint references domains(id),          -- null = server IP
  group_id           bigint references groups(id),
  source_id          bigint references traffic_sources(id),
  rotation           rotation_mode not null default 'position',
  bind_mode          bind_mode not null default 'off',
  cost_model         cost_model not null default 'cpc',
  cost_value         numeric(18,6) not null default 0,
  cost_currency      char(3) not null default 'USD',
  cost_from_param    boolean not null default false,
  traffic_loss       numeric(5,2) not null default 0,
  uniq_method        uniq_method not null default 'ip_ua',
  uniq_param         text,                                   -- when uniq_method='param'
  uniq_use_cookies   boolean not null default true,
  uniq_ttl_hours     integer not null default 24 check (uniq_ttl_hours between 1 and 8760),
  api_token          text not null default encode(gen_random_bytes(16),'hex'),
  tracking_method    tracking_method not null default 'redirect',
  code_settings      jsonb not null default '{"send_se_referrer":true,"title_as_keyword":false,"send_query":true}',
  parameters         jsonb not null default '{}',           -- overrides source parameters
  notes              text,
  created_by         bigint references users(id),
  state              entity_state not null default 'active',
  config_version     integer not null default 1,             -- bumped on any routing change
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create unique index campaigns_alias_uq on campaigns (alias) where deleted_at is null;
alter table domains add constraint domains_index_campaign_fk foreign key (index_campaign_id) references campaigns(id);

create table flows (
  id               bigint generated always as identity primary key,
  campaign_id      bigint not null references campaigns(id) on delete cascade,
  name             text not null,
  type             flow_type not null default 'regular',
  position         integer not null default 0,
  weight           numeric(6,2) not null default 100,
  collect_clicks   boolean not null default true,
  schema           flow_schema not null default 'landings_offers',
  offer_select     offer_select not null default 'after_click',
  redirect_url     text,
  redirect_type    redirect_type,
  action           action_type,
  action_payload   text,                                   -- text, html or target campaign id
  filter_mode      text not null default 'and' check (filter_mode in ('and','or')),
  filters          jsonb not null default '[]',            -- see §9
  state            entity_state not null default 'active',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index on flows (campaign_id, type, position) where deleted_at is null;

create table flow_landings (
  flow_id    bigint not null references flows(id) on delete cascade,
  landing_id bigint not null references landings(id),
  share      numeric(6,2) not null default 100,
  state      entity_state not null default 'active',
  primary key (flow_id, landing_id)
);

create table flow_offers (
  flow_id  bigint not null references flows(id) on delete cascade,
  offer_id bigint not null references offers(id),
  share    numeric(6,2) not null default 100,
  state    entity_state not null default 'active',
  primary key (flow_id, offer_id)
);

create table favourite_flows (
  id         bigint generated always as identity primary key,
  name       text not null,
  definition jsonb not null,                               -- serialized flow incl. landings/offers
  created_by bigint references users(id),
  created_at timestamptz not null default now()
);

create table campaign_postbacks (
  id          bigint generated always as identity primary key,
  campaign_id bigint not null references campaigns(id) on delete cascade,
  url         text not null,
  method      http_method not null default 'GET',
  statuses    text[] not null default '{sale}',
  status_map  jsonb not null default '{}',
  state       entity_state not null default 'active',
  created_at  timestamptz not null default now()
);
```

## 5. Lists, geo, bots, conversion types, custom metrics

```sql
create table geo_profiles (
  id        bigint generated always as identity primary key,
  name      text not null unique,
  countries char(2)[] not null,
  is_preset boolean not null default false
);

create table bw_lists (                                    -- Black and White lists
  id         bigint generated always as identity primary key,
  name       text not null unique,
  kind       text not null check (kind in ('ip','value')),
  created_at timestamptz not null default now()
);
create table bw_list_items (
  list_id  bigint not null references bw_lists(id) on delete cascade,
  ip_range inet,                                           -- kind=ip (cidr)
  value    text,                                           -- kind=value
  check ((ip_range is not null) <> (value is not null))
);
create index on bw_list_items using gist (ip_range inet_ops) where ip_range is not null;

create table bot_ip_ranges (                               -- user-added + bundled generic crawler/datacenter ranges
  id     bigint generated always as identity primary key,
  range  cidr not null,
  source text not null default 'user',                     -- 'user' | 'bundled'
  unique (range)
);
create table bot_signatures (
  id        bigint generated always as identity primary key,
  substring text not null unique,
  source    text not null default 'user'
);

create table geo_dbs (
  id          bigint generated always as identity primary key,
  code        text not null unique,                        -- 'dbip_city_lite','ip2l_lite_db11','ip2proxy_lite_px2'
  name        text not null,
  fields      text[] not null,                             -- {country,region,city,isp,proxy,...}
  file_path   text,
  license_key text,                                        -- encrypted
  status      text not null default 'no_key',              -- ok|no_key|error|downloading
  error       text,
  version     text,
  updated_at  timestamptz
);
-- field -> db mapping lives in settings key 'geo.field_sources'

create table conversion_types (
  id                 bigint generated always as identity primary key,
  key                text not null unique,                 -- 'sale','lead','rejected','registration','deposit','trash','upsell', custom...
  name               text not null,
  is_builtin         boolean not null default false,
  match_values       text[] not null default '{}',         -- incoming status values mapped to this type
  in_conversions     boolean not null default true,
  in_revenue         boolean not null default true,
  revenue_bucket     text not null default 'confirmed' check (revenue_bucket in ('confirmed','hold','rejected','trash','registration','deposit','custom')),
  send_s2s           boolean not null default true,
  cap_capacity       cap_capacity not null default 'none',
  next_types         text[] not null default '{}',         -- allowed transitions (empty = any)
  position           integer not null default 0,
  state              entity_state not null default 'active'
);
-- custom types: is_builtin=false; match_values must be unique across types (enforced in api, case-insensitive)

create table custom_metrics (
  id         bigint generated always as identity primary key,
  key        text not null unique,                         -- 'cm_12'
  name       text not null,
  formula    text not null,                                -- parsed & validated, see 06
  format     text not null default 'number' check (format in ('number','percent','money')),
  decimals   smallint not null default 2,
  highlight  jsonb                                         -- {"gt":0,"color":"green"}
);

create table exchange_rates (
  currency   char(3) not null,
  rate_to_base numeric(20,10) not null,
  fetched_at timestamptz not null,
  primary key (currency)
);
```

## 6. Click and conversion data

### 6.1 `clicks` (daily range partitions)

```sql
create table clicks (
  subid            text not null,                          -- 16-char sortable id
  created_at       timestamptz not null,
  campaign_id      bigint not null,
  flow_id          bigint,
  landing_id       bigint,
  offer_id         bigint,
  source_id        bigint,
  affiliate_network_id bigint,
  parent_campaign_id bigint,                               -- send_to_campaign chains
  visitor_code     text,                                   -- cookie id
  ip               inet not null,
  country          char(2),
  region           text,
  city             text,
  isp              text,
  asn              integer,
  operator         text,
  connection_type  text,
  device_type      text,
  device_brand     text,
  device_model     text,
  os               text,
  os_version       text,
  browser          text,
  browser_version  text,
  language         text,
  user_agent       text,
  referrer         text,
  search_engine    text,
  keyword          text,
  site             text,
  external_id      text,
  creative_id      text,
  ad_campaign_id   text,
  sub_ids          text[],                                 -- index 1..30 => sub_id_1..30
  params           jsonb,                                  -- other query params
  is_bot           boolean not null default false,
  bot_reason       text,                                   -- 'ua_list','ip_list','empty_ua','geo_db'
  is_proxy         boolean not null default false,
  is_unique_campaign boolean not null default false,
  is_unique_flow   boolean not null default false,
  is_unique_global boolean not null default false,
  is_empty_referrer boolean not null default false,
  lp_viewed        boolean not null default false,
  lp_clicked_at    timestamptz,
  cost             numeric(18,6) not null default 0,       -- in base currency
  primary key (created_at, subid)
) partition by range (created_at);

create index on clicks using brin (created_at);
create index on clicks (subid);                            -- per-partition, used by postbacks (subid prefix carries time)
create index on clicks (campaign_id, created_at);
```

The worker creates partitions 7 days ahead (`clicks_2026_12_16`) and drops partitions older than the "Statistics data retention" setting. Because `subid` encodes its timestamp (04 §9), postback lookups go straight to one partition.

### 6.2 `conversions`

```sql
create table conversions (
  id               bigint generated always as identity,
  subid            text not null,
  click_created_at timestamptz not null,                   -- copy for partition pruning & "click date" reports
  tid              text,                                   -- transaction id
  type_key         text not null references conversion_types(key),
  original_status  text,
  revenue          numeric(18,6) not null default 0,       -- base currency
  revenue_original numeric(18,6),
  currency_original char(3),
  cost_override    numeric(18,6),
  -- denormalized click dims for fast logs / reports:
  campaign_id bigint, flow_id bigint, landing_id bigint, offer_id bigint, source_id bigint, affiliate_network_id bigint,
  country char(2),
  params           jsonb,                                  -- raw postback params
  created_at       timestamptz not null default now(),     -- conversion time
  updated_at       timestamptz not null default now(),
  primary key (created_at, id)
) partition by range (created_at);
create unique index conversions_subid_tid_uq on conversions (subid, coalesce(tid,''), created_at);
create index on conversions (subid);
```

Because a later postback for the same subid without `tid` **updates** the previous conversion, the worker looks up by `(subid, tid)` across partitions using the click date as the lower bound. A small helper table keeps that fast:

```sql
create table conversion_keys (                             -- unpartitioned locator
  subid  text not null,
  tid    text not null default '',
  conversion_created_at timestamptz not null,
  conversion_id bigint not null,
  primary key (subid, tid)
);
```

### 6.3 Rollups (what grids and reports read)

```sql
create table stats_hourly (
  hour            timestamptz not null,                    -- truncated to hour UTC
  campaign_id     bigint not null,
  flow_id         bigint not null default 0,
  landing_id      bigint not null default 0,
  offer_id        bigint not null default 0,
  source_id       bigint not null default 0,
  affiliate_network_id bigint not null default 0,
  country         char(2) not null default '',
  -- counters
  clicks          bigint not null default 0,
  uniq_campaign   bigint not null default 0,
  uniq_flow       bigint not null default 0,
  uniq_global     bigint not null default 0,
  bots            bigint not null default 0,
  proxies         bigint not null default 0,
  empty_referrers bigint not null default 0,
  lp_views        bigint not null default 0,
  lp_clicks       bigint not null default 0,
  cost            numeric(18,6) not null default 0,
  conv            jsonb not null default '{}',             -- {"sale":3,"lead":5,...} by type key (by conversion date)
  revenue         jsonb not null default '{}',             -- {"sale":"12.50",...}
  primary key (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country)
) partition by range (hour);

create table stats_hourly_by_click_date (like stats_hourly including all) partition by range (hour);
```

Two copies exist so reports can switch "conversion date basis" (Click vs Conversion, Settings → System). Flat columns per built-in type (`sales`, `leads`, `rev_confirmed`...) can replace the jsonb once profiling shows a win; jsonb keeps custom types simple at first.

Report builder dimensions not in the rollup key (city, OS, sub_id_n, keyword...) read the raw `clicks` partitions joined with `conversions`; see 06 §4.

### 6.4 Counters and caps

```sql
create table offer_caps (
  offer_id bigint not null references offers(id) on delete cascade,
  day      date   not null,                                -- in the offer's cap_timezone
  count    integer not null default 0,
  primary key (offer_id, day)
);
```

Live cap checks use Redis (`cap:<offer>:<day>`); this table is the durable copy and the source on Redis restart.

## 7. Logs, jobs, integrations, reports

```sql
create table postback_log (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  ip inet, method text, query text, body text,
  result text not null,                                    -- 'created','updated','duplicate','unknown_status','unknown_subid','error'
  message text, subid text, conversion_id bigint
);
create table s2s_postback_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  conversion_id bigint, subid text, target text,           -- 'source' | 'campaign:<id>' | 'integration:<id>'
  url text, method text, attempt int, http_status int, response text, duration_ms int
);
create table ssl_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  domain_id bigint, event text, message text
);
create table traffic_log (                                 -- routing explanation, short retention (e.g. 2 days)
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  campaign_id bigint, subid text, lines text[]
);
create index on traffic_log (campaign_id, created_at);

create table integration_accounts (
  id            bigint generated always as identity primary key,
  provider      text not null,                             -- 'facebook_costs','facebook_capi','google_ads','tiktok','cloudflare','namecheap'
  name          text not null,
  credentials   bytea not null,                            -- AES-256-GCM
  campaign_ids  bigint[] not null default '{}',
  settings      jsonb not null default '{}',               -- ad account id, pixel id, api version, interval...
  use_proxy     boolean not null default false,
  state         entity_state not null default 'active',
  status        text not null default 'pending',           -- success|error|pending
  last_error    text,
  next_update_at timestamptz,
  created_at    timestamptz not null default now()
);

create table cost_imports (                                -- costs pulled from ad platforms
  campaign_id bigint not null, hour timestamptz not null,
  ad_campaign_id text not null default '', amount numeric(18,6) not null,
  integration_account_id bigint,
  primary key (campaign_id, hour, ad_campaign_id)
);

create table saved_reports (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users(id) on delete cascade,
  name       text not null,
  definition jsonb not null,                               -- see 06 §4
  in_sidebar boolean not null default true,
  created_at timestamptz not null default now()
);

create table grid_views (                                  -- per-user saved columns/sort per list page
  user_id bigint not null references users(id) on delete cascade,
  page    text not null,
  state   jsonb not null,
  primary key (user_id, page)
);

create table exports (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users(id),
  name       text not null,
  format     text not null check (format in ('csv','xlsx','html')),
  definition jsonb not null,
  status     job_status not null default 'queued',
  file_path  text, rows bigint, error text,
  created_at timestamptz not null default now(), finished_at timestamptz
);

create table notifications (                              -- top-bar bell
  id         bigint generated always as identity primary key,
  user_id    bigint references users(id) on delete cascade,  -- null = all admins
  level      text not null check (level in ('info','success','warning','error')),
  title      text not null,
  body       text,
  link       text,                                         -- in-app route, e.g. /domains?status=error
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on notifications (user_id, read_at);

create table bindings (                                    -- durable copy; live copy in Redis
  campaign_id  bigint not null,
  visitor_key  text not null,
  flow_id bigint, landing_id bigint, offer_id bigint,
  expires_at timestamptz not null,
  primary key (campaign_id, visitor_key)
);
```

## 8. Seed data

- `conversion_types`: sale (`sale approved 1 done confirm`, revenue confirmed, S2S on, cap increase), lead (`lead pending hold 0`, hold, S2S off), rejected (`rejected declined cancelled -1`, in_conversions false, cap decrease), registration, deposit, trash, upsell.
- `geo_profiles` presets: USA and Canada, West Europe, Europe, CIS, North America, Latin America, English-speaking, German-speaking, French-speaking, Spanish-speaking, Portuguese-speaking, Italian-speaking.
- `settings` defaults (see 09 §7).
- `traffic_sources` / `affiliate_networks` templates live in `packages/shared/templates/*.json` (not in DB); "From template" copies values.

## 9. JSON column shapes

### `traffic_sources.parameters` / `campaigns.parameters`
```json
{
  "keyword":        {"name": "keyword",        "placeholder": "{keyword}"},
  "cost":           {"name": "cost",           "placeholder": "{cost}"},
  "currency":       {"name": "currency",       "placeholder": ""},
  "external_id":    {"name": "external_id",    "placeholder": "{clickid}"},
  "creative_id":    {"name": "creative_id",    "placeholder": ""},
  "ad_campaign_id": {"name": "ad_campaign_id", "placeholder": "{campaignid}"},
  "source":         {"name": "source",         "placeholder": ""},
  "sub_id_1":       {"name": "sub_id_1", "label": "Placement", "placeholder": "{placement}"}
}
```

### `flows.filters`
```json
[
  {"type": "country",     "negate": false, "values": ["US","CA"]},
  {"type": "device_type", "negate": false, "values": ["mobile","tablet"]},
  {"type": "bot",         "negate": true},
  {"type": "limit",       "period": "day", "max": 5000},
  {"type": "sub_id",      "index": 3, "negate": false, "values": ["news*"]},
  {"type": "ip",          "negate": true, "values": ["10.0.0.0/8"], "lists": [4]},
  {"type": "timetable",   "tz": "America/New_York", "schedule": {"mon":[[9,18]],"tue":[[9,18]]}}
]
```

## 10. Retention jobs

| Data | Default | Setting |
|---|---|---|
| `clicks`, `conversions` partitions | 365 days | System → Statistics data retention |
| `stats_hourly*` | forever (small) | |
| `traffic_log` | 2 days | |
| `postback_log`, `s2s_postback_log`, `ssl_log` | 30 days | |
| `audit_log` | 180 days | System → Audit log retention |
| soft-deleted entities | 60 days | System → Archive retention |
| `exports` files | 7 days | |
| `sessions` | on expiry | |

---

# 03. Admin REST API

Base path: `/admin/api/v1`. JSON in and out. The React app uses exactly this API, so everything the UI does can be scripted.

## 1. Auth

| Method | How | Used by |
|---|---|---|
| Session cookie | `POST /auth/login` sets `aft_sid` (HttpOnly, Secure, SameSite=Strict). CSRF: double-submit token header `X-CSRF-Token` on mutations | Web UI |
| API key | `Api-Key: aft_<prefix>_<secret>` header | Scripts, integrations |
| Campaign token | `?token=<campaign.api_token>` | Click API only (router) |

Rate limits: login 10/min/IP with exponential lockout; API 600 req/min/key.

## 2. Conventions

- **Errors**: `{"error": {"code": "validation_failed", "message": "...", "fields": {"name": "Required"}}}` with 400/401/403/404/409/422/429/500.
- **Money** as strings (`"12.500000"`).
- **Timestamps** ISO-8601 UTC. Reports accept `tz`.
- **Soft delete**: `DELETE` moves to Archive. `POST /archive/:section/:id/restore` restores.
- **Bulk**: `POST /:entity/bulk` with `{"ids":[...],"action":"disable|enable|delete|archive|move_group","group_id":3}`.
- **Pagination** for plain lists: `?page=1&per_page=50`, response `{items, total}`.
- **Grid endpoint** (any list page with stats): `POST /:entity/grid`:

```json
{
  "range": {"from": "2026-12-01T00:00:00", "to": "2026-12-16T23:59:59", "tz": "Asia/Kolkata"},
  "columns": ["id","name","group","clicks","conversions","cr_sales","revenue_confirmed","cost","profit_confirmed","roi_confirmed","cpa"],
  "filters": {"state": "active", "group_id": 4, "source_id": 2, "search": "fb"},
  "sort": [{"column": "clicks", "dir": "desc"}],
  "page": 1, "per_page": 250
}
```
Response: `{"rows":[{...}], "totals": {...}, "total": 1532}`. Column keys come from the metric registry (06 §1) plus the entity's attribute columns. Hidden-metric permissions are enforced server-side.

## 3. Endpoints

### Auth and profile
```
POST   /auth/login                 {login, password, totp?}
POST   /auth/logout
GET    /auth/me                    user + permissions + hidden metrics
PATCH  /auth/me                    language, timezone, password (requires current)
GET    /setup/status               {needs_setup: bool}        (unauthenticated)
POST   /setup                      {setup_token, login, password}  first admin only
```

### Top bar
```
GET    /search?q=                  global search: campaigns, flows, offers, landings, sources, networks, domains by id/name/alias,
                                   and an exact subid jumps to the Clicks log (max 8 per type)
GET    /notifications?unread=1     bell list
POST   /notifications/:id/read  |  POST /notifications/read-all
GET    /help/links                 docs URL per page (Help menu and "How to work with X?" links)
```

### Campaigns
```
POST   /campaigns/grid
GET    /campaigns/:id              campaign + flows (+ landings/offers) + postbacks
POST   /campaigns                  create (alias auto if empty)
PATCH  /campaigns/:id
DELETE /campaigns/:id
POST   /campaigns/:id/clone
POST   /campaigns/:id/reset-stats  {from?, to?}
GET    /campaigns/:id/links        {campaign_url, tracking code snippets per method}
POST   /campaigns/:id/regenerate-token
GET    /campaigns/:id/history      audit entries for this campaign + its flows
GET    /campaigns/:id/traffic-log  ?limit=100  routing explanations
GET    /campaigns/:id/flows/export
POST   /campaigns/:id/flows/import {flows:[...]}
POST   /campaigns/bulk
GET    /campaigns/check-alias?alias=abc
```

### Flows
```
GET    /campaigns/:id/flows?range=...      flows + per-flow clicks/UC/bots
POST   /campaigns/:id/flows
PATCH  /flows/:id
DELETE /flows/:id
PUT    /campaigns/:id/flows/order   {ids:[...]}          drag reorder
POST   /campaigns/:id/flows/equalize                     equal weights for regular flows
POST   /flows/bulk                  {ids, action: clone|delete|enable|disable|replace_url, find, replace}
POST   /flows/:id/favourite         save as favourite
GET    /favourite-flows
POST   /campaigns/:id/flows/from-favourite/:favId
DELETE /favourite-flows/:id
```

### Landings, offers, sources, networks
Same shape for each (`landings`, `offers`, `traffic-sources`, `affiliate-networks`):
```
POST   /:entity/grid
GET    /:entity/:id
POST   /:entity
PATCH  /:entity/:id
DELETE /:entity/:id
POST   /:entity/:id/clone
POST   /:entity/bulk
GET    /:entity/options?search=      id+name list for comboboxes (permission filtered)
```
Extras:
```
POST   /landings/:id/upload           multipart zip -> extracted to DATA_DIR/landers/<folder>
GET    /landings/:id/files            file tree of a local landing
GET    /landings/:id/preview-url
GET    /landings/:id/snippets         offer-link snippets (HTML/JS/server)
POST   /offers/:id/upload             local offers
GET    /templates/traffic-sources     bundled templates
GET    /templates/affiliate-networks
GET    /affiliate-networks/:id/postback-url
```

### Groups
```
GET    /groups?kind=campaign
POST   /groups                     {kind, name}
PATCH  /groups/:id
DELETE /groups/:id                 entities keep working, group_id set null
```

### Domains
```
POST   /domains/grid
POST   /domains                    {names:"a.com,b.com", group_id, allow_indexing, admin_access, https_only, index_campaign_id, intercept_404}
PATCH  /domains/:id
DELETE /domains/:id
POST   /domains/:id/check          force DNS + cert check now
GET    /domains/server-ip
```

### Reports
```
POST   /reports/build              report definition -> rows (06 §4)
POST   /reports/tree-children      drill-down a tree node
GET    /reports/dimensions         list of groupable dimensions
GET    /reports/metrics            metric catalogue (incl. custom, minus hidden)
GET    /saved-reports  | POST /saved-reports | PATCH /saved-reports/:id | DELETE /saved-reports/:id
POST   /logs/clicks                {range, campaign_id?, search_subid?, filters, columns, page}
POST   /logs/conversions           same
POST   /trends                     {period: hours|days|weekdays|months, range, filters, metrics}
POST   /dashboard                  {range, campaign_ids?} -> tiles, hourly series, widgets
POST   /exports                    {name, format, kind: report|clicks|conversions|grid, definition}
GET    /exports                    list
GET    /exports/:id/download
DELETE /exports/:id
```

### Black and White lists
```
GET/POST /bw-lists, PATCH/DELETE /bw-lists/:id
POST   /bw-lists/:id/items         {text:"1.2.3.4\n10.0.0.0/8"}   merge
DELETE /bw-lists/:id/items         {text} | {all:true}
```

### Users
```
GET    /users
POST   /users
GET    /users/:id                  incl. permissions, hidden metrics
PATCH  /users/:id
DELETE /users/:id                  not self, not last admin
PUT    /users/:id/permissions      [{section, level, group_ids, resource_ids}]
PUT    /users/:id/hidden-metrics   ["revenue_confirmed", ...]
GET    /users/:id/api-keys
POST   /users/:id/api-keys         {name} -> returns full key ONCE
DELETE /api-keys/:id
```

### Settings
```
GET    /settings                    all keys user may see
PATCH  /settings                    {"main.currency":"EUR", ...}
GET    /settings/postback           generic postback URL, key, aliases
PATCH  /settings/postback           aliases
POST   /settings/postback/rotate-key
GET    /settings/branding          (public subset also served unauthenticated for the login page)
PATCH  /settings/branding          {app_name, logo (multipart via /settings/branding/logo), primary_color, favicon}
GET    /bots/ip-ranges?source=user  | POST /bots/ip-ranges {text} | DELETE /bots/ip-ranges {text|all}
GET    /bots/signatures             | POST | DELETE
GET/POST/PATCH/DELETE /custom-metrics
POST   /custom-metrics/validate     {formula} -> ok | error position
GET/POST/PATCH/DELETE /conversion-types   (built-ins: only match_values and flags editable)
GET    /geo-dbs
PATCH  /geo-dbs/:code               {license_key}
POST   /geo-dbs/:code/upload        multipart file
POST   /geo-dbs/:code/update        trigger download
PUT    /geo-dbs/field-sources       {"country":"dbip_city_lite","isp":"ip2l_lite_db11","proxy":"ip2proxy_lite_px2"}
GET    /geo-lookup?ip=1.2.3.4       debug: what each DB returns
GET/POST/PATCH/DELETE /geo-profiles
```

### Integrations
```
GET    /integrations                          cards with account counts
GET    /integrations/:provider/accounts
POST   /integrations/:provider/accounts
PATCH  /integration-accounts/:id
DELETE /integration-accounts/:id
POST   /integration-accounts/:id/sync         run now
POST   /integration-accounts/:id/duplicate
GET    /integration-accounts/:id/mapping      (CAPI) conversion type -> event name
PUT    /integration-accounts/:id/mapping
```

### Maintenance
```
GET    /maintenance/status
GET    /maintenance/logs/:kind     kind=system|traffic|postbacks|s2s|ssl|audit, filters, page
GET    /maintenance/archive?section=campaigns
POST   /maintenance/archive/:section/:id/restore
DELETE /maintenance/archive/:section/:id
POST   /maintenance/archive/restore-all | /maintenance/archive/purge
POST   /maintenance/simulate       {campaign_id, count, lists:{ips:[], user_agents:[], referrers:[], keywords:[], languages:[], sources:[], sub_ids:{1:[...]}, params:{}}}
POST   /maintenance/import-conversions   {csv} or multipart
POST   /maintenance/delete-stats   {campaign_ids, from, to}
GET    /maintenance/version        {current, latest, changelog_url}
```

## 4. Router (public) endpoints

Served by the router, not under `/admin`:

| Path | Purpose |
|---|---|
| `GET /:alias` | Campaign click (04) |
| `GET /` | Domain's index campaign, else 404 / blank |
| `GET /?_lp=1&_token=...` | Landing → offer click (JS/universal link) |
| `GET /lp/:token` | Same, path style used by `{offer}` macro |
| `GET /lander/:folder/*` | Local landing files (macros rendered in `.html`) |
| `GET /offer/:folder/*` | Local offer files |
| `GET|POST /:postbackKey/postback` | Conversion postback (05) |
| `GET /click_api/v3?token=&ip=&user_agent=&...` | Click API: run the engine server-side and return JSON (for server-side integrations) |
| `GET /js/aft.js` | Tracking script for "JS script" tracking method |
| `GET /robots.txt` | Per-domain robots |
| `GET /.well-known/aft-check/:nonce` | Domain ownership check used by DNS/SSL job |
| `GET /_caddy/ask?domain=` | Internal only (Caddy on-demand TLS gate) |

### Click API v3 response
```json
{
  "subid": "0Q3G7Y2M4N8P5R6T",
  "campaign_id": 12, "flow_id": 33, "landing_id": null, "offer_id": 7,
  "action": {"type": "redirect", "redirect_type": "http302", "url": "https://..."},
  "is_bot": false, "is_unique_campaign": true,
  "info": {"country":"DE","device_type":"mobile","os":"Android","browser":"Chrome"}
}
```

## 5. OpenAPI

The api generates OpenAPI 3.1 from zod schemas (`@fastify/swagger` + `zod-to-openapi`) at `/admin/api/v1/openapi.json`; the UI's "API" help link opens a Scalar/Swagger UI page.

---

# 04. Click engine (router)

Lives in `apps/router` (I/O) and `packages/engine` (pure logic). Same engine powers live clicks, the Click API, Simulate traffic and the campaign traffic log.

## 1. Pipeline

```
request
  │
  ├─ 1. resolve       host + path -> campaign (or index campaign / 404 / robots / lander / postback)
  ├─ 2. parse         query -> canonical params via source+campaign parameter names and global aliases
  ├─ 3. enrich        geo, ISP/ASN, proxy, UA -> device/os/browser, language, referrer, search engine, keyword
  ├─ 4. classify      bot flag + reason; uniqueness (campaign/flow/global); visitor_code (cookie)
  ├─ 5. select flow   forced -> regular (position|weight, bindings) -> default -> do_nothing
  ├─ 6. execute       schema: landing/offer pick (caps, shares, binding) | redirect | action
  ├─ 7. render        macros in URL/HTML, append network offer_params
  ├─ 8. record        cost calc, XADD click event, set cookie, write traffic-log lines (sampled)
  └─ 9. respond       302 / HTML / text / 404 / proxied body
```

Each stage is a function `(ctx) => ctx` so tests can run them alone. `ctx.log: string[]` collects the "why" lines shown in Log and Simulate (for example `Flow #33 "DE mobile": filter Country is "DE" passed`).

## 2. Stage 1: resolve

1. Host lookup in `cfg:domains`. Unknown host → treat as the server IP (default domain behaviour) if the request is for the IP, else 404.
2. Path:
   - `/` → domain `index_campaign_id`, else 404 (or blank 200, setting).
   - `/robots.txt` → `Disallow: /` when `allow_indexing=false`, else `Allow: /`.
   - `/admin*` on a domain with `admin_access=false` → 404.
   - `/lander/...`, `/offer/...`, `/lp/...`, `/:key/postback`, `/click_api/...` → their handlers.
   - `/:alias` → campaign by alias. Not found and domain has `intercept_404` → index campaign, else 404.
3. Campaign disabled → index campaign of that domain, else 404.
4. `https_only` and request is HTTP → 301 to HTTPS (Caddy can do this per host, but the router checks too).
5. Prefetch requests (`Purpose: prefetch`, `Sec-Purpose: prefetch`) → 204 when "Ignore prefetch requests" is on, nothing recorded.

## 3. Stage 2: parse

- Merge source `parameters` with campaign overrides. For each canonical field (`keyword`, `cost`, `currency`, `external_id`, `creative_id`, `ad_campaign_id`, `source`, `sub_id_1..30`) read the query param named in `name`.
- Global aliases (Settings → Main) map additional names (`utm_term` → `keyword`).
- Remaining params go to `params` (kept for `{param_name}` macros and the Parameter filter).
- `cost` from URL is used when `cost_model='auto'` or `cost_from_param=true`; `currency` converts with `exchange_rates`.

## 4. Stage 3: enrich

| Field | Source |
|---|---|
| IP | Trusted proxy chain: `CF-Connecting-IP` only if `cloudflare_proxy`; else `X-Forwarded-For` last hop added by Caddy |
| country, region, city | field-source DB (07 §5) |
| isp, asn, operator, connection_type | ISP DB |
| is_proxy | proxy DB + `Via`/`Forwarded` headers |
| device_type, brand, model, os, os_version, browser, browser_version | UA parser (cached in an LRU keyed by UA string, 50k entries) |
| language | first tag of `Accept-Language` |
| referrer, is_empty_referrer | `Referer` header (or `se_referrer` from the JS tracker) |
| search_engine, keyword | parse referrer host against a search-engine table; keyword from its `q` param when not supplied |
| site | referrer host or `utm_source` |

Geo readers are memory-mapped and synchronous (microseconds per lookup).

## 5. Stage 4: classify

### 5.1 Bot and fraud flag (stats hygiene)
A click is flagged `is_bot=true` with the first matching reason:

1. **Known crawler UA**: `isbot` patterns + bundled generic list (search engine crawlers, uptime monitors, SEO tools, HTTP libraries such as curl/python-requests/Go-http-client, headless browser signatures) + user signatures from Settings → Bot lists.
2. **Empty UA** when "Consider empty user-agent as a bot" is on.
3. **Bot IP ranges**: bundled generic data-centre/hosting ranges (from public cloud provider published ranges) + user ranges. Lookup via a sorted range array with binary search (built at config load).
4. **Geo DB bot flag** where a DB supplies one.
5. **Spam referrers** when "Enable Spambot list" is on.

What the flag does:
- Counted in `Bots` / `Bot %` columns.
- "Skip bot traffic in cost updates" excludes them from cost.
- Usable in flow filters (`Bot is / is not`) so users can drop invalid traffic with a 404 / Do nothing flow, or keep it out of offers they pay per click on.

**Not included:** no bundled lists of ad-platform or moderation IPs, ASNs or user agents, and no template flow that serves a separate page to ad reviewers. See the scope note in [00-README](00-README.md).

### 5.2 Uniqueness
Visitor key by `uniq_method`:
- `ip` → `sha1(ip)`
- `ip_ua` → `sha1(ip + ua)`
- `param` → `sha1(value of uniq_param)`

If cookies are on and the `_aftv` cookie holds a visitor code, it is used in addition: unique only if both cookie and key are new (prevents IP-sharing undercount on mobile carriers while catching repeats).

Redis keys with TTL = `uniq_ttl_hours` from the first click (`SET NX EX`, not refreshed):
```
u:c:<campaign>:<key>      campaign uniqueness
u:f:<flow>:<key>          flow uniqueness (checked after flow pick)
u:g:<key>                 global uniqueness (TTL from settings, default 24h)
```
All three are one pipelined round trip. GDPR mode forces cookies off.

### 5.3 Visitor code
16-char random id stored in cookie `_aftv` (1 year, `SameSite=Lax`, `Secure`) when "Enable tracking cookies" is on. Used for bindings and `{visitor_code}`.

### 5.4 Worked example: send bots and blocked IPs to a 404

Goal: crawlers, scrapers, click-fraud scripts and IPs you have banned get a 404. Every other visitor goes through the normal flows. This keeps invalid traffic off the offer and out of paid-click counts.

**1. One-time setup**
- Settings → Bot lists: keep "Enable additional User-Agent bot list" and "Enable Bot IP list" on. Optionally turn on "Consider empty user-agent as a bot" and "Skip bot traffic in cost updates".
- Reports → Black and White Lists → create list **"Blocked IPs"** (kind `ip`) and paste one IP, range or CIDR per line, e.g. IPs seen generating fake clicks in the Clicks log.

**2. In the campaign, create a forced flow** (Create Flow → Forced), placed at the top:

| Tab | Setting |
|---|---|
| Main | Name "Block bots & banned IPs", Type Forced, Position 1, ☐ Collect clicks off (keeps them out of stats entirely) or on (to see them as Bots) |
| Schema | Action → **404 Not Found** |
| Filters | Mode **OR**; `Bot` IS; `IP` IS, list "Blocked IPs" |

Stored as:
```json
{
  "name": "Block bots & banned IPs", "type": "forced", "position": 1,
  "schema": "action", "action": "not_found", "collect_clicks": true,
  "filter_mode": "or",
  "filters": [
    {"type": "bot", "negate": false},
    {"type": "ip",  "negate": false, "values": [], "lists": [3]}
  ]
}
```

**3. What happens per click** (traffic log lines):
```
Click 0Q3G7Y2M... ip=203.0.113.9 ua="python-requests/2.31"
  bot: yes (ua_list: python-requests)
  Flow #41 "Block bots & banned IPs" (forced): Bot is "yes" passed (OR) -> selected
  Action: 404 Not Found
```
```
Click 0Q3G7Y2N... ip=198.51.100.20 ua="Mozilla/5.0 (iPhone ...)"
  bot: no
  Flow #41 "Block bots & banned IPs" (forced): Bot is "no", IP not in "Blocked IPs" -> skipped
  Flow #42 "US mobile" (regular): Country is "US" passed, Device type is "mobile" passed -> selected
  Landing #5 (100%), offer picked after click
```

**4. Variants**
- "Do nothing" (blank 200) instead of 404.
- Add `Proxy` IS to the OR list to drop proxy/VPN traffic too, or `Limit clicks` on a separate flow to cap per-hour volume.
- Use `Uniqueness` IS NOT (scope campaign) to stop repeat clicks from the same visitor reaching a CPC offer.
- To protect a single offer instead of the whole campaign, put the same filters (negated, AND mode) on that offer's regular flow.

**5. Where to see the effect:** Bots / Bot % columns in the Campaigns grid, the flow's Clicks/Bots counters in the editor, and Clicks log filtered by Flow = "Block bots & banned IPs".

**Scope:** this is invalid-traffic blocking. The bundled lists cover generic crawlers, HTTP libraries and data-centre ranges, not ad-platform review systems, and the example is not a way to show ad reviewers a different page.

## 6. Stage 5: flow selection

```ts
function selectFlow(c: CompiledCampaign, ctx: Ctx): Flow | null {
  for (const f of c.forced) if (passes(f, ctx)) return f;

  if (c.rotation === 'position') {
    for (const f of c.regular) if (passes(f, ctx)) return f;
  } else {
    const bound = c.bindMode !== 'off' && ctx.binding?.flowId && c.regularById.get(ctx.binding.flowId);
    if (bound && passes(bound, ctx)) return bound;
    let pool = c.regular.slice();
    while (pool.length) {
      const f = weightedPick(pool, ctx.rng);       // weight 0 never picked
      if (passes(f, ctx)) return f;
      pool = pool.filter(x => x !== f);             // try another
    }
  }
  if (c.default && passes(c.default, ctx)) return c.default;  // default normally has no filters
  return null;                                      // -> do_nothing
}
```

`passes(flow)`:
- No filters → true.
- `and` mode: every filter true. `or` mode: any filter true.
- A filter result is `match(values) XOR negate`.
- Disabled flows are not in the compiled lists.
- `Limit clicks` filter increments `INCR lim:<flow>:<period-bucket>` only when every *other* filter passed, then compares to max.

### 6.1 Filter catalogue and matching

| type | Input | Match rule |
|---|---|---|
| `parameter` | `{name, values}` | exact on `params[name]`; supports `@empty` |
| `referrer` | values | masks `*` `?`, `/regex/`, `@empty` |
| `x_requested_with` | values | exact header value |
| `site` | values | masks |
| `keyword` | values | masks, regex, `@empty` |
| `search_engine` | values | exact |
| `ad_campaign_id`, `creative_id` | values | masks, regex |
| `empty_referrer` | — | boolean |
| `proxy` | — | `is_proxy` |
| `country` | codes, `geo_profile_ids` | set membership |
| `region`, `city` | values | case-insensitive exact |
| `ip` | values (`1.2.3.4`, `1.2.3.*`, `1.2.3.4-1.2.3.99`, CIDR, regex), `lists` (bw_list ids) | compiled into range array + regex list |
| `ipv6` | — | address is v6 |
| `operator`, `isp`, `connection_type` | values | masks |
| `uniqueness` | `scope: flow|campaign|global` | uniqueness flag |
| `bot` | — | `is_bot` |
| `browser`, `os` | values | exact (from parser vocab) |
| `browser_version`, `os_version` | `{op: '>=', version}` | semver-ish compare |
| `device_model` | values | contains, case-insensitive |
| `device_type` | values | exact |
| `user_agent` | values | exact or `/regex/` |
| `language` | values | primary subtag |
| `sub_id` | `{index, values}` | masks, regex, `@empty` |
| `date_between` | `{from, to, tz}` | |
| `timetable` | `{tz, schedule}` | weekday + hour ranges |
| `limit` | `{period: hour|day|total, max}` | counter (no negate) |

Masks compile to anchored regexes once at config compile time. User regexes are validated at save time and run with a length cap on input (2 KB) to avoid catastrophic backtracking; use `re2` (node-re2) for user-supplied patterns.

### 6.2 Compiled campaign config
The api compiles a campaign into a JSON snapshot the router can use without SQL:
```json
{
  "id": 12, "v": 37, "alias": "ab12cd", "state": "active",
  "rotation": "weight", "bindMode": "flows_landings_offers",
  "uniq": {"method":"ip_ua","cookies":true,"ttlH":24},
  "cost": {"model":"cpc","value":"0.05","currency":"USD","fromParam":false,"loss":"5"},
  "params": {...}, "source": {"id":2,"name":"Facebook"},
  "forced": [...], "regular": [...], "default": {...},
  "landings": {"5": {...}}, "offers": {"7": {...,"network":{"offerParams":"aff_sub={subid}"},"cap":{...}}}
}
```

## 7. Stage 6: execute schema

### 7.1 Landings & offers
1. If bound (`flows_landings` or deeper) and the bound landing is still active in this flow → reuse.
2. Else weighted pick among active landings by `share`. "Without landing" is a pseudo-entry with its own share.
3. **No landing** → pick offer now and redirect to it.
4. **Landing** → issue an **LP token** (signed, `HMAC(APP_SECRET)` over `subid|campaign|flow|landing|exp`, exp = "Expiration time for LP tokens"). The landing's offer link becomes `https://<host>/lp/<token>`.
   - `offer_select=before_click`: pick the offer now, store it in the token, so `{offer_name}` and `{offer_value:NAME}` render on the landing.
   - `after_click`: pick when the LP click arrives.
5. Landing type:
   - `local` → serve `DATA_DIR/landers/<folder>/index.html` with macros rendered (HTML only; no server-side code execution).
   - `redirect` → redirect with its `redirect_type`.
   - `preload` → fetch the URL server-side once (cached 5 min), inject `<base href>` and render macros.
   - `action` → run the action.
6. `lp_viewed=true` on the click.

**LP click** (`/lp/:token` or `/?_lp=1&_token=`): verify token, mark `lp_clicked_at`, pick offer (if not already), write an `lp_click` event, redirect.

### 7.2 Offer pick and caps
- Weighted pick by `share` among active offers in the flow, honouring binding.
- If the offer has `cap_enabled`, check Redis `cap:<offer>:<day-in-cap-tz>` against `cap_daily`. Over cap → use `cap_alt_offer_id` (follow the chain, stop on a loop or after 5 hops). No alternative → next offer by weight; none → flow's fallback = do_nothing.
- Final URL: offer URL + network `offer_params` (joined with `?`/`&`) → macro render.
- `payout_type=cpc` offers book revenue on click (written as a synthetic `sale` conversion with `tid='cpc'`).

### 7.3 Redirect types

| Type | Response |
|---|---|
| `http302` | `302 Location: url` |
| `meta` | 200 HTML `<meta http-equiv="refresh" content="0;url=...">` |
| `js` | 200 HTML with `location.replace(url)` + `<noscript>` meta fallback |
| `blank_referrer` | 200 HTML that opens the target via a meta refresh in a context with `Referrer-Policy: no-referrer` |
| `double_meta` | meta → AFT intermediate URL → meta → target |
| `form_submit` | auto-submitting `<form method=POST>` with params as hidden inputs |
| `iframe` | full-viewport iframe of the target |
| `curl` | server fetches target (10 s timeout, 5 MB cap, follow 3 redirects) and returns body; `<base>` injected |
| `remote` | server GETs the URL; response body is the final URL; then 302 |

Server-side fetches (`curl`, `remote`, `preload`) block private/loopback address ranges (SSRF guard) and run with a dedicated HTTP agent and concurrency limit.

### 7.4 Actions

| Action | Behaviour |
|---|---|
| `send_to_campaign` | Re-enter the pipeline at stage 5 with another campaign; `parent_campaign_id` set; max depth 3 |
| `not_found` | 404 with empty body |
| `show_text` | 200 `text/plain` payload |
| `show_html` | 200 `text/html` payload (macros rendered) |
| `do_nothing` | 200 empty body |

## 8. Stage 7: macros

`packages/engine/macros.ts` implements a single-pass tokenizer over `{name}` / `{name:arg}`. Unknown macros are left as-is. Values are URL-encoded when rendering into URLs, HTML-escaped when rendering into HTML (context passed by caller). Full list in UI spec §8.6; implementation notes:

- `{subid}`, `{visitor_code}`, ids and names: from ctx.
- `{offer}`: the LP click URL for the current token.
- `{country:lang}`: localized name via `Intl.DisplayNames`.
- `{keyword:charset}`: re-encode (utf-8 / windows-1251 / iso-8859-1) using `iconv-lite`.
- `{date:format}`, `{conversion_time:format}`: `date-fns` format with a safe pattern subset.
- `{random:min,max}`, `{sample:a,b,c}`: from ctx.rng (seedable for tests and Simulate).
- `{from_file:name}`: random line from `DATA_DIR/macro-files/name.txt` (cached).
- Any parameter alias `{utm_source}` → `params`.

## 9. Stage 8: record

### 9.1 Subid format
16 chars, Crockford base32: 8 chars = seconds since 2024-01-01 (good to ~year 3100) + 8 random chars. Sortable, no coordination, and the postback handler can derive the partition date from the subid alone.

### 9.2 Cost
| Model | Click cost |
|---|---|
| `cpc` | `value / (1 - loss/100)` |
| `cpuc` | same, only when `is_unique_campaign` |
| `cpm` | `value / 1000` |
| `cpa`, `cps`, `revshare` | 0 on click; set on conversion (05 §5) |
| `auto` | `cost` param (converted to base currency) |
| `none` | 0 |
Bots get 0 when "Skip bot traffic in cost updates" is on. Imported ad-platform costs (integrations) later overwrite hourly cost totals in rollups for the mapped campaigns.

### 9.3 Event write
`XADD clicks MAXLEN ~ 5000000 * json` with all click fields. When `collect_clicks=false` on the flow, nothing is written except counters. If Redis is unavailable, the router appends to a local NDJSON spill file (`DATA_DIR/spill/`) that the worker replays.

### 9.4 Traffic log
Every click's `ctx.log` is written to `traffic_log` only when the campaign's Log panel is open (Redis flag `tlog:<campaign>` with 10 min TTL) or for 1% sampling, keeping volume small.

## 10. Bindings
Redis hash `b:<campaign>:<visitorKey>` → `{flow, landing, offer}` with TTL = uniqueness TTL, refreshed on each click. Worker mirrors to `bindings` table hourly for Redis-restart recovery.

## 11. Tracking methods
| Method | How it works |
|---|---|
| Redirect link | Ad points at `https://domain/alias?...` (default) |
| JS script | Advertiser page includes `<script src="https://domain/js/aft.js" data-campaign="alias">`; script calls `/click_api/v3` via `fetch` with `se_referrer`, page title (as keyword when enabled) and query string, then applies the returned action client-side (replace links / redirect) |
| Server client | Customer's own server calls Click API v3 with `token`, visitor IP, UA, headers; a small PHP and Node client library is published in the repo |

All non-redirect methods require a domain with status `ok`.

## 12. Performance plan
- Compiled configs in a per-process LRU (10k campaigns).
- One Redis round trip per click (pipeline uniqueness + binding + limits + caps + XADD).
- No `await` on DB in the router.
- Benchmarks in CI with autocannon: 3,000 rps per core at p99 < 15 ms for 302 responses on a 4-core box.

---

# 05. Conversions and postbacks

## 1. Endpoints

```
GET|POST https://<any OK domain or server IP>/<postback_key>/postback?subid=...&status=...&payout=...
```

- `postback_key`: 8 random chars from settings (`postback.key`), rotatable. Wrong key → 404, logged as `error`.
- POST accepts `application/x-www-form-urlencoded` and JSON.
- Response: `200 OK` text, or the `return` param's value. Always 200 for accepted-but-ignored cases, so networks don't retry forever; the outcome is in Logs → Postbacks.
- Per-network postback URL (shown in the Affiliate Network modal) is the same endpoint with that network's preferred param names pre-filled, e.g. `?subid={aff_sub}&status={status}&payout={payout}&tid={transaction_id}`.

Pixel variant for local landings: `<img src="https://domain/<key>/postback?subid={subid}&status=lead">`.

## 2. Parameter normalisation

1. Apply aliases from Settings → Postback URL (`clickid`→`subid`, `type`→`status`, `profit`/`revenue`→`payout`, `transaction_id`→`tid`, `conversion_time`→`date`).
2. Required: `subid`, `status`.
3. Optional: `payout` (may be negative), `currency`, `tid`, `cost`, `date`, `sub_id_1..30`, `keyword`, `external_id`, `creative_id`, `ad_campaign_id`, `source`, `return`, training params `lead_status`, `sale_status`, `rejected_status`, `registration_status`, `deposit_status`, `trash_status`, `<customkey>_status`.

## 3. Status → conversion type

```
resolveType(status, trainingParams):
  for each training param <key>_status present:
      if status in split(value, ',') -> return type <key>
  for each conversion type ordered by position:
      if lower(status) in type.match_values -> return type
  return null   -> log 'unknown_status', stop
```

## 4. Processing (worker, consumer group on `conversions` stream)

```
1. Normalise params, resolve type. Unknown -> log, ack, stop.
2. Find click: derive date from subid -> query that partition (and the next one for edge cases).
   Not found -> log 'unknown_subid' (keep in a retry set for 10 min in case the click is still in the stream), stop.
3. Revenue: payout_from_param ? payout : offer.payout (cpa).  Convert currency -> base.
4. Lookup existing by (subid, tid or '') in conversion_keys.
   a. none -> INSERT conversion. result 'created'.
   b. exists, identical type+revenue -> 'duplicate' (no S2S re-fire).
   c. exists, different -> check transition allowed (prev.type.next_types empty or contains new type)
        allowed -> UPDATE, result 'updated'; not allowed -> 'rejected_transition', stop.
5. Update click fields from postback (sub_id_n, keyword, external_id, ...). Cost override:
   campaign cost_model cpa  -> click.cost = campaign.cost_value on first counted conversion
   cps                       -> only when type = sale
   revshare                  -> click.cost = revenue * value/100
   postback `cost` param     -> click.cost = cost
6. Rollups: apply delta (old type/revenue removed, new added) to stats_hourly (conversion date) and
   stats_hourly_by_click_date (click date).
7. Offer cap: cap_capacity increase -> INCR cap key; decrease -> DECR (min 0). Write offer_caps.
8. S2S: if type.send_s2s and (new or type changed): enqueue s2s jobs (§6).
9. Ad platform conversion APIs: enqueue for mapped integrations (§7).
10. postback_log row.
```

Everything runs in one DB transaction per postback (steps 3–7), keyed by subid with an advisory lock (`pg_advisory_xact_lock(hashtext(subid))`) so concurrent postbacks for the same click serialise.

## 5. Revenue buckets and counting

| Type | Counts in Conversions | Revenue bucket |
|---|---|---|
| lead | yes | hold |
| sale | yes | confirmed |
| rejected | no | rejected |
| registration | yes | registration |
| deposit | yes | deposit |
| trash | no | trash |
| upsell | yes | confirmed |
| custom | configurable | custom (own columns) |

"Revenue (all)" = sum of buckets where `in_revenue=true`.

## 5a. Custom conversion statuses

Besides the 7 built-in types, an admin can create their own statuses (for example `upsell`, `ftd`, `qualified_lead`, `refund`, `trial`). They use the same `conversion_types` table (02 §5) with `is_builtin=false`.

### Create (Settings → Conversion types → Add new)

| Field | Meaning | Column |
|---|---|---|
| Name | Shown in grids, e.g. "FTD" | `name` |
| Key | Slug used in URLs and macros, e.g. `ftd`. Lower-case letters, digits, `_`. Fixed after creation | `key` |
| Parameter values | The `status` values a network sends that mean this status, as chips: `ftd first_deposit 7` | `match_values` |
| Include in conversions | Counted in the Conversions total (and CR, CPA) or not | `in_conversions` |
| Include in revenue | Its payout is added to Revenue (all) or not | `in_revenue` |
| Revenue bucket | Which revenue column it adds to: confirmed, hold, or its own column | `revenue_bucket` (`custom` = own column) |
| Send postback to traffic source | Fires S2S postbacks for this status | `send_s2s` |
| Offer capacity | Raises, lowers or leaves the offer's daily cap count | `cap_capacity` |
| Next statuses | Which statuses a conversion can move to from this one (empty = any) | `next_types` |

Validation: a parameter value can belong to only one type (unique across all types, case-insensitive), so a status is never ambiguous. Built-in types can't be deleted; only their values and flags can be edited. Deleting a custom type is blocked while conversions use it; it can be disabled instead (values stop matching, old data stays).

### Mapping network values
Resolution order is §3: the per-request training params first (`ftd_status=first_deposit,7` works for any custom key as `<key>_status`), then each type's parameter values. Example: a network sends `status=first_deposit`, and that value is a chip on the "FTD" type, so the conversion is stored with `type_key='ftd'`.

The affiliate network modal shows the postback URL with a hint listing every custom key's `<key>_status` training param.

### Reports and columns
Every type (built-in or custom) automatically adds two metrics to the registry (06 §1): `conv_<key>` "<Name>" and `rev_<key>` "<Name> (revenue)". They appear in the Columns selector with a grey "Custom" suffix and work in grids, the report builder, trends, dashboard tiles and custom metric formulas (e.g. `cost / conv_ftd` for cost per FTD). No migration is needed because rollups store per-type counts and revenue in jsonb keyed by type key.

### Traffic source postbacks
- A traffic source's and a campaign postback's "Statuses" multi-select lists custom types too, so you can send only FTDs back to the source.
- The `{status}` macro renders the type key (`ftd`). To send a source-specific name, use the per-postback status rename map: `{"ftd":"Purchase","lead":"Lead"}` (stored on `campaign_postbacks.status_map` and `traffic_sources.s2s_status_map`, jsonb, default `{}`).
- Ad platform integrations (§7) get a mapping row per type, e.g. FTD → Facebook `Purchase`.

### API
`GET/POST/PATCH/DELETE /conversion-types` (03 §3). `POST` body: `{name, key, match_values, in_conversions, in_revenue, revenue_bucket, send_s2s, cap_capacity, next_types}`.

### Tests
- Value conflict between two types is rejected.
- Postback with a custom value creates the right type; with `<key>_status` training param too.
- New type's columns appear in the metric catalogue without restart; grids show correct counts and revenue.
- S2S fires only for the statuses selected on the postback, with the renamed status.

## 6. S2S postbacks to traffic sources

Targets for one conversion:
1. Traffic source `s2s_postback_url` if the type is in `s2s_statuses`.
2. Each active `campaign_postbacks` row whose `statuses` include the type.

Job: `{conversion_id, target, url_template, method}`
- Render macros with click + conversion context (`{external_id}`, `{status}`, `{payout}`, `{revenue}`, `{conversion_time}`...). `{status}` goes through the target's status rename map (§5a).
- HTTP with timeout = "S2S postback timeout" (Settings → Main, default 10 s).
- Retries: 5 attempts, backoff 1 m, 5 m, 30 m, 2 h, 6 h on network error or 5xx.
- Dedup key: `s2s:<conversion_id>:<target>:<type>`; a duplicate postback never re-sends.
- Every attempt written to `s2s_postback_log`.

## 7. Ad platform conversion APIs (Integrations)

Built as worker plugins with one interface:

```ts
interface ConversionSink {
  provider: string;
  send(account: IntegrationAccount, conv: ConversionCtx): Promise<SinkResult>;
}
```

- **Facebook Conversions API**: account has Pixel ID + access token; event mapping per conversion type (e.g. lead → `Lead`, sale → `Purchase`); sends `event_time`, `action_source: website`, `fbc/fbp` if captured as params, hashed fields only if the user supplies them, `value` + `currency`. Graph API version is a setting on the account.
- **Google Ads offline conversions** and **TikTok Events API**: same pattern, phase 7.
- Use proxy option: per-account HTTP proxy URL.

## 8. Cost import (Integrations)

`CostSource` plugins pull spend per ad campaign per hour:
- **Facebook costs**: Marketing API insights by `campaign_id` (and `adset`/`ad` if the campaign's `ad_campaign_id` param carries them), interval per account (default 20 min), last 3 days re-synced each run (FB revises numbers).
- Mapped to AFT campaigns via `campaign_ids` on the account and the `ad_campaign_id` click field.
- Written to `cost_imports`, then rollup cost for those hours is replaced by imported cost, spread across clicks proportionally for click-level cost.

## 9. Currency

- Base currency from Settings → Main.
- Worker fetches rates twice a day from a free source (ECB reference rates XML, `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml`, cross-computed to the base). Check the network allowlist on the server; installer documents this host.
- Stored originals on each conversion so a base-currency change can re-compute.

## 10. Import conversions (Maintenance)

CSV columns `subid,status,payout,tid,date` (header optional). Each row goes through the same pipeline with `source='import'`. Results table: row, result, message. This is the supported way to change a conversion (e.g. mark it rejected).

## 11. Edge cases checklist

- Postback before the click is flushed from the stream → retry set (step 2).
- Same subid, many tids → many conversions (upsells, rebills).
- Negative payout (chargeback) → stored as negative revenue.
- Status transition rules prevent sale → lead downgrades if configured.
- Offer deleted → conversion still recorded (offer id kept).
- Click older than retention → `unknown_subid`.

---

# 06. Metrics, grids and reports

## 1. Metric registry (`packages/shared/metrics.ts`)

One registry feeds every grid, report, dashboard tile, trend chart, export and the Columns selector.

```ts
type Metric = {
  key: string;                 // 'roi_confirmed'
  label: string;               // 'ROI (confirmed)'
  kind: 'base' | 'derived' | 'custom';
  sql?: string;                // base: aggregate over rollup columns
  formula?: string;            // derived/custom: expression over other metric keys
  format: 'number' | 'percent' | 'money' | 'duration';
  decimals: number;
  colorize?: 'sign';           // green >0, red <0
  sensitive?: boolean;         // revenue-type metrics hideable per user
};
```

### Base metrics (aggregates over rollups)

| key | sql |
|---|---|
| clicks | `sum(clicks)` |
| uc_campaign / uc_flow / uc_global | `sum(uniq_campaign)` ... |
| bots | `sum(bots)` |
| proxies | `sum(proxies)` |
| empty_referrers | `sum(empty_referrers)` |
| lp_views / lp_clicks | `sum(lp_views)` / `sum(lp_clicks)` |
| cost | `sum(cost)` |
| conv_<type> | `sum((conv->>'<type>')::bigint)` for each conversion type |
| rev_<type> | `sum((revenue->>'<type>')::numeric)` |
| conversions | sum of conv_<type> where `in_conversions` |
| revenue_all / revenue_confirmed / revenue_hold / revenue_rejected / ... | sums by bucket |

### Derived metrics (formula strings over keys; computed in SQL as `nullif` safe expressions)

| key | formula |
|---|---|
| uc_campaign_pct | `uc_campaign / clicks * 100` |
| bot_pct | `bots / clicks * 100` |
| profit_all / profit_confirmed | `revenue_all - cost` / `revenue_confirmed - cost` |
| roi_all / roi_confirmed | `profit_all / cost * 100` ... |
| cr / cr_sales / cr_deposits / cr_hold / cr_registrations | `conversions / clicks * 100` ... |
| ucr | `conv_registration / uc_campaign * 100` |
| approve_pct | `conv_sale / (conv_sale + conv_lead + conv_rejected) * 100` |
| epc_* / uepc_* | `revenue_* / clicks` / `/ uc_campaign` |
| cpc / ucpc | `cost / clicks` / `cost / uc_campaign` |
| ecpc | `cost / clicks * 1000` |
| cpa / cps / cpl / cpr / cpd | `cost / conversions`, `/ conv_sale`, `/ conv_lead`, `/ conv_registration`, `/ conv_deposit` |
| ecpm_all / ecpm_confirmed | `profit_* / clicks * 1000` |
| ec_all / ec_confirmed | `revenue_* / conversions` |
| lp_ctr | `lp_clicks / lp_views * 100` |

Division by zero returns null (rendered as `0` or `—` per setting).

### Custom metrics
Formula language: numbers, metric keys (or their labels in the UI, converted to keys on save), `+ - * /`, parentheses. Parsed with a tiny Pratt parser into an AST; validated (unknown key, cycle) and compiled to SQL. Never `eval`.

## 2. Grid query builder

Input: entity, range, columns, filters, sort, page (03 §2). Steps:

1. Resolve entity attribute columns (id, name, group, state...) from the entity table with permission filter.
2. Resolve needed base metrics from requested derived metrics (dependency closure).
3. Build:
```sql
with s as (
  select offer_id as eid, sum(clicks) clicks, sum(cost) cost, ...
  from stats_hourly
  where hour >= $from and hour < $to
  group by offer_id
)
select o.id, o.name, g.name as "group", coalesce(s.clicks,0) clicks, ...,
       (coalesce(s.rev_confirmed,0) - coalesce(s.cost,0)) / nullif(s.cost,0) * 100 as roi_confirmed
from offers o
left join s on s.eid = o.id
left join groups g on g.id = o.group_id
where o.deleted_at is null and ($state is null or o.state = $state) and ...
order by roi_confirmed desc nulls last
limit $per_page offset $offset;
```
4. Totals: same CTE, one aggregated row.
5. Time zone: rollups are hourly UTC, so any whole-hour offset is exact. For half-hour zones (e.g. Asia/Kolkata +05:30) the range is aligned to the containing hours and a footnote is shown; v2 can add 30-minute rollups if needed.

Cache: grid responses cached in Redis 30 s keyed by a hash of the request + user permission fingerprint.

## 3. Dashboard

`POST /dashboard` returns:
- Tiles: clicks, uc_campaign, conversions, cost, revenue_confirmed, profit_confirmed, roi_confirmed (gear lets users choose from the catalogue).
- Hourly (range ≤ 2 days) or daily series for the same metrics.
- Widgets: top 10 campaigns / landings / offers / sources / countries by clicks, each with clicks, UC, conversions and totals.

## 4. Report builder

### 4.1 Definition (stored in `saved_reports.definition`)
```json
{
  "range": {"preset": "last_7_days", "tz": "Europe/Berlin"},
  "groupings": ["source", "campaign", "country"],
  "metrics": ["clicks","uc_campaign","conversions","revenue_confirmed","cost","profit_confirmed","roi_confirmed"],
  "filters": [
    {"field": "country", "op": "equals", "value": ["DE","AT"]},
    {"field": "sub_id_2", "op": "contains", "value": "news"},
    {"metric": "clicks", "op": ">", "value": 100}
  ],
  "display": "tree",
  "conversion_date": "conversion",
  "sort": {"column": "profit_confirmed", "dir": "desc"}
}
```

### 4.2 Dimensions and where they come from

| Dimensions | Source |
|---|---|
| campaign, flow, landing, offer, source, affiliate network, country, hour, date, weekday, month | `stats_hourly` (fast) |
| region, city, isp, operator, connection type, device type/brand/model, os, os version, browser, browser version, language, referrer, site, search engine, keyword, external_id, creative_id, ad_campaign_id, sub_id_1..30, parameter:<name>, is_bot, is_unique, ip | raw `clicks` + `conversions` |

The builder picks the rollup when every grouping and filter is covered; otherwise it runs against raw tables:

```sql
select c.sub_ids[3] as sub_id_3, c.os,
       count(*) clicks, count(*) filter (where c.is_unique_campaign) uc_campaign,
       sum(c.cost) cost,
       coalesce(sum(cv.revenue) filter (where ct.revenue_bucket='confirmed'),0) rev_confirmed, ...
from clicks c
left join conversions cv on cv.subid = c.subid and cv.created_at >= c.created_at   -- conversion_date=click
left join conversion_types ct on ct.key = cv.type_key
where c.created_at >= $from and c.created_at < $to and c.campaign_id = any($campaigns)
group by 1, 2
```

Guardrails for raw queries: `statement_timeout = 60s` for interactive; larger requests go to an export job. A read replica can serve these later.

### 4.3 Display
- **Table**: flat, all groupings as columns, paginated.
- **Tree**: first level only on load (top 25 by sort); expanding a node calls `/reports/tree-children` with the parent path as filters. "Full report" switches to table.

### 4.4 Filter operators
Dimension: `equals`, `not_equals`, `contains`, `not_contains`, `starts_with`, `ends_with`, `regex`, `not_regex`, `in`, `not_in`, `is_empty`. Metric: `>`, `>=`, `<`, `<=`, `=` (applied as `HAVING`).

## 5. Clicks log and conversions log
Paged queries over raw tables, newest first, keyset pagination on `(created_at, subid)`. Search by exact subid hits the partition derived from the subid. Columns from a fixed catalogue of click fields + joined entity names.

## 6. Trends
Period buckets: hours (0–23), weekdays (Mon–Sun), days (dates), months. Uses `stats_hourly` with `extract(hour from hour at time zone $tz)` etc. Filters: campaign, source, offer, landing, country. Chart + table with totals.

## 7. Exports
`exports` row → BullMQ job → streams query results with a server-side cursor into CSV (`fast-csv`) / XLSX (`exceljs` streaming writer) / HTML to `DATA_DIR/exports/<id>.<ext>` → status `done`, notification bell entry. Files auto-delete after 7 days. Grid "Export" with ≤ 10k rows downloads directly.

## 8. Rollup maintenance
- Worker click consumer: after each `COPY` batch, aggregates the batch in memory by rollup key and runs one `INSERT ... ON CONFLICT DO UPDATE SET clicks = stats_hourly.clicks + excluded.clicks, ...`.
- Conversion processor applies deltas (05 §4 step 6).
- LP view / LP click events update `lp_views` / `lp_clicks`.
- **Rebuild** job (Maintenance or after Delete statistics/Import): recompute rollups for a campaign and range from raw tables.
- Nightly consistency check: compare rollup clicks vs raw counts for yesterday; log drift.

---

# 07. Domains, SSL and Geo databases

## 1. Domains: lifecycle

```
add ──► awaiting_dns ──(A/AAAA == server IP, or Cloudflare proxied + HTTP check ok)──► requesting_cert
            ▲   │                                                                         │
            │   └──(NXDOMAIN / wrong IP, keep checking)                                   ▼
            │                                                            cert issued ──► ok
            └────────────────(DNS changed away)──────────── error ◄──(ACME failure, rate limit)
                                                            suspended ◄── (registrar hold detected via DNS SERVFAIL/clientHold)
```

## 2. Domain check job (worker, every minute, picks rows with `next_check_at <= now()`)

1. Resolve A/AAAA with a public resolver (`dns.promises.Resolver` set to 1.1.1.1 and 8.8.8.8, not the system cache).
2. If `cloudflare_proxy`: IPs will be Cloudflare's, so instead fetch `http://<domain>/.well-known/aft-check/<nonce>` and confirm the router answers with the nonce.
3. Else compare resolved IPs with `PUBLIC_IP` (and IPv6). Extra A records pointing elsewhere → `error: "Domain has A records not pointing to this server"`.
4. DNS OK and no valid cert → `requesting_cert`; trigger issuance by making an HTTPS request to the domain from the worker (Caddy issues on first TLS handshake through on-demand TLS).
5. Read certificate expiry by TLS-connecting to `127.0.0.1:443` with SNI = domain. Valid → `ok`, store `cert_expires_at`.
6. Back-off for `next_check_at`: awaiting DNS 1 m → 5 m → 30 m → 6 h; ok domains re-checked every 6 h; errors every 30 m.
7. Write `ssl_log` entries for every state change.

## 3. SSL via Caddy on-demand TLS

Caddyfile (generated by installer):

```caddyfile
{
  email {$ACME_EMAIL}
  on_demand_tls {
    ask http://router:8080/_caddy/ask
  }
}

https:// {
  tls {
    on_demand
  }
  @admin path /admin /admin/*
  handle @admin {
    reverse_proxy api:8081      # api serves both /admin/api/* and the built SPA, and checks the host's admin_access
  }
  handle {
    reverse_proxy router:8080   # Caddy sets X-Forwarded-For itself; {remote_host} is empty for HTTP/3 early data
  }
}

http:// {
  # keep plain HTTP for server-IP access and domains with https_only=false
  reverse_proxy router:8080
}
```

- `/_caddy/ask?domain=x` returns 200 only when `x` is in `domains` (not deleted) and DNS state is past `awaiting_dns`. This stops anyone from making the server request certificates for arbitrary hostnames.
- Let's Encrypt rate limits: the ask endpoint refuses a domain for 1 hour after 5 failures (tracked in Redis) and the UI shows "Request limits exceeded".
- Certificates persist in the `caddy_data` volume.
- Admin access per domain: Caddy sends every `/admin*` request to the api, which serves the SPA (`@fastify/static`) and the API. A hook checks the `Host` header: a domain with `admin_access=false` gets 404. The server IP always allows the admin, so the user can never lock themselves out.

## 4. Domain UI behaviour
- Bulk add: comma-separated, lower-cased, de-duplicated, validated as hostnames (IDN → punycode).
- Status chip: OK green, Awaiting DNS grey with the expected A record shown, Error red with message, Requesting cert spinner.
- "Server IP badge" in toolbar shows `PUBLIC_IP` with copy.
- DNS provider column: detected from NS records (cloudflare, namecheap, other).
- With Cloudflare/Namecheap integrations: "Create A record" button calls their API with the stored token.

## 5. Geo databases

### 5.1 Supported DBs (v1)

| code | DB | Fields | Format | Reader | Licence / key |
|---|---|---|---|---|---|
| `dbip_city_lite` | DB-IP IP to City Lite | country, region, city | mmdb | `maxmind` npm | free, CC BY 4.0, needs attribution in About page; monthly download, no key |
| `dbip_asn_lite` | DB-IP IP to ASN Lite | asn, isp (org) | mmdb | `maxmind` | same |
| `ip2l_lite_db11` | IP2Location LITE DB11 | country, region, city (+ zip, tz) | BIN | `ip2location-nodejs` | free account token |
| `ip2l_lite_asn` | IP2Location LITE ASN | asn, isp | BIN | same | token |
| `ip2proxy_lite_px2` | IP2Proxy LITE PX2 | proxy type | BIN | `ip2proxy-nodejs` | token |
| `ip2l_db4`, `ip2l_db23`, `ip2proxy_px*` | IP2Location commercial | + isp, operator, connection type | BIN | same | paid token or upload |
| `custom_mmdb` | any mmdb upload (e.g. MaxMind GeoIP2 if the user owns a licence) | configurable | mmdb | `maxmind` | upload |

Verify current licence terms and download URLs at implementation time, since providers change them.

### 5.2 Field sources
Settings tab maps each field to a DB (`geo.field_sources` setting). Defaults: country/region/city → `dbip_city_lite`; isp/asn → `dbip_asn_lite`; proxy → `ip2proxy_lite_px2` when a token is set; operator/connection_type → none until a paid DB is added.

### 5.3 Loading and hot reload
- Files under `DATA_DIR/geo/<code>/<version>.<ext>`.
- Router processes open readers at start; on `PUBLISH geo:reload <code>` they open the new file, swap the reference atomically, close the old one after 30 s.

### 5.4 Updates (worker cron)
- City/country DBs: monthly (3rd of month). ISP/ASN: twice a month. Proxy: monthly.
- Download → verify (open with reader, look up 8.8.8.8 and 1.1.1.1 and expect a country) → move into place → update `geo_dbs` → publish reload. Failure keeps the old file and sets status `error`.
- Manual "Update now" and file upload in the UI.

### 5.5 Geo profiles
Named country sets; seeds listed in 02 §8. The Country filter accepts profile ids alongside codes; compiled config expands them, so editing a profile recompiles every campaign that uses it.

### 5.6 Debug
`GET /geo-lookup?ip=` returns each DB's answer side by side (Settings → Geo DBs → "Test IP").

## 6. User-agent parsing
- `ua-parser-js` 1.x (MIT) for OS/browser/device; supplement device type for TVs/consoles/cars with its built-in types.
- Device type vocabulary: desktop, mobile, tablet, console, player, tv, smart_display, camera, car, wearable, unknown.
- Client Hints: when `Sec-CH-UA-Platform-Version` / `Sec-CH-UA-Model` headers exist they override parsed values (needed for Windows 11 / Android models in modern Chrome). The JS tracker requests high-entropy hints.
- Results cached in LRU by UA string.

## 7. Search engines
Static table: host patterns → engine name + keyword param (google `q`, bing `q`, yahoo `p`, yandex `text`, duckduckgo `q`, baidu `wd`, naver `query`...). Used for `search_engine` and keyword extraction.

---

# 08. Users, permissions and security

## 1. Roles
- **Administrator**: everything, including Users, Settings, Maintenance, Integrations, Domains.
- **Member**: only what their per-section permissions allow; never Users, Settings, Maintenance (except their own profile and API keys).
- The first admin is created by the setup wizard. The last active admin cannot be deleted or demoted.

## 2. Per-section access (Members)

Sections: Campaigns, Offers, Landings, Traffic sources, Affiliate networks, Domains, Reports.

| Level | List shows | Can edit |
|---|---|---|
| none | nothing (section hidden in sidebar) | nothing |
| full | all | all, create |
| read_only | all, or by chosen groups | nothing |
| selected | items in `resource_ids` or `group_ids` | those items |
| created_and_selected | selected + items the user created | those + create |

Rules:
- Enforced in the api by a single `scope(user, section)` helper that returns a SQL predicate appended to every list, grid, options and report query, and a `can(user, action, resource)` check for mutations.
- Campaign editor: a member who can edit a campaign can attach only landings/offers/sources they can at least read.
- Reports and logs are restricted to campaigns the user can read.
- **Hidden metrics**: listed metric keys (and derived metrics that depend on them, e.g. hiding revenue also hides profit, ROI, EPC) are removed from the catalogue response and rejected if requested.

## 3. Authentication
- Passwords: argon2id (m=64 MB, t=3, p=1), min length 10, checked against a small common-password list.
- Sessions: server-side `sessions` table + Redis cache, 14-day sliding expiry, rotate id on login, invalidate all on password change.
- Optional TOTP 2FA (otplib) with recovery codes.
- Login lockout: 5 failures → 1 min, doubling to 1 h, per login + IP.
- "Admin dashboard accessible by IP" setting: admin also reachable on `http://<server-ip>/admin`.
- Optional IP allowlist for the admin (Settings → Main) as a recommended hardening step.

## 4. API keys
- Format `aft_<8-char prefix>_<32-char secret>`; stored as SHA-256; shown once.
- Scoped to the owning user's permissions.
- `last_used_at` updated at most once a minute.

## 5. Audit
- Every mutation: `audit_log` with user, api key, action, resource, before/after diff (secrets redacted), IP.
- Campaign "Log" button shows campaign + flow history from the audit log.
- Maintenance → Logs → Audit: filter by user, resource, action, date; CSV export.

## 6. Security checklist (build into tasks)

| Area | Control |
|---|---|
| Transport | HTTPS everywhere via Caddy; HSTS on domains with `https_only` |
| Cookies | `HttpOnly; Secure; SameSite=Strict` for admin; tracking cookie `SameSite=Lax` |
| CSRF | double-submit token on all admin mutations |
| XSS | React escaping; no `dangerouslySetInnerHTML` except sanitized (DOMPurify) note previews; CSP on admin (`default-src 'self'`) |
| SQL injection | Kysely parameterized queries; report builder maps fields through a whitelist, never interpolates names |
| SSRF | redirect types `curl`/`remote`/`preload` and S2S postbacks block private, loopback, link-local and metadata IPs after DNS resolution |
| Uploads | landing ZIP: max 50 MB, max 2,000 files, reject symlinks and `..` paths (zip-slip), only static file types (html, css, js, images, fonts, json, txt); served with correct MIME and `X-Content-Type-Options: nosniff`; no server-side code execution |
| Regex | user regex through `re2` |
| Secrets | integration credentials and geo keys encrypted with AES-256-GCM using `ENCRYPTION_KEY`; never returned to the UI (masked) |
| Rate limiting | login, API, postback endpoint per IP (generous), Click API per token |
| Dependency hygiene | `npm audit` + Renovate in CI; release tarballs rebuilt monthly |
| Backups | nightly encrypted `pg_dump` (09 §5) |
| Privacy | GDPR mode: no tracking cookies, IP truncation option (store /24 for v4, /48 for v6) for reports while still using the full IP for geo at click time |
| Admin exposure | admin path configurable; optional IP allowlist; 2FA |

## 7. Privacy settings page
- Anonymous usage statistics toggle (AFT: off by default, no-op unless telemetry is added later).
- GDPR mode toggle (cookies off, IP truncation on).
- Data retention summary with links to System settings.

---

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

---

# 10. Frontend (React admin)

Screen-by-screen content is in [`../AFT-UI-spec.md`](../AFT-UI-spec.md) (sections 1–4). This file covers how to build it.

## 1. Stack
React 18 + TypeScript + Vite, React Router 6 (base `/admin`), TanStack Query (server state), TanStack Table + @tanstack/react-virtual (grids), Zustand (UI state: sidebar, toasts), react-hook-form + zod (forms, schemas shared from `packages/shared`), dnd-kit (flow and column reorder), Recharts (charts), Radix UI primitives (dialog, dropdown, popover, tabs, tooltip) styled with Tailwind, date-fns + date-fns-tz, i18next.

## 2. Folder layout
```
apps/web/src/
├─ app/            router, providers, layout (TopBar, Sidebar), auth guard
├─ api/            typed fetch client generated from OpenAPI + query hooks per entity
├─ components/     design-system: Button, Input, Select, Combobox, Modal, Tabs, Toggle, Radio, DateRangePicker,
│                  DataGrid, ColumnsSelector, GroupsModal, ParametersTable, MacroPicker, StatsChart, KpiTile,
│                  Toast, CopyField, CodeBlock, StatusDot, EmptyState, ConfirmDialog
├─ features/
│  ├─ dashboard/  campaigns/  campaign-editor/  flows/  landings/  offers/  networks/  sources/
│  ├─ reports/ (builder, tree, clicks-log, conversions-log, exports, bw-lists)
│  ├─ trends/  domains/  users/  settings/*  maintenance/*  integrations/*  setup/  login/
├─ lib/            url-state (encode grid state in ?s=), format (money, percent), metrics client, permissions
└─ styles/         tokens.css, tailwind.css
```

## 3. Design tokens (dark theme, from screenshots)
```css
:root {
  --bg: #1e1e1e;  --panel: #262626;  --panel-2: #2d2d2d;  --border: #333;  --border-strong: #444;
  --text: #e6e6e6;  --text-muted: #9a9a9a;  --text-dim: #6b6b6b;
  --primary: #4cc15a;  --primary-hover: #43ad50;  --primary-text: #0f1a10;
  --link: #3b9cff;  --danger: #e5484d;  --warning: #f5a524;  --success: #4cc15a;
  --positive: #4cc15a;  --negative: #e5484d;
  --tile-clicks: #2f6fde; --tile-uc: #7c4ddb; --tile-conv: #c2185b; --tile-cost: #8a8f2a;
  --tile-revenue: #e07b25; --tile-profit: #1f9e8f; --tile-roi: #1aa6c8;
  --radius: 4px;  --font: 'Inter', system-ui, sans-serif;  --fs-table: 13px;  --row-h: 32px;
}
```
Logo: text mark "AFT" in the top-left. Keep layout and density close to the screenshots, but with AFT's own logo, icons (lucide-react) and copy.

## 4. Key shared components

### DataGrid
- Props: `entity`, `defaultColumns`, `attributeColumns`, `filters` (toolbar config), `rowActions`, `onRowClick`.
- Fetches via `POST /:entity/grid`; state (columns, widths, order, sort, filters, range, page, size) lives in the URL `?s=<base64url json>` and is persisted to `grid_views` per user on change (debounced).
- Virtualised rows, sticky header and totals row, column resize/reorder (dnd-kit), profitability stripe (`box-shadow: inset 3px 0 var(--positive|--negative)`), selection checkboxes + bulk action bar, footer pager + page size + Export.
- Cell renderers by metric format; sign colouring for profit/ROI.

### ColumnsSelector
Searchable, draggable checklist from `GET /reports/metrics` + attribute columns; Select all, Restore default, Apply.

### Combobox ("type to search or create")
Async options from `/:entity/options?search=`; "Create 'X'" item calls the create endpoint inline.

### Modal
Header with title + Documentation link + close; scroll body; footer with optional "Add more" checkbox, Cancel, primary action. Unsaved-changes guard.

### ParametersTable
Fixed rows + Sub Id 1..30, with editable label for sub ids; used by Source modal and Campaign → Parameters tab.

### MacroPicker
Pencil icon next to URL inputs; popover lists macros grouped (UI spec §8.6) with search; inserts at cursor.

### StatsChart
Recharts `ComposedChart`, left axis for counts/percent, right axis for money, clickable legend toggles series.

### TopBar
Hamburger (collapse), AFT logo (from branding), global Search (debounced `GET /search`, grouped results, Enter on an exact subid opens Clicks log), Help (?) menu with the current page's docs link and API reference, Notifications bell (unread badge, polls every 60 s), profile menu (Profile, API keys, Language, Time zone, Log out).

### Branding (Settings → Branding)
App name, logo upload (SVG/PNG ≤ 200 KB), primary colour (overrides `--primary`), favicon. Applied to the admin shell and login page. Lets resellers or agencies white-label their own install.

## 5. Campaign editor (most complex screen)
- Route `/campaigns/:id/:tab`; left pane tabs (General, Tracking, Integrations, Parameters, S2S postbacks, Notes), right pane Flows.
- Local draft state in a Zustand store per campaign; Save sends campaign + flows diff in one `PATCH /campaigns/:id` with `flows` array (server applies in a transaction and bumps `config_version`). Optional autosave (setting) debounced 3 s.
- Flow list: dnd-kit sortable within type sections (forced → regular → default), weight inputs in weight mode, Equalize, bulk select actions, inline stats from `/campaigns/:id/flows?range`.
- Flow editor modal: tabs Main | Schema | Filters. Filters tab: "Add filter" menu grouped (Geo, Device, Traffic, Visitor, Time, Limits), each filter a row with IS/IS NOT toggle, type-specific value editor (country multi-select with geo-profile picker, tag input with mask hint, version comparator, timetable grid), remove. AND/OR toggle.
- Filter summary text in flow cards generated by `packages/shared/filters/describe.ts` (same function used in the traffic log).
- Log drawer: campaign change history + live traffic log (polls every 3 s while open).

## 6. Screen build order (matches roadmap)
1. Shell: login, setup, layout, sidebar, top bar, toasts, profile.
2. Design-system components + DataGrid + ColumnsSelector + Groups modal.
3. Traffic sources, Affiliate networks, Offers, Landings (list + modals).
4. Campaigns list + Campaign editor + Flow editor.
5. Domains.
6. Dashboard, Trends, Clicks log, Conversions log.
7. Report builder, saved reports, exports, BW lists.
8. Settings pages, Users + permissions.
9. Maintenance pages, Integrations.

## 7. Quality bar
- Keyboard: modals trap focus, Esc closes, Enter submits.
- Every list page: loading skeleton, empty state with "Create" CTA, error state with retry.
- Numbers right-aligned, tabular-nums.
- Works at 1280 px wide; sidebar collapses below 1440 px. Mobile is read-only best effort (dashboard + lists).

---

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

---

# 12. Testing and QA

## 1. Layers

| Layer | Tool | What |
|---|---|---|
| Unit | Vitest | `packages/engine` (every filter type, masks, regex, flow selection in both rotation modes, bindings, caps chain, macros incl. encoding contexts, cost models, subid encode/decode), metric formulas, custom metric parser, permission predicates, postback status resolution |
| Property tests | fast-check | weighted pick distribution within tolerance; mask→regex equivalence; subid sortability |
| DB integration | Vitest against a local test database (`aft_test`) on the native PostgreSQL and Redis | migrations up from empty; grid queries vs hand-computed fixtures; rollup deltas on conversion updates; partition creation and retention |
| API contract | Vitest + supertest | every endpoint: auth, validation errors, permission scoping (member sees only selected items, hidden metrics rejected) |
| Router integration | autocannon + fixtures | end-to-end click → stream → worker → rollup → grid numbers match |
| E2E | Playwright | setup wizard, create source/network/offer/landing/campaign, open campaign URL, LP click, fire postback, see conversion in grid and logs, S2S received by a mock server |
| Load | k6 | 2,000 rps sustained 10 min on 4 vCPU: p99 < 15 ms router, zero dropped events, stream lag < 5 s |
| Security | OWASP ZAP baseline on admin; zip-slip and SSRF unit tests; `npm audit` | |

## 2. Golden fixtures
`fixtures/campaigns/*.json` with compiled configs and `fixtures/clicks/*.ndjson` inputs + expected flow/landing/offer. Used by engine tests and by Simulate traffic regression tests, so a refactor of the engine cannot silently change routing.

## 3. Numbers correctness
A reconciliation test generates 100k synthetic clicks and 5k postbacks with known outcomes, then asserts every metric in the catalogue for grids, reports (rollup path and raw path), trends and exports agree to the cent.

## 4. Release checklist
- [ ] Migrations tested on a copy of a production-sized DB (10M clicks)
- [ ] Load test passed on reference box
- [ ] Installer tested on fresh Ubuntu 22.04 and 24.04, amd64 and arm64
- [ ] Update path from previous version with rollback test
- [ ] Backup → restore drill
- [ ] Changelog and docs updated

---

# Appendix: UI and feature spec from screenshots

# AFT: UI and feature spec (from 74 reference screenshots)

Source: `/mnt/project-files/Screenshot (2..75).png`, a live Keitaro "Expert" admin panel.
Stack: React (frontend), Node (API + click router), PostgreSQL.
Branding: everything is renamed **AFT**. Logo top-left reads "AFT", same layout, colours and density as the reference.

Screenshot index is given as `[ss N]` so each section can be checked against the image.

---

## 1. Global layout and look

**Theme.** Dark UI. Page background ~#1e1e1e, panels ~#262626, borders ~#333. Primary accent green (~#4cc15a) for primary buttons ("Create", "Save", "Add"). Links blue (~#3b9cff). Positive numbers green, negative red. Compact 13–14px table text.

**Top bar** [ss 2]: hamburger (collapse sidebar), logo "AFT" (+ small edition badge), centered global Search box, right side: Help (?), Notifications (bell), Profile (avatar menu).

**Left sidebar** (icon + label; items with `>` expand a submenu) [ss 2, 60, 68, 75]:

| Item | Route | Submenu |
|---|---|---|
| Dashboard | `/dashboard` | |
| Campaigns | `/campaigns` | |
| Landing Pages | `/landings` | |
| Affiliate Networks | `/affiliate_networks` | |
| Offers | `/offers` | |
| Traffic Sources | `/traffic_sources` | |
| Reports > | `/reports/...` | Create report, Clicks log, Conversions log, Exported reports, Black and White Lists, then a list of the user's saved reports |
| Trends | `/trends` | |
| Domains | `/domains` | |
| Users | `/users` | |
| Settings > | `/settings/...` | Main, Bot lists, System, Privacy, Branding, MCP, Postback URL, Custom metrics, Conversion types, Geo DBs |
| Maintenance > | `/maintenance/...` | Geo profiles, Status, Logs, Archive, Import conversions, Simulate traffic, Delete statistics, Update AFT |
| Integrations | `/integrations` | |

URL state: list pages keep sort, filters, visible columns, column widths and paging in the URL query (Keitaro encodes it in `?s=...`). AFT should do the same so a view can be shared or bookmarked.

---

## 2. Shared components (build once, reuse everywhere)

### 2.1 Entity list page ("DataGrid page") [ss 4, 12, 19, 42, 49]
Toolbar, left to right:
- **Create** (green), **Groups** (only for Campaigns, Landings, Offers, Domains), **Search...** input
- "How to work with X?" help link (opens docs)
- Filter dropdowns (vary per entity: All sources / All groups / All affiliate networks / All states)
- **Date range**: either preset dropdown (Today, Yesterday, Last 7 days, Last 30 days, This month, Custom...) or explicit from/to date + time pickers with a clear (x) button (Campaigns uses explicit pickers)
- Refresh button, **gear** button (opens Columns selector)

Grid:
- Checkbox column (bulk actions), ID, Name (blue link to edit), small icon column(s) (notes/preview, row actions)
- Metric columns, each header has a drag handle (reorder) and is resizable and sortable
- **Profitability stripe**: 3px left border per row, green if profit > 0, red if < 0, none if 0
- Status dot before name (green active, grey/red disabled) on campaigns
- Sticky **totals row** at the bottom
- Horizontal scroll for wide grids
- Footer: prev/next arrows, page size select (25/50/100/250/500/1000), "1 - 50 of 1,532", **Export** dropdown (CSV/XLSX) at bottom right

### 2.2 Columns selector modal [ss 5–10, 13–17, 20–24, 43, 52–55]
Search box, "Select All", vertically scrollable list of draggable checkbox rows, "Restore to default", Cancel, Apply. The list is a **single global metric catalogue** (section 3) plus entity-specific attribute columns (Group, Notes, Menu, Country, Affiliate Network, Source, Flows, Offers count, Conversion cap, Group ID). Custom metrics and custom conversion types appear with a grey "Custom" suffix.

### 2.3 Groups modal [ss 11, 18, 44]
Table: ID, Name (link, rename inline), Count (link, filters list by group), delete (red trash). Separate group namespaces per entity type (campaign / landing / offer / domain).

### 2.4 "Type to search or create" combobox [ss 31]
Searchable dropdown used for Group, Source, Affiliate network. Typing a new name offers "Create '...'" inline.

### 2.5 Create/Edit modal [ss 25–31, 45–48, 50–51, 58]
Title, "Documentation" link and close (x) in header; scrollable body; footer with optional **"Add more"** checkbox (keep modal open after save), Cancel, Create (green). Some modals have tabs (Offer: Main / Settings / Values / Notes).

### 2.6 Parameters table [ss 37, 50–51]
Rows of `Name | Parameter | = | Placeholder or value`. Fixed rows (name greyed, not editable): Keyword→`keyword`, Cost→`cost`, Currency→`currency`, External ID→`external_id`, Creative ID→`creative_id`, Ad Campaign ID→`ad_campaign_id`, Site→`source`. Then **Sub Id 1..30** → `sub_id_1..sub_id_30`, with editable display name. Used by Traffic Sources and per-campaign override.

### 2.7 Stats chart [ss 3, 56]
Area/line chart, dual Y axis (left "Volume or %", right "USD"), X axis is hours/days/weekdays/months. Clickable legend toggles each metric series. Use Recharts or ECharts.

### 2.8 Toasts [ss 63]
Top-right toast with red (!) icon for errors ("The feature is not available"), green for success.

---

## 3. Metric catalogue (shared by every grid, report, dashboard)

Base counters: Clicks, Visitors, Unique clicks (campaign / flow / global), Unique clicks % (campaign / flow / global), Bots, Bot %, Proxies, Empty referrers, LP views, LP clicks, Conversions, Leads, Sales, Rejected, Trash, Registrations, Deposits, Cost.

Revenue: Revenue (all), Revenue (confirmed), Revenue (hold), Revenue (rejected), Revenue (trash), Revenue (registration), Revenue (deposit).

Derived:
- Profit/Loss (all), Profit/Loss (confirmed) = revenue − cost
- ROI (all), ROI (confirmed) = profit / cost × 100
- CR (all, sales, deposits, hold, registrations) = conversions / clicks
- uCR = registrations / unique clicks
- Approve % = sales / (sales + leads + rejected)
- EPC / uEPC (all, hold, registration, confirmed) = revenue / clicks (unique)
- CPC, uCPC, eCPC (per 1000 clicks), CPA, CPS, CPL, CPR, CPD
- eCPM (all, confirmed) = profit per 1k clicks
- EC (all, confirmed) = revenue per conversion
- LP CTR = LP clicks / LP views
- Time since LP click
- Conversion cap

Custom:
- **Custom conversion types**: each adds two columns, "<Name>" (count) and "<Name> (revenue)" [ss 8–10]
- **Custom metrics**: formula over other metrics, e.g. `Clicks / Conv.`, `(Upsell / Conv.) * 100`, `Cost / Deposits` [ss 65]

Implementation: one server-side metric registry (`key`, `label`, `sql_expr` or `formula`, `format` number/percent/money, `decimals`), reused by all grid endpoints.

---

## 4. Screens

### 4.1 Dashboard [ss 2, 3]
- Toolbar: Campaigns multi-select filter, date from/to, clear, refresh, gear (choose tiles/widgets)
- **KPI tiles** (each a coloured card): Clicks (blue), UC (campaign) (purple), Conv. (crimson), Cost (olive), Revenue (confirmed) (orange), Profit/Loss (confirmed) (teal), ROI (confirmed) (cyan)
- Hourly chart (2.7) for the same metrics
- Widget grid (2 columns) of mini-tables with totals: Campaign | Clicks | UC | Conv., Landing page | Clicks | UC | Conv., more below (offers, sources, countries)

### 4.2 Campaigns list [ss 4–11]
- Filters: All sources, All groups, All states; date+time from/to
- Row icons after Name: copy campaign link, open report, clicks log, "..." menu (Edit, Clone, Disable, Archive, Delete, Reset stats)
- Default columns: Profitability, Menu, Clicks, Conversions, CR (sales), Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), CPA
- Page size 250 default

### 4.3 Campaign editor (full page) [ss 32–41]
Route `/campaigns/new` and `/campaigns/:id/:tab`. Two-pane layout; the left pane collapses with a `◂` toggle.

**Header:** campaign name input (status dot inside), "Saved an hour ago" text, Save button (disabled until dirty; becomes "Create" on new), copy-link icon, **Log** (change history), "..." menu.

**Left pane tabs:**
- **General**:
  - Domain (select from Domains, default = server IP)
  - Alias (auto 6-char random, editable; campaign URL is `https://domain/alias`)
  - Group (combobox)
  - Source (traffic source combobox)
  - Flow rotation: Position-based | Weight-based
  - Bind to: Disable / flows / landings / offers (sticky repeat visits)
  - Cost model (CPC, CPuC, CPM, CPA, CPS, RevShare, Do not track)
  - Cost value + currency + ☑ From 'cost' parameter
  - Traffic loss % (hint: CPC = OriginalCPC / (1 − traffic_loss/100))
  - Uniqueness: IP with user-agent | IP only | Parameter, ☑ Use cookies
  - Uniqueness TTL (hours, default 24)
  - API token (read-only, "Use that token for Click API")
  - Status: Active | Disabled
- **Tracking**:
  - Campaign URL with macros + copy
  - Choose tracking method (Redirect link, JS-generated link, ...)
  - "Code for landing pages" textarea + Copy to clipboard
  - URL query + copy
  - Code settings: ☑ Send se_referrer, ☑ Use `<title>` as keyword, ☑ Send query params
  - About text
- **Integrations**: one section per integration (Facebook costs, Facebook conversions, Google Ads, TikTok). Each has an "Add account" split button and a table Name | Status | Next update | unlink.
- **Parameters**: parameters table (2.6), prefilled from the source, overridable.
- **S2S postbacks**: "+ Add a postback" (URL, method, statuses); empty state "There is no S2S postback yet".
- **Notes**: free textarea.

**Right pane: Flows**
- Toolbar: **Create Flow** (split: Forced / Regular / Default), **Equalize** (equal weights), collapse-all, date preset, refresh
- Flow list header: checkbox | ID | name | Weight | Clicks | UC | Bots | delete
- Each flow card: drag handle, checkbox, ID + type icon (⚡ forced/intercepting, ● regular green/red = active/disabled, ▣ default), name link, ☆ favourite, weight input (weight mode), stat links
- Body summary: **Filters** (`Browser is not "Facebook"…`, `or Country is not "India"`, `or Web-proxy is detected`, `or ISP is…`, `or Device type is…`, `or User agent is…`, `or Is bot`; red = negated, green = positive), **Landing pages** `[id] name share%`, **Offers** `[id] name share%`
- Order: forced flows first, then regular, then default flow last. Forced flows handle traffic that must be dealt with first (e.g. a "Block bots & banned IPs" flow returning 404, see build/04-click-engine.md §5.4); regular flows route real visitors by geo, device, language and so on. AFT has no cloaking (no reviewer/moderator detection or separate pages for them).

The flow editor modal is not in the screenshots. Its design comes from the docs, see 8.2.

### 4.4 Landing Pages list [ss 12–18]
- Filters: All groups, All states, date preset
- Default columns: Profitability, Group, Menu, Clicks, LP clicks, LP CTR (green), Conversions, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed)
- Preview icon after name

### 4.5 Create/Edit Landing Page modal [ss 26–31]
- Name, Group (combobox)
- Type radio: **Local | Redirect | Preload | Action**
  - Local: ZIP upload (max size shown), Folder `/lander/` + slug ("create automatically")
  - Redirect: Redirect type (HTTP-redirect, Meta refresh, JS, iframe, ...), URL (+ macro picker icon)
  - Preload: URL
  - Action: Action select (404 NotFound, Show text, Do nothing, ...)
- **Offer link** box (purple left border) with HTML / JS / PHP tabs showing the snippet to put in the lander (`<a href="{offer}">REPLACE</a>` or a JS `document.write` link to `//host/?_lp=1&...`) + copy

### 4.6 Affiliate Networks list [ss 19–24]
- Filters: All states, date preset (no groups)
- Default columns: Profitability, Notes, Clicks, Leads, Sales, Rejected, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), Offers (count)

### 4.7 Create Affiliate Network modal [ss 25]
- Template (preset networks, fills fields)
- Name
- Offer parameters (e.g. `your_sub={subid}`, appended to every offer URL)
- Postback URL (read-only, `http://host/<postback_key>/postback?...`, with hint listing subid, status, payout, tid, currency, cost, sub_id_1..30, lead_status, sale_status, rejected_status)
- Notes

### 4.8 Offers list [ss 42–44]
- Filters: All groups, All affiliate networks, All states, date preset
- Default columns: Profitability, Group, Menu, Country, Affiliate Network, Clicks, Leads, Sales, Rejected, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), Conversion cap

### 4.9 Create/Edit Offer modal [ss 45–48]
- **Main**: Offer name, Group, Affiliate network (comboboxes), type Local | Redirect | Preload | Action (same sub-fields as landing), Offer URL
- **Settings**: Countries (multi-select, shown as labels next to the name), Payout type CPA (per action) | CPC (per click), Payout + currency + ☑ From param 'payout', Conversion cap On | Off (daily cap, fallback offer)
- **Values**: "+ Add value" key/value rows
- **Notes**: textarea
- Footer: ☐ Add more, Cancel, Create

### 4.10 Traffic Sources list [ss 49, 52–55]
- Filters: All states, date preset
- Default columns: Profitability, Notes, Clicks, Cost, Leads, Sales, Rejected, Revenue (confirmed), ROI (confirmed) (red when negative), EPC (confirmed), CPC, Profit/Loss (confirmed), CR

### 4.11 Create Source modal [ss 50–51]
- From template (Facebook, Google, TikTok, Taboola, MGID, Exoclick, TrafficStars, ...)
- Name
- Traffic loss %
- S2S postback URL (macros like `{external_id}`, `{sub_id_1}`, `{status}`, `{payout}`)
- Parameters table (2.6)

### 4.12 Trends [ss 56]
- Segmented control: Months | Weekdays | Days | Hours
- Filters button (campaign, source, offer, country...), date preset, refresh, gear
- Chart (2.7) with series: Clicks, UC (global), Conv., Revenue, Cost, Profit/Loss (all), CR, EPC (all), ROI (all), CPA
- Grid: period, Clicks, UC (global), Conv., Revenue, Cost, Profit/Loss, CR, EPC (all), ROI (all), CPA, with totals and Export

### 4.13 Reports [ss 74, 75]
- **Clicks log**: Campaign select, Search subid, Filters, date preset. Columns: Event id, Subid, Sub ID n, Date and time, IP, State/region, City, Country flag, Camp. ID, Flow ID, Landing page, Offer, Source, UA, Device, OS, Browser, ISP, Is bot, ... (column selector)
- **Conversions log**: same toolbar. Columns: Event id, Subid, Campaign, Landing page, Offer, Source, Date and time, Revenue (green), Conversion status (Lead / Sale / Rejected coloured), ...
- **Create report** (not shown): pivot report builder. Group by up to 3 dimensions (campaign, flow, landing, offer, source, network, country, region, city, device, OS, browser, ISP, sub_id_1..30, date/hour...), metrics from the catalogue, filters, tree or table display (System setting). Saved reports appear under Reports in the sidebar.
- **Exported reports**: list of async exports with download links.
- **Black and White Lists**: IP / sub_id lists usable in flow filters.

### 4.14 Domains [ss 57, 58]
- Toolbar: Add, Groups, Search domain, help link, **server IP badge**, filters All groups, All statuses, All DNS providers, refresh
- Columns: ID, Domain (link), Default campaign, Index page, Campaigns (count link), link/notes icons, Group, error/SSL columns, Status (OK green / error red), Next check at
- **Add Domain modal**:
  - Domain (comma-separated for bulk)
  - Group
  - Crawlers: Allow indexing | Disallow
  - Admin dashboard: Allow access | Deny access
  - HTTPS-only: On | Off
  - Index page (campaign to serve on `/`)
  - Add more
- Backend: DNS A-record check against server IP, Let's Encrypt SSL issue, periodic re-check (`next_check_at`)

### 4.15 Users [ss 59]
- Title, Create (with warning icon if user limit reached)
- Table: Username (link), Role (Administrator / Member), Language, Time zone, API keys "Manage" (+count badge), delete (not for admin)
- User edit (not shown): password, role, access per campaign group/source, API keys CRUD

### 4.16 Settings
- **Main** [ss 60]: URL path for landings (`/lander`), Currency, S2S postback timeout (sec), ☐ Enable campaign autosave, ☑ Admin dashboard accessible by IP, ☑ Enable tracking cookies, ☑ Allow PHP in local landing pages (AFT: allow server-side templating instead), ☑ Ignore prefetch requests, collapsible "Global aliases for parameters"
- **Bot lists** [ss 61]: ☑ Enable additional User-Agent bot list, ☑ Enable Bot IP list, ☐ Consider empty user-agent as a bot, ☐ Enable Spambot list, ☐ Skip bot traffic in cost updates; "Connect additional Bot IP list" textarea + Add / Remove / Clear all (IP or CIDR, merged into ranges); "Connect additional Bot signatures" (UA substrings)
- **System** [ss 62]: Audit log retention (days), Expiration time for LP tokens (min), Archive retention (days), Report display Tree | Table, Report conversion date Click | Conversion, ☑ Enable statistics + Statistics data retention (days)
- **Privacy, Branding**: not shown. Branding is locked/premium in the reference.
- **MCP** [ss 63]: ☑ Enable MCP, Domain, Access mode Read only | Edit (orange warning), Connect agent tabs (Claude Code / Codex / Cursor) with a copyable command, info box about API keys. Optional for AFT v1.
- **Postback URL** [ss 64]: modal with generic URL `http://host/<key>/postback?subid=REPLACE&status=REPLACE&payout=REPLACE` + copy, Postback key chip, alias tag-inputs per param: subid [sub_id], status [type], payout [revenue], tid [transaction_id], date [conversion_time]; warning recommending per-network postbacks
- **Custom metrics** [ss 65]: Add new; table ID, Name, Formula, Format (Number / Percentage), Decimals, Highlighting, delete
- **Conversion types** [ss 66]: Add new; table Name, Parameter values (chips matched against incoming `status`, e.g. sale: `sale approved 1 done confirm`), Include in conversions (Included / Excluded), Include in revenue, Send postback to traffic source (Sent / Do not send), Offer capacity (increase / decrease / None), Next statuses (allowed transitions). Built-ins: Sale, Lead, Rejected, Registration, Deposit, Trash, Upsell.
- **Geo DBs** [ss 67]: tabs Databases | Settings. Table: Name (+ "Recommended" badge) + file path, Status (OK / No key), Type chips (Country, Region, City, ISP, Bot detection, Mobile operators, Connection types, Proxy), Updated (relative), edit (enter licence key / upload). AFT v1: MaxMind GeoLite2 City + ASN, IP2Location LITE, own bot DB; Settings tab picks which DB answers each field.

### 4.17 Maintenance [ss 68]
- **Geo profiles**: Create; table Name | Countries | delete. Ship presets (USA and Canada, West Europe, Europe, exUSSR, English-/German-/French-/Portuguese-/Spanish-/Italian-Speaking, North America...). Used in flow country filters.
- Status (server health, queue, DB size), Logs (audit + system), Archive (restore deleted entities), Import conversions (CSV), Simulate traffic (test a campaign URL with fake IP/UA/country and show which flow wins; a routing debugger), Delete statistics, Update AFT. Not shown, so they need a design pass.

### 4.18 Integrations [ss 69–73]
- Card grid: Google Ads, TikTok, Facebook Costs (n accounts), Facebook Conversions (n accounts), Cloudflare, Namecheap; "Suggest integration" link
- **Facebook costs** page: back, title, Add account, Search account; table Name | Status (✓ Success / ⚠ Error) | Next update + refresh | enable toggle | duplicate | delete
- **Connect Facebook account** modal: Name, Choose campaigns, Ad account ID, Access Token, API version, Update costs every (20 min), ☐ Use proxy
- **Facebook conversions** page: same table + mapping icon; **Connect Facebook Pixel** modal: Name, Choose campaigns, Pixel ID, Conversion token, ☐ Use proxy

---

## 5. How screens map to the core objects

```
Traffic Source ──(source_id)──> Campaign ──> Flows (ordered: forced → regular → default)
                                  │             ├─ filters (geo via Geo DBs/Geo profiles, bot lists, UA, ISP, device...)
                                  │             ├─ Landing Pages (weighted)
                                  │             └─ Offers (weighted) ──> Affiliate Network
                                  └─ Domain (+ alias) = public tracking URL
Affiliate Network ──postback──> /<key>/postback ──> Conversion (type via Conversion types) ──> S2S to Traffic Source / FB CAPI
```

---

## 6. PostgreSQL tables (first cut)

- `users`, `api_keys`, `user_access`
- `groups` (id, type enum campaign|landing|offer|domain, name)
- `traffic_sources` (name, template, traffic_loss, s2s_postback_url, parameters jsonb, notes, state)
- `affiliate_networks` (name, template, offer_params, postback_key, notes, state)
- `offers` (name, group_id, affiliate_network_id, type, url, folder, payout_type, payout, currency, payout_from_param, countries text[], conversion_cap jsonb, values jsonb, notes, state)
- `landings` (name, group_id, type, url, redirect_type, action, folder, state)
- `domains` (name, group_id, allow_indexing, admin_access, https_only, index_campaign_id, status, ssl_status, error, next_check_at)
- `campaigns` (name, alias, domain_id, group_id, source_id, rotation, bind_to, cost_model, cost_value, currency, cost_from_param, traffic_loss, uniqueness_method, use_cookies, uniqueness_ttl, api_token, tracking_method, parameters jsonb, notes, state)
- `flows` (campaign_id, type forced|regular|default, position, weight, name, schema, action, filters jsonb, state, favourite)
- `flow_landings`, `flow_offers` (share)
- `campaign_postbacks`
- `clicks` (partitioned by day; sub_id, campaign/flow/landing/offer/source ids, ip inet, geo fields, device fields, is_bot, is_unique_*, cost, params jsonb)
- `conversions` (click sub_id, tid, status, type_id, revenue, currency, created_at)
- Daily/hourly **rollup tables** for fast grids
- `conversion_types`, `custom_metrics`, `geo_dbs`, `geo_profiles`, `bot_ips`, `bot_signatures`, `bw_lists`, `settings` (key/value)
- `integrations_accounts` (provider, name, credentials enc, campaigns, schedule, status, next_update)
- `saved_reports`, `exports`, `audit_log`

---

## 7. Still missing after the docs

The docs don't describe these, so they still need a screenshot or a design call:

- Branding page (premium in Keitaro)
- Login and first-admin screens
- Exact "..." row menu items
- The Geo DBs Settings tab fields
- Bulk actions inside the report builder

Section 8 covers everything else.

---

## 8. Behaviour from the Keitaro docs

Sources (read 2026-12-16):

- The five pages you linked: [working area](https://docs.keitaro.io/en/get-started/working-area.html), [geo databases](https://docs.keitaro.io/en/settings/geo-databases.html), [auto-installation](https://docs.keitaro.io/en/get-started/auto-installation.html), [domain setup](https://docs.keitaro.io/en/domains/setup-domain.html), [docs home](https://docs.keitaro.io/en/)
- Subpages they link to, read to fill the gaps: [flows](https://docs.keitaro.io/en/campaigns-and-streams/streams.html), [filters](https://docs.keitaro.io/en/campaigns-and-streams/filtering.html), [actions](https://docs.keitaro.io/en/campaigns-and-streams/actions.html), [redirects](https://docs.keitaro.io/en/campaigns-and-streams/redirects.html), [creating campaign](https://docs.keitaro.io/en/campaigns-and-streams/creating-campaign.html), [S2S postback](https://docs.keitaro.io/en/campaigns-and-streams/s2s-postback.html), [postback](https://docs.keitaro.io/en/conversions-and-postback/postback.html), [placeholders](https://docs.keitaro.io/en/landing-pages-and-offers/placeholders.html), [multioffers](https://docs.keitaro.io/en/landing-pages-and-offers/multi-offer.html), [conversion cap](https://docs.keitaro.io/en/landing-pages-and-offers/conversion-cap.html), [custom report](https://docs.keitaro.io/en/reports/custom-report.html), [simulation](https://docs.keitaro.io/en/campaigns-and-streams/simulation.html), [user permissions](https://docs.keitaro.io/en/team-management/user-permissions.html), [status](https://docs.keitaro.io/en/maintenance/status.html), [logs](https://docs.keitaro.io/en/maintenance/logs.html), [archive](https://docs.keitaro.io/en/maintenance/archive.html), [privacy](https://docs.keitaro.io/en/settings/privacy-settings.html)

The "working area" page itself is only a one-paragraph overview per section. The real behaviour is in the subpages.

### 8.1 Click routing (the core engine)

**Campaign URL:** `https://<domain>/<alias>?<source params>`. A domain with an Index campaign also answers on `/`; with "Intercept 404" on, unknown paths go there too.

For each click, AFT:

1. Resolves domain + alias → campaign. If the campaign is disabled, it serves the domain's index campaign, or 404 if there is none.
2. Parses parameters using the source's parameter names and the global aliases.
3. Enriches the click: Geo DB (country, region, city, ISP, proxy), UA parsing (device type/model, OS, browser + versions, language), bot check (bot DB + bot IP list + UA signatures + empty-UA setting), and uniqueness.
4. Picks a flow:
   1. Forced flows, top to bottom; the first whose filters pass wins.
   2. Regular flows:
      - **Position-based:** top to bottom.
      - **Weight-based:** random by weight. If **Bind visitors** is on and the visitor is known, reuse their flow, and optionally their landing and offer. If the random flow's filters fail, try another.
   3. Default flow.
   4. If there is no default flow: the **Do Nothing** action.
5. Runs the flow schema (landing/offer split, redirect or action), writes the click (unless the flow has "Collect clicks" off) and sets a cookie if cookies are on.

**Landing → offer:** the landing's link is `{offer}` or `/?_lp=1` (JS adapter). The tracker then picks the offer:

- **After click** (default): the offer is picked when the visitor clicks through.
- **Before click**: the offer is picked when the landing loads, so the landing can show `{offer_name}` and `{offer_value:NAME}` (multioffer, up to 10 values per offer).

**LP tokens:** they expire after the System setting "Expiration time for LP tokens".

### 8.2 Flow editor modal

Tabs: **Main | Schema | Filters | Monitoring**.

**Main:**

- Name
- Type (Forced / Regular / Default)
- Position
- Weight (%)
- ☑ Collect clicks
- Status

**Schema:** three options.

1. **Landing pages & offers:** weighted lists of landings and offers (share %), with a "Without landing" option, and offer selection Before click / After click.
2. **Redirect:** URL + redirect type:
   - HTTP 302
   - Meta
   - JS
   - Blank referrer
   - CURL (proxy the page)
   - Double meta
   - FormSubmit (auto POST)
   - Iframe
   - REMOTE (fetch a URL whose body is the target, then 302)
3. **Action:**
   - Send to campaign
   - 404 Not Found
   - Show text
   - Show as HTML page
   - Do nothing

**Filters:** AND / OR mode toggle, then a list of filters. Each filter has an IS / IS NOT switch and value(s). Values support masks `* ? -`, `/regex/` and `@empty` where noted. The filters:

| Filter | Notes |
|---|---|
| Parameter | named param, strict |
| Referrer | masks |
| X-Requested-With | header |
| Site | referrer host or utm_source |
| Keyword | masks, regex, @empty |
| Search engine | from se_referrer |
| Ad Campaign ID, Creative ID | masks, regex |
| Empty referrer | |
| Proxy | headers + IP2Location PX2 |
| Country | list or space-separated codes; Geo profiles pick a preset |
| States/Regions | |
| City | |
| IP | IPv4/IPv6 lists, masks, ranges, CIDR, regex; also Black/White lists |
| IPv6 | |
| Mobile operator | |
| ISP | |
| Connection type | |
| Uniqueness | scope: flow / campaign / global |
| Bot | |
| Browser, Browser version | |
| Device model | loose match |
| Device type | desktop, mobile, tablet, console, player, TV, smart display, camera, car, unknown |
| OS, OS version | |
| UserAgent | strict |
| Language | Accept-Language |
| Sub ID 1–30 | |
| Date between | + time zone |
| Timetable | weekday + hours + time zone |
| Limit clicks | per hour / day / total; no IS / IS NOT |

**Monitoring:** watch an external signal and switch the flow (Expert feature). Optional for v1.

**Flow list bulk actions:**

- Delete (to Archive)
- Clone
- Replace (substring in flow redirect URLs)
- Equalize weights

Favourite flows (☆) are shared across campaigns; inserting one clones it. Import and export flows as JSON from the campaign "..." menu.

### 8.3 Campaign fields (additions to 4.3)

- **Cost model:**
  - CPC
  - CPuC
  - CPM (cost = value/1000 per click)
  - CPA
  - CPS (only "sale" conversions)
  - RevShare (% of payout)
  - Auto off, which means "take `cost` and `currency` from the URL"
- **Bind visitors** (weight-based only): Flows | Flows+LP | Flows+LP+Offers. Lasts for the Uniqueness TTL and refreshes on each click.
- **Uniqueness:**
  - Method: IP | IP+UA | Parameter (choose which)
  - Cookies on/off (forced off in GDPR mode)
  - TTL: 1–8760 h, whole hours, counted from the first click (not extended)
- **Tracking method:**
  - Redirect link
  - KClient PHP
  - KClient JS
  - Tracking script
  - WordPress plugin

  All except the redirect link need a parked domain with status OK.
- **S2S postback** form:
  - URL (with placeholders)
  - Method GET | POST
  - Status (which conversion statuses trigger it)

  Postbacks are queued, de-duplicated, and logged in Logs → S2S postbacks.
- **"..." menu:** Clone, Import/Export flows, Clean statistics, Archive.
- **Log button:** the campaign-local traffic log, which explains why each click went to which flow.

### 8.4 Postback endpoint `GET|POST /<postback_key>/postback`

**Parameters:**

| Param | Rule |
|---|---|
| `subid` | required, the click id |
| `status` | required; mapped through Conversion types "parameter values" and per-request training params `lead_status`, `sale_status`, `rejected_status`, `registration_status`, `deposit_status`, `trash_status`, `custom*_status` (comma lists) |
| `payout` | may be negative |
| `currency` | converted to the base currency using rates fetched twice a day |
| `tid` | a new tid creates a separate conversion; without it, the same subid overwrites the previous conversion |
| `cost` | overrides click cost (CPA / RevShare) |
| `sub_id_1..30` | update the click |
| `keyword`, `external_id`, `creative_id`, `ad_campaign_id`, `source` | overwrite click fields |
| `date` | |
| `return` | text echoed back in the response |

**Aliases** come from Settings → Postback URL (e.g. `clickid` → `subid`, `type` → `status`, `profit` → `payout`).

**Duplicates:** an identical repeat is accepted but does not re-fire S2S. A postback with an unknown or missing status is ignored and logged (Logs → Postbacks).

**Revenue buckets:** Lead → Revenue (hold), Sale → Revenue (confirmed), Rejected → Revenue (rejected). Conversion type flags decide what counts in Conversions and in Revenue, whether S2S fires, how offer capacity moves, and which status transitions are allowed.

Any domain with status OK can replace the IP in the postback URL. A postback pixel `<img>` on local pages can use `{subid}`.

### 8.5 Offers (additions to 4.9)

**Conversion cap:**

- Daily cap
- Time zone (the reset moment)
- Alternative offer (any offer; caps chain to that offer's own alternative)
- Counted from incoming postbacks

**Values tab:** up to 10 named values, used as `{offer_value:NAME}` on landings.

### 8.6 Macros / placeholders (usable in URLs, landing HTML and S2S postbacks)

| Group | Macros |
|---|---|
| Offer and landing | `{offer}`, `{offer_id}`, `{offer_name}`, `{offer_value:NAME}`, `{landing_id}`, `{destination}` |
| Campaign and flow | `{campaign_id}`, `{campaign_name}`, `{campaign_alias}`, `{parent_campaign_id}`, `{stream_id}` |
| Click IDs | `{subid}`, `{visitor_code}`, `{tid}`, `{external_id}`, `{creative_id}`, `{ad_campaign_id}`, `{source}`, `{traffic_source_name}`, `{ts_id}`, `{affiliate_network_name}` |
| Visitor | `{ip}`, `{country}`, `{country:lang}`, `{region:lang}`, `{city}`, `{isp}`, `{connection_type:lang}`, `{operator:lang}`, `{device_type:lang}`, `{device_model}`, `{os}`, `{os_version}`, `{browser}`, `{browser_version}`, `{language}`, `{user_agent}`, `{referrer}`, `{search_engine}`, `{keyword:charset}`, `{is_bot}`, `{is_using_proxy}` |
| Money and conversion | `{cost}`, `{revenue}`, `{profit}`, `{status}`, `{conversion_cost}`, `{conversion_revenue}`, `{conversion_profit}`, `{conversion_time:format}` |
| Sub IDs | `{sub_id_1}`…`{sub_id_30}` |
| Utility | `{current_domain}`, `{date:format}`, `{random:min,max}`, `{sample:a,b,c}`, `{from_file:name}` |

Any campaign parameter alias also works as a macro. The macro picker (✎ icon next to URL fields) lists these.

### 8.7 Domains (additions to 4.14)

- Lowercase only. Bulk add takes a comma list.
- The Add Domain form also has:
  - **Cloudflare proxy** toggle (with the Cloudflare integration)
  - **Intercept 404** (only when an Index page is set)
- Crawlers "Disallow" serves a fixed `robots.txt` with `Disallow: /`.
- Admin dashboard "Deny" blocks `/admin` on that domain. If every domain denies it, the server IP still works.
- **DNS:** one A record (+ AAAA if IPv6) pointing to the server IP. No other A/AAAA/CNAME records. Cloudflare works with Flexible or Full SSL. A subdomain is added as its own domain.
- **SSL:** Let's Encrypt is issued automatically once DNS resolves to the server. Watch the rate limit: after 5 failures in an hour, show "Request limits exceeded".
- **Statuses:**
  - Awaiting DNS
  - Requesting certificate
  - OK
  - Error (with message)
  - Suspended (registrar verification-hold)

  Errors are logged in Logs → SSL. A periodic re-check fills `next_check_at`.

### 8.8 Geo DBs (additions to 4.16)

- **Status:** OK | No key | Error (invalid or expired key).
- Each DB row has an "Add key or token" action.
- **Settings tab:** which DB answers each field (Country, Region, City, ISP, Proxy, Operator, Connection type, Bot).
- **Update schedule:** Geo DBs monthly, ISP DBs twice a month, bot DB monthly (cron job).
- Keitaro dropped MaxMind binary DBs. For AFT v1 use:
  - **DB-IP Lite** or **IP2Location LITE** (free): Country/Region/City/ISP
  - **IP2Proxy LITE**: proxy detection
  - Our own bot IP/UA list

  Paid IP2Location (DB3, DB4, PX2) and Sypex can be added later via a key or a file upload.

### 8.9 Reports

**Report builder** (Reports → Create report):

- Pick grouping dimensions in order (source, campaign, flow, landing, offer, network, country, region, city, ISP, device, OS, browser, language, sub_id_1..30, keyword, date, hour, weekday...).
- Pick metrics from the catalogue and drag to reorder.
- Filters with operators: contains / not contains, equals / not equal, regex / not regex, starts with, ends with.
- Time range.
- Display:
  - **Tree** (drill-down; 25 rows per level, "Full report" opens the flat view)
  - **Table**

  The default comes from Settings → System.
- Conversion date basis: Click or Conversion.
- Save report: it appears under Reports in the sidebar.
- Export to CSV/HTML, which runs as a job listed in Exported reports.

**Black and White lists:** named IP / value lists used by the IP filter.

### 8.10 Users and permissions

- Roles: Administrator / Member.
- User form:
  - Login
  - Password
  - Language
  - Time zone
  - Role
  - API keys (Admin API)
- **Per-section access** for Campaigns, Offers, Landings, Sources and Affiliate networks. Each section has a checkbox plus one of:
  - Full access
  - Read only (by group or by item)
  - To selected
  - Created and selected
- **Reports restrictions:** hide chosen metrics (e.g. revenue) from this user.

### 8.11 Maintenance pages

**Status:**

- Version / build
- Total clicks and conversions
- Data processing queue size
- Maintenance queue size
- Last cron run (warn if stale)
- Free disk
- DB size
- Export dir size
- Logs dir size
- Cache size
- Uptime
- CPU load
- Stolen CPU
- Free RAM

**Logs** (tabs):

- System
- Traffic (global; the campaign-local one opens from the Log button)
- Postbacks (received and how each was processed)
- S2S postbacks (sent: subid, URL, response)
- SSL
- Audit (admins: filter by payload / resource / action / date; CSV export; retention from System settings)

**Archive:** deleted items by section (campaigns, flows, offers, landings, sources, networks, domains...). Actions:

- Restore all
- Delete all
- Delete all archive

Items purge after "Archive retention" days (default 60).

**Simulate traffic:**

- Inputs:
  - Campaign
  - Queries count
  - Lists (one value per line): IPs, Referrers, Keywords, User agents, Languages, Sources, SubID 1–30, Parameters
- Output: for each simulated click, the flow, landing and offer chosen, and why.

**Import conversions:** paste or upload `subid,status,payout,tid` rows. This is also the only way to "delete" a conversion: mark it rejected.

**Delete statistics:** by campaign and date range.

**Update AFT:** shows the current and latest version. For a self-hosted AFT this can be a no-op or a link.

### 8.12 Settings → Privacy

One toggle: anonymous usage data collection (default on; no personal data). For AFT, either keep it as a no-op toggle or add a **GDPR mode** switch, which the docs say turns off uniqueness cookies.

### 8.13 Installation / auto-install (for AFT's own installer)

Keitaro's requirements, as a reference for sizing:

- **Server:** clean KVM VPS, no control panel. Keitaro requires CentOS 9/10 Stream. AFT targets Ubuntu 22.04/24.04 with native services (no Docker).
- **Sizing by daily clicks:**

| Daily clicks | Server |
|---|---|
| under 100k | 2 CPU / 4 GB |
| 100–500k | 4 CPU / 8 GB |
| 0.5–1M | 4 CPU / 16 GB |
| 1–5M | 4 CPU / 32 GB |
| 5–10M | 8 CPU / 64 GB |

  Minimum disk: 20 GB SSD.
- **The installer sets up:** DB, web server, queue/cache, monitoring and certificate tooling.
- **After install:** create the first admin (Step 2), enter the licence key (skip for AFT), add a domain.

**Proposed AFT equivalent:** a one-line `curl | bash` script that:

1. Installs Node.js, PostgreSQL, Redis and Caddy natively (no Docker).
2. Starts, as systemd services, `postgres`, `redis` (queue/cache), `api` (Node), `router` (Node click handler), `web` (React build behind Caddy, for automatic Let's Encrypt) and `worker` (postbacks, cost sync, geo DB updates, domain checks).
3. Prints the URL for the first-admin setup page at `http://<server-ip>/admin`.

Domains then get SSL through Caddy's on-demand TLS, gated by the Domains table.

### 8.14 Extra tables implied by the docs

- `flow_filters` (or jsonb on flows): `mode` AND/OR, items `{type, negate, values}`
- `bindings` (visitor_code → flow / landing / offer, expires_at)
- `bw_lists`
- `postback_log`, `s2s_postback_log`, `ssl_log`, `traffic_log` (short retention)
- `offer_caps` (offer_id, day, count)
- `exchange_rates`
- `favourite_flows`
- `user_permissions` (user_id, section, level, resource_ids[], hidden_metrics[])
- `archive` (via a `deleted_at` column on each entity)
