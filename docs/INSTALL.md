# Installing and running AFT

This guide lists what AFT needs and how to install, run, upgrade and repair it. It was written from
the code on `main` (`deploy/install.sh`, the `aft` command, the systemd units and the Caddyfile
template) on 2026-12-17. Where something could not be checked from the code, the guide says so.

Contents:

1. [What AFT is](#1-what-aft-is)
2. [Requirements](#2-requirements)
3. [Install on a server](#3-install-on-a-server)
4. [First steps after the install](#4-first-steps-after-the-install)
5. [Installing on a server that already ran something else](#5-installing-on-a-server-that-already-ran-something-else)
6. [Running AFT day to day](#6-running-aft-day-to-day)
7. [Upgrading](#7-upgrading)
8. [Backup and restore](#8-backup-and-restore)
9. [Troubleshooting](#9-troubleshooting)
10. [Local development on a laptop](#10-local-development-on-a-laptop)
11. [Where things live on the server](#11-where-things-live-on-the-server)

---

## 1. What AFT is

AFT is a self-hosted ad tracker. You send paid traffic to a campaign link on your own domain; AFT
records each click, sends the visitor through flows to landing pages and offers, receives
conversions from affiliate networks by postback, and shows cost, revenue and profit in reports.
Everything runs on your own server as ordinary system services. There is no Docker.

Features:

- **Campaigns and flows**: campaign links on your domains, flows with filters (country, device, OS,
  browser, ISP, IP, language, schedule and more), weighted or positional rotation, uniqueness,
  cost models, tracking by redirect, the `/js/aft.js` script or the Click API.
- **Catalogue**: traffic sources, affiliate networks, offers and landing pages (by URL or uploaded
  as a ZIP), with templates for common sources and networks, and macros such as `{subid}` and
  `{param:NAME}` in URLs.
- **Conversions**: a postback URL for affiliate networks, conversion statuses and types, S2S
  postbacks back to traffic sources, CSV import.
- **Reports**: dashboard, trends, a report builder, click and conversion logs, exports, custom
  metrics.
- **Domains and SSL**: add domains in the panel and certificates are issued automatically by Caddy
  (Let's Encrypt). Optional Cloudflare and Namecheap DNS helpers create the A record for you.
- **Geo and bots**: geo databases (IP2Location LITE, DB-IP), bot and fraud filtering, IP blocking.
- **Integrations**: Facebook, Google Ads and TikTok costs and conversions; ad set rules that pause
  Facebook ad sets and alert a Telegram chat.
- **Users and security**: users and permissions, two-factor sign-in, audit log, API keys.
- **Operations**: status page, logs, nightly backups, one-command updates with automatic rollback,
  report reconciliation.

AFT does not include cloaking. See the [user guide](user/README.md) for how each part works.

---

## 2. Requirements

### Server

| What | Needed | Checked by the installer? |
|---|---|---|
| Operating system | Ubuntu 22.04, Ubuntu 24.04 or Debian 12 | Yes. Other Ubuntu or Debian versions get a warning and a "continue anyway?" question; any other system is refused. |
| CPU architecture | amd64 (x86_64) or arm64 | Yes |
| RAM | 2 GB at least (the check allows 1800 MB, since a "2 GB" VPS shows a little less) | Yes. Below 4 GB the installer adds a swap file. |
| Free disk | 20 GB at least, in the data folder (`/var/lib/aft` by default) | Yes, on a first install |
| CPU cores | 2 or more is recommended | No |
| Access | root, or a user with `sudo` | Yes |
| Server type | a clean KVM VPS or dedicated server, no control panel (cPanel, Plesk) | No |

Size the server by traffic. These figures come from the build docs and are estimates:

| Clicks per day | vCPU / RAM | Disk (SSD or NVMe) |
|---|---|---|
| under 100k | 2 / 4 GB | 40 GB |
| 100k to 500k | 4 / 8 GB | 80 GB |
| 500k to 1M | 4 / 16 GB | 160 GB |
| 1M to 5M | 8 / 32 GB | 400 GB |

Raw clicks take roughly 600 to 900 bytes each. The statistics retention setting (365 days by
default) decides how much disk you use.

### Network and ports

| Port | Open to | Used by |
|---|---|---|
| 22/tcp (or your SSH port) | the internet, or your IP | SSH. The installer reads the port from `sshd` and allows it. |
| 80/tcp | the internet | Caddy: plain HTTP, Let's Encrypt HTTP challenges, the setup link |
| 443/tcp | the internet | Caddy: HTTPS |
| 443/udp | the internet | Caddy: HTTP/3 (optional) |
| 4000/tcp | localhost only | aft-api (admin panel and admin API) |
| 4100/tcp | localhost only | aft-router (campaign links, landings, postbacks) |
| 5432/tcp | localhost only | PostgreSQL |
| 6379/tcp | localhost only | Redis |

Ports 80 and 443 must be free before the install (see [section 5](#5-installing-on-a-server-that-already-ran-something-else)).
If your provider has its own firewall (security groups, cloud firewall), open 80 and 443 there too.

The server needs outbound HTTPS to:

- `github.com` and `api.github.com`, for the AFT release and updates
- `deb.nodesource.com`, `apt.postgresql.org`, `packages.redis.io`, `dl.cloudsmith.io` and your
  distribution's mirrors, for packages
- `acme-v02.api.letsencrypt.org`, for certificates
- `api.ipify.org` or `ifconfig.me`, only if the public IP cannot be read from the network setup
- `www.ecb.europa.eu`, for daily exchange rates (needed when you use more than one currency)
- `lite.ip2location.com` and `download.db-ip.com`, for geo databases
- and, only if you use them: `graph.facebook.com`, the Google Ads and TikTok APIs,
  `api.telegram.org`, `api.cloudflare.com`, `api.namecheap.com`, and your traffic sources' S2S
  postback URLs

### Domain and DNS

You need at least one domain or subdomain for campaign links, such as `track.example.com`. Create an
**A record** that points it to the server's public IPv4 (and an **AAAA record** for IPv6 if the server
has one). AFT works on the bare IP over plain HTTP until then, which is enough for the setup link.

### Software the installer sets up

You do not install these yourself on a server. The installer adds the vendors' apt repositories and
installs:

| Software | Version | Source |
|---|---|---|
| Node.js | 22 | NodeSource (`deb.nodesource.com`) |
| PostgreSQL | 17, or an already installed 16 or newer | PGDG (`apt.postgresql.org`) |
| Redis | latest 7.x or newer from the repository | `packages.redis.io` |
| Caddy | 2.x | Caddy's repository on Cloudsmith |
| Also | `ca-certificates curl gnupg openssl zstd iproute2 ufw` | your distribution |

### Optional

None of these are needed to install or run AFT:

- **Let's Encrypt contact email** (`--acme-email`): recommended, so you hear about certificate
  problems.
- **Geo database access**: free IP2Location LITE and DB-IP downloads, set up under
  Settings → Geo databases. Without them, every click shows an empty country.
- **Facebook access token** with `ads_read` and `ads_management`: for Facebook costs and for ad set
  rules that pause ad sets. Costs alone need only `ads_read`.
- **Google Ads or TikTok** credentials: for their costs and conversions.
- **Telegram bot** (made with @BotFather) and a chat ID: for ad set rule alerts.
- **Ad account currencies**: rates for currencies the ECB does not publish (VND, for example),
  under Settings → Rules and alerts → Ad account currencies.
- **Cloudflare or Namecheap API access**: lets AFT create A records for you.

---

## 3. Install on a server

> **Check this first.** On `main` as of 2026-12-17, `install.sh` has a bug: it reads
> `/etc/os-release`, which sets a variable named `VERSION` and overwrites the AFT version the script
> wants to download. The download then fails on every supported system. A fix was made on another
> machine but is not on `main` yet. Until it is, use the "download, patch and run" commands below
> instead of the one-line command. When the fix is on `main`, the one-line command works as is.

### 3.1 Prepare

1. Create the server (see [requirements](#2-requirements)) and note its public IP.
2. Point your tracking domain's A record to that IP. It can propagate while you install.
3. Log in over SSH as root, or as a user with `sudo`.

### 3.2 Run the installer

Download, patch and run (use this until the fix is on `main`):

```bash
curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh -o install.sh
sed -i 's|^  \. /etc/os-release$|  _aft_v="$VERSION"; . /etc/os-release; VERSION="$_aft_v"|' install.sh
sudo bash install.sh --acme-email you@example.com
```

The one-line command (once the fix is on `main`):

```bash
curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh | sudo bash -s -- --acme-email you@example.com
```

Replace `you@example.com` with your email. The install takes a few minutes. The installer may ask
two questions (to confirm the public IP, and to stop a web server that holds port 80 or 443);
add `--yes` to accept the defaults without asking.

Flags (each also works as `--flag=value`):

| Flag | Meaning |
|---|---|
| `--acme-email EMAIL` | Let's Encrypt contact address |
| `--version X.Y.Z` | install this release instead of the latest |
| `--tarball FILE` | install from a local `aft-X.Y.Z.tar.gz` instead of downloading |
| `--repo OWNER/NAME` | GitHub repository that has the releases (default `sakshamdhyani/AFT`) |
| `--data-dir DIR` | landing pages, geo databases and buffers (default `/var/lib/aft`) |
| `--public-ip IPS` | this server's public IPv4, optionally `,IPv6` (default: detected) |
| `--staging` | use Let's Encrypt staging certificates, for testing |
| `--no-firewall` | leave UFW alone |
| `--yes` | do not ask questions |

The installer is safe to run again. It keeps the secrets, the database and your settings.

### 3.3 What the installer does, in order

1. **Checks the server**: root, OS and version, amd64 or arm64, at least 2 GB of RAM, at least
   20 GB free (first install only), and that ports 80 and 443 are free or already held by Caddy.
   If nginx, apache2, httpd or lighttpd is running, it offers to stop and disable it.
2. **Installs packages**: adds the NodeSource, PGDG, Redis and Caddy apt repositories with their
   signing keys, then installs Node.js 22, PostgreSQL (keeps an existing 16+, else 17), Redis and
   Caddy, and starts PostgreSQL and Redis.
3. **Creates the `aft` system user** and the folders `/opt/aft`, `/etc/aft`, the data folder and
   `/var/backups/aft`.
4. **Downloads the release** `aft-X.Y.Z.tar.gz` from GitHub Releases, checks its SHA-256 checksum,
   unpacks it to `/opt/aft/releases/X.Y.Z` and points `/opt/aft/current` at it.
5. **Writes `/etc/aft/aft.env`**: generates `APP_SECRET`, `ENCRYPTION_KEY` and the database password
   on a first install (and keeps them on a re-run), detects the public IP, and creates the `aft`
   PostgreSQL role and database.
6. **Tunes the system**: a swap file when RAM is under 4 GB, kernel network settings, PostgreSQL
   memory settings computed from RAM, and Redis with `appendonly yes` and `maxmemory-policy noeviction`.
7. **Installs the services**: `aft-api`, `aft-router`, `aft-worker` under `aft.target`, a nightly
   backup timer, the update watcher used by Maintenance → Update AFT, and the `aft` command in
   `/usr/local/bin`. Writes `/etc/caddy/Caddyfile` (an earlier Caddyfile that was not AFT's is kept
   as `/etc/caddy/Caddyfile.before-aft`).
8. **Migrates the database and starts AFT**, starts Caddy, and waits up to 2 minutes for the api and
   router health checks.
9. **Configures the firewall** (unless `--no-firewall`): UFW allows your SSH port(s), 80/tcp,
   443/tcp and 443/udp, and denies every other incoming connection.
10. **Prints a one-time setup link**, like `http://203.0.113.10/admin/setup?token=...`.

### 3.4 Create the admin account

Open the setup link in your browser, choose a login and a password of at least 10 characters. You
land on the dashboard. The link works once. If you lose it, or it has expired, print a new one:

```bash
sudo aft setup-token
```

Then, recommended: Profile → **Two-factor sign-in**.

---

## 4. First steps after the install

### 4.1 Add your domain and get SSL

1. Check the A record points to the server: `dig +short track.example.com` should print the server IP.
2. In AFT: **Domains → Create**, enter the domain. Choose:
   - **Admin dashboard**: **Allow access** if you want to open the panel at
     `https://track.example.com/admin`. It is **Deny** by default, and then `/admin` on that domain
     answers 404 (see [troubleshooting](#9-troubleshooting)).
   - **HTTPS-only**: redirect plain HTTP to HTTPS.
   - **Index page**: the campaign shown at `/`, if any.
   - **Behind the Cloudflare proxy**: tick it only if the domain uses Cloudflare's orange cloud.
3. Save. AFT checks that the domain reaches this server, then Caddy gets a certificate on the
   first HTTPS request. The status goes from awaiting DNS to requesting certificate to **OK**,
   usually within a minute or two.

With Cloudflare's proxy on, set Cloudflare's SSL mode to **Full**.

### 4.2 Geo databases

**Settings → Geo databases**: follow the instructions for each database and press **Update**. Until
then countries, cities and ISPs stay empty and country filters never match.

### 4.3 First offer and campaign

1. **Traffic sources → Create**, from a template (Facebook, Google, TikTok...) if one fits.
2. **Affiliate networks → Create**, from a template if one fits.
3. **Offers → Create**: paste the network's offer URL with `{subid}` where the network expects
   your click ID, for example `https://network.example/?aff_sub={subid}`, and set the payout.
4. **Landing pages → Create** (optional): a URL, or a ZIP you upload.
5. **Campaigns → Create**: name, traffic source and domain. Add a flow with your landing pages and
   offers, and save. Copy the campaign link, such as `https://track.example.com/a1b2c3d4`.

### 4.4 First test click and postback

1. **Maintenance → Simulate**: runs a click through the router without recording it, and shows the
   flow, landing and offer it would get.
2. Open the campaign link in a browser. The click appears in **Reports → Clicks** within seconds.
   Copy its **sub ID**.
3. Find your postback URL on the affiliate network's page (**Postback URL**). Send a test
   conversion with the sub ID from step 2:

   ```bash
   curl "https://track.example.com/<postback-key>/postback?subid=<sub ID>&status=lead"
   ```

   It appears in **Reports → Conversions** and on the campaign row.
4. In the affiliate network, set the postback URL with the network's own macros, for example
   `https://track.example.com/<postback-key>/postback?subid={aff_sub}&status={status}&payout={payout}`.

---

## 5. Installing on a server that already ran something else

These problems came up on a real server that had run other apps. Each one shows what you see, why,
and the fix. Run the fix, then run the installer again: it picks up where it stopped.

What the installer on `main` handles by itself (as of 2026-12-17):

| Problem | Handled on `main`? |
|---|---|
| nginx, apache2, httpd or lighttpd on port 80/443 | Yes: it offers to stop and disable them |
| An old Caddy on port 80/443 | Partly: a `caddy` process is accepted as "free", so a Caddy that is not the `caddy` systemd service still blocks the start |
| An old NodeSource apt source | No |
| `packages.redis.io` answering 403 | No |
| `/etc/os-release` overwriting `VERSION` | No (see [section 3](#3-install-on-a-server)) |

Fixes for these were made on another machine and may land on `main` later. Until then, use the steps
below.

### 5.1 Port 80 or 443 held by an old Caddy (or something else)

**What you see**: the installer stops with `port 80 is still in use by: ...`, or it gets to
"Migrating the database and starting AFT" and Caddy fails to start.

**Why**: another program holds the port. The installer accepts any process called `caddy`, assuming
it is the `caddy` service it is about to configure. A Caddy started another way (`caddy run`, a
differently named unit, a container) keeps the port and the new Caddy cannot bind it.

**Fix**: find what listens, stop it, and run the installer again.

```bash
sudo ss -ltnp 'sport = :80'
sudo ss -ltnp 'sport = :443'
systemctl list-units --type=service --all | grep -i -E 'caddy|nginx|apache|httpd|traefik'
```

Stop the unit you found, for example:

```bash
sudo systemctl disable --now caddy-old.service
```

Or, for a Caddy that was not started by systemd:

```bash
sudo pkill -x caddy
```

If the port belongs to `docker-proxy`, stop that container (`docker ps`, then `docker stop NAME`).
Your old Caddy configuration is kept as `/etc/caddy/Caddyfile.before-aft` when the installer
replaces it.

### 5.2 An old NodeSource apt source

**What you see**: `apt-get update` fails with an error like `Conflicting values set for option
Signed-By regarding source https://deb.nodesource.com/...`, or the installer stops with
`Node.js 22+ is needed (found v18...)` or `v20...`.

**Why**: an earlier NodeSource setup left its own source file (often
`/etc/apt/sources.list.d/nodesource.sources`, or a `.list` with a different key path) or an apt
pin for an older Node.js. The installer writes `nodesource.list` next to it, and the two disagree.

**Fix**: remove the old NodeSource files and pins, then run the installer again.

```bash
ls /etc/apt/sources.list.d/ | grep -i node
ls /etc/apt/preferences.d/ 2>/dev/null | grep -i node
sudo rm -f /etc/apt/sources.list.d/nodesource* /etc/apt/preferences.d/nodejs /etc/apt/preferences.d/nsolid
sudo rm -f /usr/share/keyrings/nodesource.gpg /etc/apt/keyrings/nodesource.gpg
sudo apt-get update
```

The installer adds the right source and key again. Node.js installed with `nvm` in your own home
folder does not matter: AFT's services run `/usr/bin/node`.

### 5.3 `packages.redis.io` answers 403

**What you see**: `could not fetch the signing key https://packages.redis.io/gpg`, or `apt-get
update` fails with `403 Forbidden` for `packages.redis.io`.

**Why**: the Redis repository refuses some networks or regions. It is not something on your server.

**Fix**: use your distribution's Redis instead. Download the installer and patch it to skip the
Redis repository (this also includes the `VERSION` fix from section 3):

```bash
sudo rm -f /etc/apt/sources.list.d/redis.list /usr/share/keyrings/redis-archive-keyring.gpg
curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh -o install.sh
sed -i \
  -e 's|^  \. /etc/os-release$|  _aft_v="$VERSION"; . /etc/os-release; VERSION="$_aft_v"|' \
  -e '/packages\.redis\.io/d' \
  -e 's/ redis caddy >/ redis-server caddy >/' \
  -e 's/^bind 127\.0\.0\.1 -::1$/bind 127.0.0.1/' \
  install.sh
bash -n install.sh && sudo bash install.sh --acme-email you@example.com
```

What the `sed` lines change: keep AFT's version, drop the Redis repository, install the
distribution's `redis-server` package, and make Redis listen on `127.0.0.1` only (the `-::1` form
needs Redis 7, and Ubuntu 22.04 ships Redis 6.0).

Not verified: AFT is tested with Redis 7. Debian 12 and Ubuntu 24.04 ship Redis 7.0, which should
be fine. Ubuntu 22.04 ships Redis 6.0; the job queue library AFT uses supports it, but AFT itself
has not been tested on it.

### 5.4 `/etc/os-release` overwrites `VERSION`

**What you see**: right after "Downloading AFT", an error like
`could not download https://github.com/sakshamdhyani/AFT/releases/download/v24.04.1 LTS (Noble Numbat)/aft-...`.

**Why**: the installer reads `/etc/os-release` with `.`, and that file sets its own `VERSION`
(for example `24.04.1 LTS (Noble Numbat)`), which replaces AFT's `VERSION` (normally `latest`).
`--version` does not help, because it is set before the file is read.

**Fix**: the `sed` patch in [section 3.2](#32-run-the-installer).

### 5.5 Other things worth checking on a used server

- Another PostgreSQL older than 16 is fine: AFT installs 17 next to it. But only one PostgreSQL can
  use port 5432. If `ss -ltnp 'sport = :5432'` shows the old one, AFT's database ends up on the
  old cluster or fails. Check with `pg_lsclusters`. This case was not tested.
- A Redis that something else uses: AFT changes its settings (`appendonly yes`,
  `maxmemory-policy noeviction`, localhost only) and uses database 0. That may affect the other app.
- A firewall other than UFW (raw iptables, firewalld): run the installer with `--no-firewall` and
  open 80 and 443 yourself.

---

## 6. Running AFT day to day

The `aft` command reads `/etc/aft/aft.env`, which only root can read, so run it with `sudo`.

```bash
sudo aft status          # release, data folder, each service, api/router readiness, last backup
sudo aft logs            # follow api, router and worker logs (Ctrl+C to stop)
sudo aft logs router     # one service: api, router or worker
sudo aft restart         # restart api, router and worker and wait until healthy
sudo aft version         # the running release
sudo aft setup-token     # a new first-admin link (only while no admin exists)
sudo aft reconcile 3     # check report totals against raw clicks for the last 3 days
```

A healthy `aft status` shows `active` for `postgresql`, `redis-server`, `caddy`, `aft-api`,
`aft-router` and `aft-worker`, and `api ready` and `router ready`.

Plain systemd works too:

```bash
sudo systemctl status aft-api aft-router aft-worker caddy
sudo systemctl restart aft.target
sudo journalctl -u aft-router -n 200
sudo journalctl -u caddy -n 200
```

### Firewall

With the default install, UFW denies all incoming connections except your SSH port(s), 80/tcp,
443/tcp and 443/udp. AFT's own ports (4000, 4100), PostgreSQL and Redis listen on localhost only,
so they are not reachable from outside even without UFW. To check:

```bash
sudo ufw status verbose
```

If you change the SSH port later, allow the new one before you close the old one:
`sudo ufw allow 2222/tcp`.

---

## 7. Upgrading

From the panel: **Maintenance → Update AFT**. From the server:

```bash
sudo aft update            # the latest release
sudo aft update 1.1.0      # a given release
```

It downloads the release and checks its checksum, backs up, migrates the database, restarts, and
goes back to the previous release by itself if the new one is not healthy within 2 minutes. It keeps
the three newest releases in `/opt/aft/releases`.

Running the installer again also upgrades (to the latest release, or `--version`), and keeps your
secrets and data. Use it when the installer itself has changed (new services, Caddyfile changes).

Releases are made by pushing a tag such as `v1.1.0`; the Release workflow on GitHub builds and
publishes `aft-1.1.0.tar.gz`. Note: the newest published release is `v1.0.0` (2026-12-17). Work
merged to `main` after it, such as ad set rules and the landing/offer macro changes, reaches servers
only after a new release is tagged.

---

## 8. Backup and restore

A backup is one file, `/var/backups/aft/aft-<date>-<time>.tar.zst`, with:

- the PostgreSQL database (`pg_dump`)
- landing page and offer files, and clicks not yet loaded by the worker
- `/etc/aft/aft.env`, including `APP_SECRET` and `ENCRYPTION_KEY`

Geo databases are not included; they are downloaded again.

A timer makes one every night at 02:00 server time (plus up to 15 minutes), and the last 7 are kept.
Make one by hand:

```bash
sudo aft backup
sudo aft backup --dir /root/aft-backups
```

The backups stay on the same server. Copy them somewhere else, because a backup on a lost server is
lost too. Keep the copies private: they contain your secrets.

```bash
scp root@SERVER:/var/backups/aft/aft-*.tar.zst ./
```

Restore (stops AFT, replaces the database and landing files, migrates, starts again):

```bash
sudo aft restore /var/backups/aft/aft-20261217-020312.tar.zst
```

Moving to a new server:

1. Install AFT on the new server (section 3).
2. Copy the backup file to it and run `sudo aft restore FILE`. The restore copies `APP_SECRET` and
   `ENCRYPTION_KEY` from the backup, so stored tokens and signed links keep working.
3. Point your domains' A records to the new IP. If the new server's IP differs, check `PUBLIC_IP`
   in `/etc/aft/aft.env` (the installer sets it for the new server) and run `sudo aft restart`.
4. Update the geo databases in Settings → Geo databases.

The landing files that were on the new server before the restore are kept in
`/var/lib/aft/.pre-restore-<time>`.

---

## 9. Troubleshooting

**`/admin` on my domain answers 404.**
A domain's **Admin dashboard** setting is **Deny** by default, and then `/admin` on that domain
answers 404 on purpose. Open the panel by the server IP (`http://SERVER_IP/admin`), go to Domains,
edit the domain and set **Admin dashboard** to **Allow access**. It takes effect within about 5
seconds. The server IP always opens the admin unless you turned off Settings → Main → "Admin
dashboard accessible by IP"; if you did, use an SSH tunnel:

```bash
ssh -L 4000:127.0.0.1:4000 root@SERVER
```

then open `http://127.0.0.1:4000/admin` on your computer.

**Visitor IP shows as 127.0.0.1 (or the same IP for everyone).**
The router only trusts the `X-Forwarded-For` header from Caddy on the same server, and AFT's
Caddyfile sets that header to the real visitor IP. If the IP is 127.0.0.1, the request did not go
through AFT's Caddyfile. Check:

```bash
head -1 /etc/caddy/Caddyfile                 # should say: # AFT reverse proxy
grep -n 'header_up X-Forwarded-For' /etc/caddy/Caddyfile
sudo ss -ltnp 'sport = :443'                  # should be caddy
```

If the Caddyfile is not AFT's, or something else (nginx, an old Caddy) is in front, run the installer
again, which writes the Caddyfile, or copy the `header_up X-Forwarded-For {remote_host}` line from
`deploy/Caddyfile.template` into your own config and reload Caddy (`sudo systemctl reload caddy`).
If every visitor shows a Cloudflare IP instead, tick **Behind the Cloudflare proxy** on the domain.

**The setup link does not open.**
Port 80 must be open in UFW and in your provider's firewall. Check `sudo ufw status` and
`curl -I http://SERVER_IP/admin/` on the server. A link works once: run `sudo aft setup-token`
for a new one. If it says an administrator already exists, sign in at `/admin` instead.

**A domain stays at "awaiting DNS".**
The A record does not point to this server yet, or DNS has not propagated (`dig +short DOMAIN`). The
domain row shows what AFT sees. With Cloudflare's proxy on, tick **Behind the Cloudflare proxy**.

**Certificate error on a domain.**
Ports 80 and 443 must be open to the internet. Let's Encrypt limits repeated certificates for the
same domain, so wait an hour before retrying many times. Caddy's log has the reason:
`sudo journalctl -u caddy -n 200`.

**"AFT did not start" at the end of the install.**
Read the services' logs: `sudo journalctl -u aft-api -u aft-router -u aft-worker -n 100`. Usual
causes: PostgreSQL or Redis not running (`systemctl status postgresql redis-server`), or another
program on port 4000 or 4100.

**`aft: cannot read /etc/aft/aft.env (run as root?)`.**
Run the command with `sudo`.

**Clicks do not appear in reports.**
Check `sudo aft status` (the worker must be active) and Maintenance → Status (click stream lag).
Clicks reach the reports within seconds when the worker runs.

**Conversions do not arrive.**
Check Maintenance → Logs → Postbacks: if the network's call is not there, the URL in the network is
wrong or blocked. If it is there with an error, the sub ID or postback key does not match.

**Countries are empty.**
Geo databases are not downloaded yet: Settings → Geo databases → Update.

---

## 10. Local development on a laptop

No Docker here either. Install natively:

| Software | Windows | macOS | Ubuntu |
|---|---|---|---|
| Node.js 22+ | nodejs.org installer | `brew install node` | NodeSource apt repository |
| PostgreSQL 16+ | EDB installer (runs as the `postgresql-x64-NN` service) | `brew install postgresql@17` | PGDG apt repository |
| Redis 7 | [Memurai Developer](https://www.memurai.com/) (Redis-compatible), or `redis-server` in WSL | `brew install redis` | `apt install redis-server` |
| Git | git-scm.com | included with Xcode tools | `apt install git` |

Then:

```bash
git clone https://github.com/sakshamdhyani/AFT.git
cd AFT
npm install
npm run check:services   # PostgreSQL and Redis reachable?
npm run db:setup         # asks for the PostgreSQL superuser password; creates the aft role,
                         # the aft and aft_test databases, and writes .env with secrets
npm run db:migrate
npm run db:seed
npm run dev
```

`npm run dev` starts the api on :4000, the router on :4100, the worker, and the web app at
<http://localhost:5173/admin/>. While no user exists, the api prints a setup link like
`http://localhost:5173/admin/setup?token=...` in the terminal; open it to create your admin.

Send a test click to the router directly: `curl -i http://127.0.0.1:4100/<campaign alias>`.
Postbacks go to `http://127.0.0.1:4100/<postback-key>/postback?subid=...&status=lead`.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | unit tests; database tests run too when `TEST_DATABASE_URL` is set (that database is wiped) |
| `npm run build` | type-checks and compiles everything, builds the web app |
| `npm run e2e` | end-to-end tests in Chromium, after `npm run build` (wipes the test database) |
| `npm run lint` / `npm run format` | ESLint / Prettier |
| `npm run db:reset` | drop and recreate the dev schema, migrate, seed (refuses in production) |

Notes:

- On Windows, a policy on some machines blocks native Node add-ons (`.node` files). AFT avoids
  them (Vite 7 with Rollup's WASM build, WASM argon2). Keep it that way when adding libraries.
- S2S postbacks to private addresses (such as a receiver on your laptop) are blocked unless you
  start dev with `S2S_ALLOW_PRIVATE=true`.
- The worker fetches ECB exchange rates on start, so it needs internet for non-base currencies.
- Without geo databases, country filters never match locally.

---

## 11. Where things live on the server

| Path | What |
|---|---|
| `/opt/aft/current` | link to the running release |
| `/opt/aft/releases/X.Y.Z` | unpacked releases (the three newest are kept) |
| `/etc/aft/aft.env` | settings and secrets (root and group `aft` only) |
| `/var/lib/aft` | data folder: landing pages, offers, geo databases, click buffer, update requests |
| `/var/backups/aft` | backups (root only) |
| `/etc/caddy/Caddyfile` | Caddy configuration written by the installer |
| `/etc/systemd/system/aft-*.service`, `aft.target` | AFT services |
| `/etc/postgresql/<version>/main/conf.d/90-aft.conf` | PostgreSQL memory settings |
| `/etc/redis/aft.conf` | Redis settings, included from `/etc/redis/redis.conf` |
| `/etc/sysctl.d/90-aft.conf` | kernel network settings |
| `/usr/local/bin/aft` | the `aft` command |

`APP_SECRET` and `ENCRYPTION_KEY` in `/etc/aft/aft.env` must never change: they sign links and
encrypt stored tokens. Back up that file.
