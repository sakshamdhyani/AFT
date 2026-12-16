-- Migration 0005_lists_geo_bots_conversions: Lists, geo, bots, conversion types, custom metrics
-- Source: docs/build/02-database-schema.md section 5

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
