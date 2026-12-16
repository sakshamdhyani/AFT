-- Phase 8: ad platform integrations (docs/build/02 §7, 05 §7–8).
-- Credentials are AES-256-GCM text (ENCRYPTION_KEY), never returned by the api.
create table integration_accounts (
  id             bigint generated always as identity primary key,
  provider       text not null,           -- facebook_costs, facebook_capi, google_ads, tiktok, cloudflare, namecheap
  name           text not null,
  credentials    text not null,
  campaign_ids   bigint[] not null default '{}',   -- empty = every campaign
  settings       jsonb not null default '{}',
  use_proxy      boolean not null default false,
  state          entity_state not null default 'active',
  status         text not null default 'pending' check (status in ('pending', 'success', 'error')),
  last_error     text,
  last_run_at    timestamptz,
  last_success_at timestamptz,
  next_update_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index on integration_accounts (provider);

-- Spend pulled from ad platforms; replaces the campaign's cost for those hours in reports.
create table cost_imports (
  campaign_id    bigint not null,
  hour           timestamptz not null,
  ad_campaign_id text not null default '',
  amount         numeric(18,6) not null,
  integration_account_id bigint not null references integration_accounts(id) on delete cascade,
  updated_at     timestamptz not null default now(),
  primary key (campaign_id, hour, ad_campaign_id, integration_account_id)
);
create index on cost_imports (integration_account_id, hour);

-- Conversions waiting to go to an ad platform (Facebook CAPI, Google Ads, TikTok). Attempts are
-- logged in s2s_postback_log with target 'integration:<id>'.
create table integration_jobs (
  id            bigint generated always as identity primary key,
  dedup_key     text not null unique,
  account_id    bigint not null references integration_accounts(id) on delete cascade,
  conversion_id bigint not null,
  conversion_created_at timestamptz not null,
  subid         text not null,
  type_key      text not null,
  attempt       integer not null default 0,
  status        text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  next_at       timestamptz not null default now(),
  locked_until  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on integration_jobs (next_at) where status = 'pending';
