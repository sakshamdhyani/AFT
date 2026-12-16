# 04. Click engine (router)

Lives in `apps/router` (I/O) and `packages/engine` (pure logic). Same engine powers live clicks, the Click API, Simulate traffic and the campaign traffic log.

## 1. Pipeline

```
request
  │
  ├─ 1. resolve       host + path -> campaign (or index campaign / 404 / robots / lander / postback)
  ├─ 2. parse         query -> canonical params via source+campaign parameter names and global aliases
  ├─ 3. enrich        geo, ISP/ASN, proxy, UA -> device/os/browser, language, referrer, search engine, keyword
  ├─ 4. classify      bot flag + reason; uniqueness (campaign/flow/global); visitor_code (cookie)
  ├─ 5. select flow   forced -> regular (position|weight, bindings) -> default -> do_nothing
  ├─ 6. execute       schema: landing/offer pick (caps, shares, binding) | redirect | action
  ├─ 7. render        macros in URL/HTML, append network offer_params
  ├─ 8. record        cost calc, XADD click event, set cookie, write traffic-log lines (sampled)
  └─ 9. respond       302 / HTML / text / 404 / proxied body
```

Each stage is a function `(ctx) => ctx` so tests can run them alone. `ctx.log: string[]` collects the "why" lines shown in Log and Simulate (for example `Flow #33 "DE mobile": filter Country is "DE" passed`).

## 2. Stage 1: resolve

1. Host lookup in `cfg:domains`. Unknown host → treat as the server IP (default domain behaviour) if the request is for the IP, else 404.
2. Path:
   - `/` → domain `index_campaign_id`, else 404 (or blank 200, setting).
   - `/robots.txt` → `Disallow: /` when `allow_indexing=false`, else `Allow: /`.
   - `/admin*` on a domain with `admin_access=false` → 404.
   - `/lander/...`, `/offer/...`, `/lp/...`, `/:key/postback`, `/click_api/...` → their handlers.
   - `/:alias` → campaign by alias. Not found and domain has `intercept_404` → index campaign, else 404.
3. Campaign disabled → index campaign of that domain, else 404.
4. `https_only` and request is HTTP → 301 to HTTPS (Caddy can do this per host, but the router checks too).
5. Prefetch requests (`Purpose: prefetch`, `Sec-Purpose: prefetch`) → 204 when "Ignore prefetch requests" is on, nothing recorded.

## 3. Stage 2: parse

- Merge source `parameters` with campaign overrides. For each canonical field (`keyword`, `cost`, `currency`, `external_id`, `creative_id`, `ad_campaign_id`, `source`, `sub_id_1..30`) read the query param named in `name`.
- Global aliases (Settings → Main) map additional names (`utm_term` → `keyword`).
- Remaining params go to `params` (kept for `{param_name}` macros and the Parameter filter).
- `cost` from URL is used when `cost_model='auto'` or `cost_from_param=true`; `currency` converts with `exchange_rates`.

## 4. Stage 3: enrich

| Field | Source |
|---|---|
| IP | Trusted proxy chain: `CF-Connecting-IP` only if `cloudflare_proxy`; else `X-Forwarded-For` last hop added by Caddy |
| country, region, city | field-source DB (07 §5) |
| isp, asn, operator, connection_type | ISP DB |
| is_proxy | proxy DB + `Via`/`Forwarded` headers |
| device_type, brand, model, os, os_version, browser, browser_version | UA parser (cached in an LRU keyed by UA string, 50k entries) |
| language | first tag of `Accept-Language` |
| referrer, is_empty_referrer | `Referer` header (or `se_referrer` from the JS tracker) |
| search_engine, keyword | parse referrer host against a search-engine table; keyword from its `q` param when not supplied |
| site | referrer host or `utm_source` |

Geo readers are memory-mapped and synchronous (microseconds per lookup).

## 5. Stage 4: classify

### 5.1 Bot and fraud flag (stats hygiene)
A click is flagged `is_bot=true` with the first matching reason:

