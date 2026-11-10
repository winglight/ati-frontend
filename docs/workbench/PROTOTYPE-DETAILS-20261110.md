# Prototype detail review — 2026-11-10

This follow-up uses the original desktop/mobile functional prototype (HTML SHA-256 `b4892bf7e69f45a45eee0646c90b8d349e2e923e1e564568a201595e245b0bcb`) and the latest annotated screenshots. The customized 34px account summary remains intentional. Production data, permissions, broker capabilities and native execution validations remain authoritative.

## Changes

- `/runtime/broker-adapters` is cached in the authenticated Redux session, including concurrent consumers and failures. Route mounts, dialog openings, token rotation and reconnects reuse it. A deliberate account/profile change can refresh it; logout clears it and rejects late responses.
- Saved watchlist symbols sit above the chart. Visible tabs subscribe to pushed prices; they do not request HTTP quotes or poll. The existing watchlist editor opens from the plus button.
- The chart toolbar uses compact timeframe/layout controls, a bounded symbol picker and an inspector toggle. One, two and four chart layouts retain independent chart state and resize to their available height.
- The bottom workspace has Positions & orders, Positions, Working orders, Fills and Events tabs; account/current strategy scope and Manual order. The old Active/PnL/symbol/strategy/Sync/Refresh row is removed from this workspace.
- Position and order records occupy a single visual row. Positions retain contract, direction, quantity, average cost, last price, ATR/timeframe, SL/TP and PnL. Orders retain status, filled/quantity, price/type, PnL/commission, entry/exit reason, strategy, time and native detail/cancel actions. Wide tables scroll internally rather than wrapping records into cards.
- Current strategy positions use verified allocation facts. Missing strategy PnL or attribution stays unavailable; matching symbols do not establish ownership.
- Event rows load only when their tab is visible. An optional workspace response includes only `id`, `deploymentId`, `eventName`, `severity`, `occurredAt`; event payloads and files are omitted.
- The full Trades page has Positions/All orders/Fills/Today’s performance tabs. Native advanced filters and bulk management remain in a dialog, retaining their original handlers.

## Page and dialog comparison

| Page | Review and corrections |
| --- | --- |
| Workspace | Watchlist/chart/inspector arrangement, compact summary, chart sizing, single-row tables, tabs and scope. |
| Strategies | Shared heading, actual status counts, compact rows, consistent positive/negative/zero colors. |
| Trades | Tab arrangement, shared table, native filters dialog, embedded native today report. |
| Screener | Definition/runtime layout and creation dialog retained; shared heading, fields and controls checked. |
| SPEC | Shared colors, compact metadata/statistics, semantic lifecycle badges; Risk/EE dismissal clears its deep-link flag so delayed reads cannot reopen it. |
| Reports | Shared heading/spacing and native account performance view, with no duplicate initial read on WebSocket open. |
| Calendar | Compact four-column filters, bounded calendar cells and explicit cell borders. |
| Risk | Shared page/dialog controls and original rule ownership/validation retained. |
| Exit Engine | Button rules scoped to its own page/dialogs; they no longer change unrelated screens. Application/template forms checked. |
| Audit | Seven native funnel stages fit the desktop row; shared headings and controls. |
| Help | Common help/documentation header remains correct when Guide is selected. |
| Settings | Account naming/management entries retained; common field borders and text tokens. |
| Logs | Shared heading/filter/form colors; existing explicit context/export reads retained. |

Shared theme aliases restore legacy form borders and consistent text colors. Indicator control focus/disabled styles are scoped, preventing cross-page overrides. EN/ZH catalogs include matching new keys. Backend strategy names, recorded events and user content remain original.

Real-container review opened 16 dialog families: manual order, watchlist management, configuration, notifications, logs, AI/MCP, New SPEC, deployment creation, Risk, EE, runtime baseline, Screener creation, exit application, exit template, trade filters and broker accounts. All fit the desktop viewport, dismiss with Escape and restore focus. The fixture suite additionally checks phone dialogs, outside dismissal, account chooser boundaries, order/position details and lazy detail reads. This is evidence for the exercised states, not a claim that every possible account capability or conditional form state was available.

## Query-only backend changes

