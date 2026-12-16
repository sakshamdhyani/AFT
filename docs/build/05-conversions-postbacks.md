# 05. Conversions and postbacks

## 1. Endpoints

```
GET|POST https://<any OK domain or server IP>/<postback_key>/postback?subid=...&status=...&payout=...
```

- `postback_key`: 8 random chars from settings (`postback.key`), rotatable. Wrong key → 404, logged as `error`.
- POST accepts `application/x-www-form-urlencoded` and JSON.
- Response: `200 OK` text, or the `return` param's value. Always 200 for accepted-but-ignored cases, so networks don't retry forever; the outcome is in Logs → Postbacks.
- Per-network postback URL (shown in the Affiliate Network modal) is the same endpoint with that network's preferred param names pre-filled, e.g. `?subid={aff_sub}&status={status}&payout={payout}&tid={transaction_id}`.

Pixel variant for local landings: `<img src="https://domain/<key>/postback?subid={subid}&status=lead">`.

## 2. Parameter normalisation

1. Apply aliases from Settings → Postback URL (`clickid`→`subid`, `type`→`status`, `profit`/`revenue`→`payout`, `transaction_id`→`tid`, `conversion_time`→`date`).
2. Required: `subid`, `status`.
3. Optional: `payout` (may be negative), `currency`, `tid`, `cost`, `date`, `sub_id_1..30`, `keyword`, `external_id`, `creative_id`, `ad_campaign_id`, `source`, `return`, training params `lead_status`, `sale_status`, `rejected_status`, `registration_status`, `deposit_status`, `trash_status`, `<customkey>_status`.

## 3. Status → conversion type

```
resolveType(status, trainingParams):
  for each training param <key>_status present:
      if status in split(value, ',') -> return type <key>
  for each conversion type ordered by position:
      if lower(status) in type.match_values -> return type
  return null   -> log 'unknown_status', stop
```

## 4. Processing (worker, consumer group on `conversions` stream)

```
1. Normalise params, resolve type. Unknown -> log, ack, stop.
2. Find click: derive date from subid -> query that partition (and the next one for edge cases).
   Not found -> log 'unknown_subid' (keep in a retry set for 10 min in case the click is still in the stream), stop.
3. Revenue: payout_from_param ? payout : offer.payout (cpa).  Convert currency -> base.
4. Lookup existing by (subid, tid or '') in conversion_keys.
   a. none -> INSERT conversion. result 'created'.
   b. exists, identical type+revenue -> 'duplicate' (no S2S re-fire).
   c. exists, different -> check transition allowed (prev.type.next_types empty or contains new type)
        allowed -> UPDATE, result 'updated'; not allowed -> 'rejected_transition', stop.
5. Update click fields from postback (sub_id_n, keyword, external_id, ...). Cost override:
   campaign cost_model cpa  -> click.cost = campaign.cost_value on first counted conversion
   cps                       -> only when type = sale
   revshare                  -> click.cost = revenue * value/100
   postback `cost` param     -> click.cost = cost
6. Rollups: apply delta (old type/revenue removed, new added) to stats_hourly (conversion date) and
   stats_hourly_by_click_date (click date).
7. Offer cap: cap_capacity increase -> INCR cap key; decrease -> DECR (min 0). Write offer_caps.
8. S2S: if type.send_s2s and (new or type changed): enqueue s2s jobs (§6).
9. Ad platform conversion APIs: enqueue for mapped integrations (§7).
10. postback_log row.
```

Everything runs in one DB transaction per postback (steps 3–7), keyed by subid with an advisory lock (`pg_advisory_xact_lock(hashtext(subid))`) so concurrent postbacks for the same click serialise.

## 5. Revenue buckets and counting

| Type | Counts in Conversions | Revenue bucket |
|---|---|---|
| lead | yes | hold |
| sale | yes | confirmed |
| rejected | no | rejected |
| registration | yes | registration |
| deposit | yes | deposit |
| trash | no | trash |
| upsell | yes | confirmed |
| custom | configurable | custom (own columns) |

"Revenue (all)" = sum of buckets where `in_revenue=true`.

## 5a. Custom conversion statuses

Besides the 7 built-in types, an admin can create their own statuses (for example `upsell`, `ftd`, `qualified_lead`, `refund`, `trial`). They use the same `conversion_types` table (02 §5) with `is_builtin=false`.

### Create (Settings → Conversion types → Add new)

| Field | Meaning | Column |
|---|---|---|
| Name | Shown in grids, e.g. "FTD" | `name` |
| Key | Slug used in URLs and macros, e.g. `ftd`. Lower-case letters, digits, `_`. Fixed after creation | `key` |
| Parameter values | The `status` values a network sends that mean this status, as chips: `ftd first_deposit 7` | `match_values` |
| Include in conversions | Counted in the Conversions total (and CR, CPA) or not | `in_conversions` |
| Include in revenue | Its payout is added to Revenue (all) or not | `in_revenue` |
| Revenue bucket | Which revenue column it adds to: confirmed, hold, or its own column | `revenue_bucket` (`custom` = own column) |
| Send postback to traffic source | Fires S2S postbacks for this status | `send_s2s` |
| Offer capacity | Raises, lowers or leaves the offer's daily cap count | `cap_capacity` |
| Next statuses | Which statuses a conversion can move to from this one (empty = any) | `next_types` |

