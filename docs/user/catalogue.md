# Offers, landings, networks and sources

Each of these has a grid with statistics for the chosen period, groups, bulk actions and an archive
(deleted items can be restored from **Maintenance → Archive**).

## Traffic sources

Where you buy traffic. Templates exist for common platforms. Fields:

- **Parameters**: which link parameter carries the external click ID, keyword, cost and sub IDs, and
  the platform's placeholder for each (for example `fbclid`, `{{adset.id}}`). Campaigns copy them.
- **Postback URL**: AFT calls it when a conversion arrives (S2S), with macros such as
  `{external_id}`, `{payout}`, `{status}`. Choose which conversion types to send.

## Affiliate networks

Where offers come from. The template adds the parameter the network expects the click ID in
(for example `aff_sub={subid}`) to every offer of that network. The network page shows the postback
URL to configure on the network side.

## Offers

- **Offer URL** with `{subid}` where the network wants the click ID (or let the network's offer
  parameters add it). Types: redirect, local (upload a ZIP), preload, action.
- **Payout**: CPA (per conversion, used when the postback has no payout) or CPC (per click), with
  currency. Revenue from postbacks in other currencies is converted with daily exchange rates.
- **Countries**, **daily cap** with an alternative offer when the cap is reached, and **values**
  usable as `{offer_value:NAME}`.

## Landing pages

A page shown before the offer: a URL, a ZIP uploaded to AFT (served from your domain, macros work in
HTML files) or an action. Put `{offer}` where the visitor should click through to the offer; AFT
records the landing click and picks the offer.
