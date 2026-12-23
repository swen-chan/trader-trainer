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
| **随机盲练（`2019`–`2026`）+ 多市场历史经典战役** | 支持 | 需手动找时间 | 不支持 |
| **同步彼时宏观（利率 / DXY / 纳指 / 标普）与快讯流** | 支持 | 不支持 | 不支持 |
| **结算复盘定位、战绩图生成与全网排行榜** | 支持 | 不支持 | 不支持 |
| **免费开放、免注册即玩** | 支持 | 付费 | 需注册 |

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

### 3. 贴近实盘的保证金撮合与周末跳空风控
- 支持**逐仓（Isolated）**与**全仓（Cross）**切换、分段线性 `1x–100x` 杠杆滑轴（`10x` 居中），以及下单面板 inline **`[ USDT/USD | 标的份数 ]`** 金额/份数一键切换。
- 支持市价（Taker `0.05%`）/ 限价（Maker `0.02%`）委托、分批**只减仓限价平仓**、1 分钟内插针路径撮合及多种智能自动暂停触发器。
- **黄金 / 美指 / A50 真实周末休市与跳空机制**：工作日盘间维护/休市期静默平滑跳过；周五开市立即弹出居中 **Alarm 预警弹窗**；周五收盘弹出**无反悔按钮的休市强确认弹窗**；周一若跳空越过止损/止盈/强平/限价，严格按真实开盘价 `bar.open` 成交。

### 4. 「随机盲练」+「多市场历史经典战役」双模式
- **随机行情训练**：自由选择任意支持标的、年份区间（`2019–2026` 或 `ALL`）与跨度（`3D / 7D / 14D / 30D`），彻底摆脱上帝视角。
- **历史极端战役**：内置各市场标志性黑天鹅暴跌、逼空与重大宏观转折节点副本，具体数量与清单见上方自动同步的 **支持市场与数据源** 汇总表。

### 5. 宏观环境、智能分层快讯、高清战绩图与全网排行榜
- 实时同步彼时**美联储基准利率、DXY 美元指数、纳斯达克、标普 500** 走势，可选开启零剧透**财经日历**（CPI / 非农 / FOMC）与**双层市场分层突发快讯流**（全球宏观公共层 + 按当前交易标的静默路由的专属事件，互不串台）。
- 局末结算统计总收益率、净盈亏、最大回撤、胜率、平均盈亏比、手续费与净值曲线，支持成交明细一键**「定位 K 线」**、生成 `1200×675` **高清战绩图**分享至 X / Instagram，以及按标的筛选的 **全网排行榜**（支持按收益率 / Calmar 稳健度排序）。
- 完整适配**桌面端与移动端**，并在首页与交易终端顶栏均支持随时一键切换 **中 / EN** 双语。

---

## 系统架构

```mermaid
flowchart LR
  A1["Binance 1m 实盘源 (BTCUSDT)"] --> B["IndexedDB 按日缓存"]
  A2["Dukascopy .bi5 云端代理 (/api/market-data · Edge CDN)"] --> B
  B --> C["零未来函数 1m → 多周期合成器"]
  C --> D["Lightweight Charts v4 + SVG 盈亏比 / 可拖拽订单标签"]
  C --> E["保证金与周末跳空撮合引擎"]
  E --> F["复盘指标统计 & Canvas 战绩卡"]
  F --> G["全网排行榜 API (/api/leaderboard)"]
  G --> H["Neon Serverless Postgres"]
```

---

## 快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Space` | 开始 / 暂停行情回放（热身阶段可跳过热身） |
| `→` | 单步步进下一根主图 K 线 |
| `Delete` / `Backspace` | 删除选中的支撑线、趋势线或盈亏比计划框 |
| `Esc` | 取消当前画线工具 / 关闭浮层 |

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

> 注：`npm run dev` 为纯前端本地开发模式（排行榜使用本地预览，黄金/纳指使用本地校准源）；如需本地联调 `/api/*` 云端代理接口，可使用 `vercel dev`。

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
