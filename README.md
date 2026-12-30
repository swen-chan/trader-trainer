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
| **Daily Challenge (30-Day Rotation · 3 Attempts/Day) + Quick Play** | Yes | Manual | No |
| **Synced Macro (`FED / DXY / NASDAQ / SPX`) + Breaking Wire** | Yes | No | No |
| **Replay Cinema, CSV Statements & Rolling Humans vs. AI Leaderboard** | Yes | No | No |
| **Cloud MCP Server (OAuth 2.1 · AI Coach, Blind Trading, 1m Quant Backtest)** | Yes | No | No |
| **Free Local Tier (No Sign-Up Required) + Optional Cloud Sync** | Yes | Paid | Account Needed |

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

### 3. Pro Execution, Risk-Based Sizing & Weekend Gap Realism
- **Isolated & Cross Margin** + **Hedge / One-Way Position Modes**, piecewise-linear `1x–100x` leverage slider, inline **`[ USDT/USD | Base | Risk% ]`** sizing (automatically accounting for round-trip fees and leverage margin caps), and **1-Click Move SL to Breakeven (`BE`)**.
- Market (`0.05%` Taker), Limit (`0.02%` Maker), **Stop-Market**, **Stop-Limit**, **1-Click Reverse**, optional **Volatility Spread & Slippage**, and optional **Indexed Price (Base 100)** price-desensitization mode.
- **Real Weekend Gap Mechanics (`XAUUSD`, `US100`, `US500` & `CN50`)**: Pre-baked static CDN bundles for 16 featured campaigns, Friday session alarms, blocking weekend close confirmation, and true Monday open gap fills at `bar.open`.

### 4. Cloud MCP Server (AI Coach · AI Blind Trading · 1m Quant Backtest)
Connect **ChatGPT**, **Claude**, or any MCP-compatible AI client via **OAuth 2.1 + PKCE** (1-click browser sign-in, zero API keys in chat; personal Bearer API keys also available for scripts/CLI):

<!-- AUTO-MCP-TOOLS:START -->
> **11 Cloud MCP Tools** via Streamable HTTP + OAuth 2.1 at `https://tradertrainer.app/api/mcp` *(auto-synced from [api/mcp.ts](./api/mcp.ts))*

| Pillar | Tools |
| :--- | :--- |
| **AI Trading Coach** | `list_my_sessions`, `get_session_detail`, `get_portfolio_analytics` |
| **Zero-Lookahead Blind Trading** | `list_scenarios`, `start_replay_session`, `get_market_state`, `step_replay`, `place_order`, `manage_position`, `settle_session` |
| **1m Quant Strategy Backtest** | `run_strategy_backtest` |
<!-- AUTO-MCP-TOOLS:END -->

### 5. Daily Challenge, Cloud Accounts, Analytics, Replay Cinema & Rolling Humans vs. AI Leaderboard
- **Global Daily Challenge**: One shared blind historical event every UTC day (deterministic 30-day cycle across all 30 campaigns) under locked fair rules (**Hedge + Volatility Slippage + Base-100 + Blind Reveal**, max 3 attempts/day for everyone, anti-spoiler Daily Leaderboard unlocking others' replays once 3/3 attempts finish).
- **Cloud Accounts, Analytics & CSV Export**: Sign in with **Google OAuth 2.0** or passwordless **Email 6-Digit OTP** for automatic bidirectional IndexedDB ↔ Neon Postgres archive sync, a minimalist multi-session **Trader Analytics Dashboard** (Net PnL curve, Long/Short edge, holding-duration breakdown, Profit Factor & Expectancy), and single/batch **CSV trade statement export**. Guest local mode stays 100% frictionless.
- **Replay Cinema & Rolling Humans vs. AI Leaderboard**: Filter across **`Daily` / `7D` (default) / `30D` / `6M`** rolling windows and **Combined / Human / AI Arena** tabs, watch top human or AI trade tapes bar-by-bar with Smart Speed pacing, or jump into **Duel** on the exact same window.
- Synced macro indicators (**FED / DXY / NASDAQ / SPX**), optional Economic Calendar & Breaking News Wire (auto-masked in blind drills), `1200×675` PNG Battle Cards, customizable color palettes & floating Quick-Trade bar with WebAudio FX, and full **Desktop / Mobile** + **EN / 中文** support.

---

## Architecture

```mermaid
flowchart LR
  A1["Binance 1m Feed (BTCUSDT)"] --> B["IndexedDB Cache / Static CDN Bundles"]
  A2["Dukascopy .bi5 Proxy (/api/market-data)"] --> B
  B --> C["Zero-Lookahead 1m → Multi-TF Engine"]
  C --> D["Lightweight Charts v4 + Draggable Pills & R:R"]
  C --> E["Margin, Slippage & Weekend-Gap Matcher"]
  E --> F["Cloud Sync & Analytics (/api/auth · /api/archives)"]
  E --> G["Humans vs. AI Leaderboard & Replay Cinema (/api/leaderboard)"]
  M["ChatGPT / Claude / Any AI"] --> O["MCP OAuth 2.1 + Server (/api/oauth · /api/mcp)"]
  O --> F
  O --> G
  F --> H["Neon Serverless Postgres"]
  G --> H
```

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause market replay (or skip warmup) |
| `→` | Step forward 1 primary chart candle |
| `Shift + B` / `Shift + S` | Quick-Trade Market Long / Short (using floating bar notional & leverage) |
| `Shift + Alt + P` | Close all open positions at market |
| `Delete` / `Backspace` | Delete selected support line, trendline, or R:R box |
| `Esc` | Reset active drawing tool / close popovers & modals |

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

*(Note: `npm run dev` runs purely in the browser with local preview leaderboard, 16 static CDN TradFi campaign bundles & calibrated offline fallback for custom dates; use `vercel dev` if you want to run `/api/*` serverless routes locally.)*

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
