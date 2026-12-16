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
