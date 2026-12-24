# Changelog

## 1.1.3 (2026-12-24)

### Fixed

- Clicks from returning visitors on HTTP/3 are logged with their real IP instead of 127.0.0.1, so
  country and city are filled in. Existing servers need a one-time Caddyfile change: see
  "Visitor IP shows as 127.0.0.1" in `docs/INSTALL.md`.
- Visitors are no longer all marked as using a proxy behind Caddy 2.10 or newer, which adds its own
  `Via` header to every request. The `Web proxy` filter and the Proxies column work again for new
  clicks; clicks already logged keep their flag.

## 1.1.2 (2026-12-24)

### Fixed

- Clicks keep working when Redis fails while the router is running: it uses its own memory until Redis
  answers again, instead of returning an error. `/readyz` then reports `degraded` but stays ready.
- A malformed cookie no longer makes a click fail.
- Flow limits: a click turned away by one limit no longer uses up the flow's other limits.
- Ad set rules find every ad set of the last 30 days; the lookup stopped at 20,000 rows before.
- A later postback for the same conversion without a payout (for example lead to approved) keeps the
  revenue it already has, instead of going back to the offer's fixed payout.
- Grids answer an unknown time zone with a clear 400 error instead of a 500.

### Security

- S2S postbacks check every redirect, not only the first URL, so another server cannot send the
  request on to a private address. At most 5 redirects are followed.

## 1.1.1 (2026-12-17)

### Fixed

- Subids are now guaranteed unique instead of almost always unique. The last 8 characters were 40
  random bits; they are now a 6-bit router number (`AFT_ROUTER_ID`, 0-63, default 0) and a 34-bit
  counter that goes up by one per click. A router waits for the next second before it starts, so a
  restart never reuses a second. Format, length and the time prefix are unchanged, so existing
  subids and postbacks keep working. Routers that run side by side need different `AFT_ROUTER_ID`
  values; a single server needs no change.

## 1.1.0 (2026-12-17)

### Installer

- Installs on servers that ran another app: an existing `caddy` service on port 80/443 is accepted
  (its process name was read with a stray quote), a free port 80 no longer makes the installer quit
  silently, and older apt entries for NodeSource, PostgreSQL, Redis or Caddy are moved to
  `/var/backups/aft/apt-sources-before-aft` instead of making apt refuse both.
- Falls back to the distribution's Redis when `packages.redis.io` cannot be reached (it answers 403
  to some networks), and binds Redis older than 7 to `127.0.0.1` only.
- `/etc/os-release` no longer overwrites the AFT version to download (the download failed on every
  fresh install).
- No silent exit on a server without an IPv6 route or without `sshd`.

### Docs

- `docs/INSTALL.md`: requirements, what the installer does, servers that ran other apps, upgrades,
  backup and restore, troubleshooting and local development.

### Fixed

- Landing and offer URLs work like Keitaro: a parameter name set in the traffic source wins over a
  built-in macro of the same name, so with Facebook `{campaign_id}` is the campaign ID from the link
  instead of the AFT campaign ID. `{fbclid}` and other mapped names are replaced again, and
  `{param:NAME}` gives any link parameter as it came in.

### Added

- Resizable layout: drag a header border to resize the columns of any table in the panel, and drag
  the divider between the campaign details and the flows in the campaign editor (arrow keys work on
  the divider too). Widths are kept per table in the browser; double-click a border to reset it, or
  use Reset column widths in the user menu to reset them all.
- Ad set rules: each campaign can set CPL_LIMIT and COST_LIMIT for its Facebook ad sets. Every 20
  minutes (configurable), AFT reads spend per ad set, counts leads from postbacks, and pauses an ad
  set when spend reaches COST_LIMIT and cost per lead reaches CPL_LIMIT (no leads counts as
  reached). Paused ad sets stay paused until an admin turns them back on. Limits are in the base
  currency; spend from ad accounts in other currencies is converted first.
- Manual exchange rates for currencies the ECB does not publish (VND…), used everywhere AFT converts
  money.
- Telegram alerts for ad set rules through one bot (Settings → Rules and alerts), and an action log
  (Maintenance → Ad set rule actions).

## 1.0.0 (2026-12-17)

First release. AFT is a self-hosted ad tracker with the working area of a Keitaro-style tracker,
running natively (no Docker) on Node.js, PostgreSQL and Redis.

### Tracking

- Campaigns with forced, regular and default flows, 30 filter types, weights and positions,
  bindings, uniqueness by IP, IP and user agent or parameter, and cost models (CPC, CPuC, CPM, CPA,
  CPS, RevShare, auto).
- Click router: 9 redirect types, local landing pages and offers from uploaded ZIPs, macros, offer
  caps with alternative offers, bot and proxy detection, IP block lists, traffic log, simulation.
- Tracking methods: redirect links, the `/js/aft.js` script and the Click API v3 with Node.js and PHP
  clients; Click API limited per token.

### Catalogue and conversions

- Traffic sources and affiliate networks with templates, offers, landing pages, groups, archive.
- Postbacks with statuses, transaction IDs, status changes, currency conversion, cost overrides and
  aliases; custom conversion types; S2S postbacks to traffic sources with retries; CSV import.

### Reports

- Dashboard, Trends, report builder with tree view and saved reports, click and conversion logs,
  CSV/XLSX/HTML exports, custom metrics, Black and White lists.
- Hourly rollups keep 30-day reports under half a second on 50 million clicks; optional read replica
  (`REPORTS_DATABASE_URL`).

### Domains and operations

- Domains with DNS checks and automatic certificates (Caddy on-demand TLS), Cloudflare support.
- Geo databases (DB-IP, IP2Location) and geo profiles.
- One-line installer, `aft` CLI (status, logs, backup, restore, update with rollback, reconcile),
  Update AFT from the panel, Status page and Prometheus `/metrics`.

### Integrations

- Cost import from Facebook Ads, Google Ads and TikTok Ads, spread over the matching clicks.
- Conversions to the Facebook Conversions API, Google (Data Manager API) and the TikTok Events API.
- A records through Cloudflare and Namecheap.

### Security and quality

- Users with per-section permissions and hidden metrics, API keys, audit log, two-factor sign-in with
  recovery codes, login lockout, CSRF protection, security headers, encrypted credentials.
- 177 unit and integration tests, a reconciliation check, and a Playwright end-to-end suite with an
  accessibility sweep of every page.

### Known limits

- Not yet tried on a live server: certificate issuance, `install.sh`, the panel-driven update and the
  PHP client. Ad-platform integrations are tested against simulated answers, not real accounts.
- No router load test yet. Cloaking is out of scope.
