# AGENTS.md — Trader Trainer Engineering & Commercialization Handoff

> **Target Product**: **Trader Trainer** — Zero-lookahead 1-minute historical market replay workbench & Humans vs. AI trading arena.
> **Live Production (`main`)**: `https://tradertrainer.app`
> **Fixed Dev Preview (`dev`)**: `https://trader-trainer-git-dev-swen-chans-projects.vercel.app`
> **Safety Rollback Checkpoint**: Branch `checkpoint/pre-payment-v0.9.2` (clean pre-payment production snapshot)

---

## 1. Workflow & Git Guardrails (READ FIRST)

1. **Branching Discipline**:
   - Always work on `dev` (or a feature branch off `dev`) and push to `dev` for preview verification first.
   - **NEVER** push directly to `main` or force-push unless the user explicitly asks to merge/deploy to `main`.
   - Rollback anchor: `checkpoint/pre-payment-v0.9.2` is a frozen backup branch. **Never delete or commit to it.**
2. **Untracked User Assets**:
   - **NEVER** commit, modify, or delete `public/logo-telegram.jpg` or `public/logo-telegram copy.jpg`.
3. **Mandatory Verification Before Every Commit**:
   ```bash
   npm run check:docs   # Anti-drift: README tables, version, vercel.json, <=12 Vercel functions, API ESM .js imports, CDN/scenario parity, seasonal flag
   npm test             # Vitest unit & API suite (19 test files, 108+ tests)
   npm run build        # Strict TypeScript (tsc -b) + Vite production bundle
   ```
   - Optional live production probe: `npm run check:health` (`scripts/site-health-check.mjs`).
   - CI (`.github/workflows/ci.yml`) enforces `check:docs`, `test`, and `build` on every push/PR to `dev` & `main`.
   - Daily health check (`.github/workflows/daily-health.yml`) runs every day at `00:15 UTC` (08:15 Asia/Shanghai) with Playwright desktop (`1280×800`) + mobile (`390×844`) smoke tests.

---

## 2. Tech Stack & Core Directory Structure

- **Frontend**: React 18, TypeScript 5.6, Vite 6, `lightweight-charts` 4, `lucide-react`, pure CSS (`src/styles.css` — **no Tailwind**).
- **Backend**: Vercel Serverless Functions (`api/*.ts`, Node 22 ESM), Neon Serverless Postgres (`@neondatabase/serverless`), Resend (transactional Email OTP), `@vercel/og` (dynamic PNG share cards).
- **Testing**: Vitest 2 (`npm test`) — all backend APIs include an in-memory fallback when `DATABASE_URL` is absent so API integration tests run hermetically.

