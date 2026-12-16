-- Migration 0007: hourly rollups read by every grid (docs/build/02-database-schema.md §6.3) and saved grid views (§7).
-- The click pipeline that fills them arrives in Phase 3; grids read them from Phase 2 on.

create table stats_hourly (
  hour            timestamptz not null,
  campaign_id     bigint not null,
  flow_id         bigint not null default 0,
  landing_id      bigint not null default 0,
  offer_id        bigint not null default 0,
  source_id       bigint not null default 0,
  affiliate_network_id bigint not null default 0,
  country         char(2) not null default '',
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
  conv            jsonb not null default '{}',
  revenue         jsonb not null default '{}',
  primary key (hour, campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country)
) partition by range (hour);

create table stats_hourly_by_click_date (like stats_hourly including all) partition by range (hour);

-- Catch-all partitions; the partition maintenance job (Phase 3) adds monthly ones.
create table stats_hourly_default partition of stats_hourly default;
create table stats_hourly_by_click_date_default partition of stats_hourly_by_click_date default;

create index on stats_hourly (offer_id, hour) where offer_id <> 0;
create index on stats_hourly (landing_id, hour) where landing_id <> 0;
create index on stats_hourly (source_id, hour) where source_id <> 0;
create index on stats_hourly (affiliate_network_id, hour) where affiliate_network_id <> 0;

create table grid_views (
  user_id bigint not null references users(id) on delete cascade,
  page    text not null,
  state   jsonb not null,
  primary key (user_id, page)
);

-- Lookups used by entity grids and options.
create index on landings (group_id) where deleted_at is null;
create index on offers (group_id) where deleted_at is null;
