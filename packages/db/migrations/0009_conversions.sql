-- Migration 0009: conversions, postback and S2S logs, S2S queue (docs/build/02-database-schema.md §6.2, §7; 05).
-- Without Redis the S2S queue and the unknown-subid retry set live in PostgreSQL.

create table conversions (
  id               bigint generated always as identity,
  subid            text not null,
  click_created_at timestamptz not null,
  tid              text,
  type_key         text not null references conversion_types(key) on update cascade,
  original_status  text,
  revenue          numeric(18,6) not null default 0,
  revenue_original numeric(18,6),
  currency_original char(3),
  cost_override    numeric(18,6),
  campaign_id bigint, flow_id bigint, landing_id bigint, offer_id bigint, source_id bigint, affiliate_network_id bigint,
  country char(2),
  params           jsonb,
  source           text not null default 'postback' check (source in ('postback','import')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  primary key (created_at, id)
) partition by range (created_at);
create table conversions_default partition of conversions default;
create index on conversions (subid);
create index on conversions (campaign_id, created_at);
create index on conversions (created_at desc, id desc);

-- Unpartitioned locator: one row per (subid, tid); a postback without tid updates the earlier one.
create table conversion_keys (
  subid  text not null,
  tid    text not null default '',
  conversion_created_at timestamptz not null,
  conversion_id bigint not null,
  primary key (subid, tid)
);

create table postback_log (
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  ip inet, method text, query text, body text,
  result text not null,         -- created, updated, duplicate, unknown_status, unknown_subid, rejected_transition, error
  message text, subid text, conversion_id bigint, source text not null default 'postback'
);
create index on postback_log (received_at desc);
create index on postback_log (subid);

create table s2s_postback_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  conversion_id bigint, subid text, target text,
  url text, method text, attempt int, http_status int, response text, duration_ms int, error text
);
create index on s2s_postback_log (created_at desc);

-- S2S send queue. dedup_key = <conversion_id>:<target>:<type> so a duplicate postback never re-sends.
create table s2s_jobs (
  id            bigint generated always as identity primary key,
  dedup_key     text not null unique,
  conversion_id bigint not null,
  subid         text not null,
  target        text not null,            -- 'source:<id>' | 'campaign:<postback id>'
  url           text not null,            -- macros already rendered
  method        http_method not null default 'GET',
  attempt       integer not null default 0,
  status        text not null default 'pending' check (status in ('pending','sent','failed')),
  next_at       timestamptz not null default now(),
  locked_until  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on s2s_jobs (next_at) where status = 'pending';

-- Postbacks whose click was not found yet (still in the router's queue); retried for 10 minutes.
create table postback_retry (
  id          bigint generated always as identity primary key,
  input       jsonb not null,
  first_at    timestamptz not null default now(),
  next_at     timestamptz not null default now(),
  attempts    integer not null default 0
);
create index on postback_retry (next_at);

-- Adds two {"key": number} objects key by key (rollup conv / revenue jsonb). Zero entries are dropped.
create or replace function jsonb_num_add(a jsonb, b jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_object_agg(k, to_jsonb(v)), '{}'::jsonb)
  from (
    select k, sum(v) as v
    from (
      select key as k, value::numeric as v from jsonb_each_text(coalesce(a, '{}'::jsonb))
      union all
      select key, value::numeric from jsonb_each_text(coalesce(b, '{}'::jsonb))
    ) x
    group by k
  ) y
  where v <> 0
$$;

-- Router reads exchange rates for click cost in another currency.
create trigger exchange_rates_epoch after insert or update or delete on exchange_rates
  for each statement execute function bump_config_epoch();
