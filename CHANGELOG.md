# Changelog

All notable changes to **Trader Trainer** will be documented in this file.

## [0.9.2] - 2026-12-31

**Daily Challenge, rolling leaderboards and simpler MCP sign-in**

### Added
- **Daily Challenge** gives everyone one blind run on the day's scenario. Start from the homepage, resume an unfinished run and finish to reveal the event and watch other traders' replays. A new challenge opens at 00:00 UTC (08:00 in China).
- **Daily and rolling leaderboards** let you compare human and AI results for today, the last 7 days, 30 days or 6 months. Daily runs start with 10,000 in simulated capital, Base 100 prices, hedge mode and volatility slippage. The economic calendar is hidden.
- **MCP browser sign-in** supports OAuth with PKCE alongside personal API keys. The connection guide includes ChatGPT, Claude and Cursor setup and a starter prompt for the Daily Challenge.

### Fixed
- Kept today's replays locked when an unfinished archive goes missing. Corrected a repeat at the start of some 30-day scenario rotations on both Web and MCP.
- Fixed MCP decoding of compact historical campaign bundles and corrected remaining position size after partial exits in Replay Cinema.
- Improved desktop toolbar and mobile layouts, and corrected USD and USDT labels across markets.

### Maintenance
- Added daily production checks for public pages, APIs, campaign data and desktop and mobile layouts.

## [0.9.1] - 2026-12-31

**Cloud MCP Server (AI Trading Coach, Zero-Lookahead AI Blind Trading & 1m Quant Strategy Backtester), Personal MCP API Keys & Human / AI / Combined Arena Leaderboard** — Turns Trader Trainer into a cloud-hosted Model Context Protocol (MCP) arena where any AI agent (Antigravity, Codex, Claude Code, Cursor, Gemini) can audit your past trading logs, trade unseen historical campaigns step-by-step with zero lookahead, run fast 1m quantitative backtests, and compete head-to-head against humans on a unified leaderboard with full Replay Cinema & Duel support.

### Added
- **Cloud Hosted MCP Server (`api/mcp.ts`, `api/_lib/mcpEngine.ts`, `api/_lib/mcpMarketData.ts`, `api/_lib/mcpBacktest.ts`)**:
  - Streamable HTTP JSON-RPC 2.0 endpoint at `https://tradertrainer.app/api/mcp` authenticated via personal Bearer API keys (`tt_live_...`), exposing **11 MCP tools** across three workflows:
  - **AI Trading Coach (3 tools)**: `list_my_sessions`, `get_session_detail`, and `get_portfolio_analytics` so AI agents can read your cloud-synced trade history, execution metrics, Long/Short edge, and holding duration diagnostics.
  - **Zero-Lookahead AI Blind Trading (7 tools)**: `list_scenarios`, `start_replay_session` (supporting `blindReveal`, Base-100 `indexedPrice`, `volatilitySlippage`, and `HEDGE` / `ONE_WAY` modes), `get_market_state`, `step_replay`, `place_order` (`MARKET`, `LIMIT`, `STOP_MARKET`, `STOP_LIMIT` with `riskPct` sizing), `manage_position` (`UPDATE_TPSL`, `MOVE_SL_BREAKEVEN`, `CLOSE`, `REVERSE`, `CANCEL_ORDER`), and `settle_session` (saves settled AI runs to `cloud_archives` for Replay Cinema and publishes verified `ReplayTape` entries to the AI Leaderboard).
  - **Fast 1m Quantitative Backtester (1 tool)**: `run_strategy_backtest` evaluating parameterized rule-based strategies (`ema_cross`, `donchian_breakout`, `rsi_mean_reversion`, `bollinger_reversion`, `macd_trend`) across 1–6 curated campaigns on real 1-minute historical data, with optional `saveBestToArchives` to inspect the winning run in Replay Cinema.
- **Personal MCP API Keys & Connect Modal (`api/auth.ts`, `src/components/McpConnectModal.tsx`, `src/data/authService.ts`)**:
  - Added SHA-256 hashed personal API key storage (`api_keys` table, max 5 active keys per user, one-time plaintext reveal on creation, instant revocation) via `/api/auth?action=api-keys`.
  - Added bilingual **AI / MCP** connect modal accessible from the homepage top bar, account menu, mobile drawer, and footer with 1-click config snippets for Antigravity / Cursor (JSON), Codex (TOML), and Claude Code (CLI) plus ready-to-paste starter prompts.
- **Human / AI / Combined 3-Tab Leaderboard (`api/leaderboard.ts`, `src/components/LeaderboardModal.tsx`, `src/data/leaderboardService.ts`)**:
  - Extended `leaderboard_entries` with `trader_type` (`HUMAN` | `AI`) and `ai_model` metadata plus indexed filtering (`traderType=ALL|HUMAN|AI`).
  - Added a 3-tab leaderboard switcher (**Combined (Human + AI)** / **Human Traders** / **AI Agent Arena**) with cyan `🤖 model` badges on AI entries and full **Watch Replay** & **Duel** support for settled AI runs.

## [0.9.0] - 2026-12-30

**Cloud Accounts (Google OAuth + Email OTP), Cross-Device Cloud Archive Sync & Personal Trader Analytics Dashboard** — Major milestone introducing persistent cloud trader accounts, automatic bidirectional IndexedDB ↔ Neon Postgres archive sync, and a multi-session performance & strategy attribution dashboard while keeping guest local mode 100% free and frictionless.