1. **Known crawler UA**: `isbot` patterns + bundled generic list (search engine crawlers, uptime monitors, SEO tools, HTTP libraries such as curl/python-requests/Go-http-client, headless browser signatures) + user signatures from Settings → Bot lists.
2. **Empty UA** when "Consider empty user-agent as a bot" is on.
3. **Bot IP ranges**: bundled generic data-centre/hosting ranges (from public cloud provider published ranges) + user ranges. Lookup via a sorted range array with binary search (built at config load).
4. **Geo DB bot flag** where a DB supplies one.
5. **Spam referrers** when "Enable Spambot list" is on.

What the flag does:
- Counted in `Bots` / `Bot %` columns.
- "Skip bot traffic in cost updates" excludes them from cost.
- Usable in flow filters (`Bot is / is not`) so users can drop invalid traffic with a 404 / Do nothing flow, or keep it out of offers they pay per click on.

**Not included:** no bundled lists of ad-platform or moderation IPs, ASNs or user agents, and no template flow that serves a separate page to ad reviewers. See the scope note in [00-README](00-README.md).

### 5.2 Uniqueness
Visitor key by `uniq_method`:
- `ip` → `sha1(ip)`
- `ip_ua` → `sha1(ip + ua)`
- `param` → `sha1(value of uniq_param)`

If cookies are on and the `_aftv` cookie holds a visitor code, it is used in addition: unique only if both cookie and key are new (prevents IP-sharing undercount on mobile carriers while catching repeats).

Redis keys with TTL = `uniq_ttl_hours` from the first click (`SET NX EX`, not refreshed):
```
u:c:<campaign>:<key>      campaign uniqueness
u:f:<flow>:<key>          flow uniqueness (checked after flow pick)
u:g:<key>                 global uniqueness (TTL from settings, default 24h)
```
All three are one pipelined round trip. GDPR mode forces cookies off.

### 5.3 Visitor code
16-char random id stored in cookie `_aftv` (1 year, `SameSite=Lax`, `Secure`) when "Enable tracking cookies" is on. Used for bindings and `{visitor_code}`.

### 5.4 Worked example: send bots and blocked IPs to a 404

Goal: crawlers, scrapers, click-fraud scripts and IPs you have banned get a 404. Every other visitor goes through the normal flows. This keeps invalid traffic off the offer and out of paid-click counts.

**1. One-time setup**
- Settings → Bot lists: keep "Enable additional User-Agent bot list" and "Enable Bot IP list" on. Optionally turn on "Consider empty user-agent as a bot" and "Skip bot traffic in cost updates".
- Reports → Black and White Lists → create list **"Blocked IPs"** (kind `ip`) and paste one IP, range or CIDR per line, e.g. IPs seen generating fake clicks in the Clicks log.

**2. In the campaign, create a forced flow** (Create Flow → Forced), placed at the top:

| Tab | Setting |
|---|---|
| Main | Name "Block bots & banned IPs", Type Forced, Position 1, ☐ Collect clicks off (keeps them out of stats entirely) or on (to see them as Bots) |
| Schema | Action → **404 Not Found** |
| Filters | Mode **OR**; `Bot` IS; `IP` IS, list "Blocked IPs" |

Stored as:
```json
{
  "name": "Block bots & banned IPs", "type": "forced", "position": 1,
  "schema": "action", "action": "not_found", "collect_clicks": true,
  "filter_mode": "or",
  "filters": [
    {"type": "bot", "negate": false},
    {"type": "ip",  "negate": false, "values": [], "lists": [3]}
  ]
}
```

