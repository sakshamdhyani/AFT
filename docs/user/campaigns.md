# Campaigns and flows

## Campaigns

A campaign is one link you put in ads. The grid shows clicks, conversions, revenue, cost, profit and
ROI for the chosen period; click a row to edit it, use the checkboxes for bulk actions (enable,
disable, move to a group, archive).

Main fields:

| Field | Meaning |
|---|---|
| Name, group | For you; groups filter grids and permissions. |
| Alias | The path of the link: `https://your-domain/<alias>`. |
| Domain | Which of your domains the link uses. |
| Traffic source | Fills the tracking parameters and sends conversions back to the source. |
| Cost model | How click cost is counted: CPC, CPuC (per unique click), CPM, CPA, CPS, RevShare, Auto (from a `cost` parameter in the link) or none. Imported ad-platform costs replace it (see [Integrations](integrations.md)). |
| Uniqueness | How a repeat visitor is recognised: by IP, by IP and user agent, or by a parameter; and for how many hours. |
| Binding | Return visitors get the same flow, landing page or offer they saw before. |
| Tracking method | Redirect (normal), JS script (the page loads `/js/aft.js`) or Server client (your own server calls the Click API). |
| Parameters | Which link parameters fill the sub IDs, external ID, keyword, cost and so on. Copied from the traffic source. |

The **Integrations** tab of a campaign shows which ad-platform accounts import its costs or receive its
conversions.

## Flows

Each campaign has a list of flows. For every click, AFT goes through them in order:

1. **Forced** flows: the first one whose filters match wins, even before regular flows. Use them to
   send bots, a blocked IP list or a specific country somewhere else.
2. **Regular** flows: all whose filters match are candidates; one is picked by position (first
   match) or by weight, as set in the campaign's rotation.
3. **Default** flow: used when nothing else matched. Every campaign has one.

A flow's **schema** says what the visitor gets:

- **Landing pages and offers**: a pre-lander, then an offer (or offers only). Each list has shares;
  "direct" sends a share of visitors straight to the offer.
- **Redirect**: a URL.
- **Action**: send to another campaign, show text or HTML, answer 404, or do nothing.

## Filters

A flow matches when all its filters match (each filter can be negated). Available filters:

Country, region, city, ISP, mobile operator, connection type, IP and IP ranges (IPv4 and IPv6),
device type, device model, OS and version, browser and version, language, user agent, referrer,
empty referrer, search engine, keyword, site, sub IDs, ad campaign ID, creative ID, any link
parameter, X-Requested-With, bot, proxy, uniqueness, date range, timetable (days and hours) and click
limits.

## Macros

Offer and landing URLs, and landing HTML, can use macros that are filled on each click:
`{subid}`, `{campaign_id}`, `{campaign_name}`, `{sub_id_1}`, `{sub_id_2}`…, `{external_id}`,
`{country}`, `{city}`, `{os}`, `{browser}`, `{device_type}`, `{keyword}`, `{traffic_source_name}`, any
link parameter by name, `{date:yyyy-MM-dd}`, `{random:1,100}`, `{sample:a,b,c}`, `{offer_value:NAME}`
and `{from_file:NAME}`.
On a landing page, `{offer}` is the link to the offer.

A parameter name set in the traffic source or the campaign parameters can be used as a macro, and
it wins over a built-in macro of the same name (as in Keitaro). The Facebook source names
Ad campaign ID `campaign_id`, so on its landings `{campaign_id}` is the campaign ID from the link
(`?campaign_id=1234` gives 1234). Without a parameter of that name, `{campaign_id}` is the AFT
campaign ID. `{subid}` is never replaced. `{param:NAME}` always gives link parameter NAME as it came
in, or an empty value when it is absent. Example landing URL for Facebook traffic:

```
https://lp.example.com/?subid={subid}&click_id={fbclid}&campaign_id={campaign_id}&adset_id={param:adset_id}&ad_id={param:ad_id}
```

## Testing and traffic log

- **Maintenance → Simulate** runs a made-up click (country, device, parameters…) through the router
  and shows each step.
- The campaign's **Traffic log** shows, for recent clicks, which flows were checked and why they
  matched or not.
