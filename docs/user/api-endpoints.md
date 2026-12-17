# Admin API endpoints

Generated from the OpenAPI document (`/openapi.json` on your server) by `scripts/gen-api-docs.mjs`.
Every path is under `/admin/api/v1`. Body fields marked * are required. See [api.md](api.md) for
authentication, errors and paging.

## Adset rules

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/adset-rule-actions` | List or read adset rule actions | `campaign_id`, `status`, `q`, `from`, `to`, `page`, `limit` |  |
| GET | `/campaigns/{id}/adset-rules` | List or read adset rules |  |  |
| PUT | `/campaigns/{id}/adset-rules` | Replace adset rules |  | `integration_account_id`*, `cpl_limit`, `cost_limit`, `time_window`, `lead_types`, `adset_param`, `enabled` |
| DELETE | `/campaigns/{id}/adset-rules` | Delete adset rules |  |  |
| POST | `/campaigns/{id}/adset-rules/adsets/{adsetId}/resume` | Create or run: resume |  |  |
| POST | `/campaigns/{id}/adset-rules/run` | Create or run: run |  |  |
| GET | `/settings/rules` | List or read rules |  |  |
| PUT | `/settings/rules` | Replace rules |  | `enabled`*, `interval_min`*, `telegram_chat_id`*, `telegram_bot_token` |
| POST | `/settings/rules/test-telegram` | Create or run: test telegram |  |  |

## Affiliate networks

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/affiliate-networks` | Create or run: affiliate networks |  | `name`*, `template`, `offer_params`, `notes`, `state` |
| GET | `/affiliate-networks/{id}` | Read one (affiliate networks) |  |  |
| PATCH | `/affiliate-networks/{id}` | Update affiliate networks |  | `name`, `template`, `offer_params`, `notes`, `state` |
| DELETE | `/affiliate-networks/{id}` | Delete (affiliate networks) |  |  |
| POST | `/affiliate-networks/{id}/clone` | Duplicate |  |  |
| GET | `/affiliate-networks/{id}/postback-url` | Postback URL to give the affiliate network |  |  |
| POST | `/affiliate-networks/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| POST | `/affiliate-networks/grid` | Grid rows with statistics for a period |  | `range`, `columns`, `filters`, `sort`, `page`, `per_page` |
| GET | `/affiliate-networks/options` | Name/ID pairs for pickers | `search`, `ids` |  |
| GET | `/affiliate-networks/postback-url` | Postback URL to give the affiliate network |  |  |

## Api keys

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| DELETE | `/api-keys/{id}` | Delete (api keys) |  |  |
| GET | `/users/{id}/api-keys` | List or read api keys |  |  |
| POST | `/users/{id}/api-keys` | Create an API key. The full key is returned once. |  | `name`* |

## Auth

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/auth/2fa/disable` | Create or run: disable |  | `password`*, `code`* |
| POST | `/auth/2fa/enable` | Create or run: enable |  | `code`* |
| POST | `/auth/2fa/recovery-codes` | Create or run: recovery codes |  | `code`* |
| POST | `/auth/2fa/setup` | Create or run: setup |  | `password`* |
| POST | `/auth/login` | Create or run: login |  | `login`*, `password`*, `code` |
| POST | `/auth/logout` | Create or run: logout |  |  |
| GET | `/auth/me` | List or read me |  |  |
| PATCH | `/auth/me` | Update own language, time zone or password |  | `language`, `timezone`, `current_password`, `new_password` |

