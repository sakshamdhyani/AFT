# AFT: UI and feature spec (from 74 reference screenshots)

Source: `/mnt/project-files/Screenshot (2..75).png`, a live Keitaro "Expert" admin panel.
Stack: React (frontend), Node (API + click router), PostgreSQL.
Branding: everything is renamed **AFT**. Logo top-left reads "AFT", same layout, colours and density as the reference.

Screenshot index is given as `[ss N]` so each section can be checked against the image.

---

## 1. Global layout and look

**Theme.** Dark UI. Page background ~#1e1e1e, panels ~#262626, borders ~#333. Primary accent green (~#4cc15a) for primary buttons ("Create", "Save", "Add"). Links blue (~#3b9cff). Positive numbers green, negative red. Compact 13–14px table text.

**Top bar** [ss 2]: hamburger (collapse sidebar), logo "AFT" (+ small edition badge), centered global Search box, right side: Help (?), Notifications (bell), Profile (avatar menu).

**Left sidebar** (icon + label; items with `>` expand a submenu) [ss 2, 60, 68, 75]:

| Item | Route | Submenu |
|---|---|---|
| Dashboard | `/dashboard` | |
| Campaigns | `/campaigns` | |
| Landing Pages | `/landings` | |
| Affiliate Networks | `/affiliate_networks` | |
| Offers | `/offers` | |
| Traffic Sources | `/traffic_sources` | |
| Reports > | `/reports/...` | Create report, Clicks log, Conversions log, Exported reports, Black and White Lists, then a list of the user's saved reports |
| Trends | `/trends` | |
| Domains | `/domains` | |
| Users | `/users` | |
| Settings > | `/settings/...` | Main, Bot lists, System, Privacy, Branding, MCP, Postback URL, Custom metrics, Conversion types, Geo DBs |
| Maintenance > | `/maintenance/...` | Geo profiles, Status, Logs, Archive, Import conversions, Simulate traffic, Delete statistics, Update AFT |
| Integrations | `/integrations` | |

URL state: list pages keep sort, filters, visible columns, column widths and paging in the URL query (Keitaro encodes it in `?s=...`). AFT should do the same so a view can be shared or bookmarked.

---

## 2. Shared components (build once, reuse everywhere)

### 2.1 Entity list page ("DataGrid page") [ss 4, 12, 19, 42, 49]
Toolbar, left to right:
- **Create** (green), **Groups** (only for Campaigns, Landings, Offers, Domains), **Search...** input
- "How to work with X?" help link (opens docs)
- Filter dropdowns (vary per entity: All sources / All groups / All affiliate networks / All states)
- **Date range**: either preset dropdown (Today, Yesterday, Last 7 days, Last 30 days, This month, Custom...) or explicit from/to date + time pickers with a clear (x) button (Campaigns uses explicit pickers)
- Refresh button, **gear** button (opens Columns selector)

Grid:
- Checkbox column (bulk actions), ID, Name (blue link to edit), small icon column(s) (notes/preview, row actions)
- Metric columns, each header has a drag handle (reorder) and is resizable and sortable
- **Profitability stripe**: 3px left border per row, green if profit > 0, red if < 0, none if 0
- Status dot before name (green active, grey/red disabled) on campaigns
- Sticky **totals row** at the bottom
- Horizontal scroll for wide grids
- Footer: prev/next arrows, page size select (25/50/100/250/500/1000), "1 - 50 of 1,532", **Export** dropdown (CSV/XLSX) at bottom right

### 2.2 Columns selector modal [ss 5–10, 13–17, 20–24, 43, 52–55]
Search box, "Select All", vertically scrollable list of draggable checkbox rows, "Restore to default", Cancel, Apply. The list is a **single global metric catalogue** (section 3) plus entity-specific attribute columns (Group, Notes, Menu, Country, Affiliate Network, Source, Flows, Offers count, Conversion cap, Group ID). Custom metrics and custom conversion types appear with a grey "Custom" suffix.

### 2.3 Groups modal [ss 11, 18, 44]
Table: ID, Name (link, rename inline), Count (link, filters list by group), delete (red trash). Separate group namespaces per entity type (campaign / landing / offer / domain).

### 2.4 "Type to search or create" combobox [ss 31]
Searchable dropdown used for Group, Source, Affiliate network. Typing a new name offers "Create '...'" inline.

### 2.5 Create/Edit modal [ss 25–31, 45–48, 50–51, 58]
Title, "Documentation" link and close (x) in header; scrollable body; footer with optional **"Add more"** checkbox (keep modal open after save), Cancel, Create (green). Some modals have tabs (Offer: Main / Settings / Values / Notes).

### 2.6 Parameters table [ss 37, 50–51]
Rows of `Name | Parameter | = | Placeholder or value`. Fixed rows (name greyed, not editable): Keyword→`keyword`, Cost→`cost`, Currency→`currency`, External ID→`external_id`, Creative ID→`creative_id`, Ad Campaign ID→`ad_campaign_id`, Site→`source`. Then **Sub Id 1..30** → `sub_id_1..sub_id_30`, with editable display name. Used by Traffic Sources and per-campaign override.

