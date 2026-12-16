# Conversions and postbacks

## Postback URL

Your postback URL is shown on each affiliate network page and in **Settings → Postback**:

```
https://<your-domain>/<postback-key>/postback?subid={subid}&status={status}&payout={payout}
```

Parameters (GET or POST):

| Parameter | Meaning |
|---|---|
| `subid` | Required. The sub ID AFT put in the offer URL. |
| `status` | lead, sale, rejected, registration, deposit, trash, upsell, or a value mapped to one of them in Settings → Conversion types. Default: lead. |
| `payout` | Revenue. Missing: the offer's payout is used. |
| `currency` | Currency of the payout, converted to your main currency. |
| `tid` | Transaction ID: several conversions for one click (for example upsells) when the network sends different IDs. |
| `cost` | Overrides the cost of the click. |

Parameter names can be aliased in Settings → Postback when a network cannot rename them.

A postback for an existing conversion updates it (lead → sale), following the allowed status changes
of each conversion type. Every postback, accepted or not, is listed in **Maintenance → Logs →
Postbacks** with the reason.

## Conversion types

**Settings → Conversion types** lists the statuses: which values match them, whether they count as
conversions and revenue (confirmed, pending, rejected), whether they are sent back to the traffic
source, and which status changes are allowed. You can add your own.

## Sending conversions to traffic sources

When a conversion arrives, AFT calls the traffic source's postback URL (S2S) if that conversion type
is enabled for it. Failed calls are retried. With Integrations, conversions also go to the Facebook
Conversions API, Google Ads and the TikTok Events API.

## Importing conversions

**Maintenance → Import conversions** takes a CSV of sub IDs and statuses (and optional payouts) for
networks that do not send postbacks.