The optional Orders `view=workspace` applies status membership **after** the existing authoritative ledger enrichment and before counting/pagination. This fixes legacy submitted rows that native enrichment already reports as Filled appearing under Working orders. Account/deployment filters remain server-side; no order, ledger or execution state is rewritten. Default responses retain their existing semantics.

The Orders WebSocket query carries the same workspace view and exact deployment scope. The event projection is applied only to successful explicit workspace GETs. Error responses and original full views remain intact.

## Validation

- ESLint, production build and 190 compiled frontend test files passed, plus chart lifecycle/incremental tests and both session/subscription suites.
- 70 targeted backend query/proxy tests passed.
- 72 market-data/latest-price/route/subscription tests passed, including unsupported-contract, missing-subscription fallback and supported-price provenance cases. Three stale assertions were updated to the current broker-neutral error reason and shared SDK canonical stop identifiers; runtime stream behavior was not changed for those assertions.
- Static inventory retains 17 routes and 25 dialog modules. Timers are catalogued; the new event timer only combines actual pushed invalidations and never schedules a periodic read.
- Browser fixtures: desktop 1440×800, 1440×1000, 1920×930 and four-chart fit; one-line rows; no document horizontal overflow; 120 seconds idle with **zero business HTTP reads**; phone English hydration/cross-tab language changes and six 375×812 dialogs passed.
- Real native login returned 200. Navigating 12 pages and opening 16 dialogs produced **one** broker-adapter request in total. Working/fill response membership and the five-field event projection were verified against real containers. No trading/configuration writes were made during acceptance.

Run `ATI_WORKBENCH_PREVIEW_URL=http://127.0.0.1:5173 npm run test:workbench` for synthetic regression against the existing frontend container, and `npm run test:workbench:live` for read-only local-container acceptance. The latter uses the existing loopback native login, saves private working screenshots under `/private/tmp/ati-live-parity-*` and blocks mutations other than login/session refresh. Real account screenshots and financial values are not checked into the repository. Aggregate evidence is in [prototype-details-verification.json](prototype-details-verification.json).

## Container delivery

The existing frontend container serves the rebuilt mounted `dist`; no host Vite process replaces it. API and Orders containers use the query overlay Dockerfiles in the parent repository. The Orders overlay validates the original query AST before replacing only that function, preserving unrelated runtime fixes. Deploy with the existing `ati-options/docker/compose.native.local.yml`, its saved runtime/config directories, and an image-only compose override; use `up -d --no-deps` for affected services only.

The public hostname returned HTTP 403 from the available review environment. Local container verification does not establish that the public deployment is accessible or updated.

## Reported MNQ latest-price 500

The active adapter was Alpaca Paper. MNQ contract qualification correctly rejected the unsupported asset class, but the latest-price route did not catch `BrokerCapabilityError`, turning that native rejection into HTTP 500. Both direct and missing-subscription fallback reads now preserve it as HTTP 409 with the original adapter message/code, consistent with the existing subscription capability contract. No unsupported quote is synthesized and no adapter is switched.

The market query overlay validates the baseline AST and replaces only `get_latest_price` in the existing market-data image. It was deployed to the existing `market-data-service` container with `--no-deps`. A real authenticated GET through `http://127.0.0.1:5173` returned 409 for MNQ with the Alpaca capability message and no price; TSLA returned 200 with a real price. This fixes the internal error; it does not add futures support to Alpaca.

The parent repository includes `docker/compose.workbench-queries.yml` for reproducing the three query image selections. From its root, after setting the existing `ATI_TRADING_RUNTIME_DIR` and `ATI_OPTIONS_NATIVE_CONFIG_DIR`:

```sh
docker build -f docker/Dockerfile.workbench-queries -t docker-backend:workbench-queries-20261110 .
docker build -f docker/Dockerfile.workbench-order-queries -t docker-orders-service:workbench-queries-20261110 .
docker build -f docker/Dockerfile.workbench-market-query -t docker-market-data-service:workbench-query-20261110 .
docker compose -f ../ati-options/docker/compose.native.local.yml -f docker/compose.workbench-queries.yml up -d --no-deps backend orders-service market-data-service
```

These overlays target the verified installed image baselines. An AST mismatch deliberately fails the build; inspect/rebase against the new runtime rather than disabling that check.