### 2.7 Stats chart [ss 3, 56]
Area/line chart, dual Y axis (left "Volume or %", right "USD"), X axis is hours/days/weekdays/months. Clickable legend toggles each metric series. Use Recharts or ECharts.

### 2.8 Toasts [ss 63]
Top-right toast with red (!) icon for errors ("The feature is not available"), green for success.

---

## 3. Metric catalogue (shared by every grid, report, dashboard)

Base counters: Clicks, Visitors, Unique clicks (campaign / flow / global), Unique clicks % (campaign / flow / global), Bots, Bot %, Proxies, Empty referrers, LP views, LP clicks, Conversions, Leads, Sales, Rejected, Trash, Registrations, Deposits, Cost.

Revenue: Revenue (all), Revenue (confirmed), Revenue (hold), Revenue (rejected), Revenue (trash), Revenue (registration), Revenue (deposit).

Derived:
- Profit/Loss (all), Profit/Loss (confirmed) = revenue − cost
- ROI (all), ROI (confirmed) = profit / cost × 100
- CR (all, sales, deposits, hold, registrations) = conversions / clicks
- uCR = registrations / unique clicks
- Approve % = sales / (sales + leads + rejected)
- EPC / uEPC (all, hold, registration, confirmed) = revenue / clicks (unique)
- CPC, uCPC, eCPC (per 1000 clicks), CPA, CPS, CPL, CPR, CPD
- eCPM (all, confirmed) = profit per 1k clicks
- EC (all, confirmed) = revenue per conversion
- LP CTR = LP clicks / LP views
- Time since LP click
- Conversion cap

Custom:
- **Custom conversion types**: each adds two columns, "<Name>" (count) and "<Name> (revenue)" [ss 8–10]
- **Custom metrics**: formula over other metrics, e.g. `Clicks / Conv.`, `(Upsell / Conv.) * 100`, `Cost / Deposits` [ss 65]

Implementation: one server-side metric registry (`key`, `label`, `sql_expr` or `formula`, `format` number/percent/money, `decimals`), reused by all grid endpoints.

---

## 4. Screens

### 4.1 Dashboard [ss 2, 3]
- Toolbar: Campaigns multi-select filter, date from/to, clear, refresh, gear (choose tiles/widgets)
- **KPI tiles** (each a coloured card): Clicks (blue), UC (campaign) (purple), Conv. (crimson), Cost (olive), Revenue (confirmed) (orange), Profit/Loss (confirmed) (teal), ROI (confirmed) (cyan)
- Hourly chart (2.7) for the same metrics
- Widget grid (2 columns) of mini-tables with totals: Campaign | Clicks | UC | Conv., Landing page | Clicks | UC | Conv., more below (offers, sources, countries)

### 4.2 Campaigns list [ss 4–11]
- Filters: All sources, All groups, All states; date+time from/to
- Row icons after Name: copy campaign link, open report, clicks log, "..." menu (Edit, Clone, Disable, Archive, Delete, Reset stats)
- Default columns: Profitability, Menu, Clicks, Conversions, CR (sales), Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), CPA
- Page size 250 default

### 4.3 Campaign editor (full page) [ss 32–41]
Route `/campaigns/new` and `/campaigns/:id/:tab`. Two-pane layout; the left pane collapses with a `◂` toggle.

**Header:** campaign name input (status dot inside), "Saved an hour ago" text, Save button (disabled until dirty; becomes "Create" on new), copy-link icon, **Log** (change history), "..." menu.

**Left pane tabs:**
- **General**:
  - Domain (select from Domains, default = server IP)
  - Alias (auto 6-char random, editable; campaign URL is `https://domain/alias`)
  - Group (combobox)
  - Source (traffic source combobox)
  - Flow rotation: Position-based | Weight-based
  - Bind to: Disable / flows / landings / offers (sticky repeat visits)
  - Cost model (CPC, CPuC, CPM, CPA, CPS, RevShare, Do not track)
  - Cost value + currency + ☑ From 'cost' parameter
  - Traffic loss % (hint: CPC = OriginalCPC / (1 − traffic_loss/100))
  - Uniqueness: IP with user-agent | IP only | Parameter, ☑ Use cookies
  - Uniqueness TTL (hours, default 24)
  - API token (read-only, "Use that token for Click API")
  - Status: Active | Disabled
- **Tracking**:
  - Campaign URL with macros + copy
  - Choose tracking method (Redirect link, JS-generated link, ...)
  - "Code for landing pages" textarea + Copy to clipboard
  - URL query + copy
  - Code settings: ☑ Send se_referrer, ☑ Use `<title>` as keyword, ☑ Send query params
  - About text
- **Integrations**: one section per integration (Facebook costs, Facebook conversions, Google Ads, TikTok). Each has an "Add account" split button and a table Name | Status | Next update | unlink.
- **Parameters**: parameters table (2.6), prefilled from the source, overridable.
- **S2S postbacks**: "+ Add a postback" (URL, method, statuses); empty state "There is no S2S postback yet".
- **Notes**: free textarea.