**3. What happens per click** (traffic log lines):
```
Click 0Q3G7Y2M... ip=203.0.113.9 ua="python-requests/2.31"
  bot: yes (ua_list: python-requests)
  Flow #41 "Block bots & banned IPs" (forced): Bot is "yes" passed (OR) -> selected
  Action: 404 Not Found
```
```
Click 0Q3G7Y2N... ip=198.51.100.20 ua="Mozilla/5.0 (iPhone ...)"
  bot: no
  Flow #41 "Block bots & banned IPs" (forced): Bot is "no", IP not in "Blocked IPs" -> skipped
  Flow #42 "US mobile" (regular): Country is "US" passed, Device type is "mobile" passed -> selected
  Landing #5 (100%), offer picked after click
```

**4. Variants**
- "Do nothing" (blank 200) instead of 404.
- Add `Proxy` IS to the OR list to drop proxy/VPN traffic too, or `Limit clicks` on a separate flow to cap per-hour volume.
- Use `Uniqueness` IS NOT (scope campaign) to stop repeat clicks from the same visitor reaching a CPC offer.
- To protect a single offer instead of the whole campaign, put the same filters (negated, AND mode) on that offer's regular flow.

**5. Where to see the effect:** Bots / Bot % columns in the Campaigns grid, the flow's Clicks/Bots counters in the editor, and Clicks log filtered by Flow = "Block bots & banned IPs".

**Scope:** this is invalid-traffic blocking. The bundled lists cover generic crawlers, HTTP libraries and data-centre ranges, not ad-platform review systems, and the example is not a way to show ad reviewers a different page.

## 6. Stage 5: flow selection

```ts
function selectFlow(c: CompiledCampaign, ctx: Ctx): Flow | null {
  for (const f of c.forced) if (passes(f, ctx)) return f;

  if (c.rotation === 'position') {
    for (const f of c.regular) if (passes(f, ctx)) return f;
  } else {
    const bound = c.bindMode !== 'off' && ctx.binding?.flowId && c.regularById.get(ctx.binding.flowId);
    if (bound && passes(bound, ctx)) return bound;
    let pool = c.regular.slice();
    while (pool.length) {
      const f = weightedPick(pool, ctx.rng);       // weight 0 never picked
      if (passes(f, ctx)) return f;
      pool = pool.filter(x => x !== f);             // try another
    }
  }
  if (c.default && passes(c.default, ctx)) return c.default;  // default normally has no filters
  return null;                                      // -> do_nothing
}
```

`passes(flow)`:
- No filters → true.
- `and` mode: every filter true. `or` mode: any filter true.
- A filter result is `match(values) XOR negate`.
- Disabled flows are not in the compiled lists.
- `Limit clicks` filter increments `INCR lim:<flow>:<period-bucket>` only when every *other* filter passed, then compares to max.

### 6.1 Filter catalogue and matching

| type | Input | Match rule |
|---|---|---|
| `parameter` | `{name, values}` | exact on `params[name]`; supports `@empty` |
| `referrer` | values | masks `*` `?`, `/regex/`, `@empty` |
| `x_requested_with` | values | exact header value |
| `site` | values | masks |
| `keyword` | values | masks, regex, `@empty` |
| `search_engine` | values | exact |
| `ad_campaign_id`, `creative_id` | values | masks, regex |
| `empty_referrer` | — | boolean |
| `proxy` | — | `is_proxy` |
| `country` | codes, `geo_profile_ids` | set membership |
| `region`, `city` | values | case-insensitive exact |
| `ip` | values (`1.2.3.4`, `1.2.3.*`, `1.2.3.4-1.2.3.99`, CIDR, regex), `lists` (bw_list ids) | compiled into range array + regex list |
| `ipv6` | — | address is v6 |
| `operator`, `isp`, `connection_type` | values | masks |
| `uniqueness` | `scope: flow|campaign|global` | uniqueness flag |
| `bot` | — | `is_bot` |
| `browser`, `os` | values | exact (from parser vocab) |
| `browser_version`, `os_version` | `{op: '>=', version}` | semver-ish compare |
| `device_model` | values | contains, case-insensitive |
| `device_type` | values | exact |
| `user_agent` | values | exact or `/regex/` |
| `language` | values | primary subtag |
| `sub_id` | `{index, values}` | masks, regex, `@empty` |
| `date_between` | `{from, to, tz}` | |
| `timetable` | `{tz, schedule}` | weekday + hour ranges |
| `limit` | `{period: hour|day|total, max}` | counter (no negate) |

