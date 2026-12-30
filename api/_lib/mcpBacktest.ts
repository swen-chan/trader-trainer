import {
  MCP_ASSET_SPECS,
  MCP_SCENARIOS,
  MCP_TIMEFRAME_SECONDS,
  McpCandle,
  McpMarketSymbol,
  McpTimeframe,
  ServerMarketDataset,
  getMcpBucketTime,
  loadServerMarketDataset,
  roundMcpPrice,
} from './mcpMarketData.js';
import {
  McpOrderSide,
  McpReplaySession,
  McpSessionStats,
  computeAccountEquity,
  computeRiskBasedOrderSize,
  computeServerSessionStats,
  placeMarketOrderServer,
  processMinuteBarServer,
} from './mcpEngine.js';

export type BacktestStrategyType =
  | 'ema_cross'
  | 'donchian_breakout'
  | 'rsi_mean_reversion'
  | 'bollinger_reversion'
  | 'macd_trend';

export interface QuantBacktestParams {
  symbol: McpMarketSymbol;
  scenarioIds?: string[]; // If omitted, runs all featured scenarios for `symbol` (up to 6)
  strategy: BacktestStrategyType;
  timeframe?: McpTimeframe; // Default '15m'
  direction?: 'BOTH' | 'LONG_ONLY' | 'SHORT_ONLY';
  leverage?: number; // Default 10
  riskPctPerTrade?: number; // Default 1.5 (% of live equity)
  stopLossPct?: number; // Default 0.8 (% distance from entry)
  takeProfitRR?: number; // Default 2.0 (reward-to-risk ratio)
  fastPeriod?: number; // EMA / MACD fast
  slowPeriod?: number; // EMA / MACD slow
  signalPeriod?: number; // MACD signal
  lookback?: number; // Donchian / RSI / Bollinger period
  rsiOversold?: number; // Default 30
  rsiOverbought?: number; // Default 70
  bbStdDev?: number; // Default 2.0
  volatilitySlippage?: boolean;
  origin?: string;
  forceSynthetic?: boolean;
}

export interface CampaignBacktestResult {
  scenarioId: string;
  title: string;
  symbol: McpMarketSymbol;
  dataSource: string;
  stats: McpSessionStats;
  session: McpReplaySession;
}

export interface QuantBacktestSummary {
  strategy: BacktestStrategyType;
  symbol: McpMarketSymbol;
  timeframe: McpTimeframe;
  campaignsTested: number;
  profitableCampaigns: number;
  aggregateNetPnl: number;
  avgReturnPct: number;
  avgMaxDrawdownPct: number;
  totalClosedTrades: number;
  overallWinRatePct: number;
  overallProfitFactor: number;
  results: Array<{
    scenarioId: string;
    title: string;
    dataSource: string;
    returnPct: number;
    netPnl: number;
    maxDrawdownPct: number;
    calmarScore: number;
    winRatePct: number;
    profitFactor: number;
    closedTradeCount: number;
    totalFees: number;
  }>;
  bestSession?: McpReplaySession;
}

function calcEmaSeries(closes: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = new Array(closes.length);
  for (let i = 0; i < closes.length; i++) {
    out[i] = i === 0 ? closes[0] : closes[i] * k + out[i - 1] * (1 - k);
  }
  return out;
}

