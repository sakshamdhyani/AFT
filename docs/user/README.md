# AFT user guide

AFT is a self-hosted ad tracker. You send paid traffic to a campaign link on your own domain; AFT
records each click, routes the visitor through flows to landing pages and offers, receives
conversions from affiliate networks by postback, and shows profit in reports.

| Guide | What it covers |
|---|---|
| [Install and requirements](../INSTALL.md) | Server requirements, installer, upgrades, backups, troubleshooting, local setup |
| [Getting started](getting-started.md) | Install, first administrator, domain, first campaign, test click and conversion |
| [Campaigns and flows](campaigns.md) | Campaign settings, flows, filters, rotation, costs, uniqueness, tracking methods |
| [Offers, landings, networks and sources](catalogue.md) | The catalogue: what each entity is and its fields |
| [Conversions and postbacks](conversions.md) | Postback URL, statuses, conversion types, S2S postbacks to sources, import |
| [Reports](reports.md) | Dashboard, Trends, report builder, click and conversion logs, exports, custom metrics |
| [Domains and SSL](domains.md) | Adding a domain, DNS, certificates, automatic A records |
| [Settings and users](settings.md) | Main settings, geo databases, bot lists, branding, privacy, users, permissions, two-factor sign-in |
| [Integrations](integrations.md) | Facebook, Google Ads and TikTok costs and conversions, ad set rules with Telegram alerts, Cloudflare and Namecheap DNS |
| [Maintenance](maintenance.md) | Status, logs, backups, updates, archive, deleting statistics, reconciliation |
| [API](api.md) | Admin API keys and conventions, Click API, [endpoint list](api-endpoints.md) |

Terms used throughout:

- **Click**: one visit to a campaign link. Each click gets a 16-character **sub ID**.
- **Flow**: a rule inside a campaign that decides where a click goes.
- **Conversion**: a lead, sale or other event reported by the affiliate network for a sub ID.
- **Rollups**: hourly totals the grids and most reports read; raw clicks keep every field for the logs.
