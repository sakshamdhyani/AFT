-- Phase 7: background job heartbeats for Maintenance → Status (docs/build/09 §6, §8).
-- The worker keeps run stats in memory and writes them here every 30 s.
create table job_runs (
  name          text primary key,
  last_run_at   timestamptz not null,
  last_ok_at    timestamptz,
  last_error    text,
  last_error_at timestamptz,
  last_ms       integer not null default 0,
  runs          bigint not null default 0,
  failures      bigint not null default 0,
  updated_at    timestamptz not null default now()
);