## Bw lists

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/bw-lists` | List or read bw lists |  |  |
| POST | `/bw-lists` | Create or run: bw lists |  | `name`*, `kind`*, `items` |
| GET | `/bw-lists/{id}` | Read one (bw lists) |  |  |
| PATCH | `/bw-lists/{id}` | Update bw lists |  | `name`, `items` |
| DELETE | `/bw-lists/{id}` | Delete (bw lists) |  |  |

## Campaigns

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| PATCH | `/campaign-postbacks/{id}` | Update campaign postbacks |  | `url`, `method`, `statuses`, `status_map`, `state` |
| DELETE | `/campaign-postbacks/{id}` | Delete (campaign postbacks) |  |  |
| POST | `/campaigns` | Create or run: campaigns |  | `name`*, `alias`, `domain_id`, `group_id`, `source_id`, `rotation`, `bind_mode`, `cost_model`, `cost_value`, `cost_currency`, `cost_from_param`, `traffic_loss`, `uniq_method`, `uniq_param`, `uniq_use_cookies`, `uniq_ttl_hours`, `tracking_method`, `code_settings`, `parameters`, `notes`, `state` |
| GET | `/campaigns/{id}` | Read one (campaigns) |  |  |
| PATCH | `/campaigns/{id}` | Update campaigns |  | `name`, `alias`, `domain_id`, `group_id`, `source_id`, `rotation`, `bind_mode`, `cost_model`, `cost_value`, `cost_currency`, `cost_from_param`, `traffic_loss`, `uniq_method`, `uniq_param`, `uniq_use_cookies`, `uniq_ttl_hours`, `tracking_method`, `code_settings`, `parameters`, `notes`, `state` |
| DELETE | `/campaigns/{id}` | Delete (campaigns) |  |  |
| POST | `/campaigns/{id}/clone` | Duplicate |  |  |
| GET | `/campaigns/{id}/history` | List or read history |  |  |
| GET | `/campaigns/{id}/links` | List or read links |  |  |
| POST | `/campaigns/{id}/postbacks` | Create or run: postbacks |  | `url`*, `method`, `statuses`, `status_map`, `state` |
| POST | `/campaigns/{id}/regenerate-token` | Create or run: regenerate token |  |  |
| POST | `/campaigns/{id}/reset-stats` | Create or run: reset stats |  | `from`, `to` |
| GET | `/campaigns/{id}/traffic-log` | List or read traffic log | `limit` |  |
| POST | `/campaigns/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| GET | `/campaigns/check-alias` | List or read check alias | `alias`, `id` |  |
| POST | `/campaigns/grid` | Grid rows with statistics for a period |  | `range`, `columns`, `filters`, `sort`, `page`, `per_page` |
| GET | `/campaigns/options` | Name/ID pairs for pickers | `search`, `ids` |  |

## Domains

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/domains` | List or read domains | `search`, `group_id`, `status`, `dns_provider` |  |
| POST | `/domains` | Create or run: domains |  | `names`*, `group_id`, `allow_indexing`, `admin_access`, `https_only`, `index_campaign_id`, `intercept_404`, `cloudflare_proxy`, `notes` |
| GET | `/domains/{id}` | Read one (domains) |  |  |
| PATCH | `/domains/{id}` | Update domains |  | `group_id`, `allow_indexing`, `admin_access`, `https_only`, `index_campaign_id`, `intercept_404`, `cloudflare_proxy`, `notes` |
| DELETE | `/domains/{id}` | Delete (domains) |  |  |
| GET | `/domains/{id}/ssl-log` | List or read ssl log |  |  |
| POST | `/domains/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| GET | `/domains/options` | Name/ID pairs for pickers |  |  |
| GET | `/domains/server-ip` | List or read server ip |  |  |

## Flows

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/campaigns/{id}/flows` | List or read flows | `from`, `to` |  |
| POST | `/campaigns/{id}/flows` | Create or run: flows |  | `name`*, `type`, `position`, `weight`, `collect_clicks`, `schema`, `offer_select`, `redirect_url`, `redirect_type`, `action`, `action_payload`, `filter_mode`, `filters`, `direct_share`, `state`, `landings`, `offers` |
| POST | `/campaigns/{id}/flows/equalize` | Equalize weights |  |  |
| GET | `/campaigns/{id}/flows/export` | List or read export |  |  |
| POST | `/campaigns/{id}/flows/from-favourite/{favId}` | Create from favourite |  |  |
| POST | `/campaigns/{id}/flows/import` | Create or run: import |  | `flows`* |
| PUT | `/campaigns/{id}/flows/order` | Save the order |  | `ids`* |
| GET | `/favourite-flows` | List or read favourite flows |  |  |
| DELETE | `/favourite-flows/{id}` | Delete (favourite flows) |  |  |
| PATCH | `/flows/{id}` | Update flows |  | `name`, `type`, `position`, `weight`, `collect_clicks`, `schema`, `offer_select`, `redirect_url`, `redirect_type`, `action`, `action_payload`, `filter_mode`, `filters`, `direct_share`, `state`, `landings`, `offers` |
| DELETE | `/flows/{id}` | Delete (flows) |  |  |
| POST | `/flows/{id}/favourite` | Create or run: favourite |  |  |
| POST | `/flows/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `find`, `replace` |

