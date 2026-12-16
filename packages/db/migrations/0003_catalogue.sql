-- Migration 0003_catalogue: Catalogue entities
-- Source: docs/build/02-database-schema.md section 3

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
