# 03. Admin REST API

Base path: `/admin/api/v1`. JSON in and out. The React app uses exactly this API, so everything the UI does can be scripted.

## 1. Auth

| Method | How | Used by |
|---|---|---|
| Session cookie | `POST /auth/login` sets `aft_sid` (HttpOnly, Secure, SameSite=Strict). CSRF: double-submit token header `X-CSRF-Token` on mutations | Web UI |
| API key | `Api-Key: aft_<prefix>_<secret>` header | Scripts, integrations |
| Campaign token | `?token=<campaign.api_token>` | Click API only (router) |

Rate limits: login 10/min/IP with exponential lockout; API 600 req/min/key.

## 2. Conventions

- **Errors**: `{"error": {"code": "validation_failed", "message": "...", "fields": {"name": "Required"}}}` with 400/401/403/404/409/422/429/500.
- **Money** as strings (`"12.500000"`).
- **Timestamps** ISO-8601 UTC. Reports accept `tz`.
- **Soft delete**: `DELETE` moves to Archive. `POST /archive/:section/:id/restore` restores.
- **Bulk**: `POST /:entity/bulk` with `{"ids":[...],"action":"disable|enable|delete|archive|move_group","group_id":3}`.
- **Pagination** for plain lists: `?page=1&per_page=50`, response `{items, total}`.
- **Grid endpoint** (any list page with stats): `POST /:entity/grid`:

```json
{
  "range": {"from": "2026-12-01T00:00:00", "to": "2026-12-16T23:59:59", "tz": "Asia/Kolkata"},
  "columns": ["id","name","group","clicks","conversions","cr_sales","revenue_confirmed","cost","profit_confirmed","roi_confirmed","cpa"],
  "filters": {"state": "active", "group_id": 4, "source_id": 2, "search": "fb"},
  "sort": [{"column": "clicks", "dir": "desc"}],
  "page": 1, "per_page": 250
}
```
Response: `{"rows":[{...}], "totals": {...}, "total": 1532}`. Column keys come from the metric registry (06 §1) plus the entity's attribute columns. Hidden-metric permissions are enforced server-side.

## 3. Endpoints

### Auth and profile
```
POST   /auth/login                 {login, password, totp?}
POST   /auth/logout
GET    /auth/me                    user + permissions + hidden metrics
PATCH  /auth/me                    language, timezone, password (requires current)
GET    /setup/status               {needs_setup: bool}        (unauthenticated)
POST   /setup                      {setup_token, login, password}  first admin only
```

### Top bar
```
GET    /search?q=                  global search: campaigns, flows, offers, landings, sources, networks, domains by id/name/alias,
                                   and an exact subid jumps to the Clicks log (max 8 per type)
GET    /notifications?unread=1     bell list
POST   /notifications/:id/read  |  POST /notifications/read-all
GET    /help/links                 docs URL per page (Help menu and "How to work with X?" links)
```

### Campaigns
```
POST   /campaigns/grid
GET    /campaigns/:id              campaign + flows (+ landings/offers) + postbacks
POST   /campaigns                  create (alias auto if empty)
PATCH  /campaigns/:id
DELETE /campaigns/:id
POST   /campaigns/:id/clone
POST   /campaigns/:id/reset-stats  {from?, to?}
GET    /campaigns/:id/links        {campaign_url, tracking code snippets per method}
POST   /campaigns/:id/regenerate-token
GET    /campaigns/:id/history      audit entries for this campaign + its flows
GET    /campaigns/:id/traffic-log  ?limit=100  routing explanations
GET    /campaigns/:id/flows/export
POST   /campaigns/:id/flows/import {flows:[...]}
POST   /campaigns/bulk
GET    /campaigns/check-alias?alias=abc
```

