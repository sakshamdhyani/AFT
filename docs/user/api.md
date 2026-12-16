# API

## Admin API

Everything the panel does is available at `https://<your-domain>/admin/api/v1`. The full list is in
[api-endpoints.md](api-endpoints.md); the OpenAPI document is at `/openapi.json`.

**Authentication**: create a key in Profile → API keys and send it as a header:

```bash
curl -H "Api-Key: <key>" https://track.example.com/admin/api/v1/campaigns
```

A key has its user's permissions. Keys cannot change two-factor settings.

**Conventions**

- JSON in and out. IDs are strings.
- Errors: `{"error": {"code": "validation_error", "message": "...", "details": {"fields": {...}}}}`
  with 400, 401, 403, 404, 409, 422 or 429.
- Grids: `POST /<entity>/grid` with `range`, `columns`, `filters`, `sort`, `page`, `per_page`.
- Reports: `POST /reports/run` with a `definition` (`range`, `groupings`, `metrics`, `filters`,
  `conversion_date`).
- Rate limit: 600 requests a minute per client; sign-in 10 a minute per IP.

Example, yesterday's clicks and profit by campaign:

```bash
curl -H "Api-Key: <key>" -H "Content-Type: application/json" \
  https://track.example.com/admin/api/v1/reports/run \
  -d '{"definition":{"range":{"from":"2026-12-16","to":"2026-12-17","tz":"UTC"},"groupings":["campaign"],"metrics":["clicks","conversions","profit_confirmed"],"filters":[],"conversion_date":"conversion"}}'
```

## Click API

For campaigns with the **Server client** tracking method, your own server asks AFT where to send a
visitor:

```
GET https://<your-domain>/click_api/v3?token=<campaign API token>&ip=<visitor IP>&user_agent=<UA>&<link parameters>
```

The answer is JSON with the sub ID, the chosen flow, landing and offer, and the action to take
(redirect URL, HTML…). Ready-made clients for Node.js and PHP are in the repository's `clients/`
folder. Each token allows 6000 calls a minute by default (`CLICK_API_RATE`).

## Postbacks

See [Conversions and postbacks](conversions.md).
