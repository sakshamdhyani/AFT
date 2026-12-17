# Getting started

## 1. Install

You need an Ubuntu 22.04/24.04 or Debian 12 server with 2 GB of RAM or more and ports 80 and 443 open.
Log in as root (or a sudo user) and run:

```bash
curl -fsSL https://raw.githubusercontent.com/sakshamdhyani/AFT/main/deploy/install.sh | sudo bash -s -- --acme-email you@example.com
```

The installer sets up Node.js, PostgreSQL, Redis and Caddy as ordinary system services (no Docker),
installs the latest AFT release, starts it and prints a one-time link:

```
http://203.0.113.10/admin/setup?token=...
```

Full requirements, what the installer does, installing on a server that already ran other apps,
and troubleshooting: [Install and requirements](../INSTALL.md).

Useful flags: `--public-ip` when the server has several addresses, `--data-dir` to keep landing
pages and backups elsewhere, `--staging` to test certificates against Let's Encrypt staging.

## 2. First administrator

Open the link, choose a login and a password of at least 10 characters. You land on the dashboard.
Lost the link? Run `sudo aft setup-token` on the server for a new one (it works until an
administrator exists).

Recommended next: Profile → **Two-factor sign-in** (see [Settings and users](settings.md#two-factor-sign-in)).

## 3. Add a domain

Campaign links should use your own domain, not the server IP.

1. Point an A record for the domain (for example `track.example.com`) to the server IP at your DNS
   provider. With Cloudflare or Namecheap connected under Integrations, AFT can create it for you.
2. **Domains → Create**, enter the domain and save. AFT checks the DNS, then Caddy gets a
   certificate. The status turns to **OK** within a minute or two.

Details: [Domains and SSL](domains.md).

## 4. Geo databases

Country, region, city, ISP and mobile operator detection need geo databases. Open
**Settings → Geo databases**, follow the instructions for each database and press **Update**.
Until then every click shows an empty country.

## 5. Catalogue

Create what the campaign will use (all under the left menu):

1. **Traffic source**: where you buy traffic. Start from a template (Facebook, Google, TikTok…) so the
   tracking parameters and the source postback are filled in.
2. **Affiliate network**: where the offers come from. Templates add the right sub ID parameter.
3. **Offer**: the URL the network gave you, with `{subid}` where the network expects the click ID,
   for example `https://network.example/?aff_sub={subid}`. Set the payout.
4. **Landing page** (optional): a pre-lander, either a URL or a ZIP you upload.

See [Offers, landings, networks and sources](catalogue.md).

## 6. Campaign

**Campaigns → Create**: name, traffic source, domain. AFT gives the campaign an alias and a link like
`https://track.example.com/a1b2c3d4`. Add a flow with your landing pages and offers (or just offers)
and save. Paste the campaign link, with the source's parameters, into the ad platform.

## 7. Postback

In the affiliate network, set the postback (S2S) URL. Find yours on the affiliate network's page
(**Postback URL**); it looks like:

```
https://track.example.com/<postback-key>/postback?subid={aff_sub}&status={status}&payout={payout}
```

Replace the `{…}` placeholders with the network's own macros.

## 8. Test it

- **Maintenance → Simulate** runs a click through the router without recording it and shows which
  flow, landing and offer it would get.
- Open the campaign link in a browser; the click appears in **Reports → Clicks** within seconds.
- Send a test postback with the sub ID from that click:
  `https://track.example.com/<postback-key>/postback?subid=<sub ID>&status=lead`. It appears in
  **Reports → Conversions** and on the campaign row.
