# ATI Local Runtime Console

**A local workspace for strategies, execution, risk and performance.**

[English](README.md) · [简体中文](README.zh-CN.md) · [Product](https://ati.broyustudio.com/) · [Studio](https://ati-studio.broyustudio.com/) · [One-line install](https://github.com/winglight/algo-trader-ib)

The React / TypeScript console for ATI Local Runtime. This is an **independent repository** checked out at `algo-trader/frontend` as a Git submodule. The parent runtime builds the files in that directory; it does not maintain a second frontend copy.

Source publication and licensing are being prepared. Current release authorization and feature availability still apply; this documentation does not announce completion of the independent-use transition.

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

This is a **source-available** policy with commercial-use restrictions. The definitive root license text is pending publication; this README does not replace the license or grant additional rights. Existing third-party licenses and previously granted rights remain applicable. Studio's proprietary Designer / Canvas and internal platform implementation are outside this console's public scope.

For commercial licensing or support, use [official support](https://ati.broyustudio.com/support).

## Roadmap

- [ ] Complete the source-publication and personal independent-use transition with clear connection states.
- [ ] Improve basic strategy import, validation feedback and runtime compatibility messages.
- [ ] Unify AI / MCP connections, scopes and task recovery in the console.
- [ ] Expand ML strategy observability and complete options end-to-end UI / execution verification.
- [ ] Strengthen research-to-runtime comparison and record bilingual installation tutorials.

These are planned directions, not completed features or fixed delivery dates. Historical and paper results do not guarantee future returns.
