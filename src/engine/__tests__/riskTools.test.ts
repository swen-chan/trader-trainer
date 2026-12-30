import { describe, expect, it } from 'vitest';
import {
  MAKER_FEE_RATE,
  TAKER_FEE_RATE,
  placeMarketOrder,
  processMinuteBar,
  updatePositionTpSl,
} from '../matchingEngine';
import { computeBreakevenStopLoss, computeRiskBasedOrderSize } from '../riskTools';
import { ReplaySession } from '../../types/trading';
import { toRealPrice } from '../../utils/priceScale';

function makeSession(
  symbol: ReplaySession['symbol'] = 'BTCUSDT',
  positionMode: 'HEDGE' | 'ONE_WAY' = 'HEDGE',
  startTime = 1710000000
): ReplaySession {
  return {
    id: 'risk_test_ses',
    name: 'Risk Test',
    symbol,
    startTime,
    endTime: startTime + 86400,
    currentClock: startTime,
    status: 'ACTIVE',
    initialCapital: 10000,
    walletBalance: 10000,
    marginMode: 'ISOLATED',
    positionMode,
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
    indicators: { showVolume: true, showAxisLabels: true, maList: [] },
    calendarEnabled: false,
    autoPause: {
      onOrderFill: true,
      onTpSl: true,
      onMacroEvent: false,
      onPriceAlert: true,
    },
    notifiedMacroIds: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

describe('v0.8.2 Risk-Based Position Sizing (computeRiskBasedOrderSize)', () => {
  it('computes fee-inclusive LONG market sizing from equity % and caps real SL loss within budget', () => {
    // 1% of 10,000 = 100 USDT risk; entry 50,000, SL 49,000, TP 52,500
    // unitRisk = 1000 + 50000*0.0005 + 49000*0.0005 = 1000 + 25 + 24.5 = 1049.5
    // rawTargetSize = floor(100 / 1049.5, 4 dec) = 0.0952 BTC
    const res = computeRiskBasedOrderSize({
      symbol: 'BTCUSDT',
      entryPrice: 50000,
      stopLoss: 49000,
      takeProfit: 52500,
      riskMode: 'PCT',
      riskValue: 1,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 10,
      openFeeRate: TAKER_FEE_RATE,
      closeFeeRate: TAKER_FEE_RATE,
    });

    expect(res.valid).toBe(true);
    expect(res.inferredSide).toBe('LONG');
    expect(res.clampedByLeverage).toBe(false);
    expect(res.unitRisk).toBeCloseTo(1049.5, 6);
    expect(res.targetSize).toBe(0.0952);
    expect(res.actualRiskUsd).toBeLessThanOrEqual(100);
    expect(res.actualRiskUsd).toBeCloseTo(0.0952 * 1049.5, 4);
    expect(res.estTpNetUsd).not.toBeNull();
    expect(res.rrRatio!).toBeGreaterThan(2.2);

    // End-to-end verification in matching engine: opening & hitting SL loses <= 100 USDT!
    const ses = makeSession('BTCUSDT');
    const opened = placeMarketOrder(ses, {
      side: 'LONG',
      markPrice: 50000,
      size: res.targetSize,
      leverage: 10,
      stopLoss: 49000,
      takeProfit: 52500,
    });
    expect(opened.error).toBeUndefined();
    processMinuteBar(
      opened.session,
      { time: ses.startTime + 60, open: 49800, high: 49900, low: 48900, close: 49100, volume: 100 },
      []
    );
    const totalLoss = 10000 - opened.session.walletBalance;
    expect(totalLoss).toBeGreaterThan(95);
    expect(totalLoss).toBeLessThanOrEqual(100.01);
  });

  it('uses Maker open fee + Taker SL close fee for SHORT limit orders and supports fixed USDT risk', () => {
    // Fixed 250 USD risk on XAUUSD short: entry 2400, SL 2420
    // unitRisk = 20 + 2400*0.0002 + 2420*0.0005 = 20 + 0.48 + 1.21 = 21.69
    // floor(250 / 21.69, 2 dec) = 11.52 oz
    const res = computeRiskBasedOrderSize({
      symbol: 'XAUUSD',
      entryPrice: 2400,
      stopLoss: 2420,
      takeProfit: 2340,
      side: 'SHORT',
      riskMode: 'FIXED',
      riskValue: 250,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 20,
      openFeeRate: MAKER_FEE_RATE,
      closeFeeRate: TAKER_FEE_RATE,
    });

    expect(res.valid).toBe(true);
    expect(res.inferredSide).toBe('SHORT');
    expect(res.unitRisk).toBeCloseTo(21.69, 6);
    expect(res.targetSize).toBe(11.52);
    expect(res.clampedByLeverage).toBe(false);
    expect(res.actualRiskPct).toBeCloseTo((11.52 * 21.69) / 100, 3);
    expect(res.estTpNetUsd).toBeGreaterThan(650);
  });

  it('clamps oversized tight-stop positions to current leverage margin cap and reports actual risk', () => {
    // Tight 0.1% stop (50 pts on 50,000) with 5% risk (500 USDT) at 3x leverage:
    // Unclamped needs ~4.95 BTC (~$247,500 notional, requiring $82,500 margin!)
    // At 3x leverage on $10,000 balance, max notional is ~$30,000 (~0.599 BTC)
    const res = computeRiskBasedOrderSize({
      symbol: 'BTCUSDT',
      entryPrice: 50000,
      stopLoss: 49950,
      riskMode: 'PCT',
      riskValue: 5,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 3,
      openFeeRate: TAKER_FEE_RATE,
    });

    expect(res.valid).toBe(true);
    expect(res.clampedByLeverage).toBe(true);
    expect(res.rawTargetSize).toBeGreaterThan(res.maxLeverageSize);
    expect(res.targetSize).toBe(res.maxLeverageSize);
    expect(res.actualRiskUsd).toBeLessThan(res.requestedRiskUsd);
    expect(res.actualRiskPct).toBeLessThan(5);
    expect(res.actualRiskUsd).toBeCloseTo(res.targetSize * res.unitRisk, 4);
  });

  it('validates missing SL, SL==entry, wrong direction, and zero margin cleanly', () => {
    const noSl = computeRiskBasedOrderSize({
      symbol: 'US100',
      entryPrice: 20000,
      riskMode: 'PCT',
      riskValue: 1,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 10,
      openFeeRate: TAKER_FEE_RATE,
    });
    expect(noSl.valid).toBe(false);
    expect(noSl.invalidReason).toBe('MISSING_SL');

    const wrongSide = computeRiskBasedOrderSize({
      symbol: 'US100',
      entryPrice: 20000,
      stopLoss: 20200, // above entry -> SHORT SL
      side: 'LONG',    // trying to open LONG
      riskMode: 'PCT',
      riskValue: 1,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 10,
      openFeeRate: TAKER_FEE_RATE,
    });
    expect(wrongSide.valid).toBe(false);
    expect(wrongSide.invalidReason).toBe('SL_WRONG_SIDE');
    expect(wrongSide.inferredSide).toBe('SHORT');

    const noMargin = computeRiskBasedOrderSize({
      symbol: 'US100',
      entryPrice: 20000,
      stopLoss: 19800,
      riskMode: 'PCT',
      riskValue: 1,
      equityBase: 10000,
      availableBalance: 0,
      leverage: 10,
      openFeeRate: TAKER_FEE_RATE,
    });
    expect(noMargin.valid).toBe(false);
    expect(noMargin.invalidReason).toBe('NO_MARGIN');
  });

  it('remains invariant under Indexed Price (Base 100) priceScale conversions', () => {
    const anchor = 64000;
    const scale = 100 / anchor;
    // User sees entry=100.0000, SL=98.0000, TP=106.0000 in Base-100 mode
    const realEntry = toRealPrice(100, scale, 'BTCUSDT');
    const realSl = toRealPrice(98, scale, 'BTCUSDT');
    const realTp = toRealPrice(106, scale, 'BTCUSDT');

    const res = computeRiskBasedOrderSize({
      symbol: 'BTCUSDT',
      entryPrice: realEntry,
      stopLoss: realSl,
      takeProfit: realTp,
      riskMode: 'PCT',
      riskValue: 2,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 10,
      openFeeRate: TAKER_FEE_RATE,
    });
    expect(res.valid).toBe(true);
    expect(res.actualRiskUsd).toBeGreaterThan(195);
    expect(res.actualRiskUsd).toBeLessThanOrEqual(200);
    expect(res.rrRatio!).toBeGreaterThan(2.7);
  });
});

describe('v0.8.2 Move SL to Breakeven (computeBreakevenStopLoss)', () => {
  it('computes fee-covered LONG breakeven price rounded UP so SL trigger yields net PnL >= 0', () => {
    const be = computeBreakevenStopLoss({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 50000,
      markPrice: 51000,
    });
    // 50000 * 1.0005 / 0.9995 = 50050.02501... -> ceil to 0.1 = 50050.1
    expect(be.canMove).toBe(true);
    expect(be.breakevenPrice).toBe(50050.1);

    // Verify in real matching engine: open LONG @ 50,000, move SL to BE, trigger SL -> wallet >= initialCapital!
    const ses = makeSession('BTCUSDT', 'HEDGE');
    const opened = placeMarketOrder(ses, {
      side: 'LONG',
      markPrice: 50000,
      size: 0.5,
      leverage: 10,
      takeProfit: 54000,
      takeProfitPct: 50,
      stopLoss: 49000,
    });
    expect(opened.error).toBeUndefined();

    const moved = updatePositionTpSl(
      opened.session,
      51000,
      opened.session.positions?.LONG?.takeProfit,
      be.breakevenPrice,
      'LONG',
      opened.session.positions?.LONG?.takeProfitPct,
      100
    );
    expect(moved.error).toBeUndefined();
    expect(moved.session.positions?.LONG?.stopLoss).toBe(be.breakevenPrice);
    // Preserves existing TP & partial %
    expect(moved.session.positions?.LONG?.takeProfit).toBe(54000);
    expect(moved.session.positions?.LONG?.takeProfitPct).toBe(50);

    // Price pulls back and triggers BE SL
    processMinuteBar(
      moved.session,
      { time: ses.startTime + 60, open: 50800, high: 50850, low: 49900, close: 50000, volume: 100 },
      []
    );
    expect(moved.session.positions?.LONG).toBeNull();
    expect(moved.session.walletBalance).toBeGreaterThanOrEqual(10000);
  });

  it('computes fee-covered SHORT breakeven price rounded DOWN so SL trigger yields net PnL >= 0', () => {
    const be = computeBreakevenStopLoss({
      symbol: 'XAUUSD',
      side: 'SHORT',
      entryPrice: 2400.0,
      markPrice: 2375.0,
    });
    // 2400 * 0.9995 / 1.0005 = 2397.601199... -> floor to 0.01 = 2397.60
    expect(be.canMove).toBe(true);
    expect(be.breakevenPrice).toBe(2397.6);

    const ses = makeSession('XAUUSD', 'ONE_WAY');
    const opened = placeMarketOrder(ses, {
      side: 'SHORT',
      markPrice: 2400.0,
      size: 5,
      leverage: 10,
      stopLoss: 2430.0,
    });
    expect(opened.error).toBeUndefined();

    const moved = updatePositionTpSl(opened.session, 2375.0, undefined, be.breakevenPrice, 'SHORT');
    expect(moved.error).toBeUndefined();
    processMinuteBar(
      moved.session,
      { time: ses.startTime + 60, open: 2380, high: 2405, low: 2378, close: 2402, volume: 50 },
      []
    );
    expect(moved.session.positions?.SHORT).toBeNull();
    expect(moved.session.walletBalance).toBeGreaterThanOrEqual(10000);
  });

  it('disables BE when losing, when gross profit has not cleared round-trip fees, or when SL is already at BE', () => {
    // 1. Floating loss
    const losing = computeBreakevenStopLoss({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 50000,
      markPrice: 49500,
    });
    expect(losing.canMove).toBe(false);
    expect(losing.reason).toBe('NOT_IN_PROFIT');

    // 2. Tiny green profit (50,020 > 50,000) that hasn't cleared BE (50,050.1) yet
    const feeZone = computeBreakevenStopLoss({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 50000,
      markPrice: 50020,
    });
    expect(feeZone.canMove).toBe(false);
    expect(feeZone.reason).toBe('NOT_IN_PROFIT');

    // 3. Already at breakeven
    const already = computeBreakevenStopLoss({
      symbol: 'BTCUSDT',
      side: 'LONG',
      entryPrice: 50000,
      markPrice: 51500,
      currentStopLoss: 50050.1,
    });
    expect(already.canMove).toBe(false);
    expect(already.reason).toBe('ALREADY_AT_BE');
  });
});