Masks compile to anchored regexes once at config compile time. User regexes are validated at save time and run with a length cap on input (2 KB) to avoid catastrophic backtracking; use `re2` (node-re2) for user-supplied patterns.

### 6.2 Compiled campaign config
The api compiles a campaign into a JSON snapshot the router can use without SQL:
```json
{
  "id": 12, "v": 37, "alias": "ab12cd", "state": "active",
  "rotation": "weight", "bindMode": "flows_landings_offers",
  "uniq": {"method":"ip_ua","cookies":true,"ttlH":24},
  "cost": {"model":"cpc","value":"0.05","currency":"USD","fromParam":false,"loss":"5"},
  "params": {...}, "source": {"id":2,"name":"Facebook"},
  "forced": [...], "regular": [...], "default": {...},
  "landings": {"5": {...}}, "offers": {"7": {...,"network":{"offerParams":"aff_sub={subid}"},"cap":{...}}}
}
```

## 7. Stage 6: execute schema

### 7.1 Landings & offers
1. If bound (`flows_landings` or deeper) and the bound landing is still active in this flow → reuse.
2. Else weighted pick among active landings by `share`. "Without landing" is a pseudo-entry with its own share.
3. **No landing** → pick offer now and redirect to it.
4. **Landing** → issue an **LP token** (signed, `HMAC(APP_SECRET)` over `subid|campaign|flow|landing|exp`, exp = "Expiration time for LP tokens"). The landing's offer link becomes `https://<host>/lp/<token>`.
   - `offer_select=before_click`: pick the offer now, store it in the token, so `{offer_name}` and `{offer_value:NAME}` render on the landing.
   - `after_click`: pick when the LP click arrives.
5. Landing type:
   - `local` → serve `DATA_DIR/landers/<folder>/index.html` with macros rendered (HTML only; no server-side code execution).
   - `redirect` → redirect with its `redirect_type`.
   - `preload` → fetch the URL server-side once (cached 5 min), inject `<base href>` and render macros.
   - `action` → run the action.
6. `lp_viewed=true` on the click.

**LP click** (`/lp/:token` or `/?_lp=1&_token=`): verify token, mark `lp_clicked_at`, pick offer (if not already), write an `lp_click` event, redirect.

### 7.2 Offer pick and caps
- Weighted pick by `share` among active offers in the flow, honouring binding.
- If the offer has `cap_enabled`, check Redis `cap:<offer>:<day-in-cap-tz>` against `cap_daily`. Over cap → use `cap_alt_offer_id` (follow the chain, stop on a loop or after 5 hops). No alternative → next offer by weight; none → flow's fallback = do_nothing.
- Final URL: offer URL + network `offer_params` (joined with `?`/`&`) → macro render.
- `payout_type=cpc` offers book revenue on click (written as a synthetic `sale` conversion with `tid='cpc'`).

### 7.3 Redirect types

| Type | Response |
|---|---|
| `http302` | `302 Location: url` |
| `meta` | 200 HTML `<meta http-equiv="refresh" content="0;url=...">` |
| `js` | 200 HTML with `location.replace(url)` + `<noscript>` meta fallback |
| `blank_referrer` | 200 HTML that opens the target via a meta refresh in a context with `Referrer-Policy: no-referrer` |
| `double_meta` | meta → AFT intermediate URL → meta → target |
| `form_submit` | auto-submitting `<form method=POST>` with params as hidden inputs |
| `iframe` | full-viewport iframe of the target |
| `curl` | server fetches target (10 s timeout, 5 MB cap, follow 3 redirects) and returns body; `<base>` injected |
| `remote` | server GETs the URL; response body is the final URL; then 302 |

Server-side fetches (`curl`, `remote`, `preload`) block private/loopback address ranges (SSRF guard) and run with a dedicated HTTP agent and concurrency limit.

