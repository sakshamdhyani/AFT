# Integrations

**Integrations** (administrators) connects ad platforms and DNS providers. Credentials are stored
encrypted and never shown again; leave a secret field empty when editing to keep it.

| Provider | Does |
|---|---|
| Facebook Ads | Imports spend by campaign and hour (Marketing API). |
| Facebook Conversions API | Sends conversions to a pixel with the click's `fbclid`. |
| Google Ads | Imports spend by campaign and hour; uploads conversions with the `gclid`. |
| TikTok Ads | Imports spend by hour; sends conversions to the Events API with the `ttclid`. |
| Cloudflare, Namecheap | Create the A record for a domain. |

## Costs

An account imports spend for the last three days every 10–1440 minutes (you choose). Spend for an ad
platform campaign and hour is spread evenly over AFT's clicks with that **ad campaign ID** in the
same hour, replacing their cost. Map the ID in the traffic source parameters (for example
`{{campaign.id}}` on Facebook). Spend with no matching clicks is shown on the account as unmatched.
Limit an account to some campaigns, or leave it for all.

## Conversions

Map AFT conversion types to the platform's events (for example sale → Purchase). Conversions are
queued, sent with retries and listed in Maintenance → Logs → S2S postbacks.

## Proxy

All integration requests can go through an HTTP proxy (Integrations → Proxy).
