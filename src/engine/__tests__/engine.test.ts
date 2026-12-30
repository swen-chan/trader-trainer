import { describe, expect, it } from 'vitest';
import { buildTimeframeSeries, calculateMACD, calculateRSI, getBucketTime } from '../aggregator';
import { buildTradeTrajectories } from '../tradeTrajectories';
import {
  adjustPositionLeverage,
  closeAllPositions,
  computeAvailableBalance,
  computeVolatilityExecutionCost,
  findUpcomingWeekendClose,
  isFridayPreWeekendWindow,
  placeConditionalOrder,
  placeLimitOrder,
  placeMarketOrder,
  processMinuteBar,
  reversePosition,
  setSessionMarginMode,
  updateLimitOrder,
  updateLimitOrderPrice,
  updatePositionTpSl,
} from '../matchingEngine';
import { Candle, ReplaySession } from '../../types/trading';
import { getAllMacroSnapshots, getFedStatusAtClock, getMacroCandlesAtClock } from '../../data/macroMarkets';
import { buildLiveNewsFeed } from '../../data/newsWire';
import { floorBtcQty, formatBtcQty } from '../../utils/format';
import { GET as leaderboardGET, POST as leaderboardPOST } from '../../../api/leaderboard';
import {
  GET as marketDataGET,
  parseDukascopyBi5,
  resolveDukascopyDivisor,
} from '../../../api/market-data';
import {
  decodeDeltaSeries,
  isDukascopyCircuitOpen,
  loadMarketDataset,
  matchStaticTradFiScenarioId,
  resetDukascopyCircuitBreaker,
} from '../../data/binanceService';
import { PRECOOKED_TRADFI_CAMPAIGN_IDS } from '../../data/precookedCampaigns';
import { SCENARIO_PRESETS } from '../../data/scenarios';
import lzma from 'lzma-purejs';