**Right pane: Flows**
- Toolbar: **Create Flow** (split: Forced / Regular / Default), **Equalize** (equal weights), collapse-all, date preset, refresh
- Flow list header: checkbox | ID | name | Weight | Clicks | UC | Bots | delete
- Each flow card: drag handle, checkbox, ID + type icon (⚡ forced/intercepting, ● regular green/red = active/disabled, ▣ default), name link, ☆ favourite, weight input (weight mode), stat links
- Body summary: **Filters** (`Browser is not "Facebook"…`, `or Country is not "India"`, `or Web-proxy is detected`, `or ISP is…`, `or Device type is…`, `or User agent is…`, `or Is bot`; red = negated, green = positive), **Landing pages** `[id] name share%`, **Offers** `[id] name share%`
- Order: forced flows first, then regular, then default flow last. Forced flows handle traffic that must be dealt with first (e.g. a "Block bots & banned IPs" flow returning 404, see build/04-click-engine.md §5.4); regular flows route real visitors by geo, device, language and so on. AFT has no cloaking (no reviewer/moderator detection or separate pages for them).

The flow editor modal is not in the screenshots. Its design comes from the docs, see 8.2.

### 4.4 Landing Pages list [ss 12–18]
- Filters: All groups, All states, date preset
- Default columns: Profitability, Group, Menu, Clicks, LP clicks, LP CTR (green), Conversions, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed)
- Preview icon after name

### 4.5 Create/Edit Landing Page modal [ss 26–31]
- Name, Group (combobox)
- Type radio: **Local | Redirect | Preload | Action**
  - Local: ZIP upload (max size shown), Folder `/lander/` + slug ("create automatically")
  - Redirect: Redirect type (HTTP-redirect, Meta refresh, JS, iframe, ...), URL (+ macro picker icon)
  - Preload: URL
  - Action: Action select (404 NotFound, Show text, Do nothing, ...)
- **Offer link** box (purple left border) with HTML / JS / PHP tabs showing the snippet to put in the lander (`<a href="{offer}">REPLACE</a>` or a JS `document.write` link to `//host/?_lp=1&...`) + copy

### 4.6 Affiliate Networks list [ss 19–24]
- Filters: All states, date preset (no groups)
- Default columns: Profitability, Notes, Clicks, Leads, Sales, Rejected, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), Offers (count)

### 4.7 Create Affiliate Network modal [ss 25]
- Template (preset networks, fills fields)
- Name
- Offer parameters (e.g. `your_sub={subid}`, appended to every offer URL)
- Postback URL (read-only, `http://host/<postback_key>/postback?...`, with hint listing subid, status, payout, tid, currency, cost, sub_id_1..30, lead_status, sale_status, rejected_status)
- Notes

### 4.8 Offers list [ss 42–44]
- Filters: All groups, All affiliate networks, All states, date preset
- Default columns: Profitability, Group, Menu, Country, Affiliate Network, Clicks, Leads, Sales, Rejected, CR, EPC (confirmed), CPC, Revenue (confirmed), Cost, Profit/Loss (confirmed), ROI (confirmed), Conversion cap

### 4.9 Create/Edit Offer modal [ss 45–48]
- **Main**: Offer name, Group, Affiliate network (comboboxes), type Local | Redirect | Preload | Action (same sub-fields as landing), Offer URL
- **Settings**: Countries (multi-select, shown as labels next to the name), Payout type CPA (per action) | CPC (per click), Payout + currency + ☑ From param 'payout', Conversion cap On | Off (daily cap, fallback offer)
- **Values**: "+ Add value" key/value rows
- **Notes**: textarea
- Footer: ☐ Add more, Cancel, Create

### 4.10 Traffic Sources list [ss 49, 52–55]
- Filters: All states, date preset
- Default columns: Profitability, Notes, Clicks, Cost, Leads, Sales, Rejected, Revenue (confirmed), ROI (confirmed) (red when negative), EPC (confirmed), CPC, Profit/Loss (confirmed), CR

### 4.11 Create Source modal [ss 50–51]
- From template (Facebook, Google, TikTok, Taboola, MGID, Exoclick, TrafficStars, ...)
- Name
- Traffic loss %
- S2S postback URL (macros like `{external_id}`, `{sub_id_1}`, `{status}`, `{payout}`)
- Parameters table (2.6)

### 4.12 Trends [ss 56]
- Segmented control: Months | Weekdays | Days | Hours
- Filters button (campaign, source, offer, country...), date preset, refresh, gear
- Chart (2.7) with series: Clicks, UC (global), Conv., Revenue, Cost, Profit/Loss (all), CR, EPC (all), ROI (all), CPA
- Grid: period, Clicks, UC (global), Conv., Revenue, Cost, Profit/Loss, CR, EPC (all), ROI (all), CPA, with totals and Export

### 4.13 Reports [ss 74, 75]
- **Clicks log**: Campaign select, Search subid, Filters, date preset. Columns: Event id, Subid, Sub ID n, Date and time, IP, State/region, City, Country flag, Camp. ID, Flow ID, Landing page, Offer, Source, UA, Device, OS, Browser, ISP, Is bot, ... (column selector)
- **Conversions log**: same toolbar. Columns: Event id, Subid, Campaign, Landing page, Offer, Source, Date and time, Revenue (green), Conversion status (Lead / Sale / Rejected coloured), ...
- **Create report** (not shown): pivot report builder. Group by up to 3 dimensions (campaign, flow, landing, offer, source, network, country, region, city, device, OS, browser, ISP, sub_id_1..30, date/hour...), metrics from the catalogue, filters, tree or table display (System setting). Saved reports appear under Reports in the sidebar.
- **Exported reports**: list of async exports with download links.
- **Black and White Lists**: IP / sub_id lists usable in flow filters.