function calcRsiAt(closes: number[], period: number): number | null {
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  const start = closes.length - period;
  for (let i = start; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d;
    else losses -= d;
  }
  if (losses === 0) return 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function evaluateSignal(
  bars: McpCandle[],
  params: QuantBacktestParams
): McpOrderSide | null {
  const n = bars.length;
  if (n < 30) return null;
  const closes = bars.map((b) => b.close);

  if (params.strategy === 'ema_cross') {
    const fast = Math.max(2, Math.min(50, Math.round(params.fastPeriod ?? 9)));
    const slow = Math.max(fast + 2, Math.min(200, Math.round(params.slowPeriod ?? 21)));
    if (n < slow + 2) return null;
    const ef = calcEmaSeries(closes, fast);
    const es = calcEmaSeries(closes, slow);
    const prevDiff = ef[n - 2] - es[n - 2];
    const currDiff = ef[n - 1] - es[n - 1];
    if (prevDiff <= 0 && currDiff > 0) return 'LONG';
    if (prevDiff >= 0 && currDiff < 0) return 'SHORT';
    return null;
  }

  if (params.strategy === 'donchian_breakout') {
    const lb = Math.max(5, Math.min(100, Math.round(params.lookback ?? 20)));
    if (n < lb + 2) return null;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = n - 1 - lb; i < n - 1; i++) {
      if (bars[i].high > hi) hi = bars[i].high;
      if (bars[i].low < lo) lo = bars[i].low;
    }
    const last = bars[n - 1];
    if (last.close > hi) return 'LONG';
    if (last.close < lo) return 'SHORT';
    return null;
  }

  if (params.strategy === 'rsi_mean_reversion') {
    const period = Math.max(5, Math.min(50, Math.round(params.lookback ?? 14)));
    const os = params.rsiOversold ?? 30;
    const ob = params.rsiOverbought ?? 70;
    const prevRsi = calcRsiAt(closes.slice(0, -1), period);
    const currRsi = calcRsiAt(closes, period);
    if (prevRsi === null || currRsi === null) return null;
    if (prevRsi < os && currRsi >= os) return 'LONG';
    if (prevRsi > ob && currRsi <= ob) return 'SHORT';
    return null;
  }

  if (params.strategy === 'bollinger_reversion') {
    const period = Math.max(8, Math.min(60, Math.round(params.lookback ?? 20)));
    const mult = params.bbStdDev ?? 2.0;
    if (n < period + 2) return null;
    const slice = closes.slice(n - period);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
    const std = Math.sqrt(variance);
    const upper = mean + mult * std;
    const lower = mean - mult * std;
    const prev = bars[n - 2];
    const curr = bars[n - 1];
    if (prev.close <= lower && curr.close > lower) return 'LONG';
    if (prev.close >= upper && curr.close < upper) return 'SHORT';
    return null;
  }

  if (params.strategy === 'macd_trend') {
    const fast = Math.max(3, Math.round(params.fastPeriod ?? 12));
    const slow = Math.max(fast + 2, Math.round(params.slowPeriod ?? 26));
    const sigP = Math.max(2, Math.round(params.signalPeriod ?? 9));
    if (n < slow + sigP + 2) return null;
    const ef = calcEmaSeries(closes, fast);
    const es = calcEmaSeries(closes, slow);
    const macd = ef.map((v, i) => v - es[i]);
    const sig = calcEmaSeries(macd, sigP);
    const prevHist = macd[n - 2] - sig[n - 2];
    const currHist = macd[n - 1] - sig[n - 1];
    if (prevHist <= 0 && currHist > 0) return 'LONG';
    if (prevHist >= 0 && currHist < 0) return 'SHORT';
    return null;
  }

  return null;
}

