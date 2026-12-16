-- Migration 0011_domains_geo: domain checks and SSL (docs/build/07 §1–3), geo databases (07 §5).

-- Domain check job state.
alter table domains
  add column dns_ok            boolean not null default false,       -- DNS points here (or the Cloudflare HTTP check passed)
  add column ssl_failures      integer not null default 0,           -- failed certificate attempts in a row
  add column ssl_blocked_until timestamptz,                          -- ask endpoint refuses until then (rate limit guard)
  add column last_checked_at   timestamptz,
  add column created_by        bigint references users(id);
create index domains_due_idx on domains (next_check_at) where deleted_at is null;

-- The check job writes status columns every minute; only routing columns should make the
-- router drop its caches, so the domains epoch trigger now watches those columns only.
drop trigger domains_config_epoch on domains;
create trigger domains_config_epoch
  after insert or delete or truncate or update of name, allow_indexing, admin_access, https_only, index_campaign_id,
    intercept_404, cloudflare_proxy, deleted_at
  on domains for each statement execute function bump_config_epoch();

create table ssl_log (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  domain_id  bigint,
  domain     text,
  event      text not null,         -- new status: awaiting_dns | requesting_cert | ok | error | suspended, or 'cert_renewed'
  message    text
);
create index on ssl_log (created_at desc);
create index on ssl_log (domain_id, created_at desc);

-- Geo DBs: downloads requested from the UI, and when the worker last tried.
alter table geo_dbs
  add column update_requested_at timestamptz,
  add column checked_at          timestamptz,
  add column file_size           bigint;
alter table geo_dbs alter column status set default 'not_installed';

-- New geo files must reach the router: file changes bump the config epoch.
create trigger geo_dbs_config_epoch
  after insert or delete or truncate or update of file_path, version
  on geo_dbs for each statement execute function bump_config_epoch();