### 4.14 Domains [ss 57, 58]
- Toolbar: Add, Groups, Search domain, help link, **server IP badge**, filters All groups, All statuses, All DNS providers, refresh
- Columns: ID, Domain (link), Default campaign, Index page, Campaigns (count link), link/notes icons, Group, error/SSL columns, Status (OK green / error red), Next check at
- **Add Domain modal**:
  - Domain (comma-separated for bulk)
  - Group
  - Crawlers: Allow indexing | Disallow
  - Admin dashboard: Allow access | Deny access
  - HTTPS-only: On | Off
  - Index page (campaign to serve on `/`)
  - Add more
- Backend: DNS A-record check against server IP, Let's Encrypt SSL issue, periodic re-check (`next_check_at`)

### 4.15 Users [ss 59]
- Title, Create (with warning icon if user limit reached)
- Table: Username (link), Role (Administrator / Member), Language, Time zone, API keys "Manage" (+count badge), delete (not for admin)
- User edit (not shown): password, role, access per campaign group/source, API keys CRUD

### 4.16 Settings
- **Main** [ss 60]: URL path for landings (`/lander`), Currency, S2S postback timeout (sec), ☐ Enable campaign autosave, ☑ Admin dashboard accessible by IP, ☑ Enable tracking cookies, ☑ Allow PHP in local landing pages (AFT: allow server-side templating instead), ☑ Ignore prefetch requests, collapsible "Global aliases for parameters"
- **Bot lists** [ss 61]: ☑ Enable additional User-Agent bot list, ☑ Enable Bot IP list, ☐ Consider empty user-agent as a bot, ☐ Enable Spambot list, ☐ Skip bot traffic in cost updates; "Connect additional Bot IP list" textarea + Add / Remove / Clear all (IP or CIDR, merged into ranges); "Connect additional Bot signatures" (UA substrings)
- **System** [ss 62]: Audit log retention (days), Expiration time for LP tokens (min), Archive retention (days), Report display Tree | Table, Report conversion date Click | Conversion, ☑ Enable statistics + Statistics data retention (days)
- **Privacy, Branding**: not shown. Branding is locked/premium in the reference.
- **MCP** [ss 63]: ☑ Enable MCP, Domain, Access mode Read only | Edit (orange warning), Connect agent tabs (Claude Code / Codex / Cursor) with a copyable command, info box about API keys. Optional for AFT v1.
- **Postback URL** [ss 64]: modal with generic URL `http://host/<key>/postback?subid=REPLACE&status=REPLACE&payout=REPLACE` + copy, Postback key chip, alias tag-inputs per param: subid [sub_id], status [type], payout [revenue], tid [transaction_id], date [conversion_time]; warning recommending per-network postbacks
- **Custom metrics** [ss 65]: Add new; table ID, Name, Formula, Format (Number / Percentage), Decimals, Highlighting, delete
- **Conversion types** [ss 66]: Add new; table Name, Parameter values (chips matched against incoming `status`, e.g. sale: `sale approved 1 done confirm`), Include in conversions (Included / Excluded), Include in revenue, Send postback to traffic source (Sent / Do not send), Offer capacity (increase / decrease / None), Next statuses (allowed transitions). Built-ins: Sale, Lead, Rejected, Registration, Deposit, Trash, Upsell.
- **Geo DBs** [ss 67]: tabs Databases | Settings. Table: Name (+ "Recommended" badge) + file path, Status (OK / No key), Type chips (Country, Region, City, ISP, Bot detection, Mobile operators, Connection types, Proxy), Updated (relative), edit (enter licence key / upload). AFT v1: MaxMind GeoLite2 City + ASN, IP2Location LITE, own bot DB; Settings tab picks which DB answers each field.

### 4.17 Maintenance [ss 68]
- **Geo profiles**: Create; table Name | Countries | delete. Ship presets (USA and Canada, West Europe, Europe, exUSSR, English-/German-/French-/Portuguese-/Spanish-/Italian-Speaking, North America...). Used in flow country filters.
- Status (server health, queue, DB size), Logs (audit + system), Archive (restore deleted entities), Import conversions (CSV), Simulate traffic (test a campaign URL with fake IP/UA/country and show which flow wins; a routing debugger), Delete statistics, Update AFT. Not shown, so they need a design pass.

### 4.18 Integrations [ss 69–73]
- Card grid: Google Ads, TikTok, Facebook Costs (n accounts), Facebook Conversions (n accounts), Cloudflare, Namecheap; "Suggest integration" link
- **Facebook costs** page: back, title, Add account, Search account; table Name | Status (✓ Success / ⚠ Error) | Next update + refresh | enable toggle | duplicate | delete
- **Connect Facebook account** modal: Name, Choose campaigns, Ad account ID, Access Token, API version, Update costs every (20 min), ☐ Use proxy
- **Facebook conversions** page: same table + mapping icon; **Connect Facebook Pixel** modal: Name, Choose campaigns, Pixel ID, Conversion token, ☐ Use proxy