### Added
- **Cloud Accounts (`api/auth.ts`, `AuthContext.tsx`, `AuthModal.tsx`)**:
  - **Google OAuth 2.0 Sign-In** with HttpOnly `SameSite=Lax` 30-day SHA-256 session cookies and CSRF `state` verification (`/api/auth/google/callback` rewrite via `vercel.json`).
  - **Passwordless Email 6-Digit OTP Sign-In** via Resend (`noreply@tradertrainer.app`) with 10-minute TTL, single-use invalidation, 45s cooldown, IP rate-limiting, and 5-attempt lockout protection.
  - Auto-bootstrapped Neon Postgres schema (`users`, `auth_sessions`, `auth_otps`) with `tier` (`FREE` / `PRO`) and `pro_expires_at` fields ready for upcoming Pro subscriptions, plus inline display name editing and clean logout.
- **Cross-Device Cloud Archive Sync (`api/archives.ts`, `App.tsx`)**:
  - Automatically merges local browser IndexedDB archives with Neon Postgres `cloud_archives` upon sign-in (resolving conflicts by newest `updatedAt`) and silently syncs session creation, settlement, renames, review notes, review tags, and deletions across devices.
- **Personal Trader Analytics Dashboard (`AnalyticsDashboardModal.tsx`, `portfolioAnalytics.ts`)**:
  - Accessible from the homepage header, account dropdown, and saved archives bar, with live filters for status (`Settled` / `All`), instrument (`All` / `BTC` / `XAUUSD` / `US100` / `US500` / `CN50`), and time window (`All` / `7D` / `30D` / `90D`).
  - 6-card portfolio KPI strip (Cumulative Net PnL & Avg Return, Trade Win Rate, Profit Factor & Payoff Ratio, Expectancy per Trade, Session Win Rate & Active Streak, Total Fees & Slippage), automated diagnostic insights, interactive cumulative Net PnL SVG curve, Long vs Short edge attribution, Holding Duration breakdown (`<1h`, `1-4h`, `4-24h`, `>24h`), and clickable per-market breakdown table.

### Fixed
- **Unified Trader Identity**: Locked settlement battle card, leaderboard header, and self-replay handles to the signed-in cloud account `displayName` (editable solely in the top-right Account menu); guests can click their handle to sign in and claim their cloud identity.
- **Mobile Homepage Header Aggregation**: Collapsed secondary header controls into a compact `☰` navigation menu below `820px` so mobile viewports stay strictly single-screen with zero horizontal overflow.
- **Header Stacking Context & Page Title Reset**: Raised `.swiss-header` stacking order cleanly above `.swiss-main` when seasonal effects are active, and restored the homepage `document.title` when navigating back from `/pricing`, `/terms`, or `/privacy`.

## [0.8.3] - 2026-12-30

**Public Pricing, Terms of Service & Privacy Policy Pages (`/pricing`, `/terms`, `/privacy`) & Global Footer Navigation** — Adds standalone bilingual compliance and pricing pages aligned with Waffo Merchant-of-Record review requirements, cleans payment-risk meta wording, and unifies dark terminal TP/SL input styling.

### Added
- **Standalone Bilingual Public Pages (`/pricing`, `/terms`, `/privacy`)**:
  - Added a reactive `RootRouter` in `src/main.tsx` with static-route preservation in `I18nContext` so direct visits, refreshes, and live `EN / 中文` toggles work seamlessly across `/pricing`, `/terms`, `/privacy`, and `/admin`.
  - **`/pricing`**: Side-by-side Free ($0 forever, 1 historical blind replay per market per day) vs Pro (Founding Early Bird Monthly $14.9/mo for 6 months vs $29.9/mo standard, and Founding 6-Month Pass $69 / 180 days one-time, unlimited multi-asset replays, cloud-hosted MCP & AI quant testing API coming next release, unlimited cloud sync, analytics, and replays), Pro-first ordering on mobile viewports, global payment method badges (Visa / Mastercard / Apple Pay / Google Pay / Alipay / WeChat Pay), and concise FAQ.
  - **`/terms`**: Full Terms of Service & 7-day Refund Policy clearly stating 100% virtual historical market replay & simulated paper trading (no real-money trading, brokerage, or investment advice), Waffo Merchant of Record billing disclosure, cancellation rules, disclaimers, and `hi@tradertrainer.app` support contact.
  - **`/privacy`**: Complete Privacy Policy detailing local browser storage, voluntary leaderboard submissions, cloud account sync, PII-free telemetry, infrastructure subprocessors (Vercel, Neon Postgres, Resend, Waffo), retention, and data export/deletion rights.
- **Global Footer Navigation & Meta Cleanup**:
  - Added clickable `Pricing / 定价`, `Terms / 服务条款`, and `Privacy / 隐私政策` links across the homepage footer (`SessionLauncher.tsx`) and all standalone pages.
  - Updated `index.html` title, description, and Open Graph copy to emphasize historical market replay, technical charting, and simulated paper trading.

### Fixed
- **OrderPanel TP/SL Dark Input Styling**: Styled `.tpsl-inputs-box` and `.tpsl-leg-row input[type='number']` to match the dark Swiss-terminal theme cleanly.

## [0.8.2] - 2026-12-30

