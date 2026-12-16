# 08. Users, permissions and security

## 1. Roles
- **Administrator**: everything, including Users, Settings, Maintenance, Integrations, Domains.
- **Member**: only what their per-section permissions allow; never Users, Settings, Maintenance (except their own profile and API keys).
- The first admin is created by the setup wizard. The last active admin cannot be deleted or demoted.

## 2. Per-section access (Members)

Sections: Campaigns, Offers, Landings, Traffic sources, Affiliate networks, Domains, Reports.

| Level | List shows | Can edit |
|---|---|---|
| none | nothing (section hidden in sidebar) | nothing |
| full | all | all, create |
| read_only | all, or by chosen groups | nothing |
| selected | items in `resource_ids` or `group_ids` | those items |
| created_and_selected | selected + items the user created | those + create |

Rules:
- Enforced in the api by a single `scope(user, section)` helper that returns a SQL predicate appended to every list, grid, options and report query, and a `can(user, action, resource)` check for mutations.
- Campaign editor: a member who can edit a campaign can attach only landings/offers/sources they can at least read.
- Reports and logs are restricted to campaigns the user can read.
- **Hidden metrics**: listed metric keys (and derived metrics that depend on them, e.g. hiding revenue also hides profit, ROI, EPC) are removed from the catalogue response and rejected if requested.

## 3. Authentication
- Passwords: argon2id (m=64 MB, t=3, p=1), min length 10, checked against a small common-password list.
- Sessions: server-side `sessions` table + Redis cache, 14-day sliding expiry, rotate id on login, invalidate all on password change.
- Optional TOTP 2FA (otplib) with recovery codes.
- Login lockout: 5 failures → 1 min, doubling to 1 h, per login + IP.
- "Admin dashboard accessible by IP" setting: admin also reachable on `http://<server-ip>/admin`.
- Optional IP allowlist for the admin (Settings → Main) as a recommended hardening step.

## 4. API keys
- Format `aft_<8-char prefix>_<32-char secret>`; stored as SHA-256; shown once.
- Scoped to the owning user's permissions.
- `last_used_at` updated at most once a minute.

## 5. Audit
- Every mutation: `audit_log` with user, api key, action, resource, before/after diff (secrets redacted), IP.
- Campaign "Log" button shows campaign + flow history from the audit log.
- Maintenance → Logs → Audit: filter by user, resource, action, date; CSV export.

## 6. Security checklist (build into tasks)

| Area | Control |
|---|---|
| Transport | HTTPS everywhere via Caddy; HSTS on domains with `https_only` |
| Cookies | `HttpOnly; Secure; SameSite=Strict` for admin; tracking cookie `SameSite=Lax` |
| CSRF | double-submit token on all admin mutations |
| XSS | React escaping; no `dangerouslySetInnerHTML` except sanitized (DOMPurify) note previews; CSP on admin (`default-src 'self'`) |
| SQL injection | Kysely parameterized queries; report builder maps fields through a whitelist, never interpolates names |
| SSRF | redirect types `curl`/`remote`/`preload` and S2S postbacks block private, loopback, link-local and metadata IPs after DNS resolution |
| Uploads | landing ZIP: max 50 MB, max 2,000 files, reject symlinks and `..` paths (zip-slip), only static file types (html, css, js, images, fonts, json, txt); served with correct MIME and `X-Content-Type-Options: nosniff`; no server-side code execution |
| Regex | user regex through `re2` |
| Secrets | integration credentials and geo keys encrypted with AES-256-GCM using `ENCRYPTION_KEY`; never returned to the UI (masked) |
| Rate limiting | login, API, postback endpoint per IP (generous), Click API per token |
| Dependency hygiene | `npm audit` + Renovate in CI; release tarballs rebuilt monthly |
| Backups | nightly encrypted `pg_dump` (09 §5) |
| Privacy | GDPR mode: no tracking cookies, IP truncation option (store /24 for v4, /48 for v6) for reports while still using the full IP for geo at click time |
| Admin exposure | admin path configurable; optional IP allowlist; 2FA |

## 7. Privacy settings page
- Anonymous usage statistics toggle (AFT: off by default, no-op unless telemetry is added later).
- GDPR mode toggle (cookies off, IP truncation on).
- Data retention summary with links to System settings.