---

## 5. How screens map to the core objects

```
Traffic Source ──(source_id)──> Campaign ──> Flows (ordered: forced → regular → default)
                                  │             ├─ filters (geo via Geo DBs/Geo profiles, bot lists, UA, ISP, device...)
                                  │             ├─ Landing Pages (weighted)
                                  │             └─ Offers (weighted) ──> Affiliate Network
                                  └─ Domain (+ alias) = public tracking URL
Affiliate Network ──postback──> /<key>/postback ──> Conversion (type via Conversion types) ──> S2S to Traffic Source / FB CAPI
```

---

## 6. PostgreSQL tables (first cut)

- `users`, `api_keys`, `user_access`
- `groups` (id, type enum campaign|landing|offer|domain, name)
- `traffic_sources` (name, template, traffic_loss, s2s_postback_url, parameters jsonb, notes, state)
- `affiliate_networks` (name, template, offer_params, postback_key, notes, state)
- `offers` (name, group_id, affiliate_network_id, type, url, folder, payout_type, payout, currency, payout_from_param, countries text[], conversion_cap jsonb, values jsonb, notes, state)
- `landings` (name, group_id, type, url, redirect_type, action, folder, state)
- `domains` (name, group_id, allow_indexing, admin_access, https_only, index_campaign_id, status, ssl_status, error, next_check_at)
- `campaigns` (name, alias, domain_id, group_id, source_id, rotation, bind_to, cost_model, cost_value, currency, cost_from_param, traffic_loss, uniqueness_method, use_cookies, uniqueness_ttl, api_token, tracking_method, parameters jsonb, notes, state)
- `flows` (campaign_id, type forced|regular|default, position, weight, name, schema, action, filters jsonb, state, favourite)
- `flow_landings`, `flow_offers` (share)
- `campaign_postbacks`
- `clicks` (partitioned by day; sub_id, campaign/flow/landing/offer/source ids, ip inet, geo fields, device fields, is_bot, is_unique_*, cost, params jsonb)
- `conversions` (click sub_id, tid, status, type_id, revenue, currency, created_at)
- Daily/hourly **rollup tables** for fast grids
- `conversion_types`, `custom_metrics`, `geo_dbs`, `geo_profiles`, `bot_ips`, `bot_signatures`, `bw_lists`, `settings` (key/value)
- `integrations_accounts` (provider, name, credentials enc, campaigns, schedule, status, next_update)
- `saved_reports`, `exports`, `audit_log`

---

## 7. Still missing after the docs

The docs don't describe these, so they still need a screenshot or a design call:

- Branding page (premium in Keitaro)
- Login and first-admin screens
- Exact "..." row menu items
- The Geo DBs Settings tab fields
- Bulk actions inside the report builder

Section 8 covers everything else.

---

## 8. Behaviour from the Keitaro docs

Sources (read 2026-12-16):

