import { AuthUser, resolveUserFromApiKey } from './auth.js';
import { resolveOAuthContext } from './oauth.js';
import { recordServerTelemetry } from './telemetry.js';
import {
  getCloudArchiveForUser,
  listCloudArchivesForUser,
  saveCloudArchiveForUser,
} from './archives.js';
import { upsertLeaderboardEntryFromServer } from './leaderboard.js';
import {
  MCP_ASSET_SPECS,
  MCP_SCENARIOS,
  McpCandle,
  McpMarketSymbol,
  McpTimeframe,
  SERVER_DAILY_MAX_ATTEMPTS,
  buildZeroLookaheadCandles,
  getMarkPriceAtClock,
  getServerDailyChallengeForDate,
  getServerTodayDailyKey,
  loadServerMarketDataset,
  normalizeMcpSymbol,
  roundMcpPrice,
} from './_lib/mcpMarketData.js';
import {
  McpOrderSide,
  McpReplaySession,
  buildServerReplayTape,
  cancelOrderServer,
  computeAccountEquity,
  computeBreakevenStopPrice,
  computePortfolioCoachSummary,
  computeRiskBasedOrderSize,
  computeServerSessionStats,
  computeUnrealizedPnl,
  getActivePositions,
  placeMarketOrderServer,
  placeRestingOrderServer,
  processMinuteBarServer,
  recordEquitySnapshot,
} from './_lib/mcpEngine.js';
import { BacktestStrategyType, runQuantBacktest } from './_lib/mcpBacktest.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_SERVER_INFO = {
  name: 'trader-trainer-mcp',
  version: '1.0.0',
};

const SUPPORTED_PROTOCOL_VERSION = '2025-03-26';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
};

function mcpJsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
      ...(extraHeaders || {}),
    },
  });
}

