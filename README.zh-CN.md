<div align="center">

<img src="./docs/banner.svg" alt="Trader Trainer — 历史行情回放与实盘训练终端" width="100%" />

<br />
<br />

[English](./README.md) · **简体中文**

<br />

[![Live ZH](https://img.shields.io/badge/在线体验-中文版-00D084?style=flat-square&labelColor=0D1015)](https://tradertrainer.app/zh)
[![Live EN](https://img.shields.io/badge/LIVE_TERMINAL-EN-F2F4F7?style=flat-square&labelColor=0D1015)](https://tradertrainer.app/en)
[![X Follow](https://img.shields.io/badge/X-@SwenChan-1E232D?style=flat-square&labelColor=090A0C)](https://x.com/SwenChan)
[![Release](https://img.shields.io/github/v/release/swen-chan/trader-trainer?style=flat-square&label=RELEASE&labelColor=090A0C&color=1E232D)](https://github.com/swen-chan/trader-trainer/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/swen-chan/trader-trainer/ci.yml?style=flat-square&label=CI&labelColor=090A0C&color=00D084)](https://github.com/swen-chan/trader-trainer/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-1E232D?style=flat-square&labelColor=090A0C)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-1E232D?style=flat-square&labelColor=090A0C)](./LICENSE)

<br />

**穿越回真实历史行情，百炼成钢。**  
Trader Trainer 是一款免费开源的多品种真实历史行情回放与交易模拟引擎——零未来函数、免注册，打开浏览器即可开展随机盲练与历史极端战役复盘。

[打开中文终端 →](https://tradertrainer.app/zh) &nbsp;&nbsp;|&nbsp;&nbsp; [Launch English Terminal →](https://tradertrainer.app/en)

</div>

---

## 支持市场与数据源

<!-- AUTO-ASSETS:START -->
> 当前已支持 **5 大全球市场** · **30 场历史经典战役** *（由 [assets.ts](./src/data/assets.ts) 自动同步生成）*

| 交易标的 | 市场名称 | 1m 历史数据源 | 交易时段机制 | 经典战役 |
| :--- | :--- | :--- | :--- | :---: |
| `BTCUSDT` | **比特币永续** | Binance 1m 实盘源 | 7×24h 全天候交易 | 10 场 |
| `XAUUSD` | **现货黄金** | Dukascopy 1m 机构源 | 周一至周五 · 周末休市跳空 | 6 场 |
| `US100` | **纳斯达克 100** | Dukascopy 1m 机构源 | 周一至周五 · 周末休市跳空 | 5 场 |
| `US500` | **标普 500 (SPY)** | Dukascopy 1m 机构源 | 周一至周五 · 周末休市跳空 | 5 场 |
| `CN50` | **富时中国 A50** | Dukascopy 1m 机构源 | 日夜盘连续 · 周末休市跳空 | 4 场 |
<!-- AUTO-ASSETS:END -->

---

## 界面预览

<p align="center">
  <img src="./docs/screenshots/launcher-zh.png" alt="Trader Trainer 中文工作台" width="100%" />
</p>

---

## 为什么做 Trader Trainer？

市面上虽然有 TradingView 回放或各类模拟盘工具，但用下来总有割裂感：看图工具往往缺少完整的保证金撮合与风控交互，而交易所模拟盘只能按实时行情干等。**Trader Trainer** 把真实历史行情推演、合约撮合、周末跳空、宏观环境与严谨复盘整合成了一套纯正的训练工作台：

| 核心能力 | Trader Trainer | TradingView Bar Replay | 常见模拟交易工具 |
| :--- | :---: | :---: | :---: |
| **多品种 1m 零剧透历史行情回放** | 支持 | 付费（`$15–$60/月`） | 极少支持 |
| **逐仓 / 全仓 + `1x`–`100x` 非等比杠杆 + `USD ↔ 份数` 切换** | 支持 | 不支持 | 部分支持 |
| **图上可拖拽 TP/SL/限价单标签 + `R:R` 盈亏比画图工具** | 支持 | 付费 / 部分 | 极少支持 |
| **非 7×24h 周末休市确认与真实周一跳空撮合** | 支持 | 不支持 | 极少支持 |
| **每日挑战（30 场轮换 · 每日 3 次）+ 一键盲测快速开局** | 支持 | 需手动找时间 | 不支持 |
| **同步彼时宏观（利率 / DXY / 纳指 / 标普）与快讯流** | 支持 | 不支持 | 不支持 |
| **复盘影院、CSV 交割单导出与「人类 vs AI」滚动排行榜** | 支持 | 不支持 | 不支持 |
| **云端 MCP 服务（OAuth 2.1 · AI 教练 / AI 盲测 / 1m 量化回测）** | 支持 | 不支持 | 不支持 |
| **免注册免费本地练盘 + 可选云端多端同步** | 支持 | 付费 | 需注册 |

---

## 核心特性

### 1. 多标的真·零未来函数 1m 多周期联动
- **比特币永续（`BTCUSDT`）**：拉取 Binance 真实 `1m` 历史明细（7×24h 连续行情）。
- **现货黄金（`XAUUSD`）、纳斯达克 100（`US100`）、标普 500（`US500 / SPY`）与富时中国 A50（`CN50`）**：通过云端 Edge 缓存代理实时解码 Dukascopy 机构级 `1m / 1h / 1d` 历史源 + 浏览器 IndexedDB 按日缓存。
- 动态合成 `5m / 15m / 1h / 4h / 1d / 1w`（严格对齐周一 00:00 UTC）未收盘 K 线跳动，绝不提前泄露未来数据。
- 支持**单图 / 左右双图同步分屏**、自定义任意 `EMA(X) / MA(X)` 周期与颜色（默认 `EMA 7 / 25 / 99`），以及可上下自由拖拽调高的 **成交量（VOL）**、可选开启的 **MACD (12, 26, 9)** 与 **RSI (14)** 同步副图指标。

### 2. TradingView 风格左侧画线工作室与局后轨迹复盘
- **左侧竖向画线栏（带双语即时悬浮说明）**：统一收纳**趋势线**、**水平支撑阻力**、**价格预警线**、**矩形供需区 / 箱体 / OB**（4 色切换 + 高度百分比）、**斐波那契回撤**（`0.382 / 0.5 / 0.618` 黄金口袋高亮）、**多空盈亏比（`R:R`）**（`⇄ 翻转` + `⚡ 一键填单`）与**复盘文字标注**（点击图面写笔记，双击随时编辑）。
- **成交轨迹连线（Entry → Exit）**：自动配对加权开仓点与分批减仓/平仓/止盈/止损点，在图上绘制盈绿亏红虚线与净盈亏标签，支持一键显隐，局后复盘一目了然。
- **图上可拖拽订单 / 止盈止损标签**：持仓、`TP`、`SL`、限价开仓与只减仓平仓单直接在图上上下拖动改价（越界自动回弹）并支持一键 `×` 撤单。

### 3. 专业执行风控：按风险算仓、一键保本与周末跳空撮合
- 支持**逐仓 / 全仓**、**双向持仓 / 单向纪律模式**、分段线性 `1x–100x` 杠杆滑轴，下单面板内置 **`[ USDT/USD | 标的份数 | 按风险 Risk% ]`**（自动计入双边手续费与杠杆上限截断），持仓行支持 **一键移至保本 (`BE`)**。
- 支持市价 / 限价 / **止损市价 (Stop Market)** / **止损限价 (Stop Limit)** / **一键反手**，以及可选的 **动态点差滑点模拟** 与 **Base-100 等比价格脱敏** 模式。
- **黄金 / 美指 / A50 真实周末休市跳空 + 静态 CDN 极速包**：16 场精选传统金融战役均已预打包至静态 CDN 秒开；周五预警弹窗、收盘强确认与周一开盘价 `bar.open` 真实跳空成交。

### 4. 云端 MCP 协议接入（AI 复盘教练 · AI 盲测竞技 · 1m 量化回测）
支持 **ChatGPT**、**Claude** 及任意兼容 MCP 协议的 AI 客户端通过 **OAuth 2.1 网页授权** 一键接入（同时保留个人 API Key 供脚本/CLI 使用）：

<!-- AUTO-MCP-TOOLS:START -->
> 共开放 **11 个云端 MCP 工具**（Streamable HTTP + OAuth 2.1，端点 `https://tradertrainer.app/api/mcp`，*由 [api/mcp.ts](./api/mcp.ts) 自动同步*）

| 场景模块 | 开放工具 |
| :--- | :--- |
| **AI 交易复盘教练** | `list_my_sessions`、`get_session_detail`、`get_portfolio_analytics` |
| **AI 零未来函数盲测** | `list_scenarios`、`start_replay_session`、`get_market_state`、`step_replay`、`place_order`、`manage_position`、`settle_session` |
| **1m 量化策略回测** | `run_strategy_backtest` |
<!-- AUTO-MCP-TOOLS:END -->

### 5. 每日挑战、云端账户、数据面板、回放影院与滚动排行榜
- **每日挑战（Daily Challenge）**：每天 `00:00 UTC` 自动轮换 1 场全网同题盲测（每 30 天不重复覆盖 30 场经典战役），强制锁定统一公平规则（**双向持仓 + 波动滑点 + Base-100 + 盲测隐藏日期**），每人每日限 3 次机会；今日挑战榜支持防剧透（3/3 次用完解锁观摩他人录像，本人记录随时可回放），AI 亦可通过 MCP `dailyChallenge=true` 同台竞技。
- **云端账户、数据面板与交割单导出**：支持 **Google 一键登录** 与 **邮箱 6 位验证码免密登录**，自动双向同步本地 IndexedDB 与 Neon Postgres 云端存档，内置多战局 **个人数据面板** 与单局/批量 **CSV 交割单导出**；免登录游客模式照常畅玩。
- **回放影院与滚动三栏竞技榜**：排行榜支持 **`今日挑战` / `近 7 天`（默认）/ `近 30 天` / `近 6 个月`** 滚动窗口以及 **综合总榜 / 人类交易员榜 / AI Agent 竞技榜** 三栏切换，支持逐帧观摩高手与 AI 实盘录像并一键 **Duel 对决**。
- 同步彼时宏观（美联储利率 / DXY / 纳指 / 标普，盲测自动屏蔽防剧透）、自定义涨跌配色与图上悬浮快捷下单条 + 音效反馈、`1200×675` 高清战绩卡，全面适配桌面端与移动端中英双语切换。

---

## 系统架构

```mermaid
flowchart LR
  A1["Binance 1m 实盘源 (BTCUSDT)"] --> B["IndexedDB 缓存 / 静态 CDN 战役包"]
  A2["Dukascopy .bi5 云端代理 (/api/market-data)"] --> B
  B --> C["零未来函数 1m → 多周期合成器"]
  C --> D["Lightweight Charts v4 + 可拖拽订单标签 / R:R"]
  C --> E["保证金、滑点与周末跳空撮合引擎"]
  E --> F["云端账户与数据面板 (/api/auth · /api/archives)"]
  E --> G["人类 vs AI 排行榜与回放影院 (/api/leaderboard)"]
  M["ChatGPT / Claude / 任意 AI"] --> O["MCP OAuth 2.1 + 云端服务 (/api/oauth · /api/mcp)"]
  O --> F
  O --> G
  F --> H["Neon Serverless Postgres"]
  G --> H
```

---

## 快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Space` | 开始 / 暂停行情回放（热身阶段可跳过热身） |
| `→` | 单步步进下一根主图 K 线 |
| `Shift + B` / `Shift + S` | 快捷市价开多 / 开空（使用悬浮条面值与杠杆） |
| `Shift + Alt + P` | 一键市价全平所有持仓 |
| `Delete` / `Backspace` | 删除选中的支撑线、趋势线或盈亏比计划框 |
| `Esc` | 取消当前画线工具 / 关闭浮层与弹窗 |

---

## 本地开发

> 如需直接体验完整的云端 Dukascopy 机构数据源与全网实时排行榜，推荐直接访问官方线上终端：**[tradertrainer.app/zh](https://tradertrainer.app/zh)**（或 **[/en](https://tradertrainer.app/en)**）。

```bash
git clone https://github.com/swen-chan/trader-trainer.git
cd trader-trainer
npm install
npm run dev
```

运行单元测试与生产构建：

```bash
npm test
npm run build
```

> 注：`npm run dev` 为纯前端本地开发模式（排行榜使用本地预览，16 场黄金/纳指/标普战役直读本地静态包，自定义区间回落本地校准源）；如需本地联调 `/api/*` 云端代理接口，可使用 `vercel dev`。

---

## 版本日志与联系我们

- 官方网址：[tradertrainer.app/zh](https://tradertrainer.app/zh) · [tradertrainer.app/en](https://tradertrainer.app/en)
- 作者 X (Twitter)：[@SwenChan](https://x.com/SwenChan)
- 官方邮箱：[hi@tradertrainer.app](mailto:hi@tradertrainer.app)
- Telegram 交易员交流群：[点击加入](https://t.me/+XWix2AWuj2E3YzE1)
- 更新日志：[CHANGELOG.md](./CHANGELOG.md) · [GitHub Releases](https://github.com/swen-chan/trader-trainer/releases)
- 欢迎通过 [GitHub Issues](https://github.com/swen-chan/trader-trainer/issues) 反馈问题、提出建议或提交 Pull Request。

---

## 免责声明

Trader Trainer 仅用于历史行情模拟练习、复盘分析与交易纪律训练，不构成任何投资或财务建议。历史行情数据源自 Binance 与 Dukascopy 公开历史数据源。

---

## 开源协议

MIT © [swen-chan](https://github.com/swen-chan)
