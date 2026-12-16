-- Phase 5: saved reports, export jobs, notifications (docs/build/02 §7, 06 §4 and §7).

create table saved_reports (
  id         bigint generated always as identity primary key,
  user_id    bigint not null references users(id) on delete cascade,
  name       text not null,
  definition jsonb not null,
  in_sidebar boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on saved_reports (user_id);

create table exports (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references users(id) on delete cascade,
  name        text not null,
  format      text not null check (format in ('csv','xlsx','html')),
  definition  jsonb not null,           -- report definition plus the campaign scope frozen at request time
  status      text not null default 'queued' check (status in ('queued','running','done','failed')),
  file_path   text,
  rows        bigint,
  error       text,
  locked_until timestamptz,
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index on exports (user_id, created_at desc);
create index on exports (status) where status in ('queued','running');

create table notifications (
  id         bigint generated always as identity primary key,
  user_id    bigint references users(id) on delete cascade,  -- null = all admins
  level      text not null check (level in ('info','success','warning','error')),
  title      text not null,
  body       text,
  link       text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index on notifications (user_id, read_at);

-- Conversions log: newest first per campaign.
create index if not exists conversions_campaign_created_idx on conversions (campaign_id, created_at desc, id desc);
