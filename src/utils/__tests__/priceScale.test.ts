import { describe, expect, it } from 'vitest';
import {
  formatDisplayPrice,
  formatDisplayQty,
  getPriceScaleFactor,
  isSessionPriceIndexed,
  resolveSessionStartAnchor,
  scaleCandles,
  scaleDrawings,
  scalePosition,
  toDisplayPrice,
  toDisplayQty,
  toRealPrice,
  toRealQty,
  unscaleDrawings,
} from '../priceScale';
import { Candle, DrawingItem, Position, ReplaySession } from '../../types/trading';
import { placeLimitOrder, placeMarketOrder, processMinuteBar } from '../../engine/matchingEngine';

function makeSession(overrides: Partial<ReplaySession> = {}): ReplaySession {
  const t0 = 1710000000;
  return {
    id: 'ses_idx_test',
    name: 'Indexed Price Test',
    symbol: 'BTCUSDT',
    startTime: t0,
    endTime: t0 + 3600,
    currentClock: t0,
    status: 'ACTIVE',
    initialCapital: 10000,
    walletBalance: 10000,
    marginMode: 'ISOLATED',
    positionMode: 'HEDGE',
    position: null,
    positions: { LONG: null, SHORT: null },
    openOrders: [],
    trades: [],
    equityHistory: [],
    peakEquity: 10000,
    maxDrawdownPct: 0,
    drawings: [],
    pinnedTimeframes: ['1m', '15m', '1h'],
    layoutMode: 'SINGLE',
    leftTimeframe: '15m',
    rightTimeframe: '1h',
    indicators: {
      maList: [],
      showVolume: true,
      showMacd: false,
      showRsi: false,
    },
    autoPause: {
      onOrderFill: true,
      onTpSl: true,
      onPriceAlert: true,
      onMacroEvent: false,
    },
    calendarEnabled: false,
    notifiedMacroIds: [],
    indexedPriceEnabled: true,
    indexedPriceAnchor: 60000,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('priceScale (Indexed Base-100 Mode)', () => {
  it('normalizes session start price to 100.00 and auto-reveals real prices upon completion', () => {
    const active = makeSession({ indexedPriceEnabled: true, indexedPriceAnchor: 60000 });
    expect(isSessionPriceIndexed(active)).toBe(true);
    const scale = getPriceScaleFactor(active);
    expect(scale).toBeCloseTo(100 / 60000, 10);

    expect(toDisplayPrice(60000, scale)).toBeCloseTo(100, 6);
    expect(toDisplayPrice(80000, scale)).toBeCloseTo(133.333333, 4);
    expect(formatDisplayPrice(60000, 'BTCUSDT', scale)).toBe('100.0000');
    expect(formatDisplayPrice(80000, 'BTCUSDT', scale)).toBe('133.3333');
    expect(toRealPrice(133.3333333333, scale, 'BTCUSDT')).toBeCloseTo(80000, 1);

    const completed = makeSession({
      indexedPriceEnabled: true,
      indexedPriceAnchor: 60000,
      status: 'COMPLETED',
    });
    expect(isSessionPriceIndexed(completed)).toBe(false);
    expect(getPriceScaleFactor(completed)).toBe(1);
    expect(formatDisplayPrice(80000, 'BTCUSDT', getPriceScaleFactor(completed))).toBe('80,000.0');
  });

  it('preserves exact notional value and unrealized PnL invariance across scaled positions & quantities', () => {
    const scale = 100 / 60000;
    const realEntry = 60000;
    const realMark = 66000;
    const realSize = 0.5; // $30,000 notional, +$3,000 PnL

    const pos: Position = {
      side: 'LONG',
      entryPrice: realEntry,
      size: realSize,
      leverage: 10,
      margin: 3000,
      marginMode: 'ISOLATED',
      liquidationPrice: 54240,
      takeProfit: 72000,
      stopLoss: 57000,
      openedAt: 1710000000,
    };

    const scaled = scalePosition(pos, scale)!;
    expect(scaled.entryPrice).toBeCloseTo(100, 6);
    expect(scaled.takeProfit).toBeCloseTo(120, 6);
    expect(scaled.stopLoss).toBeCloseTo(95, 6);

    const dispMark = toDisplayPrice(realMark, scale);
    expect(dispMark).toBeCloseTo(110, 6);
    // Display notional === real notional ($30,000)
    expect(scaled.size * scaled.entryPrice).toBeCloseTo(realSize * realEntry, 6);
    // Display PnL === real PnL (+$3,000)
    expect((dispMark - scaled.entryPrice) * scaled.size).toBeCloseTo(
      (realMark - realEntry) * realSize,
      6
    );
    expect(formatDisplayQty(realSize, 'BTCUSDT', scale)).toBe('300.00');
    expect(toRealQty(toDisplayQty(realSize, scale), scale, 'BTCUSDT')).toBeCloseTo(realSize, 4);
  });

  it('scales candles & round-trips drawings cleanly and resolves start anchor via binary search', () => {
    const t0 = 1710000000;
    const bars: Candle[] = [
      { time: t0 - 60, open: 59000, high: 59500, low: 58900, close: 59400, volume: 10 },
      { time: t0, open: 60000, high: 61200, low: 59700, close: 60600, volume: 25 },
      { time: t0 + 60, open: 60600, high: 62000, low: 60500, close: 61800, volume: 30 },
    ];
    const anchor = resolveSessionStartAnchor(bars, t0);
    expect(anchor).toBe(60000);

    const scale = 100 / anchor!;
    const scaledBars = scaleCandles(bars, scale);
    expect(scaledBars[1].open).toBeCloseTo(100, 6);
    expect(scaledBars[1].high).toBeCloseTo(102, 6);
    expect(scaledBars[1].low).toBeCloseTo(99.5, 6);

    const drawings: DrawingItem[] = [
      {
        id: 'd1',
        type: 'trendline',
        color: '#38bdf8',
        points: [
          { time: t0, price: 60000 },
          { time: t0 + 60, price: 63000 },
        ],
      },
    ];
    const scaledDrawings = scaleDrawings(drawings, scale);
    expect(scaledDrawings[0].points[0].price).toBeCloseTo(100, 6);
    expect(scaledDrawings[0].points[1].price).toBeCloseTo(105, 6);
    const restored = unscaleDrawings(scaledDrawings, scale, 'BTCUSDT');
    expect(restored[0].points[0].price).toBeCloseTo(60000, 1);
    expect(restored[0].points[1].price).toBeCloseTo(63000, 1);
  });

  it('masks real prices inside matching engine trigger notifications when indexed mode is active', () => {
    const t0 = 1710000000;
    let session = makeSession({ startTime: t0, currentClock: t0, indexedPriceAnchor: 60000 });
    const opened = placeMarketOrder(session, {
      side: 'LONG',
      markPrice: 60000,
      size: 0.1,
      leverage: 10,
      stopLoss: 57000, // 95.00 in Base-100
    });
    expect(opened.error).toBeUndefined();
    session = opened.session;

    const lim = placeLimitOrder(session, {
      side: 'SHORT',
      price: 63000, // 105.00 in Base-100
      markPrice: 60000,
      size: 0.1,
      leverage: 10,
    });
    expect(lim.error).toBeUndefined();
    session = lim.session;

    const triggers = processMinuteBar(
      session,
      { time: t0, open: 60000, high: 63600, low: 56400, close: 57000, volume: 100 },
      []
    );
    const allMsgs = triggers.map((t) => t.message).join(' | ');
    expect(allMsgs).toContain('95.0000');
    expect(allMsgs).toContain('105.0000');
    expect(allMsgs).not.toContain('57000');
    expect(allMsgs).not.toContain('63000');
  });
});
