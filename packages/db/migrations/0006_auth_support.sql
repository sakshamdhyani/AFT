-- Migration 0006: auth support tables (Phase 1)
-- Login lockout counters, keyed by login + IP (docs/build/08-users-permissions-security.md §3).

create table login_attempts (
  key          text primary key,                 -- '<login lowercased>|<ip>'
  failures     integer not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);

-- Cheap lookups for "API keys" counts on the Users page and key auth.
create index on api_keys (user_id) where revoked_at is null;
create index on sessions (expires_at);
