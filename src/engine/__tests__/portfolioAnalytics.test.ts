import { describe, expect, it } from 'vitest';
import { computePortfolioAnalytics } from '../portfolioAnalytics';
import { normalizeReviewTags, sanitizeCustomTag } from '../../data/reviewTags';
import { ReplaySession, TradeRecord } from '../../types/trading';

function makeTrade(overrides: Partial<TradeRecord>): TradeRecord {
  return {
    id: `t_${Math.random().toString(36).slice(2, 8)}`,
    time: 1700000000,
    action: 'OPEN',
    side: 'LONG',
    positionSide: 'LONG',
    price: 50000,
    size: 0.2,
    fee: 5,
    realizedPnl: 0,
    grossPnl: 0,
    balanceAfter: 10000,
    ...overrides,
  };
}

function makeSession(overrides: Partial<ReplaySession>): ReplaySession {
  const initialCapital = overrides.initialCapital ?? 10000;
  const walletBalance = overrides.walletBalance ?? initialCapital;
  return {
    id: `s_${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Session',
    symbol: 'BTCUSDT',
    startTime: 1700000000,
    endTime: 1700604800,
    currentClock: 1700604800,
    status: 'COMPLETED',
    initialCapital,
    walletBalance,
    position: null,
    openOrders: [],
    trades: [],
    equityHistory: [{ time: 1700604800, equity: walletBalance, balance: walletBalance, drawdownPct: 0 }],
    peakEquity: Math.max(initialCapital, walletBalance),
    maxDrawdownPct: 4.5,
    drawings: [],
    pinnedTimeframes: ['15m', '1h'],
    layoutMode: 'SINGLE',
    leftTimeframe: '15m',
    rightTimeframe: '1h',
    indicators: { showVolume: true, maList: [] },
    autoPause: { onOrderFill: false, onTpSl: false, onPriceAlert: false, onMacroEvent: false },
    calendarEnabled: false,
    notifiedMacroIds: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

describe('Multi-session Portfolio Analytics & Review Tags', () => {
  it('aggregates KPIs, cumulative curve, Long/Short edge, holding buckets, symbols, and tags', () => {
    const now = 1710000000000;

    // Session 1: BTCUSDT +1200 USDT (2 winning LONG trades: 30m scalp + 3h intraday)
    const s1 = makeSession({
      id: 's1',
      symbol: 'BTCUSDT',
      walletBalance: 11200,
      maxDrawdownPct: 3.0,
      createdAt: now - 5 * 86400000,
      updatedAt: now - 5 * 86400000,
      reviewTags: ['trend_follow', 'strict_sl'],
      trades: [
        makeTrade({ time: 1000, action: 'OPEN', side: 'LONG', positionSide: 'LONG', fee: 4 }),
        makeTrade({ time: 1000 + 1800, action: 'TP', side: 'LONG', positionSide: 'LONG', fee: 4, realizedPnl: 500 }),
        makeTrade({ time: 5000, action: 'OPEN', side: 'LONG', positionSide: 'LONG', fee: 5 }),
        makeTrade({ time: 5000 + 10800, action: 'CLOSE', side: 'LONG', positionSide: 'LONG', fee: 5, realizedPnl: 700 }),
      ],
    });

    // Session 2: XAUUSD -400 USDT (1 losing SHORT held 10h)
    const s2 = makeSession({
      id: 's2',
      symbol: 'XAUUSD',
      walletBalance: 9600,
      maxDrawdownPct: 7.0,
      createdAt: now - 2 * 86400000,
      updatedAt: now - 2 * 86400000,
      reviewTags: ['fomo_chase', 'hold_loser'],
      trades: [
        makeTrade({ time: 2000, action: 'OPEN', side: 'SHORT', positionSide: 'SHORT', fee: 3, slippageCost: 2.5 }),
        makeTrade({ time: 2000 + 36000, action: 'SL', side: 'SHORT', positionSide: 'SHORT', fee: 3, realizedPnl: -400, slippageCost: 3.5 }),
      ],
    });

    // Session 3: Active BTCUSDT (excluded when status === 'COMPLETED')
    const s3Active = makeSession({
      id: 's3_active',
      symbol: 'BTCUSDT',
      status: 'ACTIVE',
      walletBalance: 10500,
      createdAt: now - 1 * 86400000,
      updatedAt: now - 1 * 86400000,
    });

    const settled = computePortfolioAnalytics([s1, s2, s3Active], {
      status: 'COMPLETED',
      symbol: 'ALL',
      window: 'ALL',
      nowMs: now,
    });

    expect(settled.totalSessionsInVault).toBe(3);
    expect(settled.sessionCount).toBe(2);
    expect(settled.profitableSessions).toBe(1);
    expect(settled.losingSessions).toBe(1);
    expect(settled.sessionWinRatePct).toBe(50);
    expect(settled.totalNetPnl).toBe(800);
    expect(settled.avgReturnPct).toBeCloseTo(4, 5);
    expect(settled.bestReturnPct).toBeCloseTo(12, 5);
    expect(settled.worstReturnPct).toBeCloseTo(-4, 5);
    expect(settled.avgMaxDrawdownPct).toBeCloseTo(5, 5);
    expect(settled.closedTradeCount).toBe(3);
    expect(settled.winCount).toBe(2);
    expect(settled.lossCount).toBe(1);
    expect(settled.tradeWinRatePct).toBeCloseTo(66.6667, 2);
    expect(settled.profitFactor).toBeCloseTo(3, 5); // 1200 / 400
    expect(settled.payoffRatio).toBeCloseTo(1.5, 5); // 600 / 400
    expect(settled.expectancy).toBeCloseTo(800 / 3, 2);
    expect(settled.totalFees).toBe(24);
    expect(settled.totalSlippage).toBe(6);
    expect(settled.currentStreak).toBe(-1);

    // Cumulative curve
    expect(settled.curve.map((c) => c.cumulativePnl)).toEqual([1200, 800]);

    // Direction edge
    expect(settled.directions.LONG.closedTrades).toBe(2);
    expect(settled.directions.LONG.netPnl).toBe(1200);
    expect(settled.directions.SHORT.closedTrades).toBe(1);
    expect(settled.directions.SHORT.netPnl).toBe(-400);

    // Holding duration buckets
    const scalp = settled.holdingBuckets.find((b) => b.id === 'SCALP_1H')!;
    const intraday = settled.holdingBuckets.find((b) => b.id === 'INTRADAY_4H')!;
    const swing = settled.holdingBuckets.find((b) => b.id === 'SWING_24H')!;
    expect(scalp.closedTrades).toBe(1);
    expect(scalp.netPnl).toBe(500);
    expect(intraday.closedTrades).toBe(1);
    expect(intraday.netPnl).toBe(700);
    expect(swing.closedTrades).toBe(1);
    expect(swing.netPnl).toBe(-400);

    // Symbol breakdown sorted by Net PnL desc
    expect(settled.bySymbol.map((x) => x.symbol)).toEqual(['BTCUSDT', 'XAUUSD']);

    // Tag attribution
    expect(settled.taggedSessionCount).toBe(2);
    const trendTag = settled.byTag.find((t) => t.tag === 'trend_follow')!;
    const fomoTag = settled.byTag.find((t) => t.tag === 'fomo_chase')!;
    expect(trendTag.netPnl).toBe(1200);
    expect(fomoTag.netPnl).toBe(-400);

    // Status = ALL includes active session
    const allRes = computePortfolioAnalytics([s1, s2, s3Active], {
      status: 'ALL',
      symbol: 'ALL',
      window: 'ALL',
      nowMs: now,
    });
    expect(allRes.sessionCount).toBe(3);
    expect(allRes.totalNetPnl).toBe(1300);

    // Symbol + time window filters
    const onlyXau = computePortfolioAnalytics([s1, s2, s3Active], {
      status: 'COMPLETED',
      symbol: 'XAUUSD',
      window: '7D',
      nowMs: now,
    });
    expect(onlyXau.sessionCount).toBe(1);
    expect(onlyXau.totalNetPnl).toBe(-400);
  });

  it('sanitizes and deduplicates preset and custom review tags', () => {
    expect(sanitizeCustomTag('  EMA25<script>回踩  ')).toBe('EMA25script回踩');
    expect(
      normalizeReviewTags([
        'trend_follow',
        'trend_follow',
        '  EMA25回踩 ',
        '',
        'strict_sl',
        'breakout',
        'pullback',
        'mean_reversion',
        'range_scalp',
        'news_event',
        'fomo_chase',
      ])
    ).toEqual([
      'trend_follow',
      'EMA25回踩',
      'strict_sl',
      'breakout',
      'pullback',
      'mean_reversion',
      'range_scalp',
      'news_event',
    ]);
  });
});