### Key Directories & Files
```text
src/
  App.tsx                        # Main workbench router (/zh, /en, /pricing, /terms, /privacy, /oauth/consent, /admin) + trading terminal shell + modal keyboard isolation
  styles.css                     # Single global design system stylesheet (Swiss Dark Editorial tokens at :root)
  context/AuthContext.tsx        # React auth state (useAuth), cloud sync status, unified displayName sync
  i18n/I18nContext.tsx           # Bilingual ZH/EN context (`useI18n()` -> `tr(zh, en)`)
  config/seasonalTheme.ts        # Seasonal toggle (`CHRISTMAS_EDITION`, must stay synced with api/og-card.ts)
  data/
    assets.ts                    # 5 markets: BTCUSDT, XAUUSD, US100, US500, CN50 (fees, leverage, specs)
    scenarios.ts                 # 30 curated historical volatility campaigns
    precookedCampaigns.ts        # 16 static CDN TradFi campaign bundle IDs
    dailyChallenge.ts            # Deterministic 30-day Daily Challenge rotation, DAILY_MAX_ATTEMPTS = 1, locked rules
    authService.ts               # Client wrappers for /api/auth
    archiveStorage.ts            # IndexedDB local archive persistence
    cloudArchiveService.ts       # Bidirectional cloud sync with /api/archives
    leaderboardService.ts        # Client wrappers for /api/leaderboard
  engine/                        # Matching engine, risk tools, analytics, spectator replayer, Vitest tests
  components/
    SessionLauncher.tsx          # Homepage: header, Daily Challenge strip, 5-market deck, local/cloud archives
    DailyChallengeBriefingModal.tsx # Locked fair-rules briefing before Daily Challenge
    AuthModal.tsx                # Google OAuth + Email 6-digit OTP sign-in modal
    PricingPage.tsx              # Public /pricing page (Free vs Pro Monthly & 6-Month Pass)
    TermsPage.tsx / PrivacyPage.tsx / LegalLayout.tsx # Bilingual compliance & legal pages
    LeaderboardModal.tsx         # Daily / 7D / 30D / 6M + Combined / Human / AI tabs + Replay Cinema
    AnalyticsDashboardModal.tsx  # Personal multi-session portfolio analytics dashboard
    McpConnectModal.tsx          # 1-click OAuth 2.1 ChatGPT/Claude MCP setup + API Keys + 4 starter prompts
    SettlementModal.tsx          # Post-session battle card, X share, CSV export, review notes
    AdminDashboard.tsx           # Internal telemetry dashboard (Human vs AI, Daily Challenge metrics)

api/                             # Vercel Serverless Functions — HARD CAP: <= 12 files! (Currently 9/12)
  auth.ts                        # Google OAuth, Email OTP, sessions, profile rename, MCP API keys, shared DB helpers
  archives.ts                    # Cloud archive sync (max 200 sessions/user, 512KB/session)
  leaderboard.ts                 # Global (7D/30D/6M) + Daily Challenge leaderboard, replay tapes, rate limits
  mcp.ts                         # Streamable HTTP MCP Server (11 tools: Coach, Blind Trading, 1m Quant Backtest)
  oauth.ts                       # MCP OAuth 2.1 (RFC 9728 / 8414 / 7591 / PKCE S256)
  market-data.ts                 # TradFi / market data proxy
  og-card.ts                     # Dynamic 1200x630 PNG battle card & brand OG generator
  share.ts                       # Share landing URL with dynamic OG meta tags
  telemetry.ts                   # Funnel & Human/AI/Daily telemetry + admin queries
  _lib/                          # Shared backend helpers (underscore-prefixed => NOT counted toward Vercel 12-function cap!)
    mcpEngine.ts                 # Server-side zero-lookahead replay engine for AI agents
    mcpMarketData.ts             # Server-side market specs, scenarios, SERVER_DAILY_MAX_ATTEMPTS = 1, CDN v2 decoder
    mcpBacktest.ts               # Server-side 1m quant strategy backtester

public/data/campaigns/*.json     # 16 pre-baked TradFi 1m OHLCV bundles (compact v2 stride-5 format)
scripts/
  sync-readme.mjs                # Single-source-of-truth anti-drift checker (`npm run check:docs` / `sync:docs`)
  site-health-check.mjs          # Live HTTP/API/CDN + Playwright smoke check (`npm run check:health`)
```

---

## 3. Cloud Accounts, Database Schema & How to Query Users

### Database Connection
- Database: **Neon Serverless Postgres** (`@neondatabase/serverless`).
- Reuse `getAuthPostgresSql()` and `ensureAuthTables(sql)` exported from `api/auth.ts`.
- Env variable resolution order: `DATABASE_URL` → `POSTGRES_URL` → `STORAGE_DATABASE_URL` → `STORAGE_POSTGRES_URL`.
- Every `api/*.ts` module lazily bootstraps its own tables via `CREATE TABLE IF NOT EXISTS ...` guarded by a module-level boolean flag (`pg*Ready`), and provides an in-memory fallback when `sql === null` (used by Vitest).

