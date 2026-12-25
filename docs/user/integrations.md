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

## Ad set rules

Ad set rules pause Facebook ad sets that cost too much, and send an alert to Telegram. Set them in a
campaign's **Ad set rules** tab:

| Field | Meaning |
|---|---|
| Facebook account | A Facebook costs account. Its token needs `ads_read` and `ads_management`. |
| CPL_LIMIT | Highest cost per lead, in AFT's base currency. |
| COST_LIMIT | Spend at which the ad set is judged, in AFT's base currency. |
| Numbers from | Today (default), yesterday, the last 3 days or the last 7 days, in the ad account's time zone. |
| Ad set ID is in | The click field the traffic source fills with the ad set ID. The Facebook template puts `{{adset.id}}` in `sub_id_1`. |
| Conversions counted as leads | Conversion types that count as leads (lead and sale by default). |

On every check AFT reads spend per ad set from Facebook and counts leads from postbacks, matched to
the ad set through the click. An ad set is paused only when **spend ≥ COST_LIMIT and CPL ≥
CPL_LIMIT**. If only one is reached, it keeps running. With no leads, CPL counts as infinite, so an
ad set with no leads is paused once its spend reaches COST_LIMIT. Leave one limit empty to use only
the other.

| Example (CPL_LIMIT 2.50, COST_LIMIT 3.00) | Result |
|---|---|
| Spend 3.00, 0 leads | Paused |
| Spend 6.00, 2 leads (CPL 3.00) | Paused |
| Spend 2.60, 1 lead (CPL 2.60) | Running: spend under COST_LIMIT |
| Spend 8.00, 4 leads (CPL 2.00) | Running: CPL under CPL_LIMIT |

Ad accounts can use any currency (USD, INR, VND…). Spend is converted to AFT's base currency before
it is compared, with daily rates. Without a key these come from the ECB, which does not publish every
currency (VND, for example). For 170+ currencies, add a free exchangerate.host access key under
**Settings → Rules and alerts → Ad account currencies**; AFT uses one request a day. You can also add a
rate there by hand, as the value of one unit in the base currency; it is used instead of the daily one. An ad account without a rate is not checked, and its rule shows the
error. Alerts, the tab and the action log show spend in both currencies.

An ad set belongs to the campaign when its ID was clicked in the last 30 days, or when its Facebook
campaign sent clicks to the campaign (so an ad set with spend and no clicks is still covered).
Others are never touched.

AFT pauses only active ad sets, and each one at most once a day. A paused ad set stays paused until
an admin turns it back on, with **Turn on** in the tab or in Ads Manager. AFT then leaves it running
for the rest of that day. **Check now** runs the campaign's rule at once.

**Settings → Rules and alerts** sets how often rules run (every 20 minutes by default, 5–1440), a
switch for all rules, and the one Telegram bot that sends every alert: create it with @BotFather,
add it to your group or channel, and save its token and the chat ID. **Send test message** checks
it. **Maintenance → Ad set rule actions** lists every pause, failed pause and resume, with the
numbers the rule saw and whether the alert was sent. A failed pause is alerted once a day and
retried on every check. When the account's Facebook token has expired, Telegram gets a message on every
check until a new token is saved. When Facebook reports high API usage, AFT waits before the next check.
