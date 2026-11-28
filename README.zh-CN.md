# ATI交易系统 · 本地控制台

**在本地查看策略、执行、风控与绩效。**

[English](README.md) · [简体中文](README.zh-CN.md) · [产品网站](https://ati.broyustudio.com/) · [进入 Studio](https://ati-studio.broyustudio.com/) · [一键安装](https://github.com/winglight/algo-trader-ib)

本仓库提供 ATI Local Runtime 的 React / TypeScript 控制台。它是**独立 Git 仓库**，以子模块形式位于 `algo-trader/frontend`；主仓库直接构建这个目录中的代码，不维护另一份前端。

P1 源码已支持本地登录后独立使用，Studio 绑定及会员不再是本地功能前置。现有镜像需要新版本交付这些改动；源码公开仍在准备中；适用代码的正式许可证已在下方发布。

## 本地独立使用（P1 源码）

本地登录、用户权限和交易控制继续生效。Studio 过期、断连或解绑不会禁用本地服务。控制台提示可选的 **14 天 Studio 免费会员试用**：符合条件的账号限一次，已有会员／试用保留原期限。不赠送 credits；平台 AI 与云端计算另计，本地回放不消耗 ATI credits。

在 SPEC Runtime 选择“用户自建策略”，即可导入自行编写或由自有 Agent 生成的规则／Agent 策略包。仍校验结构、内容哈希及执行能力，标记 `LOCAL_USER`；导入不会部署或启动交易。签名发布包继续验证签名。独立 ML 包导入不属于此初始路径，Designer／Canvas 保留在 Studio。

历史回测与模拟共用原生回放核心。在安装器仓库使用 `bash scripts/run_local_backtest.sh ...` 或 `bash scripts/run_local_simulation.sh ...`，参数见[离线回放合同](https://github.com/winglight/algo-trader-ib/blob/main/docs/local-user-replay.md)。此处模拟指历史 K 线回放，仍受单资产／单周期等支持范围限制，不代表实时 Paper 交易或 Studio 认证研究结论。


## 关联仓库

| 项目 | 职责 |
| --- | --- |
| [algo-trader](https://github.com/winglight/algo-trader) | 本地 API、策略执行、风控和券商集成 |
| **[ati-frontend](https://github.com/winglight/ati-frontend)** | 浏览器控制台，本仓库 |
| [ati-shared-sdk](https://github.com/winglight/ati-shared-sdk) | 策略与执行语义的共享实现 |
| [ati-worker-orchestrator](https://github.com/winglight/ati-worker-orchestrator) | Worker、任务租约与本地 Agent 连接器 |
| [安装器](https://github.com/winglight/algo-trader-ib) | 用户安装和 Runtime 发行包 |

## 架构与功能

```mermaid
flowchart LR
    User[用户] --> UI[React 控制台]
    UI --> API[本地身份验证 API]
    API --> Events[运行事件与报告]
    Events --> UI
    API --> Runtime[策略与风控服务]
    Runtime --> Broker[Broker Runner]
    UI -. 可选连接 .-> Studio[ATI Studio]
```

| 领域 | 控制台提供的体验 | 范围 |
| --- | --- | --- |
| 执行 | 账户、持仓、订单、自选与多周期图表 | 后端和已安装适配器决定实际执行能力 |
| 策略 SPEC | 版本化策略包导入、运行状态、配置与报告 | 本地提供基础管理，Designer / Canvas 属于 Studio |
| ML 策略 | 查看支持的模型策略状态与证据 | 遵循模型／特征兼容性及 SHADOW / PAPER 推理限制 |
| 期权 | 期权工作区、组合准备、报价、估值和复查 | **实验性：完整期权交易流程尚未完成全面测试** |
| 优化 | 证据、配置比较和研究反馈 | 研究验证与 Studio 协作完成，控制台不是不受限制的优化器 |
| AI / MCP | 已支持后端工具的控制与连接入口 | UI 本身不会向 Agent 授予券商凭据或交易权限 |

券商矩阵和具体限制见[运行系统 README](https://github.com/winglight/algo-trader#readme)。源码公开不会自动开启实盘。

## ATI Studio

[ATI Studio](https://ati.broyustudio.com/strategy-studio)提供可视化策略设计、Audit、受控研究、稳健性评审、版本化证据，以及通过 MCP 进行的受支持 Agent 研究，帮助用户判断下一步该验证什么、证据是否足以继续。

本地控制台负责运行和复查明确的策略版本。Studio 是独立商业服务，介绍与套餐以[产品网站](https://ati.broyustudio.com/)和[定价页](https://ati.broyustudio.com/pricing)为准。

## 安装与开发

普通用户通过 [winglight/algo-trader-ib](https://github.com/winglight/algo-trader-ib) 一键安装完整 ATI 交易系统及本控制台：

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/winglight/algo-trader-ib/main/scripts/install.sh)"
```

macOS、Linux 用户在系统终端执行；Windows 用户在 WSL 的 Linux 终端执行。具体配置见安装器仓库说明。源码公开改造期间，已发布安装器仍可能要求绑定。

在本仓库中进行前端开发：

```bash
npm ci
npm run build
npm run check
```

`build` 执行类型检查并生成静态资源；`check` 执行 lint、构建和测试。应用服务通过主仓库容器栈运行。

- API / WebSocket 默认使用同源地址，本地连接配置见 `.env.example`。
- 可选的平台目标地址在前端构建时通过 `VITE_PLATFORM_URL`、`VITE_RESEARCH_URL` 注入。未配置的占位地址不会连接真实 ATI 服务，发行方需将所选值传入构建流程。
- `VITE_` 配置会进入浏览器资源，不得填写模型密钥、券商凭据或私有令牌。
- 前端修改先在本仓库提交；发布集成时，再更新主仓库的 `frontend` 子模块指针。

## 视频教程

| 官方教程 | 中文 | English |
| --- | --- | --- |
| Studio 入门 | [观看](https://www.youtube.com/watch?v=cq6NVFWaqf8) | [Watch](https://www.youtube.com/watch?v=D6GvucbvlsE) |
| Runtime 图表 | [观看](https://www.youtube.com/watch?v=4BDUtnEewzg) | [Watch](https://www.youtube.com/watch?v=xwGZccxJASE) |
| Runtime 盈亏与成交明细 | [观看](https://www.youtube.com/watch?v=YlqJIfteSYA) | [Watch](https://www.youtube.com/watch?v=5kuDIe7isKU) |
| MCP 策略研究 | [观看](https://www.youtube.com/watch?v=Ymm1XCHkg1g) | [Watch](https://www.youtube.com/watch?v=BN75Ad_sccQ) |

视频来自[官网资源库](https://ati.broyustudio.com/resources)。**安装视频尚未录制**，发布前请使用文字安装说明。

## 源码公开与授权

ATI 自有代码已确认的政策是：个人使用本人资金和账户免费，包括交易获利；机构内部生产使用、对外托管、白标和商业再分发需要单独书面商业授权。Studio 订阅和 Trader 商业许可分别提供权益。

这是附带商用限制的 **source-available** 政策。本版本适用的 ATI 代码受正式 [ATI Source Available License 1.0](LICENSE) 约束，并提供[中文全文](LICENSE.zh-CN.md)。本文为许可摘要，不扩大许可证授予的权利。第三方许可及已授出的历史版本权利继续适用。Studio 专有 Designer / Canvas 和内部平台实现不属于本控制台的公开范围。

商业授权和技术支持请通过[官方支持页](https://ati.broyustudio.com/support)联系。

## 后续开发计划

- [ ] 完成源码公开、个人独立使用及清晰的连接状态展示。
- [ ] 改进基础策略导入、验证反馈和运行兼容性提示。
- [ ] 统一 AI / MCP 连接、权限与任务恢复入口。
- [ ] 扩展 ML 策略可观测性，完成期权界面与执行的端到端验证。
- [ ] 加强研究与运行结果对比，录制中英文安装教程。

这些是规划方向，不代表已经交付，也不承诺固定日期。历史与模拟盘结果不保证未来收益。