### Flows
```
GET    /campaigns/:id/flows?range=...      flows + per-flow clicks/UC/bots
POST   /campaigns/:id/flows
PATCH  /flows/:id
DELETE /flows/:id
PUT    /campaigns/:id/flows/order   {ids:[...]}          drag reorder
POST   /campaigns/:id/flows/equalize                     equal weights for regular flows
POST   /flows/bulk                  {ids, action: clone|delete|enable|disable|replace_url, find, replace}
POST   /flows/:id/favourite         save as favourite
GET    /favourite-flows
POST   /campaigns/:id/flows/from-favourite/:favId
DELETE /favourite-flows/:id
```

### Landings, offers, sources, networks
Same shape for each (`landings`, `offers`, `traffic-sources`, `affiliate-networks`):
```
POST   /:entity/grid
GET    /:entity/:id
POST   /:entity
PATCH  /:entity/:id
DELETE /:entity/:id
POST   /:entity/:id/clone
POST   /:entity/bulk
GET    /:entity/options?search=      id+name list for comboboxes (permission filtered)
```
Extras:
```
POST   /landings/:id/upload           multipart zip -> extracted to DATA_DIR/landers/<folder>
GET    /landings/:id/files            file tree of a local landing
GET    /landings/:id/preview-url
GET    /landings/:id/snippets         offer-link snippets (HTML/JS/server)
POST   /offers/:id/upload             local offers
GET    /templates/traffic-sources     bundled templates
GET    /templates/affiliate-networks
GET    /affiliate-networks/:id/postback-url
```

### Groups
```
GET    /groups?kind=campaign
POST   /groups                     {kind, name}
PATCH  /groups/:id
DELETE /groups/:id                 entities keep working, group_id set null
```

### Domains
```
POST   /domains/grid
POST   /domains                    {names:"a.com,b.com", group_id, allow_indexing, admin_access, https_only, index_campaign_id, intercept_404}
PATCH  /domains/:id
DELETE /domains/:id
POST   /domains/:id/check          force DNS + cert check now
GET    /domains/server-ip
```

### Reports
```
POST   /reports/build              report definition -> rows (06 §4)
POST   /reports/tree-children      drill-down a tree node
GET    /reports/dimensions         list of groupable dimensions
GET    /reports/metrics            metric catalogue (incl. custom, minus hidden)
GET    /saved-reports  | POST /saved-reports | PATCH /saved-reports/:id | DELETE /saved-reports/:id
POST   /logs/clicks                {range, campaign_id?, search_subid?, filters, columns, page}
POST   /logs/conversions           same
POST   /trends                     {period: hours|days|weekdays|months, range, filters, metrics}
POST   /dashboard                  {range, campaign_ids?} -> tiles, hourly series, widgets
POST   /exports                    {name, format, kind: report|clicks|conversions|grid, definition}
GET    /exports                    list
GET    /exports/:id/download
DELETE /exports/:id
```

### Black and White lists
```
GET/POST /bw-lists, PATCH/DELETE /bw-lists/:id
POST   /bw-lists/:id/items         {text:"1.2.3.4\n10.0.0.0/8"}   merge
DELETE /bw-lists/:id/items         {text} | {all:true}
```

### Users
```
GET    /users
POST   /users
GET    /users/:id                  incl. permissions, hidden metrics
PATCH  /users/:id
DELETE /users/:id                  not self, not last admin
PUT    /users/:id/permissions      [{section, level, group_ids, resource_ids}]
PUT    /users/:id/hidden-metrics   ["revenue_confirmed", ...]
GET    /users/:id/api-keys
POST   /users/:id/api-keys         {name} -> returns full key ONCE
DELETE /api-keys/:id
```

