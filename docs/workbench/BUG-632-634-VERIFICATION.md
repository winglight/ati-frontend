# BUG-632 / BUG-634 verification

## Implemented

- News: remove subtitle/provider labels from list items, align title and refresh, remove headline pill border, show refreshing relative ages with exact timestamp on hover.
- News details: render available feed text, preserve multi-paragraph text and original-source link; explicitly identify headline-only/duplicate-title bodies. Existing abort, retry, Escape and backdrop behavior retained.
- Strategy inspector: exclude zero/nonfinite quantity position rows; preserve short positions. Count active orders using the native API exclusion set (cancelled/inactive/rejected), including filled orders and exact deployment matching.
- Metrics: propagate REST/WS quality codes without raw ledger details; preserve unavailable PnL instead of inventing zero. Continue requesting the selected deployment when search/pagination hides its card. A per-deployment revision prevents an older successful REST response from overwriting newer WS metrics even without updatedAt.

## Actual source check

FinancialJuice RSS was fetched read-only on 2026-11-10. Of 100 items, 8 had nonempty description and none had content:encoded. All had original links. Backend already extracts these fields and serves `/market/news/articles/{article_id}`. Most source items really are headline-only. One public article URL returned HTTP 403, so additional article-page text is not verified and no access restriction was bypassed.

## BUG-634 unresolved production evidence

Backend daily metrics and frontend use America/New_York. Daily metrics use strict performance-ledger net realized PnL. Missing ledger evidence, including older relevant issues, can legitimately return null despite completed trading; incomplete currency/fee evidence can also prevent a net value. This is a verified code path, not proof of the incident's actual issue.

No authenticated trading-runtime session was available. The provided ati.broyustudio.com URL showed a public Studio marketing/login page; the existing cloud browser session was Strategy Studio, not Trading System. No trading, broker/account switching, new login, deployment or service restart was performed. To finish BUG-634, inspect the affected deployment's daily-metrics quality/error response in the correct runtime, then repair its demonstrated cause. Do not mark the whole bug resolved based on these synthetic tests.

## Validation

- Typecheck and production build passed (existing bundle-size warning).
- Full source lint passed.
- Test TypeScript compilation passed after correcting an existing fixture's incomplete-type assertion.
- 195 compiled frontend test files and indicator lifecycle/incremental tests passed in the aggregate run. Final changed-component/API tests passed separately, including REST delivery, WS quality/recovery, active filled-order counting, zero/short positions, hidden selection and old-REST/new-WS race.
- Aggregate `npm test` remains blocked in the pre-existing session-subscription mocks: missing strategyCardSymbol; after a local diagnostic stub correction, missing useOrderDeploymentNames was also exposed. Those unrelated fixture corrections are not shipped. A stub for the newly imported quality-code helper is included.
- Chromium browser verification could not launch: socket() Operation not permitted, including the approved expanded execution attempt. `tests/workbench/news-inspector-check.cjs` is supplied for the normal browser-capable QA environment; no browser screenshot pass is claimed.
- No production verification or deployment performed.