function runSingleCampaignBacktest(
  ds: ServerMarketDataset,
  scenarioId: string,
  title: string,
  params: QuantBacktestParams
): CampaignBacktestResult {
  const tf: McpTimeframe = params.timeframe ?? '15m';
  const stepSec = MCP_TIMEFRAME_SECONDS[tf];
  const spec = MCP_ASSET_SPECS[ds.symbol];
  const leverage = Math.max(1, Math.min(spec.maxLeverage, Math.round(params.leverage ?? 10)));
  const riskPct = Math.max(0.1, Math.min(10, params.riskPctPerTrade ?? 1.5));
  const slPct = Math.max(0.1, Math.min(15, params.stopLossPct ?? 0.8)) / 100;
  const rr = Math.max(0.5, Math.min(10, params.takeProfitRR ?? 2.0));
  const direction = params.direction ?? 'BOTH';

  const now = Date.now();
  const session: McpReplaySession = {
    id: `bt_${scenarioId}_${Math.random().toString(36).slice(2, 7)}`,
    name: `[BT:${params.strategy}] ${title}`,
    scenarioId,
    symbol: ds.symbol,
    dataSource: ds.source,
    startTime: ds.startTime,
    endTime: ds.endTime,
    currentClock: ds.startTime,
    status: 'ACTIVE',
    initialCapital: 10000,
    walletBalance: 10000,
    marginMode: 'ISOLATED',
    positionMode: 'ONE_WAY',
    position: null,
    positions: { LONG: null, SHORT: null },
    openOrders: [],
    trades: [],
    equityHistory: [{ time: ds.startTime, equity: 10000, balance: 10000, drawdownPct: 0 }],
    peakEquity: 10000,
    maxDrawdownPct: 0,
    drawings: [],
    pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    layoutMode: 'SINGLE',
    leftTimeframe: tf,
    rightTimeframe: '1h',
    indicators: { showVolume: true, maList: [] },
    autoPause: { onOrderFill: false, onTpSl: false, onPriceAlert: false, onMacroEvent: false },
    volatilitySlippageEnabled: Boolean(params.volatilitySlippage),
    calendarEnabled: false,
    notifiedMacroIds: [],
    mcpSource: 'QUANT_BACKTEST',
    createdAt: now,
    updatedAt: now,
  };

  // Seed rolling higher-TF buffer strictly from pre-warm bars < startTime
  const closedTfBars: McpCandle[] = (ds.preWarm[tf] ?? [])
    .filter((c) => c.time < getMcpBucketTime(ds.startTime, tf))
    .slice(-120)
    .map((c) => ({ ...c }));

  let activeBucket: McpCandle | null = null;
  let lastPrice = spec.defaultBasePrice;

  for (const bar of ds.minuteBars) {
    if (bar.time < ds.startTime) {
      // Incorporate pre-start minute bars into rolling buffer without trading
      const bTime = Math.floor(bar.time / stepSec) * stepSec;
      if (!activeBucket || activeBucket.time !== bTime) {
        if (activeBucket) {
          closedTfBars.push(activeBucket);
          if (closedTfBars.length > 220) closedTfBars.shift();
        }
        activeBucket = { ...bar, time: bTime };
      } else {
        if (bar.high > activeBucket.high) activeBucket.high = bar.high;
        if (bar.low < activeBucket.low) activeBucket.low = bar.low;
        activeBucket.close = bar.close;
        activeBucket.volume += bar.volume;
      }
      lastPrice = bar.close;
      continue;
    }
    if (bar.time > ds.endTime) break;

    lastPrice = bar.close;
    processMinuteBarServer(session, bar);

    const bTime = Math.floor(bar.time / stepSec) * stepSec;
    if (!activeBucket) {
      activeBucket = { ...bar, time: bTime };
    } else if (activeBucket.time !== bTime) {
      // Previous higher-TF bar just closed — evaluate signal with zero lookahead!
      closedTfBars.push(activeBucket);
      if (closedTfBars.length > 220) closedTfBars.shift();
      activeBucket = { ...bar, time: bTime };

      const signal = evaluateSignal(closedTfBars, params);
      if (
        signal &&
        (direction === 'BOTH' ||
          (direction === 'LONG_ONLY' && signal === 'LONG') ||
          (direction === 'SHORT_ONLY' && signal === 'SHORT'))
      ) {
        const hasSame = Boolean(session.positions[signal]);
        if (!hasSame) {
          // Close opposite position if currently open
          const opp: McpOrderSide = signal === 'LONG' ? 'SHORT' : 'LONG';
          if (session.positions[opp]) {
            placeMarketOrderServer(session, {
              side: signal,
              positionSide: opp,
              size: session.positions[opp]!.size,
              leverage,
              markPrice: bar.open,
              time: bar.time,
              reduceOnly: true,
              bar,
              note: 'Signal Flip Close',
            });
          }

          const entryRef = bar.open;
          const slPrice = roundMcpPrice(
            signal === 'LONG' ? entryRef * (1 - slPct) : entryRef * (1 + slPct),
            ds.symbol
          );
          const tpPrice = roundMcpPrice(
            signal === 'LONG' ? entryRef * (1 + slPct * rr) : entryRef * (1 - slPct * rr),
            ds.symbol
          );
          const equity = computeAccountEquity(session, entryRef);
          const sizing = computeRiskBasedOrderSize({
            symbol: ds.symbol,
            side: signal,
            entryPrice: entryRef,
            stopLoss: slPrice,
            leverage,
            riskAmountQuote: Math.max(0, equity * (riskPct / 100)),
            availableMargin: session.walletBalance,
            isMakerOpen: false,
          });
          if (sizing.size >= spec.minQty) {
            placeMarketOrderServer(session, {
              side: signal,
              size: sizing.size,
              leverage,
              markPrice: entryRef,
              time: bar.time,
              stopLoss: slPrice,
              takeProfit: tpPrice,
              bar,
              note: `${params.strategy} (${tf})`,
            });
          }
        }
      }
    } else {
      if (bar.high > activeBucket.high) activeBucket.high = bar.high;
      if (bar.low < activeBucket.low) activeBucket.low = bar.low;
      activeBucket.close = bar.close;
      activeBucket.volume += bar.volume;
    }
  }

  // Close any open position at end of campaign for clean settlement
  for (const side of ['LONG', 'SHORT'] as const) {
    const pos = session.positions[side];
    if (pos) {
      placeMarketOrderServer(session, {
        side: side === 'LONG' ? 'SHORT' : 'LONG',
        positionSide: side,
        size: pos.size,
        leverage: pos.leverage,
        markPrice: lastPrice,
        time: session.currentClock,
        reduceOnly: true,
        note: 'End of Campaign Close',
      });
    }
  }
  session.status = 'COMPLETED';
  session.updatedAt = Date.now();
  const stats = computeServerSessionStats(session, lastPrice);

  return {
    scenarioId,
    title,
    symbol: ds.symbol,
    dataSource: ds.source,
    stats,
    session,
  };
}