## Geo

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/geo-dbs` | List or read geo dbs |  |  |
| PATCH | `/geo-dbs/{code}` | Update geo dbs |  | `license_key`* |
| DELETE | `/geo-dbs/{code}/file` | Delete file |  |  |
| POST | `/geo-dbs/{code}/update` | Create or run: update |  |  |
| POST | `/geo-dbs/{code}/upload` | Create or run: upload |  |  |
| GET | `/geo-dbs/settings` | List or read settings |  |  |
| PUT | `/geo-dbs/settings` | Replace settings |  | `field_sources`* |
| GET | `/geo-lookup` | List or read geo lookup | `ip` |  |
| GET | `/geo-profiles` | List or read geo profiles |  |  |
| POST | `/geo-profiles` | Create or run: geo profiles |  | `name`*, `countries`* |
| GET | `/geo-profiles/{id}` | Read one (geo profiles) |  |  |
| PATCH | `/geo-profiles/{id}` | Update geo profiles |  | `name`*, `countries`* |
| DELETE | `/geo-profiles/{id}` | Delete (geo profiles) |  |  |

## Grid

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/grid-views/{page}` | Read one (grid views) |  |  |
| PUT | `/grid-views/{page}` | Replace grid views |  | `state`* |

## Groups

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/groups` | List or read groups | `kind` |  |
| POST | `/groups` | Create or run: groups |  | `kind`*, `name`* |
| PATCH | `/groups/{id}` | Update groups |  | `name`* |
| DELETE | `/groups/{id}` | Delete (groups) |  |  |

## Integrations

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/integrations` | List or read integrations |  |  |
| GET | `/integrations/accounts` | List or read accounts | `provider`, `campaign_id`, `search` |  |
| POST | `/integrations/accounts` | Create or run: accounts |  | `name`*, `campaign_ids`, `values`, `use_proxy`, `state`, `provider`* |
| GET | `/integrations/accounts/{id}` | Read one (accounts) |  |  |
| PUT | `/integrations/accounts/{id}` | Replace accounts |  | `name`, `campaign_ids`, `values`, `use_proxy`, `state` |
| DELETE | `/integrations/accounts/{id}` | Delete (accounts) |  |  |
| GET | `/integrations/accounts/{id}/costs` | List or read costs |  |  |
| POST | `/integrations/accounts/{id}/duplicate` | Duplicate |  |  |
| POST | `/integrations/accounts/{id}/sync` | Run now |  |  |
| POST | `/integrations/accounts/{id}/test` | Test the connection |  |  |
| POST | `/integrations/dns-record` | Create or run: dns record |  | `account_id`*, `names`*, `ip` |
| GET | `/integrations/providers` | List or read providers |  |  |
| PUT | `/integrations/proxy` | Replace proxy |  | `proxy_url`* |

## Landings

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/landings` | Create or run: landings |  | `name`*, `group_id`, `type`, `url`, `redirect_type`, `action`, `action_payload`, `notes`, `state` |
| GET | `/landings/{id}` | Read one (landings) |  |  |
| PATCH | `/landings/{id}` | Update landings |  | `name`, `group_id`, `type`, `url`, `redirect_type`, `action`, `action_payload`, `notes`, `state` |
| DELETE | `/landings/{id}` | Delete (landings) |  |  |
| POST | `/landings/{id}/clone` | Duplicate |  |  |
| GET | `/landings/{id}/files` | List or read files |  |  |
| GET | `/landings/{id}/preview-url` | List or read preview url |  |  |
| GET | `/landings/{id}/snippets` | List or read snippets |  |  |
| POST | `/landings/{id}/upload` | Create or run: upload |  |  |
| POST | `/landings/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| POST | `/landings/grid` | Grid rows with statistics for a period |  | `range`, `columns`, `filters`, `sort`, `page`, `per_page` |
| GET | `/landings/options` | Name/ID pairs for pickers | `search`, `ids` |  |