### Core User & Auth Tables (`api/auth.ts` → `ensureAuthTables`)
```sql
-- Primary user table (ALREADY prepared for Pro subscriptions!)
users (
  id             TEXT PRIMARY KEY,
  email          TEXT UNIQUE NOT NULL,
  google_sub     TEXT UNIQUE,
  display_name   TEXT NOT NULL,          -- 2-20 chars, unified across UI/Leaderboard/MCP
  avatar_url     TEXT,
  tier           TEXT NOT NULL DEFAULT 'FREE',  -- 'FREE' | 'PRO'
  pro_expires_at BIGINT,                        -- Epoch ms; NULL = lifetime/no-expiry if PRO
  created_at     BIGINT NOT NULL,
  updated_at     BIGINT NOT NULL
)

auth_sessions (token_hash TEXT PK, user_id TEXT FK -> users, expires_at BIGINT, created_at BIGINT)
auth_otps     (id TEXT PK, email TEXT, salt TEXT, code_hash TEXT, attempts INT, expires_at BIGINT, consumed BOOL, created_at BIGINT)
api_keys      (id TEXT PK, user_id TEXT FK -> users, label TEXT, key_prefix TEXT, key_hash TEXT UNIQUE, last_used_at BIGINT, created_at BIGINT)
```

### Other Database Tables
- `cloud_archives` (`api/archives.ts`): `(user_id, session_id)` PK, `symbol`, `status`, `return_pct`, `net_pnl`, `payload_json JSONB`, `updated_at`, `created_at`.
- `leaderboard_entries` & `leaderboard_rate_limits` (`api/leaderboard.ts`): global + daily rankings, `trader_type` (`HUMAN`|`AI`), `ai_model`, `daily_date`, `replay_tape_json`.
- `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens` (`api/oauth.ts`): OAuth 2.1 state for ChatGPT/Claude MCP.
- `telemetry_events` (`api/telemetry.ts`): product funnel & AI/Human/Daily metrics.

### How to Check User Tier & Expiry
- `api/auth.ts` **already enforces expiration automatically** inside `toPublicUser` / `resolveAuthenticatedUser`:
  ```ts
  const isProActive = tier === 'PRO' && (!proExpiresAt || proExpiresAt > Date.now());
  // Returns effective user.tier = isProActive ? 'PRO' : 'FREE'
  ```
- When implementing Waffo billing:
  - Create dedicated tables (e.g. `billing_orders` / `billing_subscriptions` and `billing_webhook_events` for idempotency) inside `api/billing.ts` (calling `await ensureAuthTables(sql)` first).
  - Update `users.tier = 'PRO'`, `users.pro_expires_at = <epoch_ms>`, `users.updated_at = Date.now()` upon verified Waffo webhook payment confirmation.

---

## 4. Login State & Session Handling

### Backend
- Cookie name: `tt_session` (`SESSION_COOKIE_NAME` in `api/auth.ts`), `HttpOnly`, `SameSite=Lax`, `Secure` in prod, 30-day TTL, stored as SHA-256 hash in `auth_sessions`.
- **Always resolve the caller via**:
  ```ts
  import { ensureAuthTables, getAuthPostgresSql, resolveAuthenticatedUser } from './auth.js';
  const user = await resolveAuthenticatedUser(req);
  if (!user) return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
  ```
- Note the mandatory `.js` suffix on relative imports inside `api/` (Vercel Node ESM requirement).
- CSRF protection: state-changing cookie-authenticated endpoints (`POST`/`PATCH`/`DELETE`) validate same-origin (`isAllowedSameOrigin(req)` — see `api/archives.ts` / `api/auth.ts`). Webhook endpoints from Waffo do NOT use cookies; they MUST validate Waffo's cryptographic webhook signature instead.

### Frontend
- Read auth state anywhere via `useAuth()` from `src/context/AuthContext.tsx`:
  - `user: AuthUser | null` (`{ id, email, displayName, avatarUrl, tier: 'FREE' | 'PRO', proExpiresAt, createdAt }`)
  - `loading`, `syncStatus`, `openAuthModal()`, `refreshAuth()`, `updateDisplayName()`, `logout()`.