function rpcOk(id: string | number | null | undefined, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string
): Record<string, unknown> {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(payload: unknown, isError = false): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

function getPriceScale(session: McpReplaySession): number {
  if (!session.indexedPriceEnabled || !session.indexedPriceAnchor || session.indexedPriceAnchor <= 0) {
    return 1;
  }
  return 100 / session.indexedPriceAnchor;
}

function toDisplay(price: number, scale: number): number {
  if (scale === 1) return price;
  return Number((price * scale).toFixed(4));
}

function toReal(displayPrice: number, scale: number, symbol: McpMarketSymbol): number {
  if (scale === 1) return roundMcpPrice(displayPrice, symbol);
  return roundMcpPrice(displayPrice / scale, symbol);
}

function formatClockLabel(session: McpReplaySession, tsSec: number): string {
  const blindActive = Boolean(session.isBlindReveal && session.status !== 'COMPLETED');
  if (!blindActive) {
    return new Date(tsSec * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
  const dayNum = Math.floor((tsSec - session.startTime) / 86400) + 1;
  const d = new Date(tsSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `Day ${dayNum} ${hh}:${mm} UTC`;
}

function scaleCandleForOutput(c: McpCandle, scale: number, blindActive: boolean, startTime: number) {
  const baseTime = blindActive ? Math.round((c.time - startTime) / 60) : c.time;
  return {
    ...(blindActive ? { relMin: baseTime } : { time: baseTime }),
    o: toDisplay(c.open, scale),
    h: toDisplay(c.high, scale),
    l: toDisplay(c.low, scale),
    c: toDisplay(c.close, scale),
    v: Number(c.volume.toFixed(1)),
  };
}

function formatAccountState(session: McpReplaySession, realMarkPrice: number) {
  const scale = getPriceScale(session);
  const blindActive = Boolean(session.isBlindReveal && session.status !== 'COMPLETED');
  const equity = computeAccountEquity(session, realMarkPrice);
  const positions = getActivePositions(session).map((p) => {
    const upnl = computeUnrealizedPnl(p, realMarkPrice);
    const roePct = p.margin > 0 ? (upnl / p.margin) * 100 : 0;
    return {
      side: p.side,
      size: p.size,
      leverage: p.leverage,
      entryPrice: toDisplay(p.entryPrice, scale),
      markPrice: toDisplay(realMarkPrice, scale),
      margin: Number(p.margin.toFixed(2)),
      liquidationPrice: toDisplay(p.liquidationPrice, scale),
      takeProfit: p.takeProfit !== undefined ? toDisplay(p.takeProfit, scale) : null,
      stopLoss: p.stopLoss !== undefined ? toDisplay(p.stopLoss, scale) : null,
      unrealizedPnl: Number(upnl.toFixed(2)),
      roePct: Number(roePct.toFixed(2)),
    };
  });
  const openOrders = session.openOrders.map((o) => ({
    id: o.id,
    side: o.side,
    orderType: o.triggerPrice
      ? o.triggerExecType === 'MARKET'
        ? 'STOP_MARKET'
        : 'STOP_LIMIT'
      : 'LIMIT',
    price: toDisplay(o.price, scale),
    triggerPrice: o.triggerPrice !== undefined ? toDisplay(o.triggerPrice, scale) : null,
    size: o.size,
    leverage: o.leverage,
    takeProfit: o.takeProfit !== undefined ? toDisplay(o.takeProfit, scale) : null,
    stopLoss: o.stopLoss !== undefined ? toDisplay(o.stopLoss, scale) : null,
  }));

  const progressPct = Math.min(
    100,
    Math.max(
      0,
      ((session.currentClock - session.startTime) / Math.max(1, session.endTime - session.startTime)) *
        100
    )
  );

  return {
    sessionId: session.id,
    symbol: session.symbol,
    status: session.status,
    clock: formatClockLabel(session, session.currentClock),
    progressPct: Number(progressPct.toFixed(1)),
    priceScaleMode: session.indexedPriceEnabled ? 'BASE_100' : 'REAL',
    blindMode: blindActive,
    markPrice: toDisplay(realMarkPrice, scale),
    availableMargin: Number(session.walletBalance.toFixed(2)),
    equity: Number(equity.toFixed(2)),
    returnPct: Number((((equity - session.initialCapital) / session.initialCapital) * 100).toFixed(2)),
    maxDrawdownPct: Number(session.maxDrawdownPct.toFixed(2)),
    totalExecutions: session.trades.length,
    positions,
    openOrders,
  };
}

export const MCP_TOOL_DEFINITIONS = [
  // === GROUP A: AI TRADING COACH (READ CLOUD ARCHIVES & ANALYTICS) ===
  {
    name: 'list_my_sessions',
    description:
      'List the signed-in trader cloud replay archives (settled & active) with return %, drawdown, trade counts, and review notes. Use this first when acting as an AI trading coach.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', enum: ['ALL', 'BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'] },
        status: { type: 'string', enum: ['ALL', 'COMPLETED', 'ACTIVE'] },
        limit: { type: 'number', description: 'Max sessions to return (default 20, max 50)' },
      },
    },
  },
  {
    name: 'get_session_detail',
    description:
      'Fetch detailed execution log (every trade fill, fee, slippage, realized PnL), stats, equity curve summary, and review note for a specific cloud replay session.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string', description: 'The archive session ID from list_my_sessions' },
      },
    },
  },
  {
    name: 'get_portfolio_analytics',
    description:
      'Compute multi-session portfolio performance analytics across the trader cloud archives: win rate, profit factor, payoff ratio, expectancy, Long vs Short edge, and per-market PnL.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },

  // === GROUP B: AI LIVE ZERO-LOOKAHEAD BLIND TRADING ===
  {
    name: 'list_scenarios',
    description:
      'List curated high-volatility historical market scenarios across BTCUSDT, XAUUSD (Gold), US100 (Nasdaq), US500 (S&P 500), and CN50.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', enum: ['ALL', 'BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'] },
      },
    },
  },
  {
    name: 'start_replay_session',
    description:
      'Start a new zero-lookahead historical market replay session for AI blind trading. Supports hidden dates (blindReveal), Base-100 normalized prices (indexedPrice), volatility slippage, and One-Way/Hedge modes. Returns initial multi-timeframe candles strictly up to start clock.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: { type: 'string', enum: ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'], default: 'BTCUSDT' },
        dailyChallenge: {
          type: 'boolean',
          default: false,
          description:
            'Set true to join today’s official Daily Challenge (automatically selects today’s global blind scenario, locks Hedge + Volatility Slippage + Base 100 + Blind Reveal, max 3 attempts/day, ranked on Daily AI Arena).',
        },
        scenarioId: {
          type: 'string',
          description: 'Optional scenario ID from list_scenarios. Omit to pick a random featured scenario for blind testing.',
        },
        blindReveal: { type: 'boolean', default: true, description: 'Hide dates & event name until settle_session' },
        indexedPrice: { type: 'boolean', default: true, description: 'Normalize starting price to 100.00 to prevent historical memorization' },
        volatilitySlippage: { type: 'boolean', default: true, description: 'Enable realistic volatility-scaled spread & slippage' },
        positionMode: { type: 'string', enum: ['ONE_WAY', 'HEDGE'], default: 'ONE_WAY' },
        aiModel: { type: 'string', description: 'Optional model identifier (e.g. "Gemini 2.5 Pro", "GPT-5", "Claude 4") stamped on AI leaderboard' },
        forceSynthetic: { type: 'boolean', description: 'Optional: force deterministic synthetic market data (for offline tests)' },
      },
    },
  },
  {
    name: 'get_market_state',
    description:
      'Read current account equity, open positions, pending orders, and strictly zero-lookahead OHLCV candles for an active replay session.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        timeframe: { type: 'string', enum: ['1m', '5m', '15m', '1h', '4h', '1d'], default: '15m' },
        limit: { type: 'number', default: 50, description: 'Number of recent bars to return (5–160)' },
      },
    },
  },
  {
    name: 'step_replay',
    description:
      'Advance simulation clock forward by N minutes (1m-by-1m exact matching engine execution). Stops early if a limit/stop order fills, TP/SL triggers, or liquidation occurs when stopOnEvent=true.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'minutes'],
      properties: {
        sessionId: { type: 'string' },
        minutes: { type: 'number', description: 'Minutes to advance (e.g. 15, 60, 240; max 1440 per call)' },
        stopOnEvent: { type: 'boolean', default: true, description: 'Pause immediately when an order fills or TP/SL hits' },
        timeframe: { type: 'string', enum: ['1m', '5m', '15m', '1h', '4h', '1d'], default: '15m' },
        candleLimit: { type: 'number', default: 30 },
      },
    },
  },
  {
    name: 'place_order',
    description:
      'Place a MARKET, LIMIT, STOP_MARKET, or STOP_LIMIT order. Supports sizing by quote notional (margin/notionalUsd), base quantity (size), or Risk%-based position sizing (riskPct + stopLoss).',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'side'],
      properties: {
        sessionId: { type: 'string' },
        side: { type: 'string', enum: ['LONG', 'SHORT'] },
        orderType: { type: 'string', enum: ['MARKET', 'LIMIT', 'STOP_MARKET', 'STOP_LIMIT'], default: 'MARKET' },
        leverage: { type: 'number', default: 10 },
        size: { type: 'number', description: 'Base asset quantity (optional if riskPct or notionalUsd provided)' },
        notionalUsd: { type: 'number', description: 'Notional order value in quote currency (e.g. 10000)' },
        riskPct: { type: 'number', description: 'Risk % of live account equity (e.g. 1.5 for 1.5%). Requires stopLoss.' },
        price: { type: 'number', description: 'Limit execution price (in current display scale: Base-100 if indexedPrice=true)' },
        triggerPrice: { type: 'number', description: 'Breakout trigger price for STOP_MARKET / STOP_LIMIT' },
        takeProfit: { type: 'number', description: 'Optional Take Profit price (in current display scale)' },
        stopLoss: { type: 'number', description: 'Optional Stop Loss price (in current display scale)' },
        note: { type: 'string', description: 'Optional trade rationale logged in trade history' },
      },
    },
  },
  {
    name: 'manage_position',
    description:
      'Manage open positions or pending orders: update TP/SL, move SL to fee-covering Breakeven, partially/fully close at market, reverse position, or cancel a pending order.',
    inputSchema: {
      type: 'object',
      required: ['sessionId', 'action'],
      properties: {
        sessionId: { type: 'string' },
        action: {
          type: 'string',
          enum: ['UPDATE_TPSL', 'MOVE_SL_BREAKEVEN', 'CLOSE', 'REVERSE', 'CANCEL_ORDER'],
        },
        side: { type: 'string', enum: ['LONG', 'SHORT'], description: 'Target position side (defaults to sole open position)' },
        closePct: { type: 'number', default: 100, description: 'Percentage to close for action=CLOSE (1–100)' },
        takeProfit: { type: 'number', description: 'New TP price for UPDATE_TPSL (null to clear)' },
        stopLoss: { type: 'number', description: 'New SL price for UPDATE_TPSL (null to clear)' },
        orderId: { type: 'string', description: 'Pending order ID for CANCEL_ORDER' },
      },
    },
  },
  {
    name: 'settle_session',
    description:
      'Finish and settle an active replay session, close open positions at mark price, reveal hidden historical scenario details, save to cloud archives (immediately watchable in web Replay Cinema), and optionally publish to the AI Leaderboard.',
    inputSchema: {
      type: 'object',
      required: ['sessionId'],
      properties: {
        sessionId: { type: 'string' },
        reviewNote: { type: 'string', description: 'Optional AI post-session self-reflection note' },
        submitToAiLeaderboard: { type: 'boolean', default: true, description: 'Publish verified run + ReplayTape to the global AI Leaderboard' },
        aiModel: { type: 'string', description: 'Optional AI model badge shown on the AI Leaderboard (e.g. "Gemini 2.5 Pro", "GPT-5")' },
      },
    },
  },

  // === GROUP C: FAST QUANT STRATEGY BACKTESTING ===
  {
    name: 'run_strategy_backtest',
    description:
      'Run a fast deterministic 1-minute matching-engine backtest across 1 to 6 curated historical campaigns in a single call. Supports EMA cross, Donchian breakout, RSI mean reversion, Bollinger reversion, and MACD trend with Risk% position sizing, SL/TP R:R, fees, and optional volatility slippage.',
    inputSchema: {
      type: 'object',
      required: ['symbol', 'strategy'],
      properties: {
        symbol: { type: 'string', enum: ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'] },
        strategy: {
          type: 'string',
          enum: ['ema_cross', 'donchian_breakout', 'rsi_mean_reversion', 'bollinger_reversion', 'macd_trend'],
        },
        scenarioIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional subset of scenario IDs to test (defaults to top 5 featured campaigns for the symbol)',
        },
        timeframe: { type: 'string', enum: ['5m', '15m', '1h', '4h'], default: '15m' },
        direction: { type: 'string', enum: ['BOTH', 'LONG_ONLY', 'SHORT_ONLY'], default: 'BOTH' },
        leverage: { type: 'number', default: 10 },
        riskPctPerTrade: { type: 'number', default: 1.5 },
        stopLossPct: { type: 'number', default: 0.8 },
        takeProfitRR: { type: 'number', default: 2.0 },
        fastPeriod: { type: 'number' },
        slowPeriod: { type: 'number' },
        signalPeriod: { type: 'number' },
        lookback: { type: 'number' },
        rsiOversold: { type: 'number' },
        rsiOverbought: { type: 'number' },
        bbStdDev: { type: 'number' },
        volatilitySlippage: { type: 'boolean', default: true },
        saveBestToArchives: {
          type: 'boolean',
          default: false,
          description: 'Save the best-performing campaign run into your cloud archives so you can visually review every entry/exit on the web chart',
        },
        forceSynthetic: { type: 'boolean' },
      },
    },
  },
];

