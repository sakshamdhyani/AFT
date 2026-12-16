-- Phase 7.7: small bits of server state that are not settings (no config epoch bump),
-- e.g. the latest AFT release seen by the daily version check.
create table app_state (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