**Risk-Based Position Sizing (`Risk%`) & 1-Click Move SL to Breakeven (`BE`)** — Adds FX Replay-inspired risk-first execution workflows directly into the order panel and open-position controls, fully bilingual (`zh`/`en`) and compatible with Indexed Price (Base 100), Hedge Mode, and One-Way Mode.

### Added
- **Risk-Based Position Sizing (`按风险 / Risk%`)**:
  - Added a dedicated **`Risk%`** unit mode alongside quote (`USDT`/`USD`) and base (`BTC`/`oz`/`U`) sizing in Open mode, with quick presets (`0.5%` / `1%` / `2%` / `3%` / `5%`) plus custom `%` of live account equity or fixed quote risk amount.
  - Accurately accounts for round-trip open + stop-loss close fees (Maker open for Limit/Stop-Limit, Taker open for Market/Stop-Market, Taker close for SL): `unitRisk = |entry - SL| + entry * openFee + SL * closeFee`.
  - Auto-clamps oversized tight-stop positions to the current leverage margin cap with a clear inline actual-risk notice, blocks missing or wrong-side stop losses inline, and links seamlessly with on-chart `RR_LONG` / `RR_SHORT` 1-click order prefill to display live estimated SL, net TP, and R:R.
- **1-Click Move SL to Breakeven (`保本 / BE`)**:
  - Added a per-position **`BE` (`保本`)** button next to TP/SL controls in `BottomAccountPanel` (supporting independent Long/Short legs in Hedge Mode).
  - Calculates the exact fee-covering breakeven stop price rounded away from loss to asset tick precision (`ceil` for Long, `floor` for Short) so triggering SL guarantees net realized PnL ≥ 0.
  - Enabled only when floating profit clears round-trip fees (disabled with clear bilingual tooltips while losing, inside the fee zone, or already at breakeven); clicking immediately updates `stopLoss` and syncs the chart SL line without modal interruption.

## [0.8.1] - 2026-12-30

**Static CDN Historical Bundles for All 16 Gold / Nasdaq / S&P 500 Campaigns, Zero-5xx Market-Data Resilience & Smooth Progressive Loading** — Eliminates upstream Dukascopy `502`/`504` error storms, cuts featured TradFi campaign loads to ultra-compact ~71–126 KB edge-cached bundles with full 7-timeframe parity (`5y 1w` through `1m`), and upgrades loading feedback across all 5 assets.

### Added
- **Pre-Baked Static CDN Campaign Bundles (16 Featured TradFi Campaigns)**:
  - Pre-baked all **16 featured `XAUUSD` (6), `US100` (5), and `US500` (5)** campaigns into ultra-compact v2 delta-encoded integer JSON bundles (`71–126 KB` gzipped each, `1.64 MB` total) under `public/data/campaigns/`, served via Vercel Edge CDN with immutable caching (`max-age=31536000, immutable`) and browser Cache API persistence (`tt-campaigns-v3`) for zero serverless invocations and instant repeat loads.
  - Full 7-timeframe pre-warm depth aligned 100% with BTC (`1w` 5 years / 265 weeks, `1d` 1+ year, `4h` 180d, `1h` 90d, `15m` 21+ trading days, `5m` 7+ days, `1m` 8d pre-roll + complete replay).
  - Added `/admin` telemetry distinction for `STATIC_CDN` loads alongside `BINANCE`, `DUKASCOPY`, and `SYNTHETIC_FALLBACK`.
- **Single-Point Upstream Probe, 60s Circuit Breaker & Graceful Degradation**:
  - Replaced the 13+ concurrent `/api/market-data` launch stampede on custom/random TradFi dates with a single `?probe=1` health check (`≤4s` client / `3.5s` server timeout), a 60-second client circuit breaker, and bounded 3-worker fail-fast fetching.
  - Tightened `/api/market-data` upstream timeout from `12s` → `5s`, added diagnostic header `X-Market-Data-Status`, and returned short edge-cached (`s-maxage=20`) graceful degradation `200 { unavailable: true }` for upstream Dukascopy `429`/`5xx`/timeouts so Vercel `5xx` alerts strictly reflect genuine application errors.
- **Universal Smooth Progressive Loading Bar (All 5 Assets)**:
  - Added real `ReadableStream` byte-stream progress for static CDN bundles, per-timeframe pre-warm progress for BTCUSDT, and a universal 80ms eased progress interpolator across Quick Play, Custom Play, Spectator Replay, and Session Resume so progress glides continuously without stalling.

## [0.8.0] - 2026-12-29

**Pro Terminal Ergonomics: Conditional Breakout Orders, 1-Click Reverse & Close All, Draggable Chart Quick-Trade Bar, WebAudio FX & Custom Color Palettes** — Major execution and terminal customization upgrade bringing pro derivatives-terminal ergonomics directly to historical market replay.

### Added
- **Conditional / Breakout Trigger Orders (`Stop Market` & `Stop Limit`)**:
  - Added a 3rd **`Stop` (`条件单`)** tab in the Order Panel that auto-detects cross-above / cross-below direction, executes either as a Market fill (with live volatility spread/slippage) or converts into a resting Limit order (with half-spread penetration), renders as a cyan dashed line on the chart, and supports direct on-chart drag editing & Indexed Base-100 scaling.