async function executeMcpTool(
  user: AuthUser,
  toolName: string,
  args: Record<string, unknown>,
  reqOrigin: string,
  aiClient: string
): Promise<Record<string, unknown>> {
  // === GROUP A: AI TRADING COACH ===
  if (toolName === 'list_my_sessions') {
    const all = (await listCloudArchivesForUser(user.id)) as unknown as McpReplaySession[];
    const symFilter = String(args.symbol || 'ALL').toUpperCase();
    const statusFilter = String(args.status || 'ALL').toUpperCase();
    const limit = Math.min(50, Math.max(1, Number(args.limit) || 20));

    const filtered = all
      .filter((s) => {
        if (symFilter !== 'ALL' && normalizeMcpSymbol(s.symbol) !== symFilter) return false;
        if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
        return true;
      })
      .slice(0, limit)
      .map((s) => {
        const lastEq =
          s.equityHistory?.[s.equityHistory.length - 1]?.equity ??
          s.walletBalance ??
          s.initialCapital;
        const init = s.initialCapital || 10000;
        const netPnl = Number((lastEq - init).toFixed(2));
        const returnPct = Number(((netPnl / init) * 100).toFixed(2));
        return {
          sessionId: s.id,
          name: s.name,
          symbol: normalizeMcpSymbol(s.symbol),
          status: s.status,
          scenarioId: s.scenarioId ?? null,
          mcpSource: s.mcpSource ?? 'HUMAN_WEB',
          aiModel: s.aiModel ?? null,
          netPnl,
          returnPct,
          maxDrawdownPct: Number((s.maxDrawdownPct ?? 0).toFixed(2)),
          totalExecutions: Array.isArray(s.trades) ? s.trades.length : 0,
          reviewNote: s.reviewNote ?? null,
          updatedAt: s.updatedAt,
        };
      });

    return toolResult({ trader: user.displayName, count: filtered.length, sessions: filtered });
  }

  if (toolName === 'get_session_detail') {
    const sessionId = String(args.sessionId || '').trim();
    if (!sessionId) return toolResult({ error: 'sessionId is required' }, true);
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);
    const lastPrice = session.trades?.[session.trades.length - 1]?.price ?? 0;
    const stats = computeServerSessionStats(session, lastPrice);
    return toolResult({
      sessionId: session.id,
      name: session.name,
      symbol: session.symbol,
      status: session.status,
      scenarioId: session.scenarioId ?? null,
      dataSource: session.dataSource ?? null,
      startTimeUtc: new Date(session.startTime * 1000).toISOString(),
      endTimeUtc: new Date(session.endTime * 1000).toISOString(),
      reviewNote: session.reviewNote ?? null,
      stats,
      trades: (session.trades || []).slice(0, 120),
    });
  }

  if (toolName === 'get_portfolio_analytics') {
    const all = (await listCloudArchivesForUser(user.id)) as unknown as McpReplaySession[];
    return toolResult({
      trader: user.displayName,
      analytics: computePortfolioCoachSummary(all),
    });
  }

  // === GROUP B: AI LIVE BLIND TRADING ===
  if (toolName === 'list_scenarios') {
    const sym = String(args.symbol || 'ALL').toUpperCase();
    const list = MCP_SCENARIOS.filter((s) => sym === 'ALL' || s.symbol === sym).map((s) => ({
      id: s.id,
      symbol: s.symbol,
      title: s.titleEn,
      tag: s.tag,
      startDate: s.startDate,
      endDate: s.endDate,
      fastStaticCdn: s.hasStaticCdn,
    }));
    return toolResult({ count: list.length, scenarios: list });
  }

  if (toolName === 'start_replay_session') {
    const isDaily = args.dailyChallenge === true;
    const todayKey = getServerTodayDailyKey();
    let scenario: (typeof MCP_SCENARIOS)[number];
    let dailyAttemptNumber: number | undefined;

    if (isDaily) {
      const existingArchives = await listCloudArchivesForUser(user.id);
      const dailyRunsToday = existingArchives.filter(
        (s) => (s as unknown as McpReplaySession).dailyChallengeDate === todayKey
      );
      if (dailyRunsToday.length >= SERVER_DAILY_MAX_ATTEMPTS) {
        return toolResult(
          {
            error: `Daily Challenge limit reached (${SERVER_DAILY_MAX_ATTEMPTS}/${SERVER_DAILY_MAX_ATTEMPTS} attempts used today for ${todayKey}). Resets at 00:00 UTC.`,
          },
          true
        );
      }
      dailyAttemptNumber = dailyRunsToday.length + 1;
      scenario = getServerDailyChallengeForDate(todayKey);
    } else {
      const symbol = normalizeMcpSymbol(args.symbol ? String(args.symbol) : 'BTCUSDT');
      const pool = MCP_SCENARIOS.filter((s) => s.symbol === symbol);
      const found = args.scenarioId
        ? MCP_SCENARIOS.find((s) => s.id === String(args.scenarioId))
        : pool[Math.floor(Math.random() * pool.length)];
      if (!found) {
        return toolResult({ error: `Scenario '${String(args.scenarioId)}' not found` }, true);
      }
      scenario = found;
    }

    const startTime = Math.floor(Date.parse(`${scenario.startDate}T00:00:00Z`) / 1000);
    const endTime = Math.floor(Date.parse(`${scenario.endDate}T23:59:00Z`) / 1000) + 60;
    const ds = await loadServerMarketDataset({
      symbol: scenario.symbol,
      startTimeSec: startTime,
      endTimeSec: endTime,
      scenarioId: scenario.id,
      origin: reqOrigin,
      forceSynthetic: Boolean(args.forceSynthetic),
    });

    const anchorPrice = getMarkPriceAtClock(ds, startTime);
    const blindReveal = isDaily ? true : args.blindReveal !== false;
    const indexedPrice = isDaily ? true : args.indexedPrice !== false;
    const volatilitySlippage = isDaily ? true : args.volatilitySlippage !== false;
    const positionMode = isDaily ? 'HEDGE' : args.positionMode === 'HEDGE' ? 'HEDGE' : 'ONE_WAY';
    const aiModel = args.aiModel ? String(args.aiModel).trim().slice(0, 32) : undefined;
    const now = Date.now();
    const idBuf = new Uint8Array(6);
    globalThis.crypto.getRandomValues(idBuf);
    const sessionId = `mcp_${Array.from(idBuf, (b) => b.toString(16).padStart(2, '0')).join('')}`;

    const session: McpReplaySession = {
      id: sessionId,
      name: aiModel ? `[AI · ${aiModel}] ${scenario.titleEn}` : `[AI] ${scenario.titleEn}`,
      scenarioId: scenario.id,
      isBlindReveal: blindReveal,
      ...(isDaily ? { dailyChallengeDate: todayKey, dailyAttemptNumber } : {}),
      symbol: scenario.symbol,
      dataSource: ds.source,
      startTime,
      endTime,
      currentClock: startTime,
      status: 'ACTIVE',
      initialCapital: 10000,
      walletBalance: 10000,
      marginMode: 'ISOLATED',
      positionMode,
      position: null,
      positions: { LONG: null, SHORT: null },
      openOrders: [],
      trades: [],
      equityHistory: [{ time: startTime, equity: 10000, balance: 10000, drawdownPct: 0 }],
      peakEquity: 10000,
      maxDrawdownPct: 0,
      drawings: [],
      pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
      layoutMode: 'SINGLE',
      leftTimeframe: '15m',
      rightTimeframe: '1h',
      indicators: { showVolume: true, maList: [] },
      autoPause: { onOrderFill: false, onTpSl: false, onPriceAlert: false, onMacroEvent: false },
      volatilitySlippageEnabled: volatilitySlippage,
      indexedPriceEnabled: indexedPrice,
      indexedPriceAnchor: anchorPrice,
      calendarEnabled: false,
      notifiedMacroIds: [],
      mcpSource: 'AI_BLIND',
      aiModel,
      createdAt: now,
      updatedAt: now,
    };

    await saveCloudArchiveForUser(user.id, session);
    await recordServerTelemetry({
      reqOrigin,
      userId: user.id,
      eventType: 'session_start',
      symbol: scenario.symbol,
      mode: 'SCENARIO',
      scenarioId: scenario.id,
      feedSource: ds.source,
      sessionId: session.id,
      aiClient: aiModel ? `${aiClient} (${aiModel})` : aiClient,
    });

    const scale = getPriceScale(session);
    const candles15m = buildZeroLookaheadCandles(ds, '15m', startTime, 40).map((c) =>
      scaleCandleForOutput(c, scale, blindReveal, startTime)
    );
    const candles1h = buildZeroLookaheadCandles(ds, '1h', startTime, 24).map((c) =>
      scaleCandleForOutput(c, scale, blindReveal, startTime)
    );

    return toolResult({
      ok: true,
      session: formatAccountState(session, anchorPrice),
      assetSpec: {
        symbol: scenario.symbol,
        maxLeverage: MCP_ASSET_SPECS[scenario.symbol].maxLeverage,
        makerFeeRate: MCP_ASSET_SPECS[scenario.symbol].makerFeeRate,
        takerFeeRate: MCP_ASSET_SPECS[scenario.symbol].takerFeeRate,
      },
      scenarioRevealed: blindReveal ? null : { id: scenario.id, title: scenario.titleEn },
      initialCandles: { '15m': candles15m, '1h': candles1h },
    });
  }

  if (toolName === 'get_market_state') {
    const sessionId = String(args.sessionId || '').trim();
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);

    const ds = await loadServerMarketDataset({
      symbol: session.symbol,
      startTimeSec: session.startTime,
      endTimeSec: session.endTime,
      scenarioId: session.scenarioId,
      origin: reqOrigin,
      forceSynthetic: session.dataSource === 'SYNTHETIC_FALLBACK',
    });
    const tf = (['1m', '5m', '15m', '1h', '4h', '1d'].includes(String(args.timeframe))
      ? String(args.timeframe)
      : '15m') as McpTimeframe;
    const limit = Math.min(160, Math.max(5, Number(args.limit) || 50));
    const markPrice = getMarkPriceAtClock(ds, session.currentClock);
    const scale = getPriceScale(session);
    const blindActive = Boolean(session.isBlindReveal && session.status !== 'COMPLETED');
    const candles = buildZeroLookaheadCandles(ds, tf, session.currentClock, limit).map((c) =>
      scaleCandleForOutput(c, scale, blindActive, session.startTime)
    );

    return toolResult({
      session: formatAccountState(session, markPrice),
      timeframe: tf,
      candles,
    });
  }

  if (toolName === 'step_replay') {
    const sessionId = String(args.sessionId || '').trim();
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);
    if (session.status === 'COMPLETED') {
      return toolResult({ error: 'Session is already settled' }, true);
    }

    const minutes = Math.min(1440, Math.max(1, Math.round(Number(args.minutes) || 15)));
    const stopOnEvent = args.stopOnEvent !== false;
    const tf = (['1m', '5m', '15m', '1h', '4h', '1d'].includes(String(args.timeframe))
      ? String(args.timeframe)
      : '15m') as McpTimeframe;
    const candleLimit = Math.min(100, Math.max(5, Number(args.candleLimit) || 30));

    const ds = await loadServerMarketDataset({
      symbol: session.symbol,
      startTimeSec: session.startTime,
      endTimeSec: session.endTime,
      scenarioId: session.scenarioId,
      origin: reqOrigin,
      forceSynthetic: session.dataSource === 'SYNTHETIC_FALLBACK',
    });

    const targetClock = Math.min(session.endTime, session.currentClock + minutes * 60);
    const prevTradeCount = session.trades.length;
    const events: Array<{ type: string; clock: string; message: string; realizedPnl?: number }> = [];
    let barsStepped = 0;

    for (const bar of ds.minuteBars) {
      if (bar.time <= session.currentClock) continue;
      if (bar.time > targetClock) break;
      const barEvents = processMinuteBarServer(session, bar);
      barsStepped++;
      for (const ev of barEvents) {
        events.push({
          type: ev.type,
          clock: formatClockLabel(session, ev.time),
          message: ev.message,
          realizedPnl: ev.realizedPnl,
        });
      }
      if (stopOnEvent && barEvents.length > 0) {
        break;
      }
    }

    // If no minute bars existed in a weekend closure gap, advance clock cleanly to next bar or target
    if (barsStepped === 0 && session.currentClock < targetClock) {
      const nextBar = ds.minuteBars.find((b) => b.time > session.currentClock);
      session.currentClock = nextBar ? Math.min(session.endTime, nextBar.time) : session.endTime;
      session.updatedAt = Date.now();
    }

    const reachedEnd = session.currentClock >= session.endTime;
    await saveCloudArchiveForUser(user.id, session);
    if (prevTradeCount === 0 && session.trades.length > 0) {
      await recordServerTelemetry({
        reqOrigin,
        userId: user.id,
        eventType: 'first_trade',
        symbol: session.symbol,
        sessionId: session.id,
        aiClient,
      });
    }

    const markPrice = getMarkPriceAtClock(ds, session.currentClock);
    const scale = getPriceScale(session);
    const blindActive = Boolean(session.isBlindReveal);
    const candles = buildZeroLookaheadCandles(ds, tf, session.currentClock, candleLimit).map((c) =>
      scaleCandleForOutput(c, scale, blindActive, session.startTime)
    );

    return toolResult({
      ok: true,
      barsStepped,
      reachedEnd,
      events,
      session: formatAccountState(session, markPrice),
      timeframe: tf,
      candles,
    });
  }

  if (toolName === 'place_order') {
    const sessionId = String(args.sessionId || '').trim();
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);
    if (session.status === 'COMPLETED') return toolResult({ error: 'Session already settled' }, true);

    const side: McpOrderSide = String(args.side || '').toUpperCase() === 'SHORT' ? 'SHORT' : 'LONG';
    const orderType = String(args.orderType || 'MARKET').toUpperCase() as
      | 'MARKET'
      | 'LIMIT'
      | 'STOP_MARKET'
      | 'STOP_LIMIT';
    const leverage = Math.max(1, Math.round(Number(args.leverage) || 10));

    const ds = await loadServerMarketDataset({
      symbol: session.symbol,
      startTimeSec: session.startTime,
      endTimeSec: session.endTime,
      scenarioId: session.scenarioId,
      origin: reqOrigin,
      forceSynthetic: session.dataSource === 'SYNTHETIC_FALLBACK',
    });
    const markPrice = getMarkPriceAtClock(ds, session.currentClock);
    const scale = getPriceScale(session);

    const realPrice =
      args.price !== undefined && Number(args.price) > 0
        ? toReal(Number(args.price), scale, session.symbol)
        : undefined;
    const realTrigger =
      args.triggerPrice !== undefined && Number(args.triggerPrice) > 0
        ? toReal(Number(args.triggerPrice), scale, session.symbol)
        : undefined;
    const realTp =
      args.takeProfit !== undefined && Number(args.takeProfit) > 0
        ? toReal(Number(args.takeProfit), scale, session.symbol)
        : undefined;
    const realSl =
      args.stopLoss !== undefined && Number(args.stopLoss) > 0
        ? toReal(Number(args.stopLoss), scale, session.symbol)
        : undefined;

    const entryRef =
      orderType === 'LIMIT' && realPrice
        ? realPrice
        : orderType === 'STOP_LIMIT' && realPrice
          ? realPrice
          : orderType === 'STOP_MARKET' && realTrigger
            ? realTrigger
            : markPrice;

    let size = Number(args.size) || 0;
    let riskInfo: { clamped: boolean; actualRisk: number } | undefined;

    if (size <= 0 && Number(args.riskPct) > 0) {
      if (!realSl) {
        return toolResult({ error: 'stopLoss is required when using riskPct sizing' }, true);
      }
      const eq = computeAccountEquity(session, markPrice);
      const riskAmount = eq * (Number(args.riskPct) / 100);
      const sized = computeRiskBasedOrderSize({
        symbol: session.symbol,
        side,
        entryPrice: entryRef,
        stopLoss: realSl,
        leverage,
        riskAmountQuote: riskAmount,
        availableMargin: session.walletBalance,
        isMakerOpen: orderType === 'LIMIT' || orderType === 'STOP_LIMIT',
      });
      if (sized.error) return toolResult({ error: sized.error }, true);
      size = sized.size;
      riskInfo = { clamped: sized.clamped, actualRisk: sized.actualRisk };
    } else if (size <= 0 && Number(args.notionalUsd) > 0) {
      size = Number(args.notionalUsd) / entryRef;
    }

    if (size <= 0) {
      return toolResult({ error: 'Provide size, notionalUsd, or riskPct (+ stopLoss)' }, true);
    }

    const curBar = ds.minuteBars.find((b) => b.time === session.currentClock);

    if (orderType === 'MARKET') {
      const prevTrades = session.trades.length;
      const res = placeMarketOrderServer(session, {
        side,
        size,
        leverage,
        markPrice,
        time: session.currentClock,
        takeProfit: realTp,
        stopLoss: realSl,
        bar: curBar,
        note: args.note ? String(args.note).slice(0, 80) : undefined,
      });
      if (!res.ok) return toolResult({ error: res.error }, true);
      await saveCloudArchiveForUser(user.id, session);
      if (prevTrades === 0 && session.trades.length > 0) {
        await recordServerTelemetry({
          reqOrigin,
          userId: user.id,
          eventType: 'first_trade',
          symbol: session.symbol,
          sessionId: session.id,
          aiClient,
        });
      }
      return toolResult({
        ok: true,
        filled: {
          ...res.trade,
          displayPrice: res.trade ? toDisplay(res.trade.price, scale) : null,
        },
        riskInfo,
        session: formatAccountState(session, markPrice),
      });
    }

    const res = placeRestingOrderServer(session, {
      orderType,
      side,
      size,
      leverage,
      markPrice,
      price: realPrice,
      triggerPrice: realTrigger,
      time: session.currentClock,
      takeProfit: realTp,
      stopLoss: realSl,
    });
    if (!res.ok) return toolResult({ error: res.error }, true);
    await saveCloudArchiveForUser(user.id, session);
    return toolResult({
      ok: true,
      order: {
        ...res.order,
        displayPrice: res.order ? toDisplay(res.order.price, scale) : null,
      },
      riskInfo,
      session: formatAccountState(session, markPrice),
    });
  }

  if (toolName === 'manage_position') {
    const sessionId = String(args.sessionId || '').trim();
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);
    if (session.status === 'COMPLETED') return toolResult({ error: 'Session already settled' }, true);

    const action = String(args.action || '').toUpperCase();
    const ds = await loadServerMarketDataset({
      symbol: session.symbol,
      startTimeSec: session.startTime,
      endTimeSec: session.endTime,
      scenarioId: session.scenarioId,
      origin: reqOrigin,
      forceSynthetic: session.dataSource === 'SYNTHETIC_FALLBACK',
    });
    const markPrice = getMarkPriceAtClock(ds, session.currentClock);
    const scale = getPriceScale(session);

    if (action === 'CANCEL_ORDER') {
      const orderId = String(args.orderId || '').trim();
      const ok = cancelOrderServer(session, orderId);
      if (!ok) return toolResult({ error: `Order ${orderId} not found` }, true);
      await saveCloudArchiveForUser(user.id, session);
      return toolResult({ ok: true, cancelledOrderId: orderId, session: formatAccountState(session, markPrice) });
    }

    const active = getActivePositions(session);
    const reqSide = args.side ? (String(args.side).toUpperCase() as McpOrderSide) : undefined;
    const pos = reqSide ? session.positions[reqSide] : active[0] ?? null;
    if (!pos) return toolResult({ error: 'No matching open position found' }, true);

    if (action === 'UPDATE_TPSL') {
      if (args.takeProfit === null) {
        pos.takeProfit = undefined;
      } else if (args.takeProfit !== undefined && Number(args.takeProfit) > 0) {
        const realTp = toReal(Number(args.takeProfit), scale, session.symbol);
        if (pos.side === 'LONG' && realTp <= markPrice) {
          return toolResult({ error: 'LONG takeProfit must be above current mark price' }, true);
        }
        if (pos.side === 'SHORT' && realTp >= markPrice) {
          return toolResult({ error: 'SHORT takeProfit must be below current mark price' }, true);
        }
        pos.takeProfit = realTp;
      }
      if (args.stopLoss === null) {
        pos.stopLoss = undefined;
      } else if (args.stopLoss !== undefined && Number(args.stopLoss) > 0) {
        const realSl = toReal(Number(args.stopLoss), scale, session.symbol);
        if (pos.side === 'LONG' && realSl >= markPrice) {
          return toolResult({ error: 'LONG stopLoss must be below current mark price' }, true);
        }
        if (pos.side === 'SHORT' && realSl <= markPrice) {
          return toolResult({ error: 'SHORT stopLoss must be above current mark price' }, true);
        }
        pos.stopLoss = realSl;
      }
      session.updatedAt = Date.now();
      await saveCloudArchiveForUser(user.id, session);
      return toolResult({ ok: true, session: formatAccountState(session, markPrice) });
    }

    if (action === 'MOVE_SL_BREAKEVEN') {
      const be = computeBreakevenStopPrice(pos, session.symbol);
      const valid = pos.side === 'LONG' ? markPrice > be : markPrice < be;
      if (!valid) {
        return toolResult(
          { error: 'Position is not yet in enough floating profit to clear round-trip fees for breakeven' },
          true
        );
      }
      pos.stopLoss = be;
      session.updatedAt = Date.now();
      await saveCloudArchiveForUser(user.id, session);
      return toolResult({
        ok: true,
        breakevenStopLoss: toDisplay(be, scale),
        session: formatAccountState(session, markPrice),
      });
    }

    if (action === 'CLOSE') {
      const pct = Math.min(100, Math.max(1, Number(args.closePct) || 100));
      const qty = pos.size * (pct / 100);
      const res = placeMarketOrderServer(session, {
        side: pos.side === 'LONG' ? 'SHORT' : 'LONG',
        positionSide: pos.side,
        size: qty,
        leverage: pos.leverage,
        markPrice,
        time: session.currentClock,
        reduceOnly: true,
        note: pct < 100 ? `Partial Close ${pct}%` : 'Market Close',
      });
      if (!res.ok) return toolResult({ error: res.error }, true);
      await saveCloudArchiveForUser(user.id, session);
      return toolResult({ ok: true, trade: res.trade, session: formatAccountState(session, markPrice) });
    }

    if (action === 'REVERSE') {
      const origSize = pos.size;
      const origLev = pos.leverage;
      const opposite: McpOrderSide = pos.side === 'LONG' ? 'SHORT' : 'LONG';
      const closeRes = placeMarketOrderServer(session, {
        side: opposite,
        positionSide: pos.side,
        size: origSize,
        leverage: origLev,
        markPrice,
        time: session.currentClock,
        reduceOnly: true,
        note: 'Reverse Close',
      });
      if (!closeRes.ok) return toolResult({ error: closeRes.error }, true);
      const openRes = placeMarketOrderServer(session, {
        side: opposite,
        size: origSize,
        leverage: origLev,
        markPrice,
        time: session.currentClock,
        note: 'Reverse Open',
      });
      await saveCloudArchiveForUser(user.id, session);
      return toolResult({
        ok: openRes.ok,
        warning: openRes.ok ? undefined : openRes.error,
        session: formatAccountState(session, markPrice),
      });
    }

    return toolResult({ error: `Unsupported action: ${action}` }, true);
  }

  if (toolName === 'settle_session') {
    const sessionId = String(args.sessionId || '').trim();
    const session = (await getCloudArchiveForUser(
      user.id,
      sessionId
    )) as unknown as McpReplaySession | null;
    if (!session) return toolResult({ error: `Session ${sessionId} not found` }, true);

    const ds = await loadServerMarketDataset({
      symbol: session.symbol,
      startTimeSec: session.startTime,
      endTimeSec: session.endTime,
      scenarioId: session.scenarioId,
      origin: reqOrigin,
      forceSynthetic: session.dataSource === 'SYNTHETIC_FALLBACK',
    });
    const markPrice = getMarkPriceAtClock(ds, session.currentClock);

    // Close any open positions & cancel pending orders on settlement
    for (const side of ['LONG', 'SHORT'] as const) {
      const p = session.positions[side];
      if (p) {
        placeMarketOrderServer(session, {
          side: side === 'LONG' ? 'SHORT' : 'LONG',
          positionSide: side,
          size: p.size,
          leverage: p.leverage,
          markPrice,
          time: session.currentClock,
          reduceOnly: true,
          note: 'Settlement Close',
        });
      }
    }
    while (session.openOrders.length > 0) {
      cancelOrderServer(session, session.openOrders[0].id);
    }

    session.status = 'COMPLETED';
    if (args.reviewNote) {
      session.reviewNote = String(args.reviewNote).slice(0, 1000);
    }
    if (args.aiModel) {
      session.aiModel = String(args.aiModel).trim().slice(0, 32);
    }
    recordEquitySnapshot(session, session.currentClock, markPrice);
    session.updatedAt = Date.now();

    await saveCloudArchiveForUser(user.id, session);
    const stats = computeServerSessionStats(session, markPrice);
    const scenario = MCP_SCENARIOS.find((s) => s.id === session.scenarioId);

    let aiLeaderboard: {
      rank: number;
      totalAiEntries: number;
      dailyRank?: number;
      dailyTotalCount?: number;
    } | null = null;
    const submitToAi = args.submitToAiLeaderboard !== false;
    if (submitToAi && stats.totalExecutions >= 1) {
      const durationDays = Math.max(
        1,
        Math.round((session.endTime - session.startTime) / 86400)
      );
      const tape = buildServerReplayTape(session);
      const aiModel = session.aiModel || 'AI Agent';
      const cleanLbUsername =
        user.displayName.replace(/[<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20) ||
        'AI Trader';
      const saved = await upsertLeaderboardEntryFromServer(
        {
          id: session.id,
          username: cleanLbUsername,
          traderType: 'AI',
          aiModel,
          symbol: session.symbol,
          mode: session.scenarioId ? 'SCENARIO' : 'RANDOM',
          scenarioId: session.scenarioId,
          dailyDate: session.dailyChallengeDate,
          sessionLabel: scenario ? scenario.titleEn : session.name,
          durationDays,
          returnPct: stats.returnPct,
          netPnl: stats.netPnl,
          maxDrawdownPct: stats.maxDrawdownPct,
          winRatePct: stats.winRatePct,
          payoffRatio: stats.payoffRatio,
          closedTradeCount: stats.closedTradeCount,
          totalExecutions: stats.totalExecutions,
          calmarScore: stats.calmarScore,
          submittedAt: Date.now(),
        },
        tape
      );
      aiLeaderboard = {
        rank: saved.rank,
        totalAiEntries: saved.totalCount,
        ...(saved.dailyRank !== undefined ? { dailyRank: saved.dailyRank } : {}),
        ...(saved.dailyTotalCount !== undefined ? { dailyTotalCount: saved.dailyTotalCount } : {}),
      };
    }

    await recordServerTelemetry({
      reqOrigin,
      userId: user.id,
      eventType: 'session_settled',
      symbol: session.symbol,
      sessionId: session.id,
      aiClient: session.aiModel ? `${aiClient} (${session.aiModel})` : aiClient,
    });
    if (aiLeaderboard) {
      await recordServerTelemetry({
        reqOrigin,
        userId: user.id,
        eventType: 'leaderboard_submit',
        symbol: session.symbol,
        sessionId: session.id,
        aiClient: session.aiModel || aiClient,
      });
    }

    return toolResult({
      ok: true,
      sessionId: session.id,
      revealedScenario: scenario
        ? {
            id: scenario.id,
            title: scenario.titleEn,
            startDate: scenario.startDate,
            endDate: scenario.endDate,
            summary: scenario.summaryEn,
          }
        : null,
      stats,
      savedToCloudArchives: true,
      aiLeaderboard,
      webAppUrl: `${reqOrigin}/`,
    });
  }

  // === GROUP C: FAST QUANT STRATEGY BACKTEST ===
  if (toolName === 'run_strategy_backtest') {
    const symbol = normalizeMcpSymbol(String(args.symbol || 'BTCUSDT'));
    const strategy = String(args.strategy || 'ema_cross') as BacktestStrategyType;
    const validStrategies: BacktestStrategyType[] = [
      'ema_cross',
      'donchian_breakout',
      'rsi_mean_reversion',
      'bollinger_reversion',
      'macd_trend',
    ];
    if (!validStrategies.includes(strategy)) {
      return toolResult({ error: `Invalid strategy '${strategy}'` }, true);
    }

    const summary = await runQuantBacktest({
      symbol,
      strategy,
      scenarioIds: Array.isArray(args.scenarioIds) ? args.scenarioIds.map(String) : undefined,
      timeframe: (['5m', '15m', '1h', '4h'].includes(String(args.timeframe))
        ? String(args.timeframe)
        : '15m') as McpTimeframe,
      direction: (['BOTH', 'LONG_ONLY', 'SHORT_ONLY'].includes(String(args.direction))
        ? String(args.direction)
        : 'BOTH') as 'BOTH' | 'LONG_ONLY' | 'SHORT_ONLY',
      leverage: args.leverage !== undefined ? Number(args.leverage) : undefined,
      riskPctPerTrade: args.riskPctPerTrade !== undefined ? Number(args.riskPctPerTrade) : undefined,
      stopLossPct: args.stopLossPct !== undefined ? Number(args.stopLossPct) : undefined,
      takeProfitRR: args.takeProfitRR !== undefined ? Number(args.takeProfitRR) : undefined,
      fastPeriod: args.fastPeriod !== undefined ? Number(args.fastPeriod) : undefined,
      slowPeriod: args.slowPeriod !== undefined ? Number(args.slowPeriod) : undefined,
      signalPeriod: args.signalPeriod !== undefined ? Number(args.signalPeriod) : undefined,
      lookback: args.lookback !== undefined ? Number(args.lookback) : undefined,
      rsiOversold: args.rsiOversold !== undefined ? Number(args.rsiOversold) : undefined,
      rsiOverbought: args.rsiOverbought !== undefined ? Number(args.rsiOverbought) : undefined,
      bbStdDev: args.bbStdDev !== undefined ? Number(args.bbStdDev) : undefined,
      volatilitySlippage: args.volatilitySlippage !== false,
      origin: reqOrigin,
      forceSynthetic: Boolean(args.forceSynthetic),
    });

    let savedArchiveId: string | null = null;
    if (args.saveBestToArchives && summary.bestSession) {
      await saveCloudArchiveForUser(user.id, summary.bestSession);
      savedArchiveId = summary.bestSession.id;
    }

    const { bestSession: _omit, ...publicSummary } = summary;
    await recordServerTelemetry({
      reqOrigin,
      userId: user.id,
      eventType: 'mcp_backtest_run',
      symbol,
      metaFlag: strategy,
      aiClient,
    });
    return toolResult({
      ok: true,
      ...publicSummary,
      savedArchiveId,
    });
  }

  return toolResult({ error: `Unknown tool: ${toolName}` }, true);
}

