# Prototype implementation and review map

Reference: ATI交易系统 functional prototype, source revision `284d494b0d3ba28e855f330433a96132c566e5f8` from the linked prototype conversation. The reference uses demonstration data; production keeps the native API, permissions, data-quality checks and execution handlers.

This review supplements the route/function inventory in `MIGRATION.md`. Retaining a route alone does not establish visual parity.

## Pages

| Reference | Production entry | Presentation and interaction mapped |
| --- | --- | --- |
| Desktop desk | `/` | 58px icon rail, 50px navigation, account strip, compact strategy rows and Screener summaries, central chart, strategy inspector, account positions and order tables. Each chart retains independent symbol/timeframe/lock controls. |
| Strategies | `/strategies` | Status filters, search, compact table, issues, detail and start/stop actions, ten-row pagination. |
| Executions | `/orders` | Filter toolbar, ten-row order table, statuses, detail/cancel entry, existing bulk-cancel confirmation. |
| Screener | `/screeners` | Definition sidebar and selected runtime/result workspace. Only the selected full row mounts; desk summaries do not load candidate detail views. |
| SPECs | `/spec-runtime` | 260px package sidebar, package detail, deployment table, Risk/Exit/runtime summaries; create/import/deploy/edit/baseline actions use dialogs. A failed Risk/EE query does not discard a successful deployment query. |
| Reports | `/reports` | Shared page header; account/combination/optimization sections; joined metrics, two-column chart and quality summary, contribution table. Research and optimization lifecycle controls remain native. |
| Calendar | `/pnl-calendar` | Shared header, scope filters, four primary metrics with additional metrics under disclosure, full-width calendar and daily/journal/share dialogs. Unavailable PnL stays unavailable. |
| Risk | `/risk-rules` | Four summary cells, risk/exposure columns, native rule table and event table. Account, asset and strategy configuration retain their existing distinct API owners. |
| Exit Engine | `/exit-engine` | Four summaries and applications/templates/runtime/logs-and-orders tabs. Log/order pages are read when visible; template and asset forms use collapsible independent groups. |
| Audit | `/audit` | Summary strip, compact linked event funnel, issues and toolbox. Full event/Collector diagnostics remain available through disclosures/dialogs. Built-in tools have localized labels; evidence remains original. |
| Documentation | `/docs` | Guide sidebar, quick-start content, REST explorer, WebSocket tester, services/authentication views. A missing aggregate schema retains usable help. |
| Settings | `/settings` | Runtime summary, system information/management columns and service table. Configuration remains a separate editable dialog. |
| Logs | `/logs` | Compact filters, status summary, streamed log table and explicit detail/export. Scan-limit errors retain the real available module choices; no automatic retry. |
| Mobile | `/mobile` | Five primary tabs; equity periods and horizontal watchlist; compact order table; focused strategy workspace; calendar/equity/strategy/journal review sections; two tool grids and compact issue strip. |

## Dialogs and conditional entries

