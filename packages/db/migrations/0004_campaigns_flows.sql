-- Migration 0004_campaigns_flows: Campaigns and flows
-- Source: docs/build/02-database-schema.md section 4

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