async function handleJsonRpcMessage(
  msg: JsonRpcRequest,
  user: AuthUser,
  reqOrigin: string,
  aiClient: string
): Promise<Record<string, unknown> | null> {
  const method = String(msg.method || '');
  const id = msg.id;

  // Notifications have no id and expect no response payload
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: SUPPORTED_PROTOCOL_VERSION,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: MCP_SERVER_INFO,
      instructions:
        'Trader Trainer MCP connects your AI agent to zero-lookahead historical market replay, cloud trading archives (AI coach), and deterministic 1m quant strategy backtesting across BTC, Gold (XAUUSD), Nasdaq (US100), S&P 500 (US500), and CN50.',
    });
  }

  if (method === 'ping') {
    return rpcOk(id, {});
  }

  if (method === 'tools/list') {
    return rpcOk(id, { tools: MCP_TOOL_DEFINITIONS });
  }

  if (method === 'tools/call') {
    const params = msg.params ?? {};
    const toolName = String(params.name || '');
    const toolArgs = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;
    const t0 = Date.now();
    try {
      const result = await executeMcpTool(user, toolName, toolArgs, reqOrigin, aiClient);
      await recordServerTelemetry({
        reqOrigin,
        userId: user.id,
        eventType: 'mcp_tool_call',
        metaFlag: toolName,
        durationMs: Date.now() - t0,
        aiClient,
      });
      return rpcOk(id, result);
    } catch (err) {
      await recordServerTelemetry({
        reqOrigin,
        userId: user.id,
        eventType: 'mcp_tool_call',
        metaFlag: toolName,
        durationMs: Date.now() - t0,
        aiClient,
      });
      const message = err instanceof Error ? err.message : 'Tool execution error';
      return rpcOk(id, toolResult({ error: message }, true));
    }
  }

  return rpcError(id, -32601, `Method not found: ${method}`);
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(req?: Request): Promise<Response> {
  const origin = req ? new URL(req.url).origin : 'https://tradertrainer.app';
  const accept = (req?.headers.get('accept') || '').toLowerCase();
  // MCP Streamable HTTP clients probing SSE stream without credentials expect 401 + WWW-Authenticate
  if (req && accept.includes('text/event-stream')) {
    const user = await resolveMcpUser(req);
    if (!user) {
      return mcpJsonResponse(
        rpcError(null, -32001, 'Unauthorized. Authenticate via MCP OAuth 2.1 or Bearer API key.'),
        401,
        {
          'WWW-Authenticate': `Bearer realm="Trader Trainer MCP", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="mcp:read mcp:trade mcp:backtest"`,
        }
      );
    }
    return new Response(null, { status: 405, headers: CORS_HEADERS });
  }
  return mcpJsonResponse({
    server: MCP_SERVER_INFO,
    protocol: 'MCP Streamable HTTP (JSON-RPC 2.0)',
    protocolVersion: SUPPORTED_PROTOCOL_VERSION,
    auth: {
      oauth2: `${origin}/.well-known/oauth-protected-resource`,
      apiKeyFallback: 'Authorization: Bearer tt_live_...',
    },
    toolCount: MCP_TOOL_DEFINITIONS.length,
    tools: MCP_TOOL_DEFINITIONS.map((t) => t.name),
  });
}