- **1-Click Position `Reverse` & `Close All`**:
  - Added an atomic **`Reverse` (`反手`)** button on every open position row to close 100% at market and immediately open an opposite-side position at the same leverage and size (clamped cleanly to available margin).
  - Added a **`Close All` (`一键全平`)** button in the Positions tab header (plus `⇧⌥P` hotkey).
- **Draggable On-Chart Quick-Trade Bar (with Live Ask/Bid Spread)**:
  - Toggleable floating Quick-Trade widget directly on the candlestick canvas with drag-to-reposition persistence, inline notional input, clickable leverage cycle (`1x/5x/10x/20x/50x`), and live **Ask / Bid** pricing reflecting dynamic volatility spread expansion in real time.
- **Terminal Preferences (`Prefs`): Color Palettes, Sound FX, Profit Glow & Hotkeys**:
  - **3 Market Color Palettes**: International (`Green Up / Red Down`), Asia (`Red Up / Green Down`), and Colorblind-Safe (`Blue Up / Rose Down`), synced live across candles, volume bars, price lines, and terminal buttons.
  - **Zero-Dependency WebAudio Sound FX**: Subtle synthesized audio cues for order placement, fills, profitable closes, stops, and alerts with mute toggle and volume slider.
  - **Profitable Close Celebration**: Tasteful floating PnL burst banner at the top of the chart on winning closes (toggleable).
  - **Power-User Hotkeys**: `⇧B` Quick Buy, `⇧S` Quick Sell, `⇧⌥P` Close All, alongside `Space` Play/Pause and `→` Step Bar.

## [0.7.3] - 2026-12-28

**Indexed Price Mode (Base 100 · `0.0001` Precision)** — Optional proportional price normalization that maps the session start price to `100.0000`, letting experienced traders drill pure price-action structure without subconscious historical price anchoring.

### Added
- **Optional Indexed Price Toggle (`Base 100`)**:
  - Added an **Indexed Price (Base 100)** toggle on both the homepage trading-rules strip and the live terminal topbar (default OFF; toggleable anytime mid-session).
  - Normalizes the session opening price to **`100.0000`** with **`0.0001` (4-decimal)** precision across candlesticks, EMA/MA, MACD, price axes, order inputs, draggable TP/SL/Limit lines, drawings, and engine notifications.
  - Proportionally maps displayed quantities to **Indexed Units (`U`)** (`displayQty × displayPrice === realQty × realPrice`) so notional value, margin, and USD PnL remain 100% invariant while preventing reverse-engineering of real asset prices.
  - Underlying matching, equity curves, leaderboard verification, and spectator cinema replays continue to run on 100% real historical market prices.
- **Automatic Real-Price Reveal at Settlement**:
  - Completing a session automatically restores real prices and highlights the full reveal (`100.00 → 118.40`, real range `60,000.0 → 71,040.0 USDT`) in the Settlement banner.

## [0.7.2] - 2026-12-28

**Dynamic Half-Spread Limit Penetration & Realistic Resting-Order Queueing** — Upgrades Limit Order matching under Volatility Spread & Slippage mode to model real-world "touch without fill" during macro spikes without requiring an L2 order book.

### Added
- **Spread-Penetration Limit Fills (No L2 Order Book Needed)**:
  - When **Volatility Spread & Slippage** is enabled, resting Limit Orders now require genuine Bid/Ask half-spread penetration (`Ask = mid × (1 + halfSpread) ≤ Buy Limit`, `Bid = mid × (1 - halfSpread) ≥ Sell Limit`) to execute.
  - Calm candles (`1.0x`) fill nearly identically to mid-price touches, while high-volatility / CPI / NFP / FOMC release bars (`5x–12x`) realistically reproduce razor-thin touches that fail to fill — while still remaining 100% deterministic for Leaderboard verification and Spectator Cinema Replays.
  - Filled Maker limit orders continue to execute at the exact limit price (or better on a true gap-open) with zero adverse slippage.
- **Live Limit Penetration Buffer Indicator**:
  - Switching the Order Panel to **Limit** mode displays the live **Limit Penetration** / **Macro Limit Buffer** (`multiplier` and `±halfSpread%`) with an explanatory tooltip.

### Fixed
- **Resting Limit Orders Placed at `Last` Price**:
  - When **Volatility Spread & Slippage** is enabled, placing a Buy or Sell Limit right at `Last` (`markPrice`) now stays resting in **Open Orders** (since `Bid < Last < Ask`) instead of immediately converting to a Taker Market fill.
  - Marketable limit orders that intentionally cross `Ask` / `Bid` now inherit active 1m bar spread/slippage and display a clear crossing-spread toast.

## [0.7.1] - 2026-12-28

**Toggleable Volatility Spread & Slippage, Direct Self-Replay & Replay Verification Fix** — Live toggleable dynamic spread/slippage scaled by 1m volatility and macro shocks (accessible on both the launcher rules strip and terminal topbar), instant self-replay from Settlement & Archives, widened Leaderboard with sticky Watch/Duel column, and 1m replay verification off-by-one fix.

## [0.5.0] - 2026-12-23

**1-Click Quick Play, Instant Battle Card Settlement, Dynamic X Cards & Resizable Workspace** — Faster jump-in replay with hidden-event reveals and instant replay loops, battle-card-first settlement with automatic global ranking and live X card previews, top horizontal market news ticker, resizable account & macro panels, and paginated global leaderboard.

