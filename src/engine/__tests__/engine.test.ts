import { describe, expect, it } from 'vitest';
import { buildTimeframeSeries, getBucketTime } from '../aggregator';
import {
  findUpcomingWeekendClose,
  isFridayPreWeekendWindow,
  placeLimitOrder,
  placeMarketOrder,
  processMinuteBar,
  setSessionMarginMode,
  updateLimitOrderPrice,
} from '../matchingEngine';
import { Candle, ReplaySession } from '../../types/trading';
import { getAllMacroSnapshots, getFedStatusAtClock, getMacroCandlesAtClock } from '../../data/macroMarkets';
import { buildLiveNewsFeed } from '../../data/newsWire';
import { floorBtcQty, formatBtcQty } from '../../utils/format';
import { GET as leaderboardGET, POST as leaderboardPOST } from '../../../api/leaderboard';
import { parseDukascopyBi5, resolveDukascopyDivisor } from '../../../api/market-data';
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

  it('validates, deduplicates, and ranks custom-username submissions on the Vercel leaderboard API', async () => {
    const req1 = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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

  it('filters global leaderboard entries by asset symbol (BTCUSDT / XAUUSD / US100)', async () => {
    const goldReq = new Request('http://localhost/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

    const goldOnly = (await (
      await leaderboardGET(new Request('http://localhost/api/leaderboard?symbol=XAUUSD'))
    ).json()) as { entries: { username: string; symbol: string }[] };
    expect(goldOnly.entries.length).toBeGreaterThanOrEqual(1);
    expect(goldOnly.entries.every((e) => e.symbol === 'XAUUSD')).toBe(true);
    expect(goldOnly.entries.some((e) => e.username === 'GoldBug')).toBe(true);
  });
});
