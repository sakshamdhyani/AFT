# AFT Click API clients

Small, dependency-free clients for the **Server client** tracking method (Campaign → Integration →
Tracking method). Your own server asks AFT where each visitor should go, then redirects them, shows
AFT's page, or shows your own page when AFT says to keep the visitor.

| File                                         | Needs                            |
| -------------------------------------------- | -------------------------------- |
| [`node/aft-client.mjs`](node/aft-client.mjs) | Node.js 18+ (built-in `fetch`)   |
| [`php/AftClient.php`](php/AftClient.php)     | PHP 7.4+ with the curl extension |

Both send the visitor's IP, user agent, referrer, language and query string to
`https://<tracker>/click_api/v3?token=<campaign API token>`, keep AFT's visitor code in the `_aftv`
cookie (so uniqueness works), and give up after 5 seconds so your page still shows if AFT is down.

The answer:

```json
{
  "subid": "0Q3G7Y2M4N8P5R6T",
  "campaign_id": "12",
  "flow_id": "33",
  "landing_id": null,
  "offer_id": "7",
  "action": { "type": "redirect", "redirect_type": "http302", "url": "https://..." },
  "is_bot": false,
  "is_unique_campaign": true,
  "visitor_code": "…",
  "info": { "country": "DE", "device_type": "mobile", "os": "Android", "browser": "Chrome" }
}
```

`action.type` is `redirect` (with `url`), `html` or `text` (with `body`: meta/JS redirect pages and
local landing pages), or `none` (keep the visitor on your page, e.g. a bot sent to a "do nothing" flow).

For pages where you cannot run server code use the **JS script** method instead:

```html
<script src="https://track.example.com/js/aft.js" data-campaign="campaign-alias" async></script>
```

Add `data-mode="links"` to only point the page's `a[data-aft]` links at the offer instead of redirecting.