### Added
- **1-Click Quick Play & Historical Reveal**:
  - Streamlined the launcher to a 1-click **Quick Play** entry per asset that draws from our expanded **30-event high-volatility campaign pool**, keeping dates and event titles hidden during live play and revealing the historical event upon settlement.
  - Added one-click **Next Round** and **Replay Same** actions at settlement so traders can jump into a fresh drill or practice the same window again immediately.
  - Kept custom campaign selection, random year/span controls, and position mode neatly tucked in a collapsible custom drawer.
- **Battle-Card-First Settlement & Dynamic X Share Cards**:
  - Settlement now opens directly into the centerpiece high-res **Battle Card** (with event headline, return %, equity curve, discipline KPIs, and rank badge), backed by one-click **Copy Image**, **Share on X**, and **Next Round**.
  - Added server-rendered dynamic **X / Open Graph Battle Cards** (`/share` + `/api/og-card`) and a brand homepage card so sharing on X automatically renders a full battle card preview with clean formatted copy and zero popup blocking.
  - Added **Session Review Notes** inside the optional deep review panel alongside custom archive naming, execution locate, and CSV statement export.
- **Top Horizontal Market News Ticker**:
  - Replaced bottom-right news popups with a sleek horizontal scrolling **Market News** bar directly above the candlestick chart, featuring hover-pause, manual pause/resume, relative-day masking during Quick Play, and one-click access to the full wire.
- **Resizable & Collapsible Workspace Panels**:
  - Added drag-to-resize handles and one-click collapse toggles for both the bottom **Positions / Orders / History / Calendar** panel and the top-right **Macro & US Equities** bar (defaulting to a compact 1-line summary above the order ticket).
- **Paginated Global Leaderboard & Auto-Ranking**:
  - Settled sessions with at least 1 execution now automatically sync to the Global Leaderboard without manual form friction.
  - Expanded leaderboard capacity to **2,000 entries** with clean pagination (`Prev / Next`).

### Improved
- **Clearer Trading & Live-Execution Polish**:
  - Clarified Order Panel position mode labels to **Long & Short** / **One-Way Only** (`允许双向交易` / `仅允许单向持仓`).
  - Added direct **Live Trading** shortcuts (Binance / OKX) at the bottom of the settlement card.

## [0.4.2] - 2026-12-21

**Precision Charting Feel, Continuous Playback Slider, `1m` Scalping & Post-Settlement Statements** — TradingView-grade OHLC Magnet Mode, `Shift` 0°/45°/90° angle locking & Measure Ruler, continuous 4-stop playback speed slider (`1s=1m` – `1s=1h`), `1m` candlestick timeframe, synced main/sub-pane crosshair time axis, one-click post-settlement CSV/Excel statement export, and official migration to `tradertrainer.app`.

### Added
- **OHLC Magnet Mode (`OFF` / `WEAK` / `STRONG`)**:
  - Added a 3-state Magnet toggle on the left drawing rail that snaps drawing points and draggable handles directly to candle Open/High/Low/Close extremes with a live OHLC target ring.
  - Hold **`⌘` (macOS) / `Ctrl` (Windows/Linux)** anytime to temporarily invert Magnet Mode without leaving the chart.
- **`Shift` Angle Lock & Measure Ruler (`RULER`)**:
  - Hold **`Shift`** while drawing or editing trendlines to snap cleanly to **0° horizontal, 45° diagonal, or 90° vertical** with live angle feedback.
  - Hold **`Shift` + Click/Drag** anywhere on the chart (or select the new Ruler tool) to measure price delta, percentage change, bar count, and elapsed duration without leaving permanent drawings behind.
- **Continuous 4-Stop Playback Speed Slider (`1s=1m` – `1s=1h`)**:
  - Replaced fixed speed buttons with a piecewise-linear slider anchored at **`1m` · `5m` · `15m` · `1h`** (drag continuously for any integer speed from `1m/s` to `60m/s`, or click any stop), backed by a 20Hz-capped smooth scheduler.
- **`1m` (1-Minute) Candlestick Timeframe**:
  - Added `1m` charts with a smooth 3,000-bar rolling window and pre-warm support for scalping practice alongside `1s=1m` slow replay (auto-pinned on new and legacy sessions).
- **Post-Settlement Trade Statement Export**:
  - One-click export of settled sessions as Excel/Numbers-ready UTF-8 BOM **CSV** statements (including summary metrics and full execution log), available inside the Settlement modal and the Launcher Local Archives.

### Improved
- **Synced Main & Sub-Pane Crosshair Time Axis**:
  - Linked vertical crosshairs across the main candlestick pane and Volume / MACD / RSI sub-panes so hovering any candle highlights the exact date & time on the bottom time axis.
- **Chart Rendering & Precision Polish**:
  - Coalesced overlay refreshes with `requestAnimationFrame` on drag/zoom only, added SVG plot-area `<clipPath>` so drawings never bleed over price/time axes, unified multi-asset tick precision during drags, and simplified the step-bar control to a compact icon button.
- **Official Brand Domain & Bilingual Localization**:
  - Migrated official links, metadata, and share cards to **`https://tradertrainer.app`** and **`hi@tradertrainer.app`**, and dynamically localized default session & campaign names when switching between Chinese and English.

### Fixed
- **Off-Screen Trajectory Clipping**:
  - Upgraded trajectory badges and lines to full 2D viewport clipping so trades whose entry lies above or below a zoomed-in timeframe anchor their PnL badge cleanly at the visible exit with an edge entry-price indicator on hover.
