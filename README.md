# ATI Trading System · Local Console

Product names: **ATI Trading System** (English) / **ATI交易系统** (Chinese). Cloud Studio is a separate product: ATI Strategy Studio / ATI策略研究. Local Runtime and SDK identify components.

**A local workspace for strategies, execution, risk and performance.**

[English](README.md) · [简体中文](README.zh-CN.md) · [Product](https://ati.broyustudio.com/) · [Studio](https://ati-studio.broyustudio.com/) · [One-line install](https://github.com/winglight/algo-trader-ib)

The React / TypeScript console for ATI Local Runtime. This is an **independent repository** checked out at `algo-trader/frontend` as a Git submodule. The parent runtime builds the files in that directory; it does not maintain a second frontend copy.

P1 source supports local login and independent features without Studio binding or membership. Studio connection is optional. Existing images require a new reviewed release to receive these changes; source publication remains in preparation; the license for covered code is now published below.

## Independent local use (P1 source)

Local login, user permissions and trading controls remain required. Studio expiry, disconnection or unbinding does not disable local services. The console offers an optional **14-day free Studio membership trial**, once for an eligible account; existing membership/trial dates are preserved. No credits are included. Platform AI and cloud compute remain separately metered; local replay does not consume ATI credits.

In SPEC Runtime, choose **User-created strategy** to import a locally authored rule or Agent package. Structural, content-hash and execution-capability checks remain enforced; the package is marked `LOCAL_USER`, and import never deploys or starts trading. Signed releases retain signature verification. Independent ML import is outside this initial path. Designer / Canvas remains in Studio.

Historical backtest and simulation use the same shared replay kernel. In the installer repository, use `bash scripts/run_local_backtest.sh ...` or `bash scripts/run_local_simulation.sh ...` with the [explicit offline replay contract](https://github.com/winglight/algo-trader-ib/blob/main/docs/local-user-replay.md). Simulation here means historical bar replay, with the same supported single-asset/timeframe limitations; it is not live paper trading or a Studio-certified research result.


## Related repositories

| Project | Responsibility |
| --- | --- |
| [algo-trader](https://github.com/winglight/algo-trader) | Local APIs, strategy execution, risk and broker integration |
| **[ati-frontend](https://github.com/winglight/ati-frontend)** | Browser console; this repository |
| [ati-shared-sdk](https://github.com/winglight/ati-shared-sdk) | Shared strategy and execution semantics |
| [ati-worker-orchestrator](https://github.com/winglight/ati-worker-orchestrator) | Workers, task leases and local Agent connectors |
| [Installer](https://github.com/winglight/algo-trader-ib) | User installation and released runtime packages |

## Architecture and features

```mermaid
flowchart LR
    User[User] --> UI[React console]
    UI --> API[Local authenticated API]
    API --> Events[Runtime events and reports]
    Events --> UI
    API --> Runtime[Strategy and risk services]
    Runtime --> Broker[Broker Runner]
    UI -. optional connection .-> Studio[ATI Studio]
```

| Area | Console experience | Scope |
| --- | --- | --- |
| Execution | Accounts, positions, orders, watchlists and multi-timeframe charts | The backend and installed adapter own execution capability |
| Strategy SPEC | Versioned package import, runtime state, configuration and reports | Basic local management; Designer / Canvas belongs to Studio |
| ML strategies | Inspect supported model-backed strategy state and evidence | Model / feature compatibility and SHADOW / PAPER inference restrictions apply |
| Options | Option workspace, combination preparation, quotes, valuation and review | **Experimental: complete options trading has not been fully tested** |
| Optimization | Evidence, configuration comparison and research feedback | Research validation is coordinated with Studio; the console is not an unrestricted optimizer |
| AI / MCP | User-facing controls and connections to supported backend tools | The UI does not give an Agent broker credentials or trading rights by itself |

The [runtime README](https://github.com/winglight/algo-trader#readme) contains the broker matrix and capability limitations. Source availability does not enable live trading.

## ATI Studio

[ATI Studio](https://ati.broyustudio.com/strategy-studio) adds visual strategy design, Audit, controlled research, robustness review, versioned evidence and supported Agent research through MCP. Its role is to help decide what to test next and whether a strategy has enough evidence to continue.

The local console focuses on running and reviewing exact strategy versions. Studio is a separate commercial service; see the [public product description](https://ati.broyustudio.com/) and [current plans](https://ati.broyustudio.com/pricing).

## Installation and development

Install the complete ATI trading system, including this console, with the one-line installer from [winglight/algo-trader-ib](https://github.com/winglight/algo-trader-ib):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/winglight/algo-trader-ib/main/scripts/install.sh)"
```

Run it in a macOS or Linux terminal, or a WSL Linux terminal on Windows. See the installer repository for setup details. The installer can still have binding requirements while source-publication work continues.

For frontend development, from this checkout:

```bash
npm ci
npm run build
npm run check
```

`build` performs type checking and produces static assets. `check` runs lint, build and tests. Use the parent runtime's container stack for the application services.

- API / WebSocket requests use the same origin by default; `.env.example` contains local connection options.
- Optional platform destinations come from `VITE_PLATFORM_URL` and `VITE_RESEARCH_URL` during the frontend build. Unconfigured placeholders do not point to a real ATI service. Distributors must forward the selected values into their build process.
- `VITE_` values are public browser configuration. Never put model keys, broker credentials or private tokens in them.
- Commit frontend work in this repository, then update the `frontend` submodule pointer in the parent runtime when publishing that integration.

## Videos

| Official tutorial | English | 简体中文 |
| --- | --- | --- |
| Studio introduction | [Watch](https://www.youtube.com/watch?v=D6GvucbvlsE) | [观看](https://www.youtube.com/watch?v=cq6NVFWaqf8) |
| Runtime charts | [Watch](https://www.youtube.com/watch?v=xwGZccxJASE) | [观看](https://www.youtube.com/watch?v=4BDUtnEewzg) |
| Runtime PnL and trade details | [Watch](https://www.youtube.com/watch?v=5kuDIe7isKU) | [观看](https://www.youtube.com/watch?v=YlqJIfteSYA) |
| MCP strategy research | [Watch](https://www.youtube.com/watch?v=BN75Ad_sccQ) | [观看](https://www.youtube.com/watch?v=Ymm1XCHkg1g) |

These are published in the [official resource library](https://ati.broyustudio.com/resources). **Installation videos are not yet recorded**; use the written installation guide until they are published.

## Source availability and licensing

ATI's confirmed policy for its own code is free personal use with one's own funds and accounts, including trading profits. Institutional production use, hosted services for others, white-label use and commercial redistribution require separate written commercial authorization. Studio subscriptions and Trader commercial licenses are separate.

This is a **source-available** policy with commercial-use restrictions. Covered ATI code in this version is governed by [ATI Source Available License 1.0](LICENSE), with a [Chinese translation](LICENSE.zh-CN.md). This README summarizes the license and does not expand its grant. Existing third-party licenses and previously granted rights remain applicable. Studio's proprietary Designer / Canvas and internal platform implementation are outside this console's public scope.

For commercial licensing or support, use [official support](https://ati.broyustudio.com/support).

## Roadmap

- [x] Implement independent local use and optional Studio connection (P1 source; rollout pending).
- [ ] Improve basic strategy import, validation feedback and runtime compatibility messages.
- [ ] Unify AI / MCP connections, scopes and task recovery in the console.
- [ ] Expand ML strategy observability and complete options end-to-end UI / execution verification.
- [ ] Strengthen research-to-runtime comparison and record bilingual installation tutorials.

These are planned directions, not completed features or fixed delivery dates. Historical and paper results do not guarantee future returns.
