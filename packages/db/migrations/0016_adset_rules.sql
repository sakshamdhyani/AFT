-- Ad set rules: pause Facebook ad sets whose spend and cost per lead reach a campaign's limits,
-- and alert through Telegram. Limits are in AFT's base currency (main.currency); spend is converted
-- from the ad account's currency with exchange_rates and the manual rates in settings rates.manual.
-- Settings keys: rules.enabled, rules.interval_min, rules.next_run_at,
-- telegram.chat_id, telegram.bot_token (encrypted text).
create table adset_rules (
  id                     bigint generated always as identity primary key,
  campaign_id            bigint not null unique references campaigns(id) on delete cascade,
  integration_account_id bigint references integration_accounts(id) on delete set null,
  cpl_limit              numeric(18,4) check (cpl_limit is null or cpl_limit > 0),
  cost_limit             numeric(18,4) check (cost_limit is null or cost_limit > 0),
  time_window            text not null default 'today' check (time_window in ('today', 'yesterday', 'last_3d', 'last_7d')),
  lead_types             text[] not null default '{lead,sale}',
  adset_param            text not null default 'sub_id_1',
  enabled                boolean not null default true,
  last_run_at            timestamptz,
  last_error             text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (cpl_limit is not null or cost_limit is not null)
);

-- What the last check saw, one row per ad set of the rule.
create table adset_stats (
  rule_id          bigint not null references adset_rules(id) on delete cascade,
  adset_id         text not null,
  adset_name       text not null default '',
  fb_campaign_id   text not null default '',
  effective_status text not null default '',
  spend            numeric(18,4) not null default 0,       -- ad account currency
  spend_base       numeric(18,4) not null default 0,       -- base currency
  leads            integer not null default 0,
  currency         char(3),
  base_currency    char(3),
  window_from      date not null,
  window_to        date not null,
  synced_at        timestamptz not null default now(),
  primary key (rule_id, adset_id)
);

-- Action log. action_day is the ad account's day: an ad set is paused at most once a day per rule,
-- and a 'resumed' row (an admin turned it back on from AFT) keeps the rule off it for that day.
create table adset_rule_actions (
  id                     bigint generated always as identity primary key,
  rule_id                bigint references adset_rules(id) on delete set null,
  campaign_id            bigint,
  integration_account_id bigint,
  adset_id               text not null,
  adset_name             text not null default '',
  action_day             date not null,
  time_window            text not null,
  spend                  numeric(18,4) not null default 0,   -- ad account currency
  spend_base             numeric(18,4) not null default 0,   -- base currency, like cpl and the limits
  leads                  integer not null default 0,
  cpl                    numeric(18,4),
  cpl_limit              numeric(18,4),
  cost_limit             numeric(18,4),
  currency               char(3),
  base_currency          char(3),
  status                 text not null check (status in ('paused', 'failed', 'resumed')),
  error                  text,
  alert_status           text not null default 'pending' check (alert_status in ('pending', 'sent', 'failed', 'off')),
  alert_attempts         integer not null default 0,
  alert_error            text,
  user_id                bigint,
  created_at             timestamptz not null default now()
);
create unique index adset_rule_actions_once on adset_rule_actions (rule_id, adset_id, action_day) where status = 'paused';
create index on adset_rule_actions (created_at desc);
create index on adset_rule_actions (campaign_id, created_at desc);
create index on adset_rule_actions (alert_status) where alert_status = 'pending';
