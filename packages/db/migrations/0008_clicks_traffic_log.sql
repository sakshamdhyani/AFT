-- Migration 0008: click data and router support tables (docs/build/02-database-schema.md §6.1, §6.4, §7).

-- Share of the "Without landing" pseudo-entry in a landings & offers flow (UI spec §8.2).
alter table flows add column direct_share numeric(6,2) not null default 0;

create table clicks (
  subid            text not null,
  created_at       timestamptz not null,
  campaign_id      bigint not null,
  flow_id          bigint,
  landing_id       bigint,
  offer_id         bigint,
  source_id        bigint,
  affiliate_network_id bigint,
  parent_campaign_id bigint,
  visitor_code     text,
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
  sub_ids          text[],
  params           jsonb,
  is_bot           boolean not null default false,
  bot_reason       text,
  is_proxy         boolean not null default false,
  is_unique_campaign boolean not null default false,
  is_unique_flow   boolean not null default false,
  is_unique_global boolean not null default false,
  is_empty_referrer boolean not null default false,
  lp_viewed        boolean not null default false,
  lp_clicked_at    timestamptz,
  cost             numeric(18,6) not null default 0,
  primary key (created_at, subid)
) partition by range (created_at);

-- Daily partitions are created ahead by the worker; the default one catches anything else.
create table clicks_default partition of clicks default;
create index on clicks using brin (created_at);
create index on clicks (subid);
create index on clicks (campaign_id, created_at);

create table traffic_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  campaign_id bigint, subid text, lines text[]
);
create index on traffic_log (campaign_id, created_at);

create table bindings (
  campaign_id  bigint not null,
  visitor_key  text not null,
  flow_id bigint, landing_id bigint, offer_id bigint,
  expires_at timestamptz not null,
  primary key (campaign_id, visitor_key)
);

create table offer_caps (
  offer_id bigint not null references offers(id) on delete cascade,
  day      date   not null,
  count    integer not null default 0,
  primary key (offer_id, day)
);

-- Routing config epoch: bumped by triggers on every table the router compiles from, so router
-- processes can drop cached configs without Redis pub/sub (they poll it every 2 s).
create table config_epoch (id int primary key check (id = 1), epoch bigint not null default 1);
insert into config_epoch values (1, 1);
create function bump_config_epoch() returns trigger language plpgsql as $$
begin
  update config_epoch set epoch = epoch + 1 where id = 1;
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['campaigns','flows','flow_landings','flow_offers','landings','offers','affiliate_networks',
    'traffic_sources','domains','settings','bw_lists','bw_list_items','geo_profiles','bot_ip_ranges','bot_signatures'] loop
    execute format('create trigger %I after insert or update or delete or truncate on %I for each statement execute function bump_config_epoch()', t || '_config_epoch', t);
  end loop;
end $$;

-- Campaigns whose Log panel is open: the router writes their routing explanations.
create table traffic_log_watch (
  campaign_id bigint primary key,
  until       timestamptz not null
);