function createMockSession(startTime: number): ReplaySession {
  return {
    id: 'test_session',
    name: 'Test Session',
    symbol: 'BTCUSDT',
    startTime,
    endTime: startTime + 86400,
    currentClock: startTime,
    status: 'ACTIVE',
    initialCapital: 10000,
    walletBalance: 10000,
    marginMode: 'ISOLATED',
    position: null,
    openOrders: [],
    trades: [],
    equityHistory: [{ time: startTime, equity: 10000, balance: 10000, drawdownPct: 0 }],
    peakEquity: 10000,
    maxDrawdownPct: 0,
    drawings: [],
    pinnedTimeframes: ['15m', '1h', '4h', '1d'],
    layoutMode: 'SINGLE',
    leftTimeframe: '15m',
    rightTimeframe: '4h',
    indicators: {
      showVolume: true,
      showAxisLabels: true,
      maList: [
        { id: 'ema7', type: 'EMA', period: 7, color: '#f0b90b', enabled: true },
        { id: 'ema25', type: 'EMA', period: 25, color: '#ec4899', enabled: true },
        { id: 'ema99', type: 'EMA', period: 99, color: '#8b5cf6', enabled: true },
      ],
    },
    autoPause: {
      onOrderFill: true,
      onTpSl: true,
      onPriceAlert: true,
      onMacroEvent: true,
    },
    calendarEnabled: true,
    notifiedMacroIds: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

describe('Zero-lookahead multi-timeframe aggregator', () => {
  it('aligns weekly buckets to Monday 00:00 UTC', () => {
    const wed = Date.UTC(2024, 0, 10, 15, 30, 0) / 1000;
    const mon = Date.UTC(2024, 0, 8, 0, 0, 0) / 1000;
    expect(getBucketTime(wed, '1w')).toBe(mon);
  });

  it('strictly prevents future 1m bars from leaking into unclosed 1d and 4h candles', () => {
    const dayStart = Date.UTC(2024, 0, 10, 0, 0, 0) / 1000;
    const minuteBars: Candle[] = [
      { time: dayStart, open: 45000, high: 45100, low: 44950, close: 45050, volume: 10 },
      { time: dayStart + 60, open: 45050, high: 45200, low: 45000, close: 45180, volume: 15 },
      { time: dayStart + 120, open: 45180, high: 49999, low: 41000, close: 48000, volume: 900 },
    ];

    const clockAt2Min = dayStart + 120;
    const dailySeries = buildTimeframeSeries('1d', [], minuteBars, clockAt2Min);
    expect(dailySeries).toHaveLength(1);
    expect(dailySeries[0].high).toBe(45200);
    expect(dailySeries[0].low).toBe(44950);
    expect(dailySeries[0].close).toBe(45180);
    expect(dailySeries[0].volume).toBe(25);
  });
});

describe('Perpetual futures matching engine', () => {
  it('opens a market LONG position with taker fee and triggers SL before TP on a bullish wick-down bar', () => {
    const t0 = Date.UTC(2024, 0, 10, 10, 0, 0) / 1000;
    let session = createMockSession(t0);

    const opened = placeMarketOrder(session, {
      side: 'LONG',
      markPrice: 40000,
      size: 0.5,
      leverage: 10,
      stopLoss: 39500,
      takeProfit: 41000,
    });
    expect(opened.error).toBeUndefined();
    session = opened.session;
    expect(session.position).not.toBeNull();
    expect(session.position?.margin).toBeCloseTo(2000);
    expect(session.walletBalance).toBeCloseTo(9990);

    const nextBar: Candle = {
      time: t0,
      open: 40000,
      low: 39400,
      high: 41200,
      close: 41100,
      volume: 100,
    };
    const triggers = processMinuteBar(session, nextBar, []);
    expect(session.position).toBeNull();
    expect(triggers.some((tr) => tr.type === 'SL_HIT')).toBe(true);
    expect(triggers.some((tr) => tr.type === 'TP_HIT')).toBe(false);
  });

  it('fills a limit buy order and triggers auto-pause notification', () => {
    const t0 = Date.UTC(2024, 0, 10, 10, 0, 0) / 1000;
    let session = createMockSession(t0);

    const placed = placeLimitOrder(session, {
      side: 'LONG',
      price: 39000,
      markPrice: 40000,
      size: 0.2,
      leverage: 5,
      takeProfit: 41000,
      stopLoss: 38000,
    });
    expect(placed.error).toBeUndefined();
    session = placed.session;
    expect(session.openOrders).toHaveLength(1);

    const dipBar: Candle = {
      time: t0,
      open: 40000,
      high: 40100,
      low: 38900,
      close: 39500,
      volume: 50,
    };
    const triggers = processMinuteBar(session, dipBar, []);
    expect(session.openOrders).toHaveLength(0);
    expect(session.position?.entryPrice).toBe(39000);
    expect(triggers.some((tr) => tr.type === 'ORDER_FILLED' && tr.shouldPause)).toBe(true);
  });

  it('differentiates Isolated vs Cross margin liquidation distance and blocks switching while holding position', () => {
    const t0 = Date.UTC(2024, 0, 10, 10, 0, 0) / 1000;
    // Isolated 10x LONG 0.4 BTC @ 50,000 (2,000 margin out of 10,000 wallet) -> liq ~ 45,200
    const isoBase = createMockSession(t0);
    const isoOpened = placeMarketOrder(isoBase, {
      side: 'LONG',
      markPrice: 50000,
      size: 0.4,
      leverage: 10,
    }).session;
    expect(isoOpened.position?.liquidationPrice).toBeCloseTo(45200, 0);

    // Block mode switch while position exists
    const switchBlocked = setSessionMarginMode(isoOpened, 'CROSS');
    expect(switchBlocked.error).toBeDefined();

    // Cross 10x LONG 0.4 BTC @ 50,000 (all ~9,990 USDT backs the 20,000 notional) -> liq ~ 25,125
    const crossBase = setSessionMarginMode(createMockSession(t0), 'CROSS').session;
    const crossOpened = placeMarketOrder(crossBase, {
      side: 'LONG',
      markPrice: 50000,
      size: 0.4,
      leverage: 10,
    }).session;
    expect(crossOpened.position?.marginMode).toBe('CROSS');
    expect(crossOpened.position!.liquidationPrice).toBeLessThan(26000);
    expect(crossOpened.position!.liquidationPrice).toBeGreaterThan(24500);
  });

  it('supports staggered Reduce-Only limit close orders, prevents over-closing, and auto-cancels on full close', () => {
    const t0 = Date.UTC(2024, 0, 10, 10, 0, 0) / 1000;
    let session = placeMarketOrder(createMockSession(t0), {
      side: 'LONG',
      markPrice: 40000,
      size: 1.0,
      leverage: 10,
    }).session;

    // Place 1st limit close for 0.6 BTC @ 41,000
    const c1 = placeLimitOrder(session, {
      side: 'SHORT',
      price: 41000,
      markPrice: 40000,
      size: 0.6,
      leverage: 10,
      reduceOnly: true,
    });
    expect(c1.error).toBeUndefined();
    session = c1.session;

    // Attempt to over-close with another 0.5 BTC (total 1.1 > 1.0) -> must reject
    const overClose = placeLimitOrder(session, {
      side: 'SHORT',
      price: 42000,
      markPrice: 40000,
      size: 0.5,
      leverage: 10,
      reduceOnly: true,
    });
    expect(overClose.error).toBeDefined();

    // Place valid remaining 0.4 BTC @ 42,000
    const c2 = placeLimitOrder(session, {
      side: 'SHORT',
      price: 42000,
      markPrice: 40000,
      size: 0.4,
      leverage: 10,
      reduceOnly: true,
    });
    expect(c2.error).toBeUndefined();
    session = c2.session;
    expect(session.openOrders).toHaveLength(2);

    // Hit 41,200 -> 1st limit close (0.6 BTC @ 41,000) fills at Maker 0.02%, leaving 0.4 BTC position
    processMinuteBar(
      session,
      { time: t0, open: 40000, low: 39950, high: 41200, close: 41100, volume: 80 },
      []
    );
    expect(session.position?.size).toBeCloseTo(0.4);
    expect(session.openOrders).toHaveLength(1);

    // User manually market-closes remaining 0.4 BTC -> remaining reduce-only limit order auto-cancels!
    const closedAll = placeMarketOrder(session, {
      side: 'SHORT',
      markPrice: 41100,
      size: 0.4,
      leverage: 10,
      reduceOnly: true,
    }).session;
    expect(closedAll.position).toBeNull();
    expect(closedAll.openOrders).toHaveLength(0);
  });

  it('synchronizes historical Fed Rate and macro index snapshots strictly up to simulation clock without lookahead', () => {
    // 2020-03-14 12:00 UTC -> before March 15 emergency zero-rate cut (rate should still be 1.25%)
    const beforeCut = Date.UTC(2020, 2, 14, 12, 0, 0) / 1000;
    expect(getFedStatusAtClock(beforeCut).current.upperRate).toBe(1.25);

    // 2020-03-16 00:00 UTC -> after March 15 21:00 UTC emergency cut (rate must drop to 0.25%)
    const afterCut = Date.UTC(2020, 2, 16, 0, 0, 0) / 1000;
    expect(getFedStatusAtClock(afterCut).current.upperRate).toBe(0.25);

    const snaps = getAllMacroSnapshots(afterCut);
    expect(snaps).toHaveLength(4);
    const dxyBars = getMacroCandlesAtClock('DXY', afterCut, 30);
    expect(dxyBars[dxyBars.length - 1].time).toBeLessThanOrEqual(afterCut);
  });

  it('floors percentage-based BTC quantities to 4 decimals (never exceeding available size)', () => {
    expect(floorBtcQty(0.2831 * 0.25)).toBe(0.0707);
    expect(formatBtcQty(0.070775)).toBe('0.0707');
    expect(floorBtcQty(0.00009)).toBe(0);
  });

  it('exogenous news wire never leaks headlines after the simulation clock and excludes raw macro readouts', () => {
    const clock = Date.UTC(2022, 10, 9, 12, 0, 0) / 1000; // before Binance abandons FTX deal (21:00 UTC)
    const feed = buildLiveNewsFeed(clock, 40);
    expect(feed.length).toBeGreaterThan(0);
    expect(feed.every((n) => n.time <= clock)).toBe(true);
    expect(feed.some((n) => n.id === 'ev_2022_1108_2')).toBe(true);
    expect(feed.some((n) => n.id === 'ev_2022_1109')).toBe(false);
    // Ensure we never spam raw DXY/NASDAQ/BTC price readouts in the news wire
    expect(feed.every((n) => !n.text.includes('美元指数 DXY 报') && !n.text.includes('BTC 现报'))).toBe(true);
  });

  it('routes market-scoped news cleanly while sharing global macro headlines across assets', () => {
    // 1. Sep 26, 2024: CN50 gets both global 924 stimulus and China-only Politburo statement; US100 only gets global
    const sep26Clock = Date.UTC(2024, 8, 26, 12, 0, 0) / 1000;
    const cnFeed = buildLiveNewsFeed(sep26Clock, 40, 'zh', 'CN50');
    const usFeed = buildLiveNewsFeed(sep26Clock, 40, 'en', 'US100');

    expect(cnFeed.some((n) => n.id === 'ev_2024_0924_cn')).toBe(true);
    expect(cnFeed.some((n) => n.id === 'ev_2024_0926_cn')).toBe(true);
    expect(usFeed.some((n) => n.id === 'ev_2024_0924_cn')).toBe(true);
    expect(usFeed.some((n) => n.id === 'ev_2024_0926_cn')).toBe(false);

    // 2. Nov 9, 2022: Crypto-only FTX news shows on BTCUSDT but does NOT leak into US100 or CN50
    const nov9Clock = Date.UTC(2022, 10, 9, 12, 0, 0) / 1000;
    const btcNov = buildLiveNewsFeed(nov9Clock, 40, 'en', 'BTCUSDT');
    const usNov = buildLiveNewsFeed(nov9Clock, 40, 'en', 'US100');
    const cnNov = buildLiveNewsFeed(nov9Clock, 40, 'zh', 'CN50');

    expect(btcNov.some((n) => n.id === 'ev_2022_1108_2')).toBe(true);
    expect(usNov.some((n) => n.id === 'ev_2022_1108_2')).toBe(false);
    expect(cnNov.some((n) => n.id === 'ev_2022_1108_2')).toBe(false);
    expect(cnNov.some((n) => n.id === 'ev_2022_1104_cn')).toBe(true);
  });

  it('validates, deduplicates, and ranks custom-username submissions on the Vercel leaderboard API', async () => {
    const req1 = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1' },
      body: JSON.stringify({
        id: 'ses_lb_1',
        username: 'CalmTrader',
        mode: 'RANDOM',
        sessionLabel: '2024年随机 · 7天',
        durationDays: 7,
        returnPct: 24.5,
        netPnl: 2450,
        maxDrawdownPct: 2.0,
        winRatePct: 70,
        payoffRatio: 2.4,
        closedTradeCount: 10,
        totalExecutions: 20,
      }),
    });
    const res1 = await leaderboardPOST(req1);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { ok: boolean; rank: number };
    expect(body1.ok).toBe(true);

    const req2 = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.2' },
      body: JSON.stringify({
        id: 'ses_lb_2',
        username: 'HighRiskYolo',
        mode: 'RANDOM',
        sessionLabel: '2024年随机 · 7天',
        durationDays: 7,
        returnPct: 40.0,
        netPnl: 4000,
        maxDrawdownPct: 35.0,
        winRatePct: 50,
        payoffRatio: 1.8,
        closedTradeCount: 2,
        totalExecutions: 4,
      }),
    });
    expect((await leaderboardPOST(req2)).status).toBe(200);

    // By return: HighRiskYolo (#1, 40%) beats CalmTrader (#2, 24.5%)
    const byReturn = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?sort=return'))
    ).json()) as { entries: { username: string }[] };
    expect(byReturn.entries[0].username).toBe('HighRiskYolo');

    // By Calmar (return / drawdown): CalmTrader (12.25) beats HighRiskYolo (1.14)!
    const byCalmar = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?sort=calmar'))
    ).json()) as { entries: { username: string }[] };
    expect(byCalmar.entries[0].username).toBe('CalmTrader');
  });

  it('modifies open limit order prices safely via chart drag (blocks crossing mark price & recalculates reserved margin)', () => {
    const t0 = 1700000400;
    let session = createMockSession(t0);

    // Place opening buy limit @ 38,000 when mark is 40,000 (size 1 BTC, 10x -> reserved margin 3,800)
    const placed = placeLimitOrder(session, {
      side: 'LONG',
      price: 38000,
      markPrice: 40000,
      size: 1,
      leverage: 10,
      takeProfit: 44000,
      stopLoss: 35000,
    });
    expect(placed.error).toBeUndefined();
    session = placed.session;
    const orderId = session.openOrders[0].id;
    expect(session.openOrders[0].reservedMargin).toBeCloseTo(3800);

    // Dragging buy limit UP to 39,200 (< mark 40,000) succeeds & updates reserved margin to 3,920
    const moved = updateLimitOrderPrice(session, orderId, 39200, 40000);
    expect(moved.error).toBeUndefined();
    expect(moved.session.openOrders[0].price).toBe(39200);
    expect(moved.session.openOrders[0].reservedMargin).toBeCloseTo(3920);
    session = moved.session;

    // Dragging buy limit ABOVE mark price (40,500 >= 40,000) must be blocked
    const crossedMark = updateLimitOrderPrice(session, orderId, 40500, 40000);
    expect(crossedMark.error).toBeDefined();
    expect(crossedMark.session.openOrders[0].price).toBe(39200);

    // Dragging buy limit BELOW its own preset SL (34,000 <= 35,000) must be blocked
    const belowSl = updateLimitOrderPrice(session, orderId, 34000, 40000);
    expect(belowSl.error).toBeDefined();

    // Open a LONG position & test dragging a reduce-only limit close order
    const opened = placeMarketOrder(createMockSession(t0), {
      side: 'LONG',
      markPrice: 40000,
      size: 1,
      leverage: 10,
    });
    let s2 = opened.session;
    const limClose = placeLimitOrder(s2, {
      side: 'SHORT',
      price: 42000,
      markPrice: 40000,
      size: 0.5,
      leverage: 10,
      reduceOnly: true,
    });
    expect(limClose.error).toBeUndefined();
    s2 = limClose.session;
    const closeId = s2.openOrders[0].id;

    // Dragging sell-close limit to 43,500 (> mark 40,000) succeeds with 0 reservedMargin
    const movedClose = updateLimitOrderPrice(s2, closeId, 43500, 40000);
    expect(movedClose.error).toBeUndefined();
    expect(movedClose.session.openOrders[0].price).toBe(43500);
    expect(movedClose.session.openOrders[0].reservedMargin).toBe(0);

    // Dragging sell-close limit to 39,500 (<= mark 40,000) is blocked
    const invalidClose = updateLimitOrderPrice(movedClose.session, closeId, 39500, 40000);
    expect(invalidClose.error).toBeDefined();
  });

  it('fills Stop-Loss at Monday gap open price (not SL) when market gaps past SL', () => {
    const t0 = 1710450000;
    const baseSession = createMockSession(t0);
    baseSession.symbol = 'XAUUSD';

    // Open LONG 1 oz Gold @ 2,650.00 with SL @ 2,620.00
    const opened = placeMarketOrder(baseSession, {
      side: 'LONG',
      markPrice: 2650,
      size: 1,
      leverage: 10,
      stopLoss: 2620,
    });
    expect(opened.error).toBeUndefined();
    const session = opened.session;

    // Monday opens with a severe weekend gap down at 2,595.00 (below SL 2,620.00)
    const triggers = processMinuteBar(
      session,
      { time: t0 + 49 * 3600, open: 2595, high: 2602, low: 2590, close: 2600, volume: 120 },
      []
    );

    expect(session.position).toBeNull();
    const slTrade = session.trades.find((t) => t.action === 'SL');
    expect(slTrade).toBeDefined();
    expect(slTrade?.price).toBe(2595); // True gap fill at Monday open, NOT 2620!
    expect(triggers.some((tr) => tr.type === 'SL_HIT' && tr.shouldPause)).toBe(true);
  });

  it('detects weekend close (>=12h gap) and triggers Friday-open alarm while ignoring 1h weekday rollover', () => {
    const thuStart = Date.UTC(2024, 4, 16, 20, 55, 0) / 1000;
    const thuPostRollover = Date.UTC(2024, 4, 16, 22, 0, 0) / 1000;
    const friOpen = Date.UTC(2024, 4, 17, 0, 0, 0) / 1000;
    const friClose = Date.UTC(2024, 4, 17, 20, 59, 0) / 1000;
    const sunReopen = Date.UTC(2024, 4, 19, 22, 0, 0) / 1000;

    // Build realistic contiguous 1m stream with Thu 21:00–22:00 1h rollover & 49h weekend close
    const bars: Candle[] = [];
    for (let t = thuStart; t < thuStart + 5 * 60; t += 60) {
      bars.push({ time: t, open: 2395, high: 2396, low: 2394, close: 2395, volume: 10 });
    }
    for (let t = thuPostRollover; t <= friClose; t += 60) {
      bars.push({ time: t, open: 2410, high: 2412, low: 2409, close: 2411, volume: 15 });
    }
    bars.push({ time: sunReopen, open: 2425, high: 2428, low: 2424, close: 2426, volume: 45 });

    const thuPostIdx = bars.findIndex((b) => b.time === thuPostRollover);
    const friOpenIdx = bars.findIndex((b) => b.time === friOpen);
    const friCloseIdx = bars.findIndex((b) => b.time === friClose);

    // Thursday 22:00 UTC (after 1h rollover, >18h before Fri close): must NOT trigger Friday alarm
    const atThu = findUpcomingWeekendClose(bars, thuPostIdx);
    expect(atThu).not.toBeNull();
    expect(atThu!.gapHours).toBe(49);
    expect(isFridayPreWeekendWindow(bars[thuPostIdx].time, atThu!)).toBe(false);

    // Friday 00:00 UTC open (~21h before close): MUST trigger Friday alarm immediately!
    const atFriOpen = findUpcomingWeekendClose(bars, friOpenIdx);
    expect(atFriOpen).not.toBeNull();
    expect(isFridayPreWeekendWindow(bars[friOpenIdx].time, atFriOpen!)).toBe(true);
    expect(atFriOpen!.gapHours).toBe(49);

    // Friday 20:59 UTC final bar: triggers blocking weekend close modal
    const atFriClose = findUpcomingWeekendClose(bars, friCloseIdx);
    expect(atFriClose).not.toBeNull();
    expect(atFriClose!.secondsUntilClose).toBe(0);
    expect(atFriClose!.nextOpenBar.open).toBe(2425);
  });

  it('decompresses and parses Dukascopy .bi5 binary candles with auto-divisor and filters zero-vol flat ticks', () => {
    expect(resolveDukascopyDivisor('XAUUSD', 2345670)).toBe(1000);
    expect(resolveDukascopyDivisor('XAUUSD', 234567)).toBe(100);
    expect(resolveDukascopyDivisor('US100', 19500500)).toBe(1000);
    expect(resolveDukascopyDivisor('US100', 195005)).toBe(10);
    expect(resolveDukascopyDivisor('US500', 5842500)).toBe(1000);
    expect(resolveDukascopyDivisor('US500', 58425)).toBe(10);
    expect(resolveDukascopyDivisor('CN50', 13500500)).toBe(1000);
    expect(resolveDukascopyDivisor('CN50', 1350050)).toBe(100);
    expect(resolveDukascopyDivisor('CN50', 135005)).toBe(10);

    // Construct 2 raw 24-byte Dukascopy records: 1 valid Gold candle + 1 flat zero-vol weekend placeholder
    const buf = new ArrayBuffer(48);
    const dv = new DataView(buf);
    // Record 0: offset 60s, open 2410.50, close 2412.25, low 2409.80, high 2413.10, vol 12.5
    dv.setUint32(0, 60, false);
    dv.setUint32(4, 2410500, false);
    dv.setUint32(8, 2412250, false);
    dv.setUint32(12, 2409800, false);
    dv.setUint32(16, 2413100, false);
    dv.setFloat32(20, 12.5, false);

    // Record 1: flat zero-vol placeholder (must be skipped)
    dv.setUint32(24, 120, false);
    dv.setUint32(28, 2412250, false);
    dv.setUint32(32, 2412250, false);
    dv.setUint32(36, 2412250, false);
    dv.setUint32(40, 2412250, false);
    dv.setFloat32(44, 0, false);

    const compressed = (lzma as unknown as {
      compressFile: (input: Uint8Array) => number[] | Uint8Array;
    }).compressFile(new Uint8Array(buf));
    const compressedBytes =
      compressed instanceof Uint8Array ? compressed : Uint8Array.from(compressed);

    const baseDaySec = Date.UTC(2024, 4, 14) / 1000;
    const parsed = parseDukascopyBi5(compressedBytes, baseDaySec, 'XAUUSD');

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual([baseDaySec + 60, 2410.5, 2413.1, 2409.8, 2412.25, 12.5]);
  });

  it('filters global leaderboard entries by asset symbol (BTCUSDT / XAUUSD / US100 / US500 / CN50)', async () => {
    const goldReq = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.3' },
      body: JSON.stringify({
        id: 'ses_lb_gold_1',
        username: 'GoldBug',
        symbol: 'XAUUSD',
        mode: 'RANDOM',
        sessionLabel: 'GOLD · 2024随机 · 7天',
        durationDays: 7,
        returnPct: 18.2,
        netPnl: 1820,
        maxDrawdownPct: 3.1,
        winRatePct: 62,
        payoffRatio: 2.1,
        closedTradeCount: 8,
        totalExecutions: 16,
      }),
    });
    expect((await leaderboardPOST(goldReq)).status).toBe(200);

    const spxReq = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.4' },
      body: JSON.stringify({
        id: 'ses_lb_us500_1',
        username: 'SPXTrader',
        symbol: 'US500',
        mode: 'SCENARIO',
        scenarioId: 'us500_2020_circuit_breakers',
        sessionLabel: '2020 · S&P 500 Four Circuit Breakers',
        durationDays: 14,
        returnPct: 12.6,
        netPnl: 1260,
        maxDrawdownPct: 2.4,
        winRatePct: 60,
        payoffRatio: 1.9,
        closedTradeCount: 5,
        totalExecutions: 10,
      }),
    });
    expect((await leaderboardPOST(spxReq)).status).toBe(200);

    const goldOnly = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?symbol=XAUUSD'))
    ).json()) as { entries: { username: string; symbol: string }[] };
    expect(goldOnly.entries.length).toBeGreaterThanOrEqual(1);
    expect(goldOnly.entries.every((e) => e.symbol === 'XAUUSD')).toBe(true);
    expect(goldOnly.entries.some((e) => e.username === 'GoldBug')).toBe(true);

    const spxOnly = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?symbol=US500'))
    ).json()) as { entries: { username: string; symbol: string }[] };
    expect(spxOnly.entries.length).toBeGreaterThanOrEqual(1);
    expect(spxOnly.entries.every((e) => e.symbol === 'US500')).toBe(true);
    expect(spxOnly.entries.some((e) => e.username === 'SPXTrader')).toBe(true);

    const cnReq = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.5' },
      body: JSON.stringify({
        id: 'ses_lb_cn50_1',
        username: 'A50Bull',
        symbol: 'CN50',
        mode: 'SCENARIO',
        scenarioId: 'cn50_2024_924_stimulus',
        sessionLabel: '2024 · 924 Policy Short Squeeze & Whiplash',
        durationDays: 21,
        returnPct: 24.5,
        netPnl: 2450,
        maxDrawdownPct: 4.1,
        winRatePct: 66.7,
        payoffRatio: 2.3,
        closedTradeCount: 6,
        totalExecutions: 12,
      }),
    });
    expect((await leaderboardPOST(cnReq)).status).toBe(200);

    const cnOnly = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?symbol=CN50'))
    ).json()) as { entries: { username: string; symbol: string }[] };
    expect(cnOnly.entries.length).toBeGreaterThanOrEqual(1);
    expect(cnOnly.entries.every((e) => e.symbol === 'CN50')).toBe(true);
    expect(cnOnly.entries.some((e) => e.username === 'A50Bull')).toBe(true);
  });

  it('blocks cross-origin abuse on /api/market-data and /api/leaderboard and rejects spam scores', async () => {
    // 1. Cross-origin request to market-data proxy must return 403 and never wildcard CORS
    const badProxy = await marketDataGET(
      new Request('https://tradertrainer.app/api/market-data?symbol=XAUUSD&granularity=day&year=2024', {
        headers: { Origin: 'https://other-site.example.com' },
      })
    );
    expect(badProxy.status).toBe(403);
    expect(badProxy.headers.get('Access-Control-Allow-Origin')).toBeNull();

    // 2. Cross-origin POST to leaderboard must return 403
    const badPost = await leaderboardPOST(
      new Request('https://tradertrainer.app/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://other-site.example.com',
        },
        body: JSON.stringify({ id: 'ses_bad_1', username: 'Spammer', totalExecutions: 2, returnPct: 10, maxDrawdownPct: 1 }),
      })
    );
    expect(badPost.status).toBe(403);

    // 3. Headerless production POST (casual curl bot) must return 403
    const curlPost = await leaderboardPOST(
      new Request('https://tradertrainer.app/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'ses_bad_2', username: 'BotUser', totalExecutions: 2, returnPct: 10, maxDrawdownPct: 1 }),
      })
    );
    expect(curlPost.status).toBe(403);

    // 4. Same-origin absurd overflow score (>1,000,000% return) must return 400
    const spamScore = await leaderboardPOST(
      new Request('https://tradertrainer.app/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://tradertrainer.app',
          'x-forwarded-for': '10.0.0.4',
        },
        body: JSON.stringify({
          id: 'ses_bad_3',
          username: 'FakePro',
          symbol: 'BTCUSDT',
          mode: 'RANDOM',
          sessionLabel: 'Fake',
          durationDays: 7,
          returnPct: 2000000,
          netPnl: 200000000,
          maxDrawdownPct: 0.1,
          winRatePct: 100,
          payoffRatio: 50,
          closedTradeCount: 2,
          totalExecutions: 4,
        }),
      })
    );
    expect(spamScore.status).toBe(400);

    // 5. Same IP submitting >2 times within 1 minute must be rate-limited (429)
    const makeSameIpReq = (idx: number) =>
      leaderboardPOST(
        new Request('https://tradertrainer.app/api/leaderboard', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://tradertrainer.app',
            'x-forwarded-for': '10.0.0.99',
          },
          body: JSON.stringify({
            id: `ses_rl_${idx}`,
            username: 'SpeedTrader',
            symbol: 'BTCUSDT',
            mode: 'RANDOM',
            sessionLabel: '7D',
            durationDays: 7,
            returnPct: 5000,
            netPnl: 500000,
            maxDrawdownPct: 12,
            winRatePct: 60,
            payoffRatio: 2.5,
            closedTradeCount: 10,
            totalExecutions: 20,
          }),
        })
      );
    expect((await makeSameIpReq(1)).status).toBe(200);
    expect((await makeSameIpReq(2)).status).toBe(200);
    expect((await makeSameIpReq(3)).status).toBe(429);
  });

  it('computes MACD(12,26,9) and Wilder RSI(14) accurately with strict [0,100] bounds', () => {
    // Build 60 monotonically rising candles -> DIF > 0, DEA > 0, RSI = 100
    const rising: Candle[] = Array.from({ length: 60 }, (_, i) => ({
      time: 1700000000 + i * 3600,
      open: 100 + i * 2,
      high: 101 + i * 2,
      low: 99 + i * 2,
      close: 100 + (i + 1) * 2,
      volume: 10,
    }));
    const macdUp = calculateMACD(rising, 12, 26, 9);
    const rsiUp = calculateRSI(rising, 14);
    expect(macdUp.dif).toHaveLength(60 - 26 + 1);
    expect(macdUp.dea).toHaveLength(macdUp.dif.length - 9 + 1);
    expect(macdUp.hist).toHaveLength(macdUp.dea.length);
    expect(macdUp.dif[macdUp.dif.length - 1].value).toBeGreaterThan(0);
    expect(macdUp.dea[macdUp.dea.length - 1].value).toBeGreaterThan(0);
    expect(rsiUp).toHaveLength(60 - 14);
    expect(rsiUp[rsiUp.length - 1].value).toBe(100);

    // Build 60 oscillating/falling candles -> RSI strictly within [0, 100], DIF < 0
    const falling: Candle[] = Array.from({ length: 60 }, (_, i) => ({
      time: 1700000000 + i * 3600,
      open: 300 - i * 2,
      high: 301 - i * 2,
      low: 299 - i * 2,
      close: 300 - i * 2 + (i % 5 === 0 ? 1 : -2),
      volume: 10,
    }));
    const macdDown = calculateMACD(falling, 12, 26, 9);
    const rsiDown = calculateRSI(falling, 14);
    expect(macdDown.dif[macdDown.dif.length - 1].value).toBeLessThan(0);
    expect(rsiDown.every((p) => p.value >= 0 && p.value <= 100)).toBe(true);
    expect(rsiDown[rsiDown.length - 1].value).toBeLessThan(35);
  });

  it('pairs entry, staggered adds, partial closes, and TP/SL closes into TradeTrajectories', () => {
    const t0 = 1700000000;
    const traj = buildTradeTrajectories([
      {
        id: 't1',
        time: t0,
        action: 'OPEN',
        side: 'LONG',
        price: 100,
        size: 1,
        fee: 0.05,
        grossPnl: 0,
        realizedPnl: 0,
        balanceAfter: 9999.95,
      },
      {
        id: 't2',
        time: t0 + 600,
        action: 'ADD',
        side: 'LONG',
        price: 120,
        size: 1,
        fee: 0.06,
        grossPnl: 0,
        realizedPnl: 0,
        balanceAfter: 9999.89,
      },
      {
        id: 't3',
        time: t0 + 1200,
        action: 'PARTIAL_CLOSE',
        side: 'SHORT',
        price: 130,
        size: 0.5,
        fee: 0.03,
        grossPnl: 10,
        realizedPnl: 9.97,
        balanceAfter: 10009.86,
      },
      {
        id: 't4',
        time: t0 + 1800,
        action: 'TP',
        side: 'SHORT',
        price: 140,
        size: 1.5,
        fee: 0.1,
        grossPnl: 45,
        realizedPnl: 44.9,
        balanceAfter: 10054.76,
      },
    ]);

    expect(traj).toHaveLength(2);
    // Weighted avg entry = (100 + 120) / 2 = 110
    expect(traj[0].entryPrice).toBe(110);
    expect(traj[0].exitPrice).toBe(130);
    expect(traj[0].action).toBe('PARTIAL_CLOSE');
    expect(traj[0].netPnl).toBeCloseTo(9.97, 2);

    expect(traj[1].entryPrice).toBe(110);
    expect(traj[1].exitPrice).toBe(140);
    expect(traj[1].action).toBe('TP');
    expect(traj[1].netPnl).toBeCloseTo(44.9, 2);
  });

  it('adjusts open position leverage dynamically with margin lock/release and liquidation guard', () => {
    const t0 = 1710000000;
    const base = createMockSession(t0);
    // Open LONG 1 BTC @ 40,000 with 10x -> margin = 4,000, fee = 20, avail = 5,980
    const opened = placeMarketOrder(base, {
      side: 'LONG',
      markPrice: 40000,
      size: 1,
      leverage: 10,
    });
    expect(opened.error).toBeUndefined();
    const s1 = opened.session;
    const availBefore = computeAvailableBalance(s1);
    expect(s1.position?.margin).toBeCloseTo(4000, 2);
    const liq10x = s1.position!.liquidationPrice;

    // Lower leverage 10x -> 5x: needs +4,000 margin (total 8,000), fits in 5,980 available
    const lowered = adjustPositionLeverage(s1, 'LONG', 5, 40000);
    expect(lowered.error).toBeUndefined();
    expect(lowered.session.position?.leverage).toBe(5);
    expect(lowered.session.position?.margin).toBeCloseTo(8000, 2);
    expect(computeAvailableBalance(lowered.session)).toBeCloseTo(availBefore - 4000, 2);
    expect(lowered.session.position!.liquidationPrice).toBeLessThan(liq10x);

    // Lowering to 2x needs 20,000 margin -> exceeds wallet -> rejected
    const tooLow = adjustPositionLeverage(lowered.session, 'LONG', 2, 40000);
    expect(tooLow.error).toBeDefined();

    // Raise leverage 5x -> 20x at 40,000 -> margin shrinks to 2,000, releasing +6,000 to available
    const raised = adjustPositionLeverage(lowered.session, 'LONG', 20, 40000);
    expect(raised.error).toBeUndefined();
    expect(raised.session.position?.leverage).toBe(20);
    expect(raised.session.position?.margin).toBeCloseTo(2000, 2);
    expect(computeAvailableBalance(raised.session)).toBeCloseTo(availBefore + 2000, 2);

    // Raising to 50x while underwater at 38,500 (entry 40,000, 50x liq ~39,360) must be blocked
    const unsafe = adjustPositionLeverage(lowered.session, 'LONG', 50, 38500);
    expect(unsafe.error).toBeDefined();
  });

  it('executes partial TP/SL percentages cleanly without re-triggering on remaining position', () => {
    const t0 = 1710000000;
    const base = createMockSession(t0);
    // Open LONG 1.0 BTC @ 40,000 with TP 42,000 (50%) and SL 38,000 (40%)
    const opened = placeMarketOrder(base, {
      side: 'LONG',
      markPrice: 40000,
      size: 1,
      leverage: 10,
      takeProfit: 42000,
      takeProfitPct: 50,
      stopLoss: 38000,
      stopLossPct: 40,
    });
    expect(opened.error).toBeUndefined();
    const session = opened.session;
    expect(session.position?.takeProfitPct).toBe(50);
    expect(session.position?.stopLossPct).toBe(40);

    // Dragging TP price on chart (without passing pct) preserves 50%
    const dragged = updatePositionTpSl(session, 40200, 42500, 38000, 'LONG');
    expect(dragged.error).toBeUndefined();
    expect(dragged.session.position?.takeProfit).toBe(42500);
    expect(dragged.session.position?.takeProfitPct).toBe(50);

    const s = dragged.session;
    // Bar rallies to 42,800 -> hits partial TP (50% = 0.5 BTC), leaving 0.5 BTC open with SL intact
    const triggers = processMinuteBar(
      s,
      { time: t0 + 60, open: 40200, high: 42800, low: 40100, close: 42600, volume: 100 },
      []
    );
    expect(triggers.some((t) => t.type === 'TP_HIT')).toBe(true);
    expect(s.position).not.toBeNull();
    expect(s.position?.size).toBeCloseTo(0.5, 5);
    expect(s.position?.takeProfit).toBeUndefined(); // cleared so it won't re-trigger
    expect(s.position?.stopLoss).toBe(38000); // SL preserved on remaining 0.5 BTC
    expect(s.position?.stopLossPct).toBe(40);

    // Subsequent bar above 42,500 must NOT re-trigger TP
    const triggers2 = processMinuteBar(
      s,
      { time: t0 + 120, open: 42600, high: 43000, low: 42500, close: 42900, volume: 80 },
      []
    );
    expect(triggers2.some((t) => t.type === 'TP_HIT')).toBe(false);
    expect(s.position?.size).toBeCloseTo(0.5, 5);

    // Bar drops to 37,500 -> hits partial SL (40% of remaining 0.5 = 0.2 BTC), leaving 0.3 BTC open
    const triggers3 = processMinuteBar(
      s,
      { time: t0 + 180, open: 42900, high: 42900, low: 37500, close: 37800, volume: 120 },
      []
    );
    expect(triggers3.some((t) => t.type === 'SL_HIT')).toBe(true);
    expect(s.position?.size).toBeCloseTo(0.3, 5);
    expect(s.position?.stopLoss).toBeUndefined();
  });

  it('allows editing resting open limit orders (price, size, leverage, preset TP/SL) with margin checks', () => {
    const t0 = 1710000000;
    const base = createMockSession(t0);
    // Place buy limit 0.5 BTC @ 39,000, 10x -> reservedMargin = 1,950
    const placed = placeLimitOrder(base, {
      side: 'LONG',
      price: 39000,
      markPrice: 40000,
      size: 0.5,
      leverage: 10,
      takeProfit: 42000,
      stopLoss: 37000,
    });
    expect(placed.error).toBeUndefined();
    const ordId = placed.session.openOrders[0].id;

    // Modify price to 39,500, size to 1.0, leverage to 20x, TP 43,000 (50%), SL cleared
    const edited = updateLimitOrder(
      placed.session,
      ordId,
      {
        price: 39500,
        size: 1,
        leverage: 20,
        takeProfit: 43000,
        takeProfitPct: 50,
        stopLoss: null,
      },
      40000
    );
    expect(edited.error).toBeUndefined();
    const updated = edited.session.openOrders[0];
    expect(updated.price).toBe(39500);
    expect(updated.size).toBe(1);
    expect(updated.leverage).toBe(20);
    expect(updated.reservedMargin).toBeCloseTo((1 * 39500) / 20, 2);
    expect(updated.takeProfit).toBe(43000);
    expect(updated.takeProfitPct).toBe(50);
    expect(updated.stopLoss).toBeUndefined();

    // Reject edit that exceeds available margin (e.g. 10 BTC @ 39,500 at 10x -> 39,500 > 10,000)
    const tooBig = updateLimitOrder(
      edited.session,
      ordId,
      { size: 10, leverage: 10 },
      40000
    );
    expect(tooBig.error).toBeDefined();
  });

  it('scales spread & slippage with 1m volatility and macro shocks, sweeps tight SL, and keeps limit Maker immune', () => {
    const t0 = 1710000000;
    const calmBar: Candle = {
      time: t0 + 60,
      open: 2500,
      high: 2501,
      low: 2499.5,
      close: 2500.5,
      volume: 50,
    };
    const spikeBar: Candle = {
      time: t0 + 120,
      open: 2500,
      high: 2514,
      low: 2491,
      close: 2496,
      volume: 600,
    };
    const nfpEvents = [
      {
        id: 'nfp_1',
        time: t0 + 120,
        title: 'US Non-Farm Payrolls',
        category: 'NFP' as const,
        impact: 3 as const,
        previous: '200K',
        forecast: '190K',
        actual: '275K',
      },
    ];

    const calmQuote = computeVolatilityExecutionCost('XAUUSD', calmBar, []);
    const spikeQuote = computeVolatilityExecutionCost('XAUUSD', spikeBar, nfpEvents);
    expect(calmQuote.multiplier).toBe(1);
    expect(spikeQuote.isMacroShock).toBe(true);
    expect(spikeQuote.multiplier).toBeGreaterThan(calmQuote.multiplier * 4);
    expect(spikeQuote.totalAdversePct).toBeGreaterThan(calmQuote.totalAdversePct * 4);

    // Compare identical tight SL (2491.50, just above bar low 2491 -> wait: use 2490.20, BELOW bar low 2491!)
    // With slippage OFF: low=2491 never touches SL=2490.20 -> position survives!
    const offSession = createMockSession(t0);
    offSession.symbol = 'XAUUSD';
    offSession.volatilitySlippageEnabled = false;
    const offOpen = placeMarketOrder(offSession, {
      side: 'LONG',
      markPrice: 2500,
      size: 1,
      leverage: 10,
      stopLoss: 2490.2,
      currentBar: calmBar,
    });
    expect(offOpen.error).toBeUndefined();
    const offTriggers = processMinuteBar(offOpen.session, spikeBar, nfpEvents);
    expect(offTriggers.some((t) => t.type === 'SL_HIT')).toBe(false);
    expect(offOpen.session.position).not.toBeNull();

    // With slippage ON: widened Bid spread during NFP spike sweeps tight SL=2490.20 with adverse slippage!
    const onSession = createMockSession(t0);
    onSession.symbol = 'XAUUSD';
    onSession.volatilitySlippageEnabled = true;
    const onOpen = placeMarketOrder(onSession, {
      side: 'LONG',
      markPrice: 2500,
      size: 1,
      leverage: 10,
      stopLoss: 2490.2,
      currentBar: calmBar,
    });
    expect(onOpen.error).toBeUndefined();
    expect(onOpen.fillPrice!).toBeGreaterThan(2500); // paid Ask + spread
    expect(onOpen.slippageCost!).toBeGreaterThan(0);

    const onTriggers = processMinuteBar(onOpen.session, spikeBar, nfpEvents);
    expect(onTriggers.some((t) => t.type === 'SL_HIT')).toBe(true);
    expect(onOpen.session.position).toBeNull();
    const slTrade = onOpen.session.trades.find((t) => t.action === 'SL');
    expect(slTrade).toBeDefined();
    expect(slTrade!.price).toBeLessThan(2490.2); // slipped below stop trigger
    expect(slTrade!.slippageCost!).toBeGreaterThan(0);

    // Resting Maker Limit order that gets cleanly penetrated past half-spread fills at exact limit price with zero slippage
    const limSession = createMockSession(t0);
    limSession.symbol = 'XAUUSD';
    limSession.volatilitySlippageEnabled = true;
    const placedLim = placeLimitOrder(limSession, {
      side: 'LONG',
      price: 2495,
      markPrice: 2500,
      size: 1,
      leverage: 10,
    });
    expect(placedLim.error).toBeUndefined();
    processMinuteBar(placedLim.session, spikeBar, nfpEvents);
    expect(placedLim.session.trades[0].price).toBe(2495);
    expect(placedLim.session.trades[0].slippageCost).toBeUndefined();

    // Touch-without-fill: on spikeBar (low=2491, high=2514, NFP 12x halfSpread ~0.072% ≈ $1.80),
    // a Buy Limit at 2492.00 is touched by mid (2491 < 2492), but Ask = 2491 * (1 + halfSpread) ≈ 2492.79 > 2492.00
    // so with Volatility Spread ON it does NOT fill, whereas with OFF it fills!
    const touchOnSession = createMockSession(t0);
    touchOnSession.symbol = 'XAUUSD';
    touchOnSession.volatilitySlippageEnabled = true;
    const buyTouchOn = placeLimitOrder(touchOnSession, {
      side: 'LONG',
      price: 2492,
      markPrice: 2500,
      size: 1,
      leverage: 10,
    });
    const sellTouchOn = placeLimitOrder(buyTouchOn.session, {
      side: 'SHORT',
      price: 2513,
      markPrice: 2500,
      size: 1,
      leverage: 10,
    });
    expect(sellTouchOn.error).toBeUndefined();
    const touchOnTriggers = processMinuteBar(sellTouchOn.session, spikeBar, nfpEvents);
    expect(touchOnTriggers.some((t) => t.type === 'ORDER_FILLED')).toBe(false);
    expect(sellTouchOn.session.openOrders).toHaveLength(2);
    expect(sellTouchOn.session.trades).toHaveLength(0);

    // Same razor-thin touches with Volatility Spread OFF fill both limit orders cleanly
    const touchOffSession = createMockSession(t0);
    touchOffSession.symbol = 'XAUUSD';
    touchOffSession.volatilitySlippageEnabled = false;
    const buyTouchOff = placeLimitOrder(touchOffSession, {
      side: 'LONG',
      price: 2492,
      markPrice: 2500,
      size: 1,
      leverage: 10,
    });
    const sellTouchOff = placeLimitOrder(buyTouchOff.session, {
      side: 'SHORT',
      price: 2513,
      markPrice: 2500,
      size: 1,
      leverage: 10,
    });
    const touchOffTriggers = processMinuteBar(sellTouchOff.session, spikeBar, nfpEvents);
    expect(touchOffTriggers.filter((t) => t.type === 'ORDER_FILLED')).toHaveLength(2);
    expect(sellTouchOff.session.openOrders).toHaveLength(0);

    // Placing a Limit order right at markPrice ("挂现价") when Volatility Spread is ON
    // must rest in Open Orders (since mid < Ask for Buy Limit and mid > Bid for Sell Limit),
    // instead of immediately executing as a Taker Market order!
    const atLastSession = createMockSession(t0);
    atLastSession.symbol = 'XAUUSD';
    atLastSession.volatilitySlippageEnabled = true;
    const buyAtLast = placeLimitOrder(atLastSession, {
      side: 'LONG',
      price: 2500,
      markPrice: 2500,
      size: 1,
      leverage: 10,
      currentBar: calmBar,
      macroEvents: [],
    });
    expect(buyAtLast.error).toBeUndefined();
    expect(buyAtLast.filledImmediately).toBeUndefined();
    expect(buyAtLast.session.openOrders).toHaveLength(1);
    expect(buyAtLast.session.trades).toHaveLength(0);

    const sellAtLast = placeLimitOrder(buyAtLast.session, {
      side: 'SHORT',
      price: 2500,
      markPrice: 2500,
      size: 1,
      leverage: 10,
      currentBar: calmBar,
      macroEvents: [],
    });
    expect(sellAtLast.error).toBeUndefined();
    expect(sellAtLast.filledImmediately).toBeUndefined();
    expect(sellAtLast.session.openOrders).toHaveLength(2);
    expect(sellAtLast.session.trades).toHaveLength(0);

    // Crossing Ask (e.g. Buy Limit 2510 when mark is 2500) still fills immediately as Taker with spread/slippage
    const crossingBuy = placeLimitOrder(atLastSession, {
      side: 'LONG',
      price: 2510,
      markPrice: 2500,
      size: 1,
      leverage: 10,
      currentBar: calmBar,
      macroEvents: [],
    });
    expect(crossingBuy.error).toBeUndefined();
    expect(crossingBuy.filledImmediately).toBe(true);
    expect(crossingBuy.fillPrice!).toBeGreaterThan(2500);
    expect(crossingBuy.session.openOrders).toHaveLength(0);
    expect(crossingBuy.session.trades).toHaveLength(1);
  });

  it('executes Stop-Market breakout and Stop-Limit breakdown conditional orders and supports chart-drag trigger updates', () => {
    const t0 = 1710000000;
    let session = createMockSession(t0);

    // Breakout Stop-Market Long above mark (40,000 -> trigger at 41,000)
    const stopMkt = placeConditionalOrder(session, {
      side: 'LONG',
      triggerPrice: 41000,
      execType: 'MARKET',
      markPrice: 40000,
      size: 0.25,
      leverage: 10,
      takeProfit: 44000,
      stopLoss: 39500,
    });
    expect(stopMkt.error).toBeUndefined();
    expect(stopMkt.session.openOrders).toHaveLength(1);
    expect(stopMkt.session.openOrders[0].triggerDirection).toBe('ABOVE');

    // Drag trigger price on chart to 40,800
    const dragged = updateLimitOrderPrice(
      stopMkt.session,
      stopMkt.session.openOrders[0].id,
      40800,
      40000
    );
    expect(dragged.error).toBeUndefined();
    expect(dragged.session.openOrders[0].triggerPrice).toBe(40800);
    session = dragged.session;

    // Bar stays below 40,800 -> stays pending
    processMinuteBar(
      session,
      { time: t0, open: 40000, high: 40700, low: 39800, close: 40500, volume: 100 },
      []
    );
    expect(session.openOrders).toHaveLength(1);
    expect(session.position).toBeNull();

    // Bar breaks above 40,800 -> triggers Stop-Market Long @ 40,800
    const trigMkt = processMinuteBar(
      session,
      { time: t0 + 60, open: 40500, high: 41200, low: 40400, close: 41100, volume: 200 },
      []
    );
    expect(trigMkt.some((e) => e.type === 'ORDER_FILLED')).toBe(true);
    expect(session.openOrders).toHaveLength(0);
    expect(session.position?.side).toBe('LONG');
    expect(session.position?.entryPrice).toBeCloseTo(40800, 1);

    // Breakdown Stop-Limit Short below mark (trigger 40,500 -> limit 40,600)
    const stopLmt = placeConditionalOrder(session, {
      side: 'SHORT',
      triggerPrice: 40500,
      execType: 'LIMIT',
      limitPrice: 40600,
      markPrice: 41100,
      size: 0.2,
      leverage: 10,
    });
    expect(stopLmt.error).toBeUndefined();
    expect(stopLmt.session.openOrders[0].triggerDirection).toBe('BELOW');
    session = stopLmt.session;

    // Bar drops to 40,400 (triggers Stop-Limit) and closes at 40,450 (doesn't bounce back to 40,600)
    // -> converts into a live resting Limit order @ 40,600!
    processMinuteBar(
      session,
      { time: t0 + 120, open: 41100, high: 41150, low: 40400, close: 40450, volume: 150 },
      []
    );
    expect(session.openOrders).toHaveLength(1);
    expect(session.openOrders[0].triggerPrice).toBeUndefined();
    expect(session.openOrders[0].price).toBe(40600);

    // Next bar bounces to 40,700 -> fills the converted Limit Short @ 40,600!
    processMinuteBar(
      session,
      { time: t0 + 180, open: 40450, high: 40700, low: 40400, close: 40500, volume: 120 },
      []
    );
    expect(session.openOrders).toHaveLength(0);
    expect(session.positions?.SHORT?.entryPrice).toBeCloseTo(40600, 1);
  });

  it('reverses an open position atomically and closes all positions in one call', () => {
    const t0 = 1710000000;
    const opened = placeMarketOrder(createMockSession(t0), {
      side: 'LONG',
      markPrice: 50000,
      size: 0.5,
      leverage: 10,
    });
    expect(opened.error).toBeUndefined();

    // Reverse Long @ 52,000 (+$1,000 gross profit) -> closes Long & opens Short 0.5 BTC @ 52,000
    const rev = reversePosition(opened.session, 'LONG', 52000);
    expect(rev.error).toBeUndefined();
    expect(rev.closeRealizedPnl!).toBeGreaterThan(900);
    expect(rev.reversedSize).toBeCloseTo(0.5, 4);
    expect(rev.session.positions?.LONG).toBeNull();
    expect(rev.session.positions?.SHORT?.size).toBeCloseTo(0.5, 4);
    expect(rev.session.positions?.SHORT?.leverage).toBe(10);

    // Also add a Long leg (Hedge mode), then Close All atomically
    const hedged = placeMarketOrder(rev.session, {
      side: 'LONG',
      markPrice: 51000,
      size: 0.25,
      leverage: 10,
    });
    expect(hedged.error).toBeUndefined();

    const closedAll = closeAllPositions(hedged.session, 51500);
    expect(closedAll.closedCount).toBe(2);
    expect(closedAll.session.positions?.LONG).toBeNull();
    expect(closedAll.session.positions?.SHORT).toBeNull();
    expect(closedAll.session.position).toBeNull();
  });

  it('degrades /api/market-data upstream failures gracefully without 5xx storms and marks X-Market-Data-Status', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. Upstream HTTP 503 -> 200 graceful unavailable + short edge cache + diagnostic header
      globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;
      const res503 = await marketDataGET(
        new Request('https://tradertrainer.app/api/market-data?symbol=XAUUSD&granularity=day&year=2024&probe=1', {
          headers: { Origin: 'https://tradertrainer.app' },
        })
      );
      expect(res503.status).toBe(200);
      expect(res503.headers.get('X-Market-Data-Status')).toBe('upstream-5xx');
      expect(res503.headers.get('Cache-Control')).toContain('s-maxage=20');
      const body503 = (await res503.json()) as { unavailable?: boolean; candles: unknown[]; upstreamStatus?: number };
      expect(body503.unavailable).toBe(true);
      expect(body503.upstreamStatus).toBe(503);
      expect(body503.candles).toEqual([]);

      // 2. Upstream HTTP 429 -> 200 graceful unavailable with upstream-429 header
      globalThis.fetch = (async () => new Response('Too Many Requests', { status: 429 })) as typeof fetch;
      const res429 = await marketDataGET(
        new Request('https://tradertrainer.app/api/market-data?symbol=US100&granularity=day&year=2024', {
          headers: { Origin: 'https://tradertrainer.app' },
        })
      );
      expect(res429.status).toBe(200);
      expect(res429.headers.get('X-Market-Data-Status')).toBe('upstream-429');
      const body429 = (await res429.json()) as { unavailable?: boolean; upstreamStatus?: number };
      expect(body429.unavailable).toBe(true);
      expect(body429.upstreamStatus).toBe(429);

      // 3. Upstream network abort -> 200 graceful unavailable with upstream-timeout header
      globalThis.fetch = (async () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }) as typeof fetch;
      const resTimeout = await marketDataGET(
        new Request('https://tradertrainer.app/api/market-data?symbol=CN50&granularity=day&year=2024&probe=1', {
          headers: { Origin: 'https://tradertrainer.app' },
        })
      );
      expect(resTimeout.status).toBe(200);
      expect(resTimeout.headers.get('X-Market-Data-Status')).toBe('upstream-timeout');
      const bodyTimeout = (await resTimeout.json()) as { unavailable?: boolean; candles: unknown[] };
      expect(bodyTimeout.unavailable).toBe(true);
      expect(bodyTimeout.candles).toEqual([]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('matches featured TradFi campaigns for static CDN and trips circuit breaker after 1 probe failure on random dates', async () => {
    // 1. Exact & weekend-snapped (+24h) featured campaign matching
    const covidStart = Math.floor(Date.parse('2020-03-09T00:00:00Z') / 1000);
    const covidEnd = Math.floor(Date.parse('2020-03-20T23:59:00Z') / 1000) + 60;
    expect(matchStaticTradFiScenarioId('XAUUSD', covidStart, covidEnd)).toBe('xau_2020_covid_flush');
    expect(matchStaticTradFiScenarioId('XAUUSD', covidStart + 24 * 3600, covidEnd)).toBe('xau_2020_covid_flush');

    // Arbitrary random dates must NOT match any static featured bundle
    const randStart = Math.floor(Date.parse('2021-07-12T00:00:00Z') / 1000);
    const randEnd = Math.floor(Date.parse('2021-07-19T23:59:00Z') / 1000) + 60;
    expect(matchStaticTradFiScenarioId('XAUUSD', randStart, randEnd)).toBeNull();

    const origFetch = globalThis.fetch;
    resetDukascopyCircuitBreaker();
    try {
      // 2. Single-point probe fails -> must make ONLY 1 /api/market-data call, trip circuit breaker, and fall back
      const calledUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        return new Response(
          JSON.stringify({
            symbol: 'XAUUSD',
            granularity: 'day',
            candles: [],
            unavailable: true,
            upstreamStatus: 503,
            reason: 'upstream-5xx',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const ds1 = await loadMarketDataset(randStart, randEnd, undefined, 'XAUUSD');
      expect(ds1.source).toBe('SYNTHETIC_FALLBACK');
      expect(calledUrls).toHaveLength(1);
      expect(calledUrls[0]).toContain('/api/market-data?');
      expect(calledUrls[0]).toContain('probe=1');
      expect(isDukascopyCircuitOpen()).toBe(true);

      // 3. Second call while circuit breaker is open -> 0 /api/market-data requests!
      const ds2 = await loadMarketDataset(randStart, randEnd, undefined, 'XAUUSD');
      expect(ds2.source).toBe('SYNTHETIC_FALLBACK');
      expect(calledUrls).toHaveLength(1);

      // 4. Static CDN fast-path for precooked featured campaign -> 0 /api/market-data requests even if circuit breaker is open!
      const hadCovidId = PRECOOKED_TRADFI_CAMPAIGN_IDS.has('xau_2020_covid_flush');
      PRECOOKED_TRADFI_CAMPAIGN_IDS.add('xau_2020_covid_flush');
      const synthMinutes: [number, number, number, number, number, number][] = [];
      const streamStart = covidStart - 48 * 3600;
      for (let i = 0; i < 60; i++) {
        const t = streamStart + i * 60;
        synthMinutes.push([t, 1650 + i * 0.1, 1651 + i * 0.1, 1649 + i * 0.1, 1650.5 + i * 0.1, 10]);
      }
      const cdnUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        cdnUrls.push(url);
        return new Response(
          JSON.stringify({
            v: 1,
            id: 'xau_2020_covid_flush',
            symbol: 'XAUUSD',
            startDate: '2020-03-09',
            endDate: '2020-03-20',
            d: [[covidStart - 86400, 1640, 1660, 1630, 1650, 100]],
            h: [[covidStart - 3600, 1648, 1652, 1647, 1650, 20]],
            m: synthMinutes,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const staticDs = await loadMarketDataset(covidStart, covidEnd, undefined, 'XAUUSD');
      expect(staticDs.source).toBe('DUKASCOPY');
      expect(staticDs.fromStaticCdn).toBe(true);
      expect(cdnUrls).toEqual(['/data/campaigns/xau_2020_covid_flush.json?v=3']);
      if (!hadCovidId) PRECOOKED_TRADFI_CAMPAIGN_IDS.delete('xau_2020_covid_flush');
    } finally {
      globalThis.fetch = origFetch;
      resetDukascopyCircuitBreaker();
    }
  });

  it('verifies all 16 precooked TradFi v2 static CDN campaign bundles on disk decode cleanly with valid OHLCV', async () => {
    const expectedIds = SCENARIO_PRESETS.filter(
      (s) => s.symbol === 'XAUUSD' || s.symbol === 'US100' || s.symbol === 'US500'
    ).map((s) => s.id);
    expect(expectedIds).toHaveLength(16);
    expect(PRECOOKED_TRADFI_CAMPAIGN_IDS.size).toBe(16);

    const fsMod = (await import(/* @vite-ignore */ 'node:' + 'fs')) as {
      readFileSync: (p: URL, enc: 'utf8') => string;
    };
    for (const id of expectedIds) {
      expect(PRECOOKED_TRADFI_CAMPAIGN_IDS.has(id)).toBe(true);
      const sc = SCENARIO_PRESETS.find((s) => s.id === id)!;
      const fileUrl = new URL(`../../../public/data/campaigns/${id}.json`, import.meta.url);
      const raw = fsMod.readFileSync(fileUrl, 'utf8');
      const data = JSON.parse(raw) as {
        v: number;
        id: string;
        symbol: string;
        scale: number;
        w?: number[];
        d: number[];
        h: number[];
        m15?: number[];
        m5?: number[];
        m: number[];
      };
      expect(data.v).toBe(2);
      expect(data.id).toBe(id);
      expect(data.symbol).toBe(sc.symbol);
      expect(data.scale).toBeGreaterThanOrEqual(10);

      const wBars = decodeDeltaSeries(data.w ?? [], 604800, data.scale);
      const dBars = decodeDeltaSeries(data.d, 86400, data.scale);
      const hBars = decodeDeltaSeries(data.h, 3600, data.scale);
      const m15Bars = decodeDeltaSeries(data.m15 ?? [], 900, data.scale);
      const mBars = decodeDeltaSeries(data.m, 60, data.scale);
      expect(wBars.length).toBeGreaterThanOrEqual(250);
      expect(dBars.length).toBeGreaterThanOrEqual(365);
      expect(hBars.length).toBeGreaterThanOrEqual(2000);
      expect(m15Bars.length).toBeGreaterThanOrEqual(1000);
      expect(mBars.length).toBeGreaterThanOrEqual(10000);

      for (const series of [wBars, dBars, hBars, m15Bars, mBars]) {
        expect(series[0].time).toBeLessThan(series[series.length - 1].time);
        for (const bar of [series[0], series[Math.floor(series.length / 2)], series[series.length - 1]]) {
          expect(bar.low).toBeGreaterThan(0);
          expect(bar.high).toBeGreaterThanOrEqual(Math.max(bar.open, bar.close));
          expect(bar.low).toBeLessThanOrEqual(Math.min(bar.open, bar.close));
          expect(bar.volume).toBeGreaterThan(0);
        }
      }
    }
  });
});
