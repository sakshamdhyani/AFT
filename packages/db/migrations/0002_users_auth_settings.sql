-- Migration 0002_users_auth_settings: Users, auth, settings
-- Source: docs/build/02-database-schema.md section 2

create table users (
  id            bigint generated always as identity primary key,
  login         citext not null unique,
  password_hash text   not null,                 -- argon2id
  role          user_role not null default 'member',
  language      text not null default 'en',
  timezone      text not null default 'UTC',
  totp_secret   text,                            -- encrypted, optional 2FA
  last_login_at timestamptz,
  state         entity_state not null default 'active',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create table user_permissions (
  user_id        bigint not null references users(id) on delete cascade,
  section        text   not null check (section in ('campaigns','offers','landings','sources','networks','domains','reports')),
  level          access_level not null default 'none',
  group_ids      bigint[] not null default '{}',   -- read-only/selected by group
  resource_ids   bigint[] not null default '{}',   -- selected items
  primary key (user_id, section)
);

create table user_hidden_metrics (
  user_id    bigint not null references users(id) on delete cascade,
  metric_key text   not null,
  primary key (user_id, metric_key)
);

create table api_keys (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references users(id) on delete cascade,
  name        text not null,
  prefix      text not null,                       -- first 8 chars, shown in UI
  key_hash    text not null unique,                -- sha256 of full key
  last_used_at timestamptz,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

create table sessions (
  id          text primary key,                    -- random 32 bytes base64url
  user_id     bigint not null references users(id) on delete cascade,
  ip          inet,
  user_agent  text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index on sessions (user_id);

create table settings (
  key        text primary key,                     -- e.g. 'main.currency', 'bots.empty_ua_is_bot'
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create table audit_log (
  id          bigint generated always as identity primary key,
  user_id     bigint references users(id),
  api_key_id  bigint references api_keys(id),
  action      text not null,                       -- create|update|delete|restore|login|...
  resource    text not null,                       -- 'campaign','flow',...
  resource_id bigint,
  diff        jsonb,                               -- {before, after}
  ip          inet,
  created_at  timestamptz not null default now()
);
create index on audit_log (resource, resource_id);
create index on audit_log (created_at);