export async function runQuantBacktest(params: QuantBacktestParams): Promise<QuantBacktestSummary> {
  const tf: McpTimeframe = params.timeframe ?? '15m';
  const symbolPool = MCP_SCENARIOS.filter((s) => s.symbol === params.symbol);
  const selected =
    params.scenarioIds && params.scenarioIds.length > 0
      ? symbolPool.filter((s) => params.scenarioIds!.includes(s.id)).slice(0, 6)
      : symbolPool.slice(0, 5);

  const targets = selected.length > 0 ? selected : symbolPool.slice(0, 1);

  const runs: CampaignBacktestResult[] = [];
  for (const sc of targets) {
    const startSec = Math.floor(Date.parse(`${sc.startDate}T00:00:00Z`) / 1000);
    const endSec = Math.floor(Date.parse(`${sc.endDate}T23:59:00Z`) / 1000) + 60;
    const ds = await loadServerMarketDataset({
      symbol: sc.symbol,
      startTimeSec: startSec,
      endTimeSec: endSec,
      scenarioId: sc.id,
      origin: params.origin,
      forceSynthetic: params.forceSynthetic,
    });
    runs.push(runSingleCampaignBacktest(ds, sc.id, sc.titleEn, params));
  }

  let aggregateNetPnl = 0;
  let sumRet = 0;
  let sumDd = 0;
  let profitableCampaigns = 0;
  let totalClosed = 0;
  let totalWins = 0;
  let grossWinSum = 0;
  let grossLossSum = 0;

  let bestRun: CampaignBacktestResult | undefined;

  for (const r of runs) {
    aggregateNetPnl += r.stats.netPnl;
    sumRet += r.stats.returnPct;
    sumDd += r.stats.maxDrawdownPct;
    if (r.stats.netPnl > 0) profitableCampaigns++;
    totalClosed += r.stats.closedTradeCount;
    totalWins += r.stats.winCount;
    grossWinSum += r.stats.avgWin * r.stats.winCount;
    grossLossSum += r.stats.avgLoss * r.stats.lossCount;
    if (!bestRun || r.stats.returnPct > bestRun.stats.returnPct) {
      bestRun = r;
    }
  }

  const count = Math.max(1, runs.length);
  return {
    strategy: params.strategy,
    symbol: params.symbol,
    timeframe: tf,
    campaignsTested: runs.length,
    profitableCampaigns,
    aggregateNetPnl: Number(aggregateNetPnl.toFixed(2)),
    avgReturnPct: Number((sumRet / count).toFixed(2)),
    avgMaxDrawdownPct: Number((sumDd / count).toFixed(2)),
    totalClosedTrades: totalClosed,
    overallWinRatePct: totalClosed > 0 ? Number(((totalWins / totalClosed) * 100).toFixed(1)) : 0,
    overallProfitFactor:
      grossLossSum > 0
        ? Number((grossWinSum / grossLossSum).toFixed(2))
        : grossWinSum > 0
          ? 99.99
          : 0,
    results: runs.map((r) => ({
      scenarioId: r.scenarioId,
      title: r.title,
      dataSource: r.dataSource,
      returnPct: r.stats.returnPct,
      netPnl: r.stats.netPnl,
      maxDrawdownPct: r.stats.maxDrawdownPct,
      calmarScore: r.stats.calmarScore,
      winRatePct: r.stats.winRatePct,
      profitFactor: r.stats.profitFactor,
      closedTradeCount: r.stats.closedTradeCount,
      totalFees: r.stats.totalFees,
    })),
    bestSession: bestRun?.session,
  };
}