- After a successful checkout redirect (e.g. `?billing=success`), call `await refreshAuth()` to immediately reflect `user.tier === 'PRO'` in the UI.
- **Unified Identity Rule**: When signed in, `user.displayName` is the single source of truth across Header, Settlement Battle Card, Leaderboard, and MCP. On logout, cached cloud `displayName` is cleared and replaced with a fresh guest handle.

---

## 5. UI, Styling & Component Rules (STRICT)

1. **Design Language**: **Swiss Dark Editorial / Institutional Trading Terminal**.
   - Crisp 1px hairline borders, matte obsidian surfaces, high-contrast tabular monospace numbers, minimal visual noise.
   - **NEVER** add Tailwind, CSS-in-JS libraries, bright SaaS gradients, glassmorphism blur cards, or mismatched rounded colorful pills.
2. **Strictly Reuse Existing CSS Tokens (`src/styles.css` `:root`)**:
   - Backgrounds: `--bg-primary: #090a0c`, `--bg-panel: #0e1116`, `--bg-elevated: #151921`, `--bg-hover: #1d222c`
   - Borders: `--border-subtle: #1e232d`, `--border-strong: #2d3442`
   - Text: `--text-primary: #f2f4f7`, `--text-secondary: #8a93a2`, `--text-muted: #555e6d`
   - Semantic Accents: `--up-green: #00d084` (primary positive / CTA accent), `--down-red: #f04452` (loss / danger), `--accent-gold: #e5a93c` (Pro / Daily Challenge highlight — use sparingly, never loud yellow boxes!)
   - Fonts: `--font-display` (`Space Grotesk`), `--font-sans` (`Inter`), `--font-mono` (`JetBrains Mono`)
3. **Strictly Reuse Existing Components & Layouts**:
   - Standalone pages (`/pricing`, `/terms`, `/privacy`, billing result): reuse `LegalLayout` (`src/components/LegalLayout.tsx`).
   - Modals: reuse `.modal-backdrop` and existing modal shells (`AuthModal`, `PricingPage` card classes, `McpConnectModal`, `DailyChallengeBriefingModal`).
   - **Bilingual Requirement**: Every user-visible string MUST use `tr('中文文案', 'English copy')` from `useI18n()`. Never hardcode single-language copy.
4. **Layout & Keyboard Guardrails**:
   - **Desktop `1280×800`**: `.terminal-topbar .settle-btn` MUST fit strictly inside viewport (`rect.right <= window.innerWidth`). Checked daily by Playwright!
   - **Mobile `390×844`**: Zero horizontal overflow (`documentElement.scrollWidth <= window.innerWidth`). Secondary header actions belong in `.swiss-mobile-menu-wrap`.
   - **Modal Keyboard Isolation**: `src/App.tsx` disables trading shortcuts (`Space`, `ArrowRight`, `Shift+B`, `Shift+S`, `Shift+Alt+P`) whenever a modal is open and supports `Escape` to close. Any new modal (e.g. Upgrade / Paywall modal) MUST be wired into this guard.
   - **No Duplicate Nav Items**: Top header already gives 1-click access to `MCP`, `Analytics`, and `Leaderboard`. Keep the Account dropdown strictly for account actions (Display Name, Pro Plan/Billing, Sign Out).

---

## 6. Commercialization & Payment Roadmap (In Progress — Target `v1.0.0`)

- **Payment Provider**: **Waffo** (Merchant of Record — merchant compliance review is **APPROVED**).
- **Current Public Pricing** (live on `/pricing` and `/terms`, open for final tuning with the user):
  - **Free (`$0 / forever`)**: Global Daily Challenge (**1 free run/day**, locked fair rules, Daily Leaderboard, unlocks all Daily replays upon completion), single-session battle card & single CSV, free cloud account.
  - **Pro Founding Early Bird Monthly**: `$14.9/mo` for 6 months (then standard `$29.9/mo` recurring).
  - **Pro Founding 6-Month Pass**: `$69 / 180 days` one-time purchase (no auto-renewal).