| Reference family | Production modules / entry |
| --- | --- |
| Broker accounts, edit, account risk, order preferences, switching/help | `BrokerAccountsModal`, `BrokerAccountRiskSettings`, `ExecutionSettingsEditor`, `BrokerAdapterSwitchConfirmModal`, `BrokerAdapterHelpModal`. Real adapter schema/capabilities determine available fields. |
| Account analytics | Account strip opens `AccountSummaryCard`; `AccountAnalyticsModal` and real equity history remain available. |
| Service health | `ServiceStatusPanel` opens a shared modal, retaining diagnostics, explicit refresh and individual restart controls. |
| Market data, coverage, backfill, jobs, local bars | `MarketDataModal` and `LocalBarsPanel` retain their native views and operation gates. |
| AI/MCP, clients and installation help | `LocalLlmProviderModal`; installed local-agent semantics and client grants remain authoritative. |
| Configuration and execution settings | `ConfigurationModal` execution/runtime tabs, nested `GlobalExecutionSettingsSection` editor. Hidden runtime status is not queried from the execution tab. |
| Notification center, settings and halt diagnostics | Compact message list, ten-item displayed pages, existing mark-read/delete handlers; notification settings groups and channel matrix share the fixed save footer. Halt release retains server validation. |
| Logs and log context | `LogsModal`, `LogDetails`; context/file data remain explicit reads. |
| Rule strategy and ML strategy | `SpecStrategyDetailModal`, `MlSpecStrategyDetailModal`; original data sections, scope/range controls, provenance and native controls remain available. |
| Position | `PositionDetailModal`: PnL hero, position metrics, exit/ATR/ownership facts, risk/action and diagnostic tabs. Original close/reverse/risk handlers are retained inside the risk tab. No ownership is inferred from a matching symbol. |
| Order | `OrderDetailModal`: overview, fills/fees, pricing, execution links and raw-field sections. Raw/pricing views are loaded only when selected. |
| Manual order | `OrderEntryModal`: compact four-column form, stacked market/summary sidebar and a fixed footer associated with the actual form ID. |
| Performance | `SpecPerformanceModal`, also embedded in the mobile review workspace. |
| SPEC import/create/deploy/delete/update, Risk/EE overlay and baseline | `SpecRuntimePage` dialogs; baseline editing no longer sits on the main page. Signed package validation and update concurrency remain intact. |
| Exit template/application | `ExitEnginePage` dialogs; independent collapsible groups, no artificial step numbers, four-column desktop fields. |
| Risk rule detail/edit and account halt configuration | `RiskRuleDetailModal`, `RiskRuleEditorModal`, `GlobalRiskSettingsModal`; original backend owners and validations remain intact. |
| Combination and optimization reports | Existing report dialogs and lifecycle workspace, preserving job recovery, revisions, evidence and explicit user actions. |
| Calendar day, journal and share | `MobileCalendarTradesDialog`, calendar daily detail, `LogModal`, `PnlShareModal`. Journals and share/download bodies remain explicit. |
| User, language, Studio membership/binding, feedback, login and consent | Existing user menu and auth dialogs; optional Studio preview now lives in the user menu. Nested dismissal preserves the menu trigger for focus restoration. |
| Stop all | `BulkStrategyStopModal`: lists actual running deployments in the local runtime, explicit confirmation, retains per-deployment results and in-flight work when closed. It does not close positions or cancel orders. |

## Localization and verification boundaries

New shared labels use the existing i18next instance through the `workbench` namespace. English and Chinese catalogs have matching keys; open components subscribe to language changes. Dynamic counts use interpolation. `html.lang` follows the selected language. Strategy names, user notes, identifiers and recorded evidence are not translated or replaced.

Desktop page and tool-dialog screenshots were compared at 1440×1000; mobile regression uses 390×844 and 375×812. Synthetic fixtures are explicitly named as tests and block all writes. Real-account checks are read-only. Empty positions, missing ML deployments, unsupported capabilities and unavailable ledger metrics are reported as such; prototype sample financial values are never substituted.

Prototype checks are recorded in `prototype-verification.json`; the resolved SPEC/documentation/log issues, BUG-611 replay, and final container verification are recorded in `remaining-fixes-verification.json`. Screenshot working copies are produced under `/private/tmp/ati-production-review` and `/private/tmp/ati-workbench-*.png` by the review tooling.

The dedicated mobile prototype was rechecked separately; the corrected page, dialog and request mapping is recorded in [MOBILE-PARITY.md](MOBILE-PARITY.md).

Desktop chart sizing, the compact financial ribbon, account chooser boundaries and full position/order facts were reviewed again in [DESKTOP-PARITY-FOLLOWUP.md](DESKTOP-PARITY-FOLLOWUP.md).

The subsequent watchlist/tab/table detail corrections, session adapter cache and cross-page/dialog verification are recorded in [PROTOTYPE-DETAILS-20261110.md](PROTOTYPE-DETAILS-20261110.md).

The compact strategy rail, inspector detail-tab targets and independent chart WebSocket path repair are recorded in [PANE-SUBSCRIPTIONS-20261110.md](PANE-SUBSCRIPTIONS-20261110.md).