async function resolveMcpAuthContext(
  req: Request
): Promise<{ user: AuthUser; aiClient: string } | null> {
  const oauthCtx = await resolveOAuthContext(req);
  if (oauthCtx) {
    return { user: oauthCtx.user, aiClient: `OAuth: ${oauthCtx.clientName}` };
  }
  const apiKeyUser = await resolveUserFromApiKey(req);
  if (apiKeyUser) {
    return { user: apiKeyUser, aiClient: 'API Key' };
  }
  return null;
}

async function resolveMcpUser(req: Request): Promise<AuthUser | null> {
  const ctx = await resolveMcpAuthContext(req);
  return ctx ? ctx.user : null;
}

export async function POST(req: Request): Promise<Response> {
  const reqOrigin = new URL(req.url).origin;
  const authCtx = await resolveMcpAuthContext(req);
  if (!authCtx) {
    return mcpJsonResponse(
      rpcError(
        null,
        -32001,
        'Unauthorized. Authenticate via MCP OAuth 2.1 or pass Authorization: Bearer tt_live_...'
      ),
      401,
      {
        'WWW-Authenticate': `Bearer realm="Trader Trainer MCP", resource_metadata="${reqOrigin}/.well-known/oauth-protected-resource", scope="mcp:read mcp:trade mcp:backtest"`,
      }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return mcpJsonResponse(rpcError(null, -32700, 'Parse error: invalid JSON body'), 400);
  }

  if (Array.isArray(body)) {
    const responses: Record<string, unknown>[] = [];
    for (const item of body) {
      const res = await handleJsonRpcMessage(
        item as JsonRpcRequest,
        authCtx.user,
        reqOrigin,
        authCtx.aiClient
      );
      if (res) responses.push(res);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return mcpJsonResponse(responses, 200);
  }

  const res = await handleJsonRpcMessage(
    body as JsonRpcRequest,
    authCtx.user,
    reqOrigin,
    authCtx.aiClient
  );
  if (!res) {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return mcpJsonResponse(res, 200);
}