- **Playback Hotkey Focus**:
  - Released slider focus on pointer up and exempted range inputs from text-input hotkey blocking so pressing `Space` or `→` immediately after adjusting speed plays/steps without an extra chart click.
- **Session Resume Feed Consistency**:
  - Locked each archive to its originating market feed on resume so historical fill coordinates stay aligned with their candles across sessions.

## [0.4.1] - 2026-12-20

**Hedge Mode (Dual Long/Short) & Zero-Occlusion Charting** — simultaneous Long & Short positions with a redesigned `Open / Close` order panel, optional **One-Way Discipline** mode, candle-aware auto-avoiding PnL badges with **Hover Spotlight Isolation**, non-occluding execution tooltips, and a backend decoder fix.

### Added
- **Hedge Mode (Default) & Optional One-Way Discipline**:
  - Traders can now hold **one Long and one Short position simultaneously**, scaling each side independently with separate Entry prices, TP/SL targets, draggable chart pills, and non-overlapping trade trajectories.
  - **Isolated Margin** isolates liquidation to the individual leg; **Cross Margin** shares wallet equity across hedged legs and reflects net-exposure risk reduction.
  - Added an optional **One-Way Discipline** toggle on the launcher (OFF by default) for traders who want strict single-direction training with opposite-side open blocking.
- **Redesigned `Open / Close` Order Panel**:
  - Replaced the hidden reduce-only checkbox with an exchange-style **`Open` / `Close`** tab switcher, showing live closable sizes per side and a side selector when both Long and Short are open.
  - Added inline red validation hints blocking illogical Limit Close prices that cross mark price (e.g., Limit Close Short at or above mark, or Limit Close Long at or below mark).

### Improved
- **Zero-Occlusion Chart Overlays & Hover Spotlight**:
  - Built a candle-aware layout engine that automatically positions closed-trade PnL badges in open sky clear of candlesticks, other badges, the top-left OHLC legend, and right-side order pills, linked with subtle leader hairlines.
  - Simplified PnL badges to clean signed figures (`+$239.31` / `-$57.92`, retaining short tags only for `TP` / `SL` / `LIQ`) and added **Hover Spotlight Isolation** (hovering any trade dims all other trajectories and highlights the focused trade in a crisp glowing solid line with entry/exit rings).
  - Upgraded the left rail trajectory toggle to a **3-state cycle** (`All Badges` → `Hover-Only` → `Hidden`).
  - Removed cluttered on-candle long text markers (`Trim Long @...` / `Close Long @...`), keeping clean geometric arrows with an instant **non-occluding candle hover execution tooltip**.
  - Slimmed active position/TP/SL/limit order pills by ~40%, widened the right-hand chart corridor (`rightOffset`), and added automatic ghost-fading when candlesticks scroll beneath a pill.

### Fixed
- **Backend Decoder Stability**:
  - Replaced the external `lzma-purejs` dependency in `/api/market-data` with a zero-dependency TypeScript LZMA1 decoder to resolve a Vercel serverless packaging/decoding error.
- **Trade Trajectory Pairing**:
  - Fixed independent Long/Short trajectory pairing in Hedge Mode and resolved legacy `REVERSE` trajectory tracking gaps.

## [0.4.0] - 2026-12-18

**Drawing Studio & Post-Trade Trajectory Review** — unified TradingView-style left drawing toolbar, 3 new charting/review tools (**Rectangle Zone**, **Fibonacci Retracement**, **Review Text Notes**), **Entry → Exit Trade Trajectories**, and automated README/Banner syncing.

### Added
- **Unified TradingView-Style Left Vertical Drawing Rail**:
  - Moved all charting tools out of the top bar into a crisp 42px Swiss Precision vertical rail (collapses to a sleek horizontal strip on mobile) with zero-delay unclipped bilingual hover cards explaining every tool.
- **Rectangle Supply/Demand Zones (`RECT`)**:
  - Click-move-click or drag-to-draw ranges, Order Blocks, and supply/demand zones with percentage height readout, 4-color swatch switcher, draggable corners & body, and cross-timeframe sync.
- **Fibonacci Retracement (`FIB`)**:
  - Plots `0 / 0.236 / 0.382 / 0.5 / 0.618 / 0.786 / 1` levels with exact asset-precision prices, golden-pocket (`0.5–0.618`) shading, and draggable anchors.
- **Review Text Notes (`NOTE`)**:
  - Click anywhere on the chart to pin a callout note via an inline Obsidian editor (4 tone colors, `Enter` to save, drag to move, double-click to edit — available during replay and post-settlement review).
- **Trade Trajectory Overlay (`Entry → Exit`)**:
  - Automatically pairs weighted average entries with partial closes, manual closes, TP, SL, and liquidations into Emerald (profit) / Crimson (loss) dashed trajectory lines with floating net PnL + action badges, toggleable from the left rail.
- **Automated Documentation Sync**:
  - Updated `docs/banner.svg` to timeless `MULTI-ASSET REPLAY`, switched README version badges to dynamic GitHub Release badges, and added `scripts/sync-readme.mjs` (`npm run sync:docs`) to auto-generate the supported markets table from `src/data/assets.ts` & `src/data/scenarios.ts`.

## [0.3.2] - 2026-12-18