## Maintenance

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/maintenance/archive` | List or read archive | `section` |  |
| DELETE | `/maintenance/archive/{section}/{id}` | Delete ({section}) |  |  |
| POST | `/maintenance/archive/{section}/{id}/restore` | Restore from the archive |  |  |
| POST | `/maintenance/archive/purge` | Create or run: purge |  | `section`* |
| POST | `/maintenance/archive/restore-all` | Create or run: restore all |  | `section`* |
| POST | `/maintenance/delete-stats` | Create or run: delete stats |  | `campaign_ids`*, `from`*, `to`*, `confirm`* |
| POST | `/maintenance/delete-stats/preview` | Create or run: preview |  | `campaign_ids`*, `from`*, `to`* |
| POST | `/maintenance/import-conversions` | Create or run: import conversions |  | `csv`* |
| GET | `/maintenance/logs/{kind}` | Read one (logs) | `page`, `per_page`, `search`, `result` |  |
| GET | `/maintenance/logs/audit` | List or read audit | `page`, `per_page`, `user_id`, `resource`, `action`, `from`, `to`, `search`, `format` |  |
| GET | `/maintenance/logs/system` | List or read system | `service`, `level`, `limit` |  |
| GET | `/maintenance/logs/traffic` | List or read traffic | `page`, `per_page`, `campaign_id`, `search` |  |
| POST | `/maintenance/logs/traffic/watch` | Create or run: watch |  | `on`* |
| POST | `/maintenance/simulate` | Create or run: simulate |  | `campaign_id`*, `count`, `host`, `lists` |
| GET | `/maintenance/status` | List or read status |  |  |
| GET | `/maintenance/update` | List or read update |  |  |
| POST | `/maintenance/update` | Create or run: update |  | `version`* |
| POST | `/maintenance/update/check` | Create or run: check |  |  |

## Notifications

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/notifications` | List or read notifications |  |  |
| POST | `/notifications/read` | Create or run: read |  | `ids` |

## Offers

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/offers` | Create or run: offers |  | `name`*, `group_id`, `affiliate_network_id`, `type`, `url`, `redirect_type`, `action`, `action_payload`, `countries`, `payout_type`, `payout`, `currency`, `payout_from_param`, `cap_enabled`, `cap_daily`, `cap_timezone`, `cap_alt_offer_id`, `values`, `notes`, `state` |
| GET | `/offers/{id}` | Read one (offers) |  |  |
| PATCH | `/offers/{id}` | Update offers |  | `name`, `group_id`, `affiliate_network_id`, `type`, `url`, `redirect_type`, `action`, `action_payload`, `countries`, `payout_type`, `payout`, `currency`, `payout_from_param`, `cap_enabled`, `cap_daily`, `cap_timezone`, `cap_alt_offer_id`, `values`, `notes`, `state` |
| DELETE | `/offers/{id}` | Delete (offers) |  |  |
| POST | `/offers/{id}/clone` | Duplicate |  |  |
| GET | `/offers/{id}/files` | List or read files |  |  |
| GET | `/offers/{id}/preview-url` | List or read preview url |  |  |
| POST | `/offers/{id}/upload` | Create or run: upload |  |  |
| POST | `/offers/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| POST | `/offers/grid` | Grid rows with statistics for a period |  | `range`, `columns`, `filters`, `sort`, `page`, `per_page` |
| GET | `/offers/options` | Name/ID pairs for pickers | `search`, `ids` |  |

## Reports

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/dashboard` | Create or run: dashboard |  | `range`*, `campaign_ids`, `metrics`*, `widgets` |
| GET | `/exports` | List or read exports |  |  |
| POST | `/exports` | Create or run: exports |  | `name`*, `format`*, `definition`* |
| DELETE | `/exports/{id}` | Delete (exports) |  |  |
| GET | `/exports/{id}/download` | List or read download |  |  |
| POST | `/reports/clicks-log` | Create or run: clicks log |  | `range`*, `campaign_id`, `search`, `filters`, `per_page`, `cursor` |
| POST | `/reports/conversions-log` | Create or run: conversions log |  | `range`*, `campaign_id`, `search`, `filters`, `per_page`, `cursor`, `status` |
| GET | `/reports/dimensions` | List or read dimensions |  |  |
| GET | `/reports/metrics` | List or read metrics |  |  |
| POST | `/reports/run` | Create or run: run |  | `definition`*, `page`, `per_page`, `totals` |
| GET | `/saved-reports` | List or read saved reports |  |  |
| POST | `/saved-reports` | Create or run: saved reports |  | `name`*, `definition`*, `in_sidebar` |
| PATCH | `/saved-reports/{id}` | Update saved reports |  | `name`, `definition`, `in_sidebar` |
| DELETE | `/saved-reports/{id}` | Delete (saved reports) |  |  |

## Search

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/search` | List or read search | `q` |  |

