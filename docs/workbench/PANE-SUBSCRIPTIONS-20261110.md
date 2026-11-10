# Strategy rail, detail entry targets and independent chart subscriptions

## Changes

- Remove the search field from the compact workspace strategy rail. Full strategy-management search remains available.
- Use 4px top/bottom padding and a 32px minimum height for the workspace status tags.
- Carry the requested detail tab from the inspector through Dashboard and the strategy panel. All runtime events opens Runtime events; Open runtime settings opens Configuration; Full details opens Overview. Alert entries use the alert's native target. Closing still restores focus through the existing modal.
- ML events map to the native Logs tab. ML has no matching Configuration editor, so its configuration-edit entry is omitted rather than opening an unrelated page.
- Parse WebSocket endpoint paths and queries separately. Previously `/ws/events?chart=...` was assigned to `URL.pathname`, producing `/ws/events%3Fchart=...` (and duplicating an already-configured endpoint). The server could not match that route, so extra chart panes repeatedly reconnected. Each pane keeps its existing independent identity, symbol/timeframe, state and subscription; only the URL construction changes. Configured base query parameters are retained.

## Regression evidence

The new URL test was run against the old resolver and failed with:

```text
Expected: ws://localhost:5173/ws/events?chart=%3Ar1%3A
Received: ws://localhost:5173/ws/events%3Fchart=%3Ar1%3A
```

It passes with the corrected resolver for same-origin, HTTP API-base, explicit WS endpoint and custom-base/query configurations.

Synthetic browser checks assert the absence of the rail search field, a compact filter row, correct initial detail tabs and focus restoration, three independent additional chart subscriptions with correct handshake paths, and isolated timeframe changes. Existing desktop/mobile and idle/no-polling regressions remain included.

The optional native browser acceptance (`ATI_REVIEW_PANES=1 ATI_REVIEW_PANES_ONLY=1 npm run test:workbench:live`) uses the existing loopback login and original frontend container. It opens two/four charts, checks real subscribe acknowledgements, changes one pane's timeframe, closes one native WebSocket to verify reconnect/re-subscribe, and removes the extra panes to verify connection cleanup. Authentication frames and price values are excluded from trace output. Trading/configuration HTTP writes are blocked. It does not start the strategy runtime service; inspector states unavailable while that service is stopped are exercised with synthetic fixtures instead.

At the start of acceptance, all local trading containers were stopped. The user explicitly authorized starting only the existing containers needed for market verification; the strategy runtime stays stopped. The frontend container retains its original bind mount to the rebuilt `dist`, with no replacement host server.

## Observed results

- ESLint, production build, 190 compiled frontend test files, chart lifecycle/incremental suites and both session/subscription suites passed.
- Browser acceptance against the original frontend container passed: no compact-rail search, filter row at most 36px, both requested dialog tabs initially selected, focus restored, correct extra-pane handshake paths, independent 15m selection, desktop/phone bounds and 120 idle seconds with zero business HTTP reads. The working screenshot is `/private/tmp/ati-desktop-parity-after-en.png` (explicit synthetic data).
- Real broker subscription/reconnect acceptance remains **unverified**. After the authorized restart, the original API process stayed in Linux `D` (disk sleep), with `migration_entry_wait_on_locked` reported by the kernel; API startup did not complete during the review. The native browser could not reach the login form. No passing real subscription result is claimed, and no unrelated cloud containers or strategy runtimes were started/stopped to force a result.
- Read-only native acceptance is available for replay after the original API and market services become ready. No orders were submitted and no saved configuration was changed.
