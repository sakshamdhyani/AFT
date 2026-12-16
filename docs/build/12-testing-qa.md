# 12. Testing and QA

## 1. Layers

| Layer | Tool | What |
|---|---|---|
| Unit | Vitest | `packages/engine` (every filter type, masks, regex, flow selection in both rotation modes, bindings, caps chain, macros incl. encoding contexts, cost models, subid encode/decode), metric formulas, custom metric parser, permission predicates, postback status resolution |
| Property tests | fast-check | weighted pick distribution within tolerance; mask→regex equivalence; subid sortability |
| DB integration | Vitest against a local test database (`aft_test`) on the native PostgreSQL and Redis | migrations up from empty; grid queries vs hand-computed fixtures; rollup deltas on conversion updates; partition creation and retention |
| API contract | Vitest + supertest | every endpoint: auth, validation errors, permission scoping (member sees only selected items, hidden metrics rejected) |
| Router integration | autocannon + fixtures | end-to-end click → stream → worker → rollup → grid numbers match |
| E2E | Playwright | setup wizard, create source/network/offer/landing/campaign, open campaign URL, LP click, fire postback, see conversion in grid and logs, S2S received by a mock server |
| Load | k6 | 2,000 rps sustained 10 min on 4 vCPU: p99 < 15 ms router, zero dropped events, stream lag < 5 s |
| Security | OWASP ZAP baseline on admin; zip-slip and SSRF unit tests; `npm audit` | |

## 2. Golden fixtures
`fixtures/campaigns/*.json` with compiled configs and `fixtures/clicks/*.ndjson` inputs + expected flow/landing/offer. Used by engine tests and by Simulate traffic regression tests, so a refactor of the engine cannot silently change routing.

## 3. Numbers correctness
A reconciliation test generates 100k synthetic clicks and 5k postbacks with known outcomes, then asserts every metric in the catalogue for grids, reports (rollup path and raw path), trends and exports agree to the cent.

## 4. Release checklist
- [ ] Migrations tested on a copy of a production-sized DB (10M clicks)
- [ ] Load test passed on reference box
- [ ] Installer tested on fresh Ubuntu 22.04 and 24.04, amd64 and arm64
- [ ] Update path from previous version with rollback test
- [ ] Backup → restore drill
- [ ] Changelog and docs updated