Added **FTSE China A50 (`CN50`)** market replay with 4 classic China A-share historic campaigns, plus a **two-layer market-scoped Breaking News Wire** with 20+ China historical events.

### Added
- **FTSE China A50 (`CN50`) Multi-Asset Support**:
  - Wired Dukascopy `CHIIDXUSD` (`1m / 1h / 1d`, 2017–present, USD-denominated) through `/api/market-data` with Edge CDN immutable caching, automatic point-divisor calibration, weekday break handling & weekend gap execution, and full `CN50` leaderboard filtering + battle-card hashtags.
  - Upgraded the launcher selector to a balanced **5-column responsive grid** (`BTCUSDT · XAUUSD · US100 · US500 · CN50`).
  - Added **4 China A50 Historic Campaigns**: `2020 COVID Panic & Post-Holiday V-Reversal`, `2021 Core Blue-Chip Blow-Off Top`, `2022 Oct Capitulation & Sentiment Bottom`, and `2024 924 Policy Short Squeeze & Whiplash` (bringing total campaigns to **24**).
- **Two-Layer Market-Scoped Breaking News Wire**:
  - Upgraded `newsWire.ts` with a **Global Macro Layer** (shared across all 5 markets: Fed, tariffs, geopolitics, SVB, Yen carry unwind, DeepSeek, 924 global stimulus) + **Market-Scoped Layer** (`scopes` tagging per asset so China policy, crypto-only events, US tech headlines, and Gold central bank flows never cross-contaminate).
  - Added 20+ curated bilingual China A-share & PBOC historical events (`2020–2025`) plus era-authentic `CN50` and `XAUUSD` rolling wire templates.

## [0.3.1] - 2026-12-18

Added **S&P 500 (`US500 / SPY`)** market replay with 4 classic historic campaigns, plus local-timezone leaderboard timestamps and a subtle UTC hover hint.

### Added
- **S&P 500 (`US500 / SPY`) Multi-Asset Support**:
  - Wired Dukascopy `USA500IDXUSD` (`1m / 1h / 1d`, 2011–present) through `/api/market-data` with Edge CDN immutable caching, automatic point-divisor calibration, Mon–Fri weekend close & Monday gap execution, and full `US500` leaderboard filtering + share card hashtags.
  - Upgraded the launcher asset selector into a balanced 4-column grid (`BTCUSDT · XAUUSD · US100 · US500`).
  - Added **4 S&P 500 Historic Campaigns**: `2020 Four Circuit Breakers`, `2022 June CPI Bear Market Plunge`, `2023 SVB Banking Crisis Reversal`, and `2024 Yen Carry Unwind & V-Recovery` (bringing total campaigns to **20**).

### Improved
- **Local-Timezone Leaderboard & Subtle UTC Hint**:
  - Global Leaderboard submission timestamps now automatically display in the viewer's local browser timezone (with full timezone offset on hover).
  - Added a subtle hover `ⓘ` tooltip next to the replay terminal's UTC clock and explicit `Time (UTC)` header on open limit orders.
  - Simplified homepage footer credit to `by Swen · Trader Trainer v0.3.1`.

## [0.3.0] - 2026-12-17

Synchronized resizable oscillator sub-panes (**Volume**, **MACD**, **RSI**), community Telegram integration, Creator footer, and production API security hardening.

### Added
- **Optional MACD & RSI Sub-Panes (OFF by default)**:
  - Toggle `MACD (12, 26, 9)` (DIF, DEA, dynamic expanding/contracting histogram) and Wilder-smoothed `RSI (14)` (`70 / 50 / 30` reference levels) inside the **Indicators** toolbar menu with customizable periods and persisted preferences.
  - Strictly zero-lookahead calculations synchronized 1:1 with the main candlestick chart (pixel-locked right price scales & bidirectional zoom/scroll sync).
- **Vertically Draggable Sub-Pane Heights (Volume, MACD & RSI)**:
  - Upgraded **Volume (VOL)** into its own synchronized sub-pane alongside **MACD** and **RSI**; every sub-pane features a draggable top border (`ns-resize`, touch-supported, double-click to reset) with persisted heights in `localStorage`.
- **Telegram Community & Creator Footer**:
  - Added header Telegram Group link on the launcher plus a minimalist Swiss Precision footer (`Built by Swen` · X `@SwenChan` · GitHub · Telegram `@redemptionandy` & Community Group).
- **Production API Hardening**:
  - Locked `/api/market-data` and `POST /api/leaderboard` to same-origin requests, added persistent Neon Postgres rate limiting (`2 submissions / min / IP`), row-count capping (`500` entries), and hardened `.gitignore` + README disclaimers.

## [0.2.1] - 2026-12-16

### Improved
- **Historic Campaigns Market Heading**: Added a dynamic Swiss-style section heading directly above the Historic Campaigns card grid (`BTC CAMPAIGNS · BTCUSDT`, `GOLD CAMPAIGNS · XAUUSD`, `NASDAQ 100 CAMPAIGNS · US100` and localized Chinese equivalents) with campaign count so traders always see at a glance which market they are browsing.

## [0.2.0] - 2026-12-16

Multi-asset expansion (**Spot Gold `XAUUSD`** & **Nasdaq 100 `US100`**), TradingView-grade on-chart order interaction, Risk-Reward (`R:R`) drawing tool, and realistic non-24/7 weekend close/gap execution.