Validation: a parameter value can belong to only one type (unique across all types, case-insensitive), so a status is never ambiguous. Built-in types can't be deleted; only their values and flags can be edited. Deleting a custom type is blocked while conversions use it; it can be disabled instead (values stop matching, old data stays).

### Mapping network values
Resolution order is §3: the per-request training params first (`ftd_status=first_deposit,7` works for any custom key as `<key>_status`), then each type's parameter values. Example: a network sends `status=first_deposit`, and that value is a chip on the "FTD" type, so the conversion is stored with `type_key='ftd'`.

The affiliate network modal shows the postback URL with a hint listing every custom key's `<key>_status` training param.

### Reports and columns
Every type (built-in or custom) automatically adds two metrics to the registry (06 §1): `conv_<key>` "<Name>" and `rev_<key>` "<Name> (revenue)". They appear in the Columns selector with a grey "Custom" suffix and work in grids, the report builder, trends, dashboard tiles and custom metric formulas (e.g. `cost / conv_ftd` for cost per FTD). No migration is needed because rollups store per-type counts and revenue in jsonb keyed by type key.

### Traffic source postbacks
- A traffic source's and a campaign postback's "Statuses" multi-select lists custom types too, so you can send only FTDs back to the source.
- The `{status}` macro renders the type key (`ftd`). To send a source-specific name, use the per-postback status rename map: `{"ftd":"Purchase","lead":"Lead"}` (stored on `campaign_postbacks.status_map` and `traffic_sources.s2s_status_map`, jsonb, default `{}`).
- Ad platform integrations (§7) get a mapping row per type, e.g. FTD → Facebook `Purchase`.

### API
`GET/POST/PATCH/DELETE /conversion-types` (03 §3). `POST` body: `{name, key, match_values, in_conversions, in_revenue, revenue_bucket, send_s2s, cap_capacity, next_types}`.

### Tests
- Value conflict between two types is rejected.
- Postback with a custom value creates the right type; with `<key>_status` training param too.
- New type's columns appear in the metric catalogue without restart; grids show correct counts and revenue.
- S2S fires only for the statuses selected on the postback, with the renamed status.

## 6. S2S postbacks to traffic sources

Targets for one conversion:
1. Traffic source `s2s_postback_url` if the type is in `s2s_statuses`.
2. Each active `campaign_postbacks` row whose `statuses` include the type.

Job: `{conversion_id, target, url_template, method}`
- Render macros with click + conversion context (`{external_id}`, `{status}`, `{payout}`, `{revenue}`, `{conversion_time}`...). `{status}` goes through the target's status rename map (§5a).
- HTTP with timeout = "S2S postback timeout" (Settings → Main, default 10 s).
- Retries: 5 attempts, backoff 1 m, 5 m, 30 m, 2 h, 6 h on network error or 5xx.
- Dedup key: `s2s:<conversion_id>:<target>:<type>`; a duplicate postback never re-sends.
- Every attempt written to `s2s_postback_log`.

## 7. Ad platform conversion APIs (Integrations)

Built as worker plugins with one interface:

```ts
interface ConversionSink {
  provider: string;
  send(account: IntegrationAccount, conv: ConversionCtx): Promise<SinkResult>;
}
```

- **Facebook Conversions API**: account has Pixel ID + access token; event mapping per conversion type (e.g. lead → `Lead`, sale → `Purchase`); sends `event_time`, `action_source: website`, `fbc/fbp` if captured as params, hashed fields only if the user supplies them, `value` + `currency`. Graph API version is a setting on the account.
- **Google Ads offline conversions** and **TikTok Events API**: same pattern, phase 7.
- Use proxy option: per-account HTTP proxy URL.

## 8. Cost import (Integrations)

`CostSource` plugins pull spend per ad campaign per hour:
- **Facebook costs**: Marketing API insights by `campaign_id` (and `adset`/`ad` if the campaign's `ad_campaign_id` param carries them), interval per account (default 20 min), last 3 days re-synced each run (FB revises numbers).
- Mapped to AFT campaigns via `campaign_ids` on the account and the `ad_campaign_id` click field.
- Written to `cost_imports`, then rollup cost for those hours is replaced by imported cost, spread across clicks proportionally for click-level cost.

## 9. Currency

- Base currency from Settings → Main.
- Worker fetches rates twice a day from a free source (ECB reference rates XML, `https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml`, cross-computed to the base). Check the network allowlist on the server; installer documents this host.
- Stored originals on each conversion so a base-currency change can re-compute.

## 10. Import conversions (Maintenance)

CSV columns `subid,status,payout,tid,date` (header optional). Each row goes through the same pipeline with `source='import'`. Results table: row, result, message. This is the supported way to change a conversion (e.g. mark it rejected).

## 11. Edge cases checklist

- Postback before the click is flushed from the stream → retry set (step 2).
- Same subid, many tids → many conversions (upsells, rebills).
- Negative payout (chargeback) → stored as negative revenue.
- Status transition rules prevent sale → lead downgrades if configured.
- Offer deleted → conversion still recorded (offer id kept).
- Click older than retention → `unknown_subid`.