- **Working Paywall Direction (CONFIRM final exact boundary table with the user before coding!)**:
  - **Free**: Daily Challenge (1 run/day) + viewing own historical local archives + Daily Board & Global Board viewing.
  - **Pro**: Unlimited 5-market replays (`BTCUSDT`, `XAUUSD`, `US100`, `US500`, `CN50`), all 30 historical campaigns + custom year/span, Cloud MCP Server (`api/mcp.ts`), cross-device cloud sync (`api/archives.ts`), Personal Analytics Dashboard, non-Daily Replay Cinema spectating & head-to-head duels, batch CSV export.
  - **Note**: Confirm with the user whether any feature should remain free (e.g. guest/free trial or existing users' local archives must remain readable forever) and whether an Admin Pro-grant tool should be added for testing & early supporters.

### Payment Engineering Non-Negotiables
1. **Single Serverless Endpoint (`api/billing.ts`)**: Keep all billing routes inside ONE file using `?action=checkout|webhook|status|portal` (uses slot `10/12`, staying safely under Vercel Hobby's 12-function cap).
2. **Server-Side Enforcement**: Never rely solely on hiding frontend buttons — enforce `user.tier === 'PRO'` server-side in `api/mcp.ts`, `api/archives.ts`, and any gated endpoints.
3. **Webhook Security & Idempotency**:
   - Always verify Waffo webhook cryptographic signature over the raw request body.
   - Store processed event/order IDs in a unique-indexed `billing_webhook_events` table so webhook retries NEVER double-credit `pro_expires_at`.
   - Always `await` all DB writes before returning HTTP `200` (Vercel Serverless terminates unawaited promises immediately on response close).
4. **Compliance Copy**: Keep all billing/pricing/email copy strictly framed as **100% virtual historical market replay & simulated paper-trading software** (never brokerage, real-money trading, or financial advice).

---

## 7. Production Invariants — DO NOT BREAK

1. **Vercel Hobby Function Cap (`<= 12` files in `api/*.ts`)**: Currently `9/12`. Put shared logic in `api/_lib/`. Checked by `npm run check:docs`.
2. **Node ESM `.js` Relative Imports in `api/`**: Every local import in `api/**/*.ts` must end in `.js`. Checked by `npm run check:docs`.
3. **Daily Challenge Fair-Play & Anti-Spoiler**:
   - Strict `1 run/day` (`DAILY_MAX_ATTEMPTS = 1` in `src/data/dailyChallenge.ts`, `SERVER_DAILY_MAX_ATTEMPTS = 1` in `api/_lib/mcpMarketData.ts`).
   - Locked rules: `HEDGE`, `volatilitySlippageEnabled: true`, `indexedPriceEnabled: true`, `isBlindReveal: true`, `calendarEnabled: false`.
   - During Daily Challenge: `Calendar`, `Slippage`, `Base 100` topbar toggles MUST NOT render; `NewsTickerBar` and `MacroMonitorWidget` MUST NOT render; today's Daily Challenge scenario title and others' replays remain locked until today's run is finished.
4. **Web ↔ MCP Engine Parity**: Fees (`0.02%` maker / `0.05%` taker), max leverage (`100x`), 30 scenarios, and 16 static CDN campaign bundles must match between `src/` and `api/_lib/`.
5. **Quote Currency Accuracy**: Use `assetSpec.quoteUnit` (`USDT` for BTC, `USD` for XAUUSD/US100/US500/CN50) — never hardcode `USDT` for TradFi symbols.
6. **Docs & Seasonal Parity**: If adding markets, campaigns, or MCP tools, run `npm run sync:docs`. Keep `CHRISTMAS_EDITION` synced between `src/config/seasonalTheme.ts` and `api/og-card.ts`.