### Added
- **Multi-Asset Support (`BTCUSDT` · `XAUUSD` · `US100`)**:
  - New Vercel Serverless proxy (`/api/market-data`) decoding Dukascopy `.bi5` LZMA historical 1m/1h/1d feeds (`lzma-purejs`) with automatic era price-divisor calibration, zero-volume placeholder filtering, Vercel Edge CDN immutable caching (`s-maxage=31536000`), and browser IndexedDB caching.
  - 3-instrument launcher selector + **8 new Gold & Nasdaq 100 Historic Campaigns** (`2020 COVID Flush`, `2022 Geopolitical Gold Spike`, `2023 SVB Breakout`, `2024 $2,400 ATH`, `2020 US Circuit Breakers`, `2022 Oct CPI Reversal`, `2023 NVDA AI Squeeze`, `2024 Yen Carry Black Monday`).
  - Dynamic asset precision (`2` decimals for Gold, `1` for BTC/US100) and multi-asset filtering (`BTCUSDT` / `XAUUSD` / `US100`) on the Neon Postgres Global Leaderboard.
- **TradingView-Style Draggable On-Chart Pills**:
  - Interactive segmented pills directly on chart price lines for **Position Entry** (live PnL), **TP**, **SL**, and **Open Limit Orders** (opening & Reduce-Only closes), supporting vertical drag-to-modify with live PnL preview, validation/snap-back, anti-overlap staggering, and one-click `×` cancel/clear.
- **Long / Short Risk-Reward (`R:R`) Position Tool**:
  - Cross-timeframe (`5m–1w`) green/red R:R position planner with independently draggable TP, SL, Entry, width, and body handles, plus floating `Flip L/S`, `Fill Order` (auto-loads Entry + TP/SL into Order Panel), and `Delete`.
- **Order Panel Notional `USD/USDT ↔ Base Unit` Switcher**:
  - Inline `[ USDT | BTC ]` / `[ USD | oz ]` / `[ USD | US100 ]` sizing toggle with automatic quantity conversion and `25% / 50% / 75% / 100%` support.
- **Non-24/7 Market Hours, Friday Risk Alarm & Monday Gap Execution**:
  - Silent skip of daily 1-hour weekday rollover pauses.
  - Centered auto-pausing **Friday Session Alarm Modal** right at Friday market open (~21h ahead of weekend close) so traders have ample reaction time even at `1s = 1h` speed.
  - Blocking **Weekend Close Confirmation Modal** at Friday close (no last-second bailout/close button; orders locked while closed) and true Monday open gap-through-SL/TP/Liq/Limit execution at `bar.open`.
- **In-Terminal ZH/EN Language Switcher**:
  - Compact `中 | EN` toggle in the trading terminal top bar for instant bilingual switching mid-session.

### Fixed
- Locked desktop terminal top bar to a stable single row (`flex-wrap: nowrap`, fixed Play/Pause width, `tabular-nums` account stats) to eliminate 1-row/2-row layout jumping between paused and playing states.

## [0.1.0] - 2026-12-15

Initial public release of **Trader Trainer** — Zero-Lookahead Historical Market Replay & Trading Discipline Terminal.

### Added
- **Zero-Lookahead 1m Multi-Timeframe Engine**: Synthesizes live `5m / 15m / 1h / 4h / 1d / 1w` bars from real historical Binance `1m` klines (IndexedDB day-chunk cached + calibrated offline fallback).
- **Interactive Charting & Technical Analysis**: Single & Dual split-screen synchronized charts, customizable `EMA(X) / MA(X)` periods & colors (`EMA 7/25/99` default), draggable horizontal S/R lines, price alert lines, and TradingView-style ray-extendable trendlines.
- **U-Margined Perpetual Futures Matching Engine**: Isolated & Cross margin switching with dynamic liquidation recalculation, piecewise-linear `1x–100x` leverage slider, Market/Limit orders (`0.05%` Taker / `0.02%` Maker), staggered Reduce-Only Limit Close orders, intra-bar SL/TP path resolution, and smart auto-pause triggers.
- **Random Blind Replay & 8 Historic Campaigns**: Random training across `2019–2026` (`3D / 7D / 14D / 30D`) plus 8 landmark BTC regimes (`2019 1025`, `2020 312`, `2020 $20K ATH`, `2021 519`, `2022 LUNA`, `2022 FTX`, `2023 SVB`, `2024 Spot ETF`).
- **Synchronized Macro Environment & Breaking Wire**: Real-time `FED RATE`, `DXY`, `NASDAQ`, and `S&P 500` snapshots + interactive charts, optional zero-lookahead US Economic Calendar (`CPI / NFP / FOMC`), and exogenous Breaking News Wire.
- **Settlement Review, PNG Battle Cards & Global Leaderboard**: Full KPI suite, equity curve, click-to-jump execution markers, `1200×675` PNG battle card preview & direct X/Instagram sharing, and Neon Serverless Postgres global leaderboard (Return % & Calmar ratio).
- **Full Desktop & Mobile Responsive Layout**: Dedicated mobile top macro/news banners, full-screen chart, and slide-up trade/account drawers.
- **Full ZH/EN Bilingual Localization**: Native English & Simplified Chinese with dedicated `/en` and `/zh` entry paths and subdomain auto-detection.
- **Runtime Stability & CI**: Global React `ErrorBoundary` recovery guard, 10 Vitest unit/API tests, and GitHub Actions CI.