### 7.4 Actions

| Action | Behaviour |
|---|---|
| `send_to_campaign` | Re-enter the pipeline at stage 5 with another campaign; `parent_campaign_id` set; max depth 3 |
| `not_found` | 404 with empty body |
| `show_text` | 200 `text/plain` payload |
| `show_html` | 200 `text/html` payload (macros rendered) |
| `do_nothing` | 200 empty body |

## 8. Stage 7: macros

`packages/engine/macros.ts` implements a single-pass tokenizer over `{name}` / `{name:arg}`. Unknown macros are left as-is. Values are URL-encoded when rendering into URLs, HTML-escaped when rendering into HTML (context passed by caller). Full list in UI spec §8.6; implementation notes:

- `{subid}`, `{visitor_code}`, ids and names: from ctx.
- `{offer}`: the LP click URL for the current token.
- `{country:lang}`: localized name via `Intl.DisplayNames`.
- `{keyword:charset}`: re-encode (utf-8 / windows-1251 / iso-8859-1) using `iconv-lite`.
- `{date:format}`, `{conversion_time:format}`: `date-fns` format with a safe pattern subset.
- `{random:min,max}`, `{sample:a,b,c}`: from ctx.rng (seedable for tests and Simulate).
- `{from_file:name}`: random line from `DATA_DIR/macro-files/name.txt` (cached).
- Any parameter alias `{utm_source}` → `params`.

## 9. Stage 8: record

### 9.1 Subid format
16 chars, Crockford base32: 8 chars = seconds since 2024-01-01 (good to ~year 3100) + 8 random chars. Sortable, no coordination, and the postback handler can derive the partition date from the subid alone.

### 9.2 Cost
| Model | Click cost |
|---|---|
| `cpc` | `value / (1 - loss/100)` |
| `cpuc` | same, only when `is_unique_campaign` |
| `cpm` | `value / 1000` |
| `cpa`, `cps`, `revshare` | 0 on click; set on conversion (05 §5) |
| `auto` | `cost` param (converted to base currency) |
| `none` | 0 |
Bots get 0 when "Skip bot traffic in cost updates" is on. Imported ad-platform costs (integrations) later overwrite hourly cost totals in rollups for the mapped campaigns.

### 9.3 Event write
`XADD clicks MAXLEN ~ 5000000 * json` with all click fields. When `collect_clicks=false` on the flow, nothing is written except counters. If Redis is unavailable, the router appends to a local NDJSON spill file (`DATA_DIR/spill/`) that the worker replays.

### 9.4 Traffic log
Every click's `ctx.log` is written to `traffic_log` only when the campaign's Log panel is open (Redis flag `tlog:<campaign>` with 10 min TTL) or for 1% sampling, keeping volume small.

## 10. Bindings
Redis hash `b:<campaign>:<visitorKey>` → `{flow, landing, offer}` with TTL = uniqueness TTL, refreshed on each click. Worker mirrors to `bindings` table hourly for Redis-restart recovery.

## 11. Tracking methods
| Method | How it works |
|---|---|
| Redirect link | Ad points at `https://domain/alias?...` (default) |
| JS script | Advertiser page includes `<script src="https://domain/js/aft.js" data-campaign="alias">`; script calls `/click_api/v3` via `fetch` with `se_referrer`, page title (as keyword when enabled) and query string, then applies the returned action client-side (replace links / redirect) |
| Server client | Customer's own server calls Click API v3 with `token`, visitor IP, UA, headers; a small PHP and Node client library is published in the repo |

All non-redirect methods require a domain with status `ok`.

## 12. Performance plan
- Compiled configs in a per-process LRU (10k campaigns).
- One Redis round trip per click (pipeline uniqueness + binding + limits + caps + XADD).
- No `await` on DB in the router.
- Benchmarks in CI with autocannon: 3,000 rps per core at p99 < 15 ms for 302 responses on a 4-core box.
