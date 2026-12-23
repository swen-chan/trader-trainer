<div align="center">

<img src="./docs/banner.svg" alt="Trader Trainer — Historical Market Replay & Trading Discipline Terminal" width="100%" />

<br />
<br />

**English** · [简体中文](./README.zh-CN.md)

<br />

[![Live EN](https://img.shields.io/badge/LIVE_TERMINAL-EN-F2F4F7?style=flat-square&labelColor=0D1015)](https://tradertrainer.app/en)
[![Live ZH](https://img.shields.io/badge/在线体验-中文版-00D084?style=flat-square&labelColor=0D1015)](https://tradertrainer.app/zh)
[![X Follow](https://img.shields.io/badge/X-@SwenChan-1E232D?style=flat-square&labelColor=090A0C)](https://x.com/SwenChan)
[![Release](https://img.shields.io/github/v/release/swen-chan/trader-trainer?style=flat-square&label=RELEASE&labelColor=090A0C&color=1E232D)](https://github.com/swen-chan/trader-trainer/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/swen-chan/trader-trainer/ci.yml?style=flat-square&label=CI&labelColor=090A0C&color=00D084)](https://github.com/swen-chan/trader-trainer/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-1E232D?style=flat-square&labelColor=090A0C)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-1E232D?style=flat-square&labelColor=090A0C)](./LICENSE)

<br />

**Step back into real historical markets. Forge steel discipline.**  
A free, open-source multi-asset historical market replay & trading simulator — built for chart traders to practice execution, sizing, and risk control under real historical volatility. Zero lookahead, no sign-up required.

[Launch English Terminal →](https://tradertrainer.app/en) &nbsp;&nbsp;|&nbsp;&nbsp; [打开中文终端 →](https://tradertrainer.app/zh)

</div>

---

## Supported Markets

<!-- AUTO-ASSETS:START -->
> **5 Supported Markets** · **30 Historic Campaigns** *(auto-synced from [assets.ts](./src/data/assets.ts))*

| Symbol | Market | Historical 1m Feed | Session Hours | Campaigns |
| :--- | :--- | :--- | :--- | :---: |
| `BTCUSDT` | **Bitcoin Perp** | Binance 1m Feed | 24/7 Continuous | 10 |
| `XAUUSD` | **Spot Gold** | Dukascopy 1m Feed | Mon–Fri · Weekend Gaps | 6 |
| `US100` | **Nasdaq 100** | Dukascopy 1m Feed | Mon–Fri · Weekend Gaps | 5 |
| `US500` | **S&P 500 (SPY)** | Dukascopy 1m Feed | Mon–Fri · Weekend Gaps | 5 |
| `CN50` | **China A50** | Dukascopy 1m Feed | Mon–Fri · Weekend Gaps | 4 |
<!-- AUTO-ASSETS:END -->

---

## Preview

<p align="center">
  <img src="./docs/screenshots/launcher-en.png" alt="Trader Trainer Workbench" width="100%" />
</p>

---

## Why Trader Trainer?

Most charting replay tools only let you scrub candles without realistic margin and order execution, while exchange testnets force you to wait in real time. **Trader Trainer** bridges the gap:

| Capability | Trader Trainer | TradingView Bar Replay | Generic Paper Simulators |
| :--- | :---: | :---: | :---: |
| **Multi-Asset 1m Zero-Lookahead Replay** | Yes | Paid (`$15–$60/mo`) | Rare |
| **Isolated & Cross Margin (`1x`–`100x`) + `USD ↔ Base` Sizing** | Yes | No | Partial |
| **Draggable On-Chart TP/SL/Limit Pills + `R:R` Position Tool** | Yes | Paid / Partial | Rare |
| **Non-24/7 Weekend Close Modal & True Monday Open Gap Fills** | Yes | No | Rare |
| **Random Blind Replay (`2019`–`2026`) + Curated Historic Campaigns** | Yes | Manual | No |
| **Synced Macro (`FED / DXY / NASDAQ / SPX`) + Breaking Wire** | Yes | No | No |
| **Settlement Review, Battle Card PNG & Global Leaderboard** | Yes | No | No |
| **Free & No Registration Required** | Yes | Paid | Account Needed |

---

## Core Features

### 1. Multi-Asset Zero-Lookahead 1m Engine
- **Crypto (`BTCUSDT`)**: Real historical Binance `1m` klines (24/7 continuous).
- **Spot Gold (`XAUUSD`), Nasdaq 100 (`US100`), S&P 500 (`US500 / SPY`) & FTSE China A50 (`CN50`)**: Institutional Dukascopy `1m / 1h / 1d` historical feeds decoded via Edge-cached Serverless proxy + IndexedDB day-chunk cache.
- Dynamically synthesizes live unclosed `5m`, `15m`, `1h`, `4h`, `1d`, and `1w` (Monday 00:00 UTC aligned) candles with strict anti-lookahead guarantees.
- Supports **Single & Dual Split-Screen** synchronized charts, customizable `EMA(X) / MA(X)` periods & colors (`EMA 7/25/99` default), and vertically resizable **Volume**, **MACD (12, 26, 9)**, and **RSI (14)** sub-panes (MACD/RSI optional, OFF by default).

### 2. TradingView-Grade Drawing Studio & Post-Trade Trajectory Review
- **Left Vertical Drawing Rail**: Unified Swiss Precision sidebar with instant bilingual hover descriptions — **Trendlines**, **Horizontal S/R**, **Price Alerts**, **Rectangle Supply/Demand Zones** (4-color + `%` height), **Fibonacci Retracements** (`0.382 / 0.5 / 0.618` golden pocket), **Long/Short R:R Tool** (`Flip L/S` + one-click `Fill Order`), and **Review Text Notes** (inline editor, double-click to edit).
- **Entry → Exit Trade Trajectories**: Automatically links entries to partial/full closes, TP, and SL with Emerald/Crimson dashed lines and floating net PnL badges (toggleable anytime for post-session review).
- **Draggable On-Chart Order & TP/SL Pills**: Drag `TP`, `SL`, opening Limit Orders, and Reduce-Only Limit Close orders vertically on the chart with live PnL preview, automatic validation/snap-back, and one-click `×` cancel/clear.

### 3. Realistic Margin Matching & Non-24/7 Weekend Gap Risk
- **Isolated & Cross Margin** switching with dynamic liquidation recalculation, piecewise-linear `1x–100x` leverage slider, and inline **`[ USDT/USD | Base Unit ]`** notional-vs-base sizing toggle.
- Market (`0.05%` Taker) & Limit (`0.02%` Maker) orders, staggered **Reduce-Only Limit Close** orders, intra-minute wick path resolution (`open → low/high → close`), and smart auto-pause triggers.
- **Real Weekend Gap Mechanics (`XAUUSD`, `US100`, `US500` & `CN50`)**: Silent skip of weekday daily rollover/session breaks; centered **Friday Session Alarm Modal** at Friday open; blocking **Weekend Close Confirmation Modal** at Friday close (no last-second bailout); and true Monday open gap-through-SL/TP/Liq/Limit fills at `bar.open`.

### 4. Random Blind Replay & Curated Historic Campaigns
- **Random Replay**: Pick any supported market, year (`2019–2026` or `ALL`), and span (`3D / 7D / 14D / 30D`) to train without hindsight bias.
- **Curated Historic Campaigns**: Jump straight into iconic black-swan crashes, squeezes, and policy shocks across every market (see the auto-synced **Supported Markets** table above for live counts).

### 5. Synchronized Macro, Market-Scoped News, Battle Cards & Global Leaderboard
- Live readouts & charts for **Fed Funds Rate**, **DXY**, **Nasdaq Composite**, and **S&P 500**, plus optional zero-lookahead **Economic Calendar** (`CPI / NFP / FOMC`) and **Two-Layer Market-Scoped Breaking News Wire** (global macro layer + asset-specific feeds with zero cross-market noise).
- Full post-session KPI suite, equity curve, click-to-locate trade replay markers, `1200×675` PNG **Battle Cards** (X / Instagram share), and multi-asset **Global Leaderboard** (filterable by every supported market, ranked by Return % or Calmar Ratio).
- Full **Desktop & Mobile Responsive** layout and live **ZH / EN** language switching anywhere (launcher + in-terminal top bar + `/en` & `/zh` paths).

---

## Architecture

```mermaid
flowchart LR
  A1["Binance 1m Feed (BTCUSDT)"] --> B["IndexedDB Day-Chunk Cache"]
  A2["Dukascopy .bi5 Proxy (/api/market-data · Edge CDN)"] --> B
  B --> C["Zero-Lookahead 1m → Multi-TF Aggregator"]
  C --> D["Lightweight Charts v4 + SVG R:R / Draggable Pills"]
  C --> E["Margin & Weekend-Gap Matching Engine"]
  E --> F["Session Analytics & PNG Battle Card"]
  F --> G["Global Leaderboard API (/api/leaderboard)"]
  G --> H["Neon Serverless Postgres"]
```

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause market replay (or skip warmup) |
| `→` | Step forward 1 primary chart candle |
| `Delete` / `Backspace` | Delete selected support line, trendline, or R:R box |
| `Esc` | Reset active drawing tool / close popovers |

---

## Local Development

> To trade right away with the hosted Dukascopy data proxy and Global Leaderboard, launch the live terminal at **[tradertrainer.app/en](https://tradertrainer.app/en)** (or **[/zh](https://tradertrainer.app/zh)**).

```bash
git clone https://github.com/swen-chan/trader-trainer.git
cd trader-trainer
npm install
npm run dev
```

Run unit tests and production build:

```bash
npm test
npm run build
```

*(Note: `npm run dev` runs purely in the browser with local preview leaderboard & calibrated offline fallback for Gold/Nasdaq; use `vercel dev` if you want to run `/api/*` serverless routes locally.)*

---

## Releases & Contact

- Live Terminal: [tradertrainer.app/en](https://tradertrainer.app/en) · [tradertrainer.app/zh](https://tradertrainer.app/zh)
- Creator X (Twitter): [@SwenChan](https://x.com/SwenChan)
- Official Email: [hi@tradertrainer.app](mailto:hi@tradertrainer.app)
- Telegram Community: [Join Trader Trainer Group](https://t.me/+XWix2AWuj2E3YzE1)
- Version history: [CHANGELOG.md](./CHANGELOG.md) · [GitHub Releases](https://github.com/swen-chan/trader-trainer/releases)
- Bug reports, feature ideas, and pull requests are always welcome via [GitHub Issues](https://github.com/swen-chan/trader-trainer/issues).

---

## Disclaimer

Trader Trainer is a historical paper-trading simulator built strictly for educational practice and discipline review. Nothing in this project constitutes financial or investment advice. Historical market data is sourced from public Binance and Dukascopy feeds.

---

## License

MIT © [swen-chan](https://github.com/swen-chan)