### Settings
```
GET    /settings                    all keys user may see
PATCH  /settings                    {"main.currency":"EUR", ...}
GET    /settings/postback           generic postback URL, key, aliases
PATCH  /settings/postback           aliases
POST   /settings/postback/rotate-key
GET    /settings/branding          (public subset also served unauthenticated for the login page)
PATCH  /settings/branding          {app_name, logo (multipart via /settings/branding/logo), primary_color, favicon}
GET    /bots/ip-ranges?source=user  | POST /bots/ip-ranges {text} | DELETE /bots/ip-ranges {text|all}
GET    /bots/signatures             | POST | DELETE
GET/POST/PATCH/DELETE /custom-metrics
POST   /custom-metrics/validate     {formula} -> ok | error position
GET/POST/PATCH/DELETE /conversion-types   (built-ins: only match_values and flags editable)
GET    /geo-dbs
PATCH  /geo-dbs/:code               {license_key}
POST   /geo-dbs/:code/upload        multipart file
POST   /geo-dbs/:code/update        trigger download
PUT    /geo-dbs/field-sources       {"country":"dbip_city_lite","isp":"ip2l_lite_db11","proxy":"ip2proxy_lite_px2"}
GET    /geo-lookup?ip=1.2.3.4       debug: what each DB returns
GET/POST/PATCH/DELETE /geo-profiles
```

### Integrations
```
GET    /integrations                          cards with account counts
GET    /integrations/:provider/accounts
POST   /integrations/:provider/accounts
PATCH  /integration-accounts/:id
DELETE /integration-accounts/:id
POST   /integration-accounts/:id/sync         run now
POST   /integration-accounts/:id/duplicate
GET    /integration-accounts/:id/mapping      (CAPI) conversion type -> event name
PUT    /integration-accounts/:id/mapping
```

### Maintenance
```
GET    /maintenance/status
GET    /maintenance/logs/:kind     kind=system|traffic|postbacks|s2s|ssl|audit, filters, page
GET    /maintenance/archive?section=campaigns
POST   /maintenance/archive/:section/:id/restore
DELETE /maintenance/archive/:section/:id
POST   /maintenance/archive/restore-all | /maintenance/archive/purge
POST   /maintenance/simulate       {campaign_id, count, lists:{ips:[], user_agents:[], referrers:[], keywords:[], languages:[], sources:[], sub_ids:{1:[...]}, params:{}}}
POST   /maintenance/import-conversions   {csv} or multipart
POST   /maintenance/delete-stats   {campaign_ids, from, to}
GET    /maintenance/version        {current, latest, changelog_url}
```

## 4. Router (public) endpoints

Served by the router, not under `/admin`:

| Path | Purpose |
|---|---|
| `GET /:alias` | Campaign click (04) |
| `GET /` | Domain's index campaign, else 404 / blank |
| `GET /?_lp=1&_token=...` | Landing → offer click (JS/universal link) |
| `GET /lp/:token` | Same, path style used by `{offer}` macro |
| `GET /lander/:folder/*` | Local landing files (macros rendered in `.html`) |
| `GET /offer/:folder/*` | Local offer files |
| `GET|POST /:postbackKey/postback` | Conversion postback (05) |
| `GET /click_api/v3?token=&ip=&user_agent=&...` | Click API: run the engine server-side and return JSON (for server-side integrations) |
| `GET /js/aft.js` | Tracking script for "JS script" tracking method |
| `GET /robots.txt` | Per-domain robots |
| `GET /.well-known/aft-check/:nonce` | Domain ownership check used by DNS/SSL job |
| `GET /_caddy/ask?domain=` | Internal only (Caddy on-demand TLS gate) |

### Click API v3 response
```json
{
  "subid": "0Q3G7Y2M4N8P5R6T",
  "campaign_id": 12, "flow_id": 33, "landing_id": null, "offer_id": 7,
  "action": {"type": "redirect", "redirect_type": "http302", "url": "https://..."},
  "is_bot": false, "is_unique_campaign": true,
  "info": {"country":"DE","device_type":"mobile","os":"Android","browser":"Chrome"}
}
```

## 5. OpenAPI

The api generates OpenAPI 3.1 from zod schemas (`@fastify/swagger` + `zod-to-openapi`) at `/admin/api/v1/openapi.json`; the UI's "API" help link opens a Scalar/Swagger UI page.
