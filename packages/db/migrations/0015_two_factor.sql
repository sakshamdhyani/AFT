-- Phase 9.1: two-factor sign-in (TOTP). totp_secret (0002) holds the encrypted active secret.
alter table users
  add column totp_pending text,                          -- encrypted secret waiting for its first code
  add column totp_last_step bigint not null default -1,  -- last 30 s step used: a code works once
  add column recovery_codes text[] not null default '{}'; -- sha256 of unused recovery codes