- The five pages you linked: [working area](https://docs.keitaro.io/en/get-started/working-area.html), [geo databases](https://docs.keitaro.io/en/settings/geo-databases.html), [auto-installation](https://docs.keitaro.io/en/get-started/auto-installation.html), [domain setup](https://docs.keitaro.io/en/domains/setup-domain.html), [docs home](https://docs.keitaro.io/en/)
- Subpages they link to, read to fill the gaps: [flows](https://docs.keitaro.io/en/campaigns-and-streams/streams.html), [filters](https://docs.keitaro.io/en/campaigns-and-streams/filtering.html), [actions](https://docs.keitaro.io/en/campaigns-and-streams/actions.html), [redirects](https://docs.keitaro.io/en/campaigns-and-streams/redirects.html), [creating campaign](https://docs.keitaro.io/en/campaigns-and-streams/creating-campaign.html), [S2S postback](https://docs.keitaro.io/en/campaigns-and-streams/s2s-postback.html), [postback](https://docs.keitaro.io/en/conversions-and-postback/postback.html), [placeholders](https://docs.keitaro.io/en/landing-pages-and-offers/placeholders.html), [multioffers](https://docs.keitaro.io/en/landing-pages-and-offers/multi-offer.html), [conversion cap](https://docs.keitaro.io/en/landing-pages-and-offers/conversion-cap.html), [custom report](https://docs.keitaro.io/en/reports/custom-report.html), [simulation](https://docs.keitaro.io/en/campaigns-and-streams/simulation.html), [user permissions](https://docs.keitaro.io/en/team-management/user-permissions.html), [status](https://docs.keitaro.io/en/maintenance/status.html), [logs](https://docs.keitaro.io/en/maintenance/logs.html), [archive](https://docs.keitaro.io/en/maintenance/archive.html), [privacy](https://docs.keitaro.io/en/settings/privacy-settings.html)

The "working area" page itself is only a one-paragraph overview per section. The real behaviour is in the subpages.

### 8.1 Click routing (the core engine)

**Campaign URL:** `https://<domain>/<alias>?<source params>`. A domain with an Index campaign also answers on `/`; with "Intercept 404" on, unknown paths go there too.

For each click, AFT:

1. Resolves domain + alias → campaign. If the campaign is disabled, it serves the domain's index campaign, or 404 if there is none.
2. Parses parameters using the source's parameter names and the global aliases.
3. Enriches the click: Geo DB (country, region, city, ISP, proxy), UA parsing (device type/model, OS, browser + versions, language), bot check (bot DB + bot IP list + UA signatures + empty-UA setting), and uniqueness.
4. Picks a flow:
   1. Forced flows, top to bottom; the first whose filters pass wins.
   2. Regular flows:
      - **Position-based:** top to bottom.
      - **Weight-based:** random by weight. If **Bind visitors** is on and the visitor is known, reuse their flow, and optionally their landing and offer. If the random flow's filters fail, try another.
   3. Default flow.
   4. If there is no default flow: the **Do Nothing** action.
5. Runs the flow schema (landing/offer split, redirect or action), writes the click (unless the flow has "Collect clicks" off) and sets a cookie if cookies are on.

**Landing → offer:** the landing's link is `{offer}` or `/?_lp=1` (JS adapter). The tracker then picks the offer:

- **After click** (default): the offer is picked when the visitor clicks through.
- **Before click**: the offer is picked when the landing loads, so the landing can show `{offer_name}` and `{offer_value:NAME}` (multioffer, up to 10 values per offer).

**LP tokens:** they expire after the System setting "Expiration time for LP tokens".

### 8.2 Flow editor modal

Tabs: **Main | Schema | Filters | Monitoring**.

**Main:**

- Name
- Type (Forced / Regular / Default)
- Position
- Weight (%)
- ☑ Collect clicks
- Status

**Schema:** three options.

1. **Landing pages & offers:** weighted lists of landings and offers (share %), with a "Without landing" option, and offer selection Before click / After click.
2. **Redirect:** URL + redirect type:
   - HTTP 302
   - Meta
   - JS
   - Blank referrer
   - CURL (proxy the page)
   - Double meta
   - FormSubmit (auto POST)
   - Iframe
   - REMOTE (fetch a URL whose body is the target, then 302)
3. **Action:**
   - Send to campaign
   - 404 Not Found
   - Show text
   - Show as HTML page
   - Do nothing

**Filters:** AND / OR mode toggle, then a list of filters. Each filter has an IS / IS NOT switch and value(s). Values support masks `* ? -`, `/regex/` and `@empty` where noted. The filters:

| Filter | Notes |
|---|---|
| Parameter | named param, strict |
| Referrer | masks |
| X-Requested-With | header |
| Site | referrer host or utm_source |
| Keyword | masks, regex, @empty |
| Search engine | from se_referrer |
| Ad Campaign ID, Creative ID | masks, regex |
| Empty referrer | |
| Proxy | headers + IP2Location PX2 |
| Country | list or space-separated codes; Geo profiles pick a preset |
| States/Regions | |
| City | |
| IP | IPv4/IPv6 lists, masks, ranges, CIDR, regex; also Black/White lists |
| IPv6 | |
| Mobile operator | |
| ISP | |
| Connection type | |
| Uniqueness | scope: flow / campaign / global |
| Bot | |
| Browser, Browser version | |
| Device model | loose match |
| Device type | desktop, mobile, tablet, console, player, TV, smart display, camera, car, unknown |
| OS, OS version | |
| UserAgent | strict |
| Language | Accept-Language |
| Sub ID 1–30 | |
| Date between | + time zone |
| Timetable | weekday + hours + time zone |
| Limit clicks | per hour / day / total; no IS / IS NOT |

**Monitoring:** watch an external signal and switch the flow (Expert feature). Optional for v1.

**Flow list bulk actions:**

- Delete (to Archive)
- Clone
- Replace (substring in flow redirect URLs)
- Equalize weights

Favourite flows (☆) are shared across campaigns; inserting one clones it. Import and export flows as JSON from the campaign "..." menu.

### 8.3 Campaign fields (additions to 4.3)

- **Cost model:**
  - CPC
  - CPuC
  - CPM (cost = value/1000 per click)
  - CPA
  - CPS (only "sale" conversions)
  - RevShare (% of payout)
  - Auto off, which means "take `cost` and `currency` from the URL"
- **Bind visitors** (weight-based only): Flows | Flows+LP | Flows+LP+Offers. Lasts for the Uniqueness TTL and refreshes on each click.
- **Uniqueness:**
  - Method: IP | IP+UA | Parameter (choose which)
  - Cookies on/off (forced off in GDPR mode)
  - TTL: 1–8760 h, whole hours, counted from the first click (not extended)
- **Tracking method:**
  - Redirect link
  - KClient PHP
  - KClient JS
  - Tracking script
  - WordPress plugin

  All except the redirect link need a parked domain with status OK.
- **S2S postback** form:
  - URL (with placeholders)
  - Method GET | POST
  - Status (which conversion statuses trigger it)

  Postbacks are queued, de-duplicated, and logged in Logs → S2S postbacks.
- **"..." menu:** Clone, Import/Export flows, Clean statistics, Archive.
- **Log button:** the campaign-local traffic log, which explains why each click went to which flow.

### 8.4 Postback endpoint `GET|POST /<postback_key>/postback`

**Parameters:**

| Param | Rule |
|---|---|
| `subid` | required, the click id |
| `status` | required; mapped through Conversion types "parameter values" and per-request training params `lead_status`, `sale_status`, `rejected_status`, `registration_status`, `deposit_status`, `trash_status`, `custom*_status` (comma lists) |
| `payout` | may be negative |
| `currency` | converted to the base currency using rates fetched twice a day |
| `tid` | a new tid creates a separate conversion; without it, the same subid overwrites the previous conversion |
| `cost` | overrides click cost (CPA / RevShare) |
| `sub_id_1..30` | update the click |
| `keyword`, `external_id`, `creative_id`, `ad_campaign_id`, `source` | overwrite click fields |
| `date` | |
| `return` | text echoed back in the response |

**Aliases** come from Settings → Postback URL (e.g. `clickid` → `subid`, `type` → `status`, `profit` → `payout`).

**Duplicates:** an identical repeat is accepted but does not re-fire S2S. A postback with an unknown or missing status is ignored and logged (Logs → Postbacks).

**Revenue buckets:** Lead → Revenue (hold), Sale → Revenue (confirmed), Rejected → Revenue (rejected). Conversion type flags decide what counts in Conversions and in Revenue, whether S2S fires, how offer capacity moves, and which status transitions are allowed.

Any domain with status OK can replace the IP in the postback URL. A postback pixel `<img>` on local pages can use `{subid}`.

### 8.5 Offers (additions to 4.9)

**Conversion cap:**

- Daily cap
- Time zone (the reset moment)
- Alternative offer (any offer; caps chain to that offer's own alternative)
- Counted from incoming postbacks

**Values tab:** up to 10 named values, used as `{offer_value:NAME}` on landings.

### 8.6 Macros / placeholders (usable in URLs, landing HTML and S2S postbacks)

| Group | Macros |
|---|---|
| Offer and landing | `{offer}`, `{offer_id}`, `{offer_name}`, `{offer_value:NAME}`, `{landing_id}`, `{destination}` |
| Campaign and flow | `{campaign_id}`, `{campaign_name}`, `{campaign_alias}`, `{parent_campaign_id}`, `{stream_id}` |
| Click IDs | `{subid}`, `{visitor_code}`, `{tid}`, `{external_id}`, `{creative_id}`, `{ad_campaign_id}`, `{source}`, `{traffic_source_name}`, `{ts_id}`, `{affiliate_network_name}` |
| Visitor | `{ip}`, `{country}`, `{country:lang}`, `{region:lang}`, `{city}`, `{isp}`, `{connection_type:lang}`, `{operator:lang}`, `{device_type:lang}`, `{device_model}`, `{os}`, `{os_version}`, `{browser}`, `{browser_version}`, `{language}`, `{user_agent}`, `{referrer}`, `{search_engine}`, `{keyword:charset}`, `{is_bot}`, `{is_using_proxy}` |
| Money and conversion | `{cost}`, `{revenue}`, `{profit}`, `{status}`, `{conversion_cost}`, `{conversion_revenue}`, `{conversion_profit}`, `{conversion_time:format}` |
| Sub IDs | `{sub_id_1}`…`{sub_id_30}` |
| Utility | `{current_domain}`, `{date:format}`, `{random:min,max}`, `{sample:a,b,c}`, `{from_file:name}` |

Any campaign parameter alias also works as a macro. The macro picker (✎ icon next to URL fields) lists these.

### 8.7 Domains (additions to 4.14)

- Lowercase only. Bulk add takes a comma list.
- The Add Domain form also has:
  - **Cloudflare proxy** toggle (with the Cloudflare integration)
  - **Intercept 404** (only when an Index page is set)
- Crawlers "Disallow" serves a fixed `robots.txt` with `Disallow: /`.
- Admin dashboard "Deny" blocks `/admin` on that domain. If every domain denies it, the server IP still works.
- **DNS:** one A record (+ AAAA if IPv6) pointing to the server IP. No other A/AAAA/CNAME records. Cloudflare works with Flexible or Full SSL. A subdomain is added as its own domain.
- **SSL:** Let's Encrypt is issued automatically once DNS resolves to the server. Watch the rate limit: after 5 failures in an hour, show "Request limits exceeded".
- **Statuses:**
  - Awaiting DNS
  - Requesting certificate
  - OK
  - Error (with message)
  - Suspended (registrar verification-hold)

  Errors are logged in Logs → SSL. A periodic re-check fills `next_check_at`.

### 8.8 Geo DBs (additions to 4.16)

- **Status:** OK | No key | Error (invalid or expired key).
- Each DB row has an "Add key or token" action.
- **Settings tab:** which DB answers each field (Country, Region, City, ISP, Proxy, Operator, Connection type, Bot).
- **Update schedule:** Geo DBs monthly, ISP DBs twice a month, bot DB monthly (cron job).
- Keitaro dropped MaxMind binary DBs. For AFT v1 use:
  - **DB-IP Lite** or **IP2Location LITE** (free): Country/Region/City/ISP
  - **IP2Proxy LITE**: proxy detection
  - Our own bot IP/UA list

  Paid IP2Location (DB3, DB4, PX2) and Sypex can be added later via a key or a file upload.

### 8.9 Reports

**Report builder** (Reports → Create report):

- Pick grouping dimensions in order (source, campaign, flow, landing, offer, network, country, region, city, ISP, device, OS, browser, language, sub_id_1..30, keyword, date, hour, weekday...).
- Pick metrics from the catalogue and drag to reorder.
- Filters with operators: contains / not contains, equals / not equal, regex / not regex, starts with, ends with.
- Time range.
- Display:
  - **Tree** (drill-down; 25 rows per level, "Full report" opens the flat view)
  - **Table**

  The default comes from Settings → System.
- Conversion date basis: Click or Conversion.
- Save report: it appears under Reports in the sidebar.
- Export to CSV/HTML, which runs as a job listed in Exported reports.

**Black and White lists:** named IP / value lists used by the IP filter.

### 8.10 Users and permissions

- Roles: Administrator / Member.
- User form:
  - Login
  - Password
  - Language
  - Time zone
  - Role
  - API keys (Admin API)
- **Per-section access** for Campaigns, Offers, Landings, Sources and Affiliate networks. Each section has a checkbox plus one of:
  - Full access
  - Read only (by group or by item)
  - To selected
  - Created and selected
- **Reports restrictions:** hide chosen metrics (e.g. revenue) from this user.

### 8.11 Maintenance pages

**Status:**

- Version / build
- Total clicks and conversions
- Data processing queue size
- Maintenance queue size
- Last cron run (warn if stale)
- Free disk
- DB size
- Export dir size
- Logs dir size
- Cache size
- Uptime
- CPU load
- Stolen CPU
- Free RAM

**Logs** (tabs):

- System
- Traffic (global; the campaign-local one opens from the Log button)
- Postbacks (received and how each was processed)
- S2S postbacks (sent: subid, URL, response)
- SSL
- Audit (admins: filter by payload / resource / action / date; CSV export; retention from System settings)

**Archive:** deleted items by section (campaigns, flows, offers, landings, sources, networks, domains...). Actions:

- Restore all
- Delete all
- Delete all archive

Items purge after "Archive retention" days (default 60).

**Simulate traffic:**

- Inputs:
  - Campaign
  - Queries count
  - Lists (one value per line): IPs, Referrers, Keywords, User agents, Languages, Sources, SubID 1–30, Parameters
- Output: for each simulated click, the flow, landing and offer chosen, and why.

**Import conversions:** paste or upload `subid,status,payout,tid` rows. This is also the only way to "delete" a conversion: mark it rejected.

**Delete statistics:** by campaign and date range.

**Update AFT:** shows the current and latest version. For a self-hosted AFT this can be a no-op or a link.

### 8.12 Settings → Privacy

One toggle: anonymous usage data collection (default on; no personal data). For AFT, either keep it as a no-op toggle or add a **GDPR mode** switch, which the docs say turns off uniqueness cookies.

### 8.13 Installation / auto-install (for AFT's own installer)

Keitaro's requirements, as a reference for sizing:

- **Server:** clean KVM VPS, no control panel. Keitaro requires CentOS 9/10 Stream. AFT targets Ubuntu 22.04/24.04 with native services (no Docker).
- **Sizing by daily clicks:**

| Daily clicks | Server |
|---|---|
| under 100k | 2 CPU / 4 GB |
| 100–500k | 4 CPU / 8 GB |
| 0.5–1M | 4 CPU / 16 GB |
| 1–5M | 4 CPU / 32 GB |
| 5–10M | 8 CPU / 64 GB |

  Minimum disk: 20 GB SSD.
- **The installer sets up:** DB, web server, queue/cache, monitoring and certificate tooling.
- **After install:** create the first admin (Step 2), enter the licence key (skip for AFT), add a domain.

**Proposed AFT equivalent:** a one-line `curl | bash` script that:

1. Installs Node.js, PostgreSQL, Redis and Caddy natively (no Docker).
2. Starts, as systemd services, `postgres`, `redis` (queue/cache), `api` (Node), `router` (Node click handler), `web` (React build behind Caddy, for automatic Let's Encrypt) and `worker` (postbacks, cost sync, geo DB updates, domain checks).
3. Prints the URL for the first-admin setup page at `http://<server-ip>/admin`.

Domains then get SSL through Caddy's on-demand TLS, gated by the Domains table.

### 8.14 Extra tables implied by the docs

- `flow_filters` (or jsonb on flows): `mode` AND/OR, items `{type, negate, values}`
- `bindings` (visitor_code → flow / landing / offer, expires_at)
- `bw_lists`
- `postback_log`, `s2s_postback_log`, `ssl_log`, `traffic_log` (short retention)
- `offer_caps` (offer_id, day, count)
- `exchange_rates`
- `favourite_flows`
- `user_permissions` (user_id, section, level, resource_ids[], hidden_metrics[])
- `archive` (via a `deleted_at` column on each entity)
