# AFT build documentation

AFT is a self-hosted ad tracker: campaigns, traffic sources, offers, affiliate networks, landing pages, a click router with flows and filters, conversion postbacks, reports, domains with automatic SSL, geo databases, users and permissions, and a one-line installer.

Stack: **React** (web admin), **Node.js** (API, click router, background worker), **PostgreSQL** (all data), **Redis** (hot cache, counters, job queue), **Caddy** (HTTPS and automatic certificates).

The UI follows the reference screenshots: dark theme, green primary buttons, left sidebar, dense data grids. Screen-by-screen detail is in [`../AFT-UI-spec.md`](../AFT-UI-spec.md). These documents cover how to build it.

## Documents

| # | File | What it covers |
|---|---|---|
| 01 | [01-architecture.md](01-architecture.md) | Services, repo layout, libraries, request paths, performance targets |
| 02 | [02-database-schema.md](02-database-schema.md) | Full PostgreSQL DDL, partitioning, rollups, indexes, retention |
| 03 | [03-api.md](03-api.md) | Admin REST API: auth, conventions, every endpoint |
| 04 | [04-click-engine.md](04-click-engine.md) | Click routing pipeline, flows, filters, schemas, redirects, macros, uniqueness, binding, bot and fraud filtering |
| 05 | [05-conversions-postbacks.md](05-conversions-postbacks.md) | Postback endpoint, conversion types, caps, currency, S2S postbacks, ad platform conversion APIs |
| 06 | [06-reports-metrics.md](06-reports-metrics.md) | Metric registry, grid queries, report builder, trends, dashboard, exports |
| 07 | [07-domains-ssl-geo.md](07-domains-ssl-geo.md) | Domains, DNS checks, SSL, Geo DBs, geo profiles, UA parsing |
| 08 | [08-users-permissions-security.md](08-users-permissions-security.md) | Roles, per-section access, API keys, sessions, audit, security checklist |
| 09 | [09-installer-deployment-ops.md](09-installer-deployment-ops.md) | Installer, native services (no Docker), updates, backups, monitoring, sizing, maintenance pages |
| 10 | [10-frontend.md](10-frontend.md) | React app structure, design tokens, shared components, screen build order |
| 11 | [11-roadmap.md](11-roadmap.md) | Phased task-by-task plan with estimates and acceptance criteria |
| 12 | [12-testing-qa.md](12-testing-qa.md) | Test strategy, load testing, release checklist |

## Scope note: what is deliberately left out

AFT does **not** include cloaking: there is no feature, data list or design here for recognising ad-platform reviewers or moderation systems (by IP list, ASN, user agent, referrer, headers or anything else) in order to show them a different page from the one real visitors see. That is built to deceive ad platforms' review processes, and this plan does not cover it.

What AFT does include, because every legitimate tracker needs it:

- **Bot and fraud filtering**: flag known crawlers, spam bots, data-centre and proxy traffic so they don't pollute stats or get billed as real clicks; let the user block or drop that traffic.
- **Targeting and routing**: send visitors to different offers by country, region, language, device, OS, browser, time of day, sub ID and so on, with the same page logic applied to every visitor who matches.
- **Testing**: weight-based A/B splits of landings and offers.

The UI spec's wording for flows (4.3) and Simulate traffic (4.17) was updated on 2026-12-16 to match this: ordinary routing and a routing debugger. A worked example of blocking bots and banned IPs with a 404 is in [04 §5.4](04-click-engine.md).

## Glossary

| Term | Meaning |
|---|---|
| Campaign | A tracking URL (`domain/alias`) plus an ordered set of flows |
| Flow | A routing rule inside a campaign: filters + what to do with matching visitors (Keitaro calls it "stream") |
| Forced / Regular / Default flow | Evaluation tiers: forced checked first, then regular, then default |
| Schema | What a flow does: landing+offer rotation, a redirect, or an action |
| Landing (LP) | Pre-sell page shown before the offer |
| Offer | Advertiser destination, belongs to an affiliate network |
| Subid | AFT's unique click id, passed to the network and returned in the postback |
| Postback | Server-to-server call from a network to AFT reporting a conversion |
| S2S postback | Call from AFT to a traffic source reporting a conversion |
| UC | Unique clicks |
| Rollup | Pre-aggregated stats table used by grids and reports |

## Coverage check against the UI spec

Every section of [`../AFT-UI-spec.md`](../AFT-UI-spec.md) and where it is specified (checked 2026-12-16):

| UI spec | Covered in |
|---|---|
| 1 Layout, top bar, sidebar, URL state | 10 §3–4 (TopBar, DataGrid URL state), 03 Top bar endpoints (search, notifications, help) |
| 2 Shared components (grid, columns, groups, combobox, modals, parameters table, chart, toasts) | 10 §4, 03 §2 grid endpoint, 02 `grid_views` |
| 3 Metric catalogue, custom metrics, custom conversion types | 06 §1, 05 §5a |
| 4.1 Dashboard | 06 §3 |
| 4.2–4.3 Campaigns list and editor (all tabs, flows pane) | 03 Campaigns/Flows, 04, 10 §5 |
| 4.4–4.5 Landings | 03, 04 §7.1, 08 §6 uploads |
| 4.6–4.7 Affiliate networks | 03, 05 §1 |
| 4.8–4.9 Offers (caps, values) | 03, 04 §7.2 |
| 4.10–4.11 Traffic sources (templates, parameters, S2S) | 03, 02 §9, 05 §6 |
| 4.12 Trends | 06 §6 |
| 4.13 Reports (builder, clicks/conversions logs, exports, B/W lists) | 06 §4–7, 03 Reports |
| 4.14 Domains | 07 §1–4 |
| 4.15 Users | 08 |
| 4.16 Settings: Main, Bot lists, System, Privacy, Branding, Postback URL, Custom metrics, Conversion types, Geo DBs | 09 §7, 04 §5.1, 08 §7, 10 Branding, 05, 06 §1, 07 §5 |
| 4.16 Settings: MCP | v2 (11 "Later") |
| 4.17 Maintenance (geo profiles, status, logs, archive, import, simulate, delete stats, update) | 07 §5.5, 09 §6, §9, 05 §10 |
| 4.18 Integrations (FB costs/CAPI, Google, TikTok, Cloudflare, Namecheap) | 05 §7–8, 07 §4, 11 phase 8 |
| 8.1–8.2 Routing engine, flow editor, filters | 04 §1–7, 10 §5 |
| 8.2 Flow Monitoring tab | v2 (11 "Later") |
| 8.4 Postback endpoint | 05 §1–4 |
| 8.6 Macros | 04 §8 |
| 8.13 Installer | 09 §1–4 |

Deliberate differences from the reference:
- "Allow PHP in local landing pages": AFT never executes server-side code from uploaded landings (security, 08 §6). Macros in HTML cover the same need.
- User limit warning on Users: self-hosted AFT has no seat limit.
- Licence key step after install: not needed.
