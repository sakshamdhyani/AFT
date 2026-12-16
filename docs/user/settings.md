# Settings and users

## Settings

| Page | What it does |
|---|---|
| Main | Main currency, URL path for local landings, S2S postback timeout, statistics retention. |
| Geo databases | Download and update the country, city, ISP and operator databases. |
| Bot lists | IP ranges and user-agent signatures counted as bots, plus extra lists you connect. |
| Postback | Postback key, parameter aliases, pixel for local landing pages. |
| Conversion types | Statuses and how they count (see [Conversions](conversions.md)). |
| Custom metrics | Your own report formulas. |
| Branding | Panel name, logo and primary colour. |
| Privacy | GDPR mode: no cookies on visitors; uniqueness by IP and user agent. AFT sends no usage data anywhere. |
| System | Audit log and archive retention, landing token lifetime, report display (tree or table) and conversion date. |

## Users and permissions

**Users** (administrators only): add members and choose, per section (campaigns, offers, landings,
sources, networks, reports…), no access, read only, full, selected items, or items they created plus
selected ones. Members can have metrics such as revenue hidden. Every change is in the audit log.

Each user can create **API keys** in their profile; a key has the same permissions as its user.

## Two-factor sign-in

Profile → **Two-factor sign-in** → Set up: confirm your password, scan the QR code with an
authenticator app (Google Authenticator, 1Password, Authy…), enter the 6-digit code, and keep the 10
recovery codes somewhere safe. Each recovery code works once instead of a code.

From then on sign-in asks for the code. If a user loses their device and codes, an administrator
can press **Reset** in the Two-factor column of the Users page.
