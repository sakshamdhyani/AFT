# Domains and SSL

## Adding a domain

1. At your DNS provider, create an **A record** for the domain (or subdomain) pointing to the server
   IP (and an AAAA record for IPv6 if the server has one). If the domain uses Cloudflare or
   Namecheap DNS and the account is connected in Integrations, press **Create A record** on the
   domain's help panel instead.
2. **Domains → Create**: enter one or more domains, choose the index page (the campaign shown at
   `/`), whether crawlers are allowed, whether the admin panel may open on it, and HTTPS-only.
3. AFT checks that the domain reaches this server, then a certificate is issued automatically
   (Let's Encrypt, through Caddy). Statuses: awaiting DNS → requesting certificate → OK.

**Intercept 404** sends unknown paths to the index page.

## Behind Cloudflare

With the Cloudflare proxy (orange cloud) on, set SSL mode to **Full** and tick **Behind the
Cloudflare proxy** on the domain, so AFT reads the visitor IP from Cloudflare's header.

## Problems

- **Awaiting DNS** for long: the A record does not point to this server yet, or DNS has not
  propagated. The domain row shows what AFT sees.
- **Error** on the certificate: ports 80 and 443 must be open, and Let's Encrypt has rate limits on
  repeated certificates for the same domain.