## Settings

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/conversion-types` | List or read conversion types |  |  |
| POST | `/conversion-types` | Create or run: conversion types |  | `name`*, `key`*, `match_values`*, `in_conversions`*, `in_revenue`*, `revenue_bucket`*, `send_s2s`*, `cap_capacity`*, `next_types`*, `state`* |
| PATCH | `/conversion-types/{id}` | Update conversion types |  | `name`, `key`, `match_values`, `in_conversions`, `in_revenue`, `revenue_bucket`, `send_s2s`, `cap_capacity`, `next_types`, `state` |
| DELETE | `/conversion-types/{id}` | Delete (conversion types) |  |  |
| GET | `/conversion-types/options` | Name/ID pairs for pickers |  |  |
| GET | `/custom-metrics` | List or read custom metrics |  |  |
| POST | `/custom-metrics` | Create or run: custom metrics |  | `name`*, `formula`*, `format`*, `decimals`* |
| PATCH | `/custom-metrics/{id}` | Update custom metrics |  | `name`*, `formula`*, `format`*, `decimals`* |
| DELETE | `/custom-metrics/{id}` | Delete (custom metrics) |  |  |
| POST | `/custom-metrics/validate` | Create or run: validate |  | `formula`* |
| GET | `/settings/bot-lists` | List or read bot lists |  |  |
| POST | `/settings/bot-lists/ips` | Create or run: ips |  | `action`*, `text` |
| POST | `/settings/bot-lists/signatures` | Create or run: signatures |  | `action`*, `text` |
| GET | `/settings/branding` | List or read branding |  |  |
| PATCH | `/settings/branding` | Update branding |  | `app_name`, `primary_color`, `logo`, `favicon` |
| GET | `/settings/general` | List or read general |  |  |
| PATCH | `/settings/general` | Update general |  | `main.lander_path`, `main.currency`, `main.s2s_timeout_s`, `main.campaign_autosave`, `main.admin_by_ip`, `main.tracking_cookies`, `main.ignore_prefetch`, `main.param_aliases`, `bots.extra_ua_list`, `bots.ip_list`, `bots.empty_ua_is_bot`, `bots.spam_referrers`, `bots.skip_cost`, `system.audit_retention_days`, `system.lp_token_ttl_min`, `system.archive_retention_days`, `system.report_display`, `system.report_conversion_date`, `system.stats_enabled`, `system.stats_retention_days`, `privacy.gdpr_mode` |
| GET | `/settings/postback` | List or read postback |  |  |
| PATCH | `/settings/postback` | Update postback |  | `aliases`* |
| POST | `/settings/postback/rotate-key` | Create or run: rotate key |  |  |
| GET | `/settings/ui` | List or read ui |  |  |

## Setup

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/setup` | Create the first administrator |  | `setup_token`*, `login`*, `password`* |
| GET | `/setup/status` | List or read status |  |  |

## System

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/healthz` | Liveness probe |  |  |
| GET | `/readyz` | Readiness probe: PostgreSQL and Redis reachable |  |  |

## Templates

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/templates/affiliate-networks` | List or read affiliate networks |  |  |
| GET | `/templates/traffic-sources` | List or read traffic sources |  |  |

## Traffic sources

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| POST | `/traffic-sources` | Create or run: traffic sources |  | `name`*, `template`, `traffic_loss`, `s2s_postback_url`, `s2s_method`, `s2s_statuses`, `s2s_status_map`, `parameters`, `notes`, `state` |
| GET | `/traffic-sources/{id}` | Read one (traffic sources) |  |  |
| PATCH | `/traffic-sources/{id}` | Update traffic sources |  | `name`, `template`, `traffic_loss`, `s2s_postback_url`, `s2s_method`, `s2s_statuses`, `s2s_status_map`, `parameters`, `notes`, `state` |
| DELETE | `/traffic-sources/{id}` | Delete (traffic sources) |  |  |
| POST | `/traffic-sources/{id}/clone` | Duplicate |  |  |
| POST | `/traffic-sources/bulk` | Bulk action on the given IDs |  | `ids`*, `action`*, `group_id` |
| POST | `/traffic-sources/grid` | Grid rows with statistics for a period |  | `range`, `columns`, `filters`, `sort`, `page`, `per_page` |
| GET | `/traffic-sources/options` | Name/ID pairs for pickers | `search`, `ids` |  |

## Users

| Method | Path | What it does | Query | Body |
|---|---|---|---|---|
| GET | `/users` | List or read users |  |  |
| POST | `/users` | Create or run: users |  | `login`*, `password`*, `role`, `language`, `timezone` |
| GET | `/users/{id}` | Read one (users) |  |  |
| PATCH | `/users/{id}` | Update users |  | `login`, `password`, `role`, `language`, `timezone`, `state` |
| DELETE | `/users/{id}` | Delete (users) |  |  |
| PUT | `/users/{id}/hidden-metrics` | Replace hidden metrics |  |  |
| PUT | `/users/{id}/permissions` | Replace permissions |  |  |
| POST | `/users/{id}/reset-2fa` | Create or run: reset 2fa |  |  |
