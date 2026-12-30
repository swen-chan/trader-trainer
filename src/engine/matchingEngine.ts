import {
  AutoPauseConfig,
  Candle,
  DrawingItem,
  LimitOrder,
  MacroEvent,
  MarginMode,
  MarketSymbol,
  OrderSide,
  Position,
  PositionMode,
  PositionSlots,
  ReplaySession,
  ReplayTriggerEvent,
  TradeAction,
  TradeRecord,
  TriggerDirection,
  TriggerExecType,
} from '../types/trading';
import { floorAssetQty, getAssetSpec, roundAssetPrice } from '../data/assets';
import {
  formatDisplayPriceRaw,
  formatDisplayQty,
  getDisplayBaseUnit,
  getPriceScaleFactor,
} from '../utils/priceScale';

export const MAKER_FEE_RATE = 0.0002; // 0.02%
export const TAKER_FEE_RATE = 0.0005; // 0.05%
export const MAINT_MARGIN_RATE = 0.004; // 0.4%
export const WEEKEND_GAP_SECONDS = 12 * 3600; // >= 12h gap distinguishes weekend/holiday closure from 1h daily rollover

export interface VolatilityExecutionQuote {
  /** One-sided half-spread fraction (Ask = mid*(1+halfSpreadPct), Bid = mid*(1-halfSpreadPct)) */
  halfSpreadPct: number;
  /** Additional adverse market/stop slippage fraction */
  slippagePct: number;
  /** Combined adverse fraction applied to market orders (halfSpread + slippage) */
  totalAdversePct: number;
  /** Dynamic expansion multiplier relative to calm baseline (1.0x .. 12.0x) */
  multiplier: number;
  /** True when inside a high-impact macro release window (CPI / NFP / FOMC) */
  isMacroShock: boolean;
  /** True when volatility multiplier is significantly elevated (>= 2.2x) */
  isHighVol: boolean;
}

const SYMBOL_SPREAD_PROFILE: Record<
  MarketSymbol,
  { baseSpreadBps: number; normalBarRangePct: number; maxSlippagePct: number }
> = {
  BTCUSDT: { baseSpreadBps: 1.0, normalBarRangePct: 0.0018, maxSlippagePct: 0.0075 },
  XAUUSD: { baseSpreadBps: 1.2, normalBarRangePct: 0.0008, maxSlippagePct: 0.0055 },
  US100: { baseSpreadBps: 1.0, normalBarRangePct: 0.001, maxSlippagePct: 0.0055 },
  US500: { baseSpreadBps: 0.9, normalBarRangePct: 0.0008, maxSlippagePct: 0.005 },
  CN50: { baseSpreadBps: 1.5, normalBarRangePct: 0.0012, maxSlippagePct: 0.006 },
};

/**
 * Computes realistic dynamic spread & adverse slippage from the active 1-minute candle's
 * realized range `(high - low) / open` and proximity to high-impact macro releases (CPI/NFP/FOMC).
 */
export function computeVolatilityExecutionCost(
  symbol: MarketSymbol,
  bar?: Candle | null,
  macroEvents: MacroEvent[] = []
): VolatilityExecutionQuote {
  const prof = SYMBOL_SPREAD_PROFILE[symbol] ?? SYMBOL_SPREAD_PROFILE.BTCUSDT;
  const rangePct =
    bar && bar.open > 0 ? Math.max(0, (bar.high - bar.low) / bar.open) : 0;
  const volRatio = rangePct > 0 ? rangePct / prof.normalBarRangePct : 1;
  const volMult =
    volRatio <= 1 ? 1 : Math.min(8, 1 + Math.pow(volRatio - 1, 1.25) * 1.4);

  const barTime = bar?.time ?? 0;
  const isMacroShock =
    barTime > 0 &&
    macroEvents.some(
      (ev) => ev.impact >= 3 && barTime >= ev.time - 60 && barTime <= ev.time + 180
    );
  const macroMult = isMacroShock ? 2.2 : 1.0;

  const multiplier = Number(Math.min(12, volMult * macroMult).toFixed(2));
  const halfSpreadPct = (prof.baseSpreadBps / 10000 / 2) * multiplier;
  const extraVolSlip = Math.max(0, rangePct - prof.normalBarRangePct) * 0.16 * macroMult;
  const slippagePct = Math.min(prof.maxSlippagePct, halfSpreadPct * 0.6 + extraVolSlip);
  const totalAdversePct = Math.min(prof.maxSlippagePct + halfSpreadPct, halfSpreadPct + slippagePct);

  return {
    halfSpreadPct,
    slippagePct,
    totalAdversePct,
    multiplier,
    isMacroShock,
    isHighVol: multiplier >= 2.2,
  };
}

export interface WeekendCloseInfo {
  closeBar: Candle;
  nextOpenBar: Candle;
  secondsUntilClose: number;
  gapHours: number;
}

/**
 * Scans forward from `currentBarIdx` (up to 1,500 trading bars ≈ 25h) to detect an upcoming
 * weekend/holiday market closure (`nextBar.time - curBar.time >= 12h`).
 */
export function findUpcomingWeekendClose(
  minuteBars: Candle[],
  currentBarIdx: number
): WeekendCloseInfo | null {
  if (currentBarIdx < 0 || currentBarIdx >= minuteBars.length - 1) return null;
  const baseTime = minuteBars[currentBarIdx].time;
  const maxIdx = Math.min(minuteBars.length - 2, currentBarIdx + 1500);
  for (let i = currentBarIdx; i <= maxIdx; i++) {
    const gap = minuteBars[i + 1].time - minuteBars[i].time;
    if (gap >= WEEKEND_GAP_SECONDS) {
      return {
        closeBar: minuteBars[i],
        nextOpenBar: minuteBars[i + 1],
        secondsUntilClose: Math.max(0, minuteBars[i].time - baseTime),
        gapHours: Math.round(gap / 3600),
      };
    }
  }
  return null;
}

/**
 * Returns true as soon as the market enters Friday trading (UTC Friday, <= 24h before close)
 * or within 18h of a multi-day holiday close, giving traders ample reaction time even at 1s=1h speed.
 */
export function isFridayPreWeekendWindow(
  barTimeSec: number,
  upcoming: WeekendCloseInfo
): boolean {
  if (upcoming.secondsUntilClose <= 0 || upcoming.secondsUntilClose > 24 * 3600) {
    return false;
  }
  const utcDay = new Date(barTimeSec * 1000).getUTCDay();
  return utcDay === 5 || upcoming.secondsUntilClose <= 18 * 3600;
}

function msg(zh: string, en: string): string {
  return typeof document !== 'undefined' && document.documentElement.lang === 'en' ? en : zh;
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function computeLiquidationPrice(
  side: OrderSide,
  entryPrice: number,
  leverage: number,
  marginMode: MarginMode = 'ISOLATED',
  size = 0,
  crossBackingBalance = 0
): number {
  if (entryPrice <= 0) return 0;

  if (marginMode === 'CROSS' && size > 0 && crossBackingBalance > 0) {
    if (side === 'LONG') {
      const lp = (entryPrice * size - crossBackingBalance) / (size * (1 - MAINT_MARGIN_RATE));
      return lp > 0 ? lp : 0;
    } else {
      const lp = (crossBackingBalance + entryPrice * size) / (size * (1 + MAINT_MARGIN_RATE));
      return lp > 0 ? lp : 0;
    }
  }

  // Default / ISOLATED margin liquidation formula
  if (side === 'LONG') {
    if (leverage <= 1) return 0;
    const lp = entryPrice * (1 - 1 / leverage + MAINT_MARGIN_RATE);
    return lp > 0 ? lp : 0;
  } else {
    return entryPrice * (1 + 1 / leverage - MAINT_MARGIN_RATE);
  }
}

function oppositeSide(side: OrderSide): OrderSide {
  return side === 'LONG' ? 'SHORT' : 'LONG';
}

export function getPositionMode(session: ReplaySession): PositionMode {
  return session.positionMode ?? 'HEDGE';
}

export function getPositionSlots(session: ReplaySession): PositionSlots {
  if (session.positions) {
    return {
      LONG: session.positions.LONG ?? null,
      SHORT: session.positions.SHORT ?? null,
    };
  }
  return {
    LONG: session.position?.side === 'LONG' ? session.position : null,
    SHORT: session.position?.side === 'SHORT' ? session.position : null,
  };
}

export function getPositionBySide(session: ReplaySession, side: OrderSide): Position | null {
  return getPositionSlots(session)[side];
}

export function getActivePositions(session: ReplaySession): Position[] {
  const slots = getPositionSlots(session);
  const out: Position[] = [];
  if (slots.LONG) out.push(slots.LONG);
  if (slots.SHORT) out.push(slots.SHORT);
  return out;
}

function setPositionSlots(
  session: ReplaySession,
  longPos: Position | null,
  shortPos: Position | null
): void {
  session.positions = { LONG: longPos, SHORT: shortPos };
  session.position = longPos ?? shortPos ?? null;
}

export function getOrderTargetPositionSide(ord: {
  side: OrderSide;
  reduceOnly?: boolean;
  positionSide?: OrderSide;
}): OrderSide {
  if (ord.positionSide) return ord.positionSide;
  return ord.reduceOnly ? oppositeSide(ord.side) : ord.side;
}

export function computeUnrealizedPnl(position: Position | null, markPrice: number): number {
  if (!position || markPrice <= 0) return 0;
  const dir = position.side === 'LONG' ? 1 : -1;
  return (markPrice - position.entryPrice) * position.size * dir;
}

export function computeTotalUnrealizedPnl(session: ReplaySession, markPrice: number): number {
  if (markPrice <= 0) return 0;
  return getActivePositions(session).reduce(
    (sum, p) => sum + computeUnrealizedPnl(p, markPrice),
    0
  );
}

export function computeAccountEquity(session: ReplaySession, markPrice: number): number {
  return Math.max(0, session.walletBalance + computeTotalUnrealizedPnl(session, markPrice));
}

export function computeAvailableBalance(session: ReplaySession): number {
  const posMargin = getActivePositions(session).reduce((acc, p) => acc + p.margin, 0);
  const orderMargin = session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0);
  return Math.max(0, session.walletBalance - posMargin - orderMargin);
}

export function getPendingReduceOnlySize(
  session: ReplaySession,
  targetPosSide?: OrderSide
): number {
  const resolvedSide = targetPosSide ?? session.position?.side;
  if (!resolvedSide) return 0;
  return Number(
    session.openOrders
      .filter((o) => o.reduceOnly && getOrderTargetPositionSide(o) === resolvedSide)
      .reduce((acc, o) => acc + o.size, 0)
      .toFixed(6)
  );
}

/**
 * Keeps Reduce-Only close orders synchronized with active Long/Short position sizes
 * and dynamically updates Isolated/Cross liquidation prices (including hedged net exposure).
 */
export function syncPositionAndOrders(session: ReplaySession): void {
  const slots = getPositionSlots(session);
  setPositionSlots(session, slots.LONG, slots.SHORT);

  const remainingClosable: Record<OrderSide, number> = {
    LONG: slots.LONG?.size ?? 0,
    SHORT: slots.SHORT?.size ?? 0,
  };

  const cleanedOrders: LimitOrder[] = [];
  for (const ord of session.openOrders) {
    if (!ord.reduceOnly) {
      cleanedOrders.push(ord);
      continue;
    }
    const targetSide = getOrderTargetPositionSide(ord);
    if (remainingClosable[targetSide] <= 1e-6) {
      continue;
    }
    const clampedSize = Number(Math.min(ord.size, remainingClosable[targetSide]).toFixed(6));
    if (clampedSize > 0) {
      cleanedOrders.push({ ...ord, size: clampedSize, positionSide: targetSide });
      remainingClosable[targetSide] = Number(
        (remainingClosable[targetSide] - clampedSize).toFixed(6)
      );
    }
  }
  session.openOrders = cleanedOrders;

  const active = getActivePositions(session);
  if (active.length === 0) return;

  const mode: MarginMode = session.marginMode ?? active[0].marginMode ?? 'ISOLATED';
  if (mode === 'CROSS') {
    const lockedOrderMargin = session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0);
    const totalPosMargin = active.reduce((acc, p) => acc + p.margin, 0);
    const crossBacking = Math.max(totalPosMargin, session.walletBalance - lockedOrderMargin);

    if (slots.LONG && slots.SHORT) {
      const L = slots.LONG.size;
      const eL = slots.LONG.entryPrice;
      const S = slots.SHORT.size;
      const eS = slots.SHORT.entryPrice;
      // Equity(P) = crossBacking + (P - eL)*L + (eS - P)*S = maint = P*(L+S)*m
      const K = crossBacking - eL * L + eS * S;
      const denom = S - L + (L + S) * MAINT_MARGIN_RATE;
      if (denom < -1e-9) {
        const lp = K / denom;
        slots.LONG.liquidationPrice = lp > 0 ? lp : 0;
        slots.SHORT.liquidationPrice = 0;
      } else if (denom > 1e-9) {
        const lp = K / denom;
        slots.SHORT.liquidationPrice = lp > 0 ? lp : 0;
        slots.LONG.liquidationPrice = 0;
      } else {
        slots.LONG.liquidationPrice = 0;
        slots.SHORT.liquidationPrice = 0;
      }
    } else {
      const pos = active[0];
      pos.liquidationPrice = computeLiquidationPrice(
        pos.side,
        pos.entryPrice,
        pos.leverage,
        'CROSS',
        pos.size,
        crossBacking
      );
    }
  } else {
    for (const pos of active) {
      pos.liquidationPrice = computeLiquidationPrice(
        pos.side,
        pos.entryPrice,
        pos.leverage,
        'ISOLATED'
      );
    }
  }
}

export function setSessionMarginMode(
  prevSession: ReplaySession,
  mode: MarginMode
): { session: ReplaySession; error?: string } {
  if ((prevSession.marginMode ?? 'ISOLATED') === mode) {
    return { session: prevSession };
  }
  if (getActivePositions(prevSession).length > 0 || prevSession.openOrders.length > 0) {
    return {
      session: prevSession,
      error: msg(
        '存在持仓或未成交委托时不可切换全仓/逐仓模式，请先平仓或撤单',
        'Close positions and cancel open orders before switching margin mode'
      ),
    };
  }
  const next = structuredClone(prevSession);
  next.marginMode = mode;
  next.updatedAt = Date.now();
  return { session: next };
}

function normalizeTpSlPct(pct?: number): number | undefined {
  if (pct === undefined || !Number.isFinite(pct)) return undefined;
  const rounded = Math.round(pct);
  if (rounded >= 100) return undefined; // 100% is the clean default
  return Math.max(1, Math.min(99, rounded));
}

export function adjustPositionLeverage(
  prevSession: ReplaySession,
  side: OrderSide,
  newLeverage: number,
  markPrice: number
): { session: ReplaySession; error?: string } {
  const pos = getPositionBySide(prevSession, side);
  if (!pos) {
    return {
      session: prevSession,
      error: msg('当前没有可调整杠杆的持仓', 'No active position to adjust leverage'),
    };
  }
  const targetLev = Math.max(1, Math.min(100, Math.round(newLeverage)));
  if (targetLev === pos.leverage) {
    return { session: prevSession };
  }

  const notional = pos.size * pos.entryPrice;
  const newMargin = notional / targetLev;
  const deltaMargin = newMargin - pos.margin;
  const avail = computeAvailableBalance(prevSession);

  if (deltaMargin > avail + 1e-6) {
    const unit = getAssetSpec(prevSession.symbol).quoteUnit;
    return {
      session: prevSession,
      error: msg(
        `可用保证金不足：调低至 ${targetLev}x 需追加 ${deltaMargin.toFixed(2)} ${unit}（当前可用 ${avail.toFixed(2)} ${unit}）`,
        `Insufficient margin: lowering to ${targetLev}x requires +${deltaMargin.toFixed(2)} ${unit} (available ${avail.toFixed(2)} ${unit})`
      ),
    };
  }

  const posMode: MarginMode = pos.marginMode ?? prevSession.marginMode ?? 'ISOLATED';
  if (deltaMargin < 0 && posMode === 'ISOLATED' && markPrice > 0) {
    const candLiq = computeLiquidationPrice(side, pos.entryPrice, targetLev, 'ISOLATED');
    const unrealized = computeUnrealizedPnl(pos, markPrice);
    const maintReq = pos.size * markPrice * MAINT_MARGIN_RATE;
    const wouldLiq =
      (candLiq > 0 && ((side === 'LONG' && markPrice <= candLiq) || (side === 'SHORT' && markPrice >= candLiq))) ||
      newMargin + unrealized <= maintReq;
    if (wouldLiq) {
      return {
        session: prevSession,
        error: msg(
          `当前浮亏状态下调高至 ${targetLev}x 将立即触发强平，请选择更低杠杆`,
          `Raising leverage to ${targetLev}x would immediately liquidate at current mark price`
        ),
      };
    }
  }

  const next = structuredClone(prevSession);
  const slots = getPositionSlots(next);
  const target = slots[side];
  if (target) {
    target.leverage = targetLev;
    target.margin = newMargin;
    setPositionSlots(next, slots.LONG, slots.SHORT);
    syncPositionAndOrders(next);
  }
  next.updatedAt = Date.now();
  return { session: next };
}

export function validateTpSl(
  side: OrderSide,
  refPrice: number,
  takeProfit?: number,
  stopLoss?: number
): string | null {
  if (takeProfit !== undefined && takeProfit > 0) {
    if (side === 'LONG' && takeProfit <= refPrice) {
      return msg('多单止盈价必须高于开仓/当前价格', 'Long TP must be above entry/mark price');
    }
    if (side === 'SHORT' && takeProfit >= refPrice) {
      return msg('空单止盈价必须低于开仓/当前价格', 'Short TP must be below entry/mark price');
    }
  }
  if (stopLoss !== undefined && stopLoss > 0) {
    if (side === 'LONG' && stopLoss >= refPrice) {
      return msg('多单止损价必须低于开仓/当前价格', 'Long SL must be below entry/mark price');
    }
    if (side === 'SHORT' && stopLoss <= refPrice) {
      return msg('空单止损价必须高于开仓/当前价格', 'Short SL must be above entry/mark price');
    }
  }
  return null;
}

/**
 * Applies a trade fill (from market order, limit order, TP, SL, or liquidation) to a cloned session state.
 */
export function applyFill(
  session: ReplaySession,
  params: {
    side: OrderSide;
    price: number;
    size: number;
    leverage: number;
    feeRate: number;
    time: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    forcedAction?: 'TP' | 'SL' | 'LIQUIDATION';
    reduceOnly?: boolean;
    positionSide?: OrderSide;
    slippageCost?: number;
    /** Used internally when closing the non-triggering leg during a hedged Cross liquidation */
    skipCrossWipeCap?: boolean;
  }
): { error?: string; trade?: TradeRecord } {
  const {
    side,
    price,
    leverage,
    feeRate,
    time,
    takeProfit,
    takeProfitPct,
    stopLoss,
    stopLossPct,
    forcedAction,
    reduceOnly,
    slippageCost,
    skipCrossWipeCap,
  } = params;
  const remainingSize = Number(params.size.toFixed(6));
  if (remainingSize <= 0 || price <= 0) {
    return { error: msg('下单数量或价格无效', 'Invalid order size or price') };
  }

  const activeMarginMode: MarginMode = session.marginMode ?? 'ISOLATED';
  const positionMode = getPositionMode(session);
  const slots = getPositionSlots(session);
  const targetPosSide: OrderSide = params.positionSide ?? (reduceOnly ? oppositeSide(side) : side);
  const targetPos = slots[targetPosSide];
  const oppPos = slots[oppositeSide(targetPosSide)];

  // Branch A: Close / Partial Close / TP / SL / Liquidation on `targetPosSide`
  if (reduceOnly || forcedAction) {
    if (!targetPos) {
      return {
        error: msg(
          `当前无${targetPosSide === 'LONG' ? '多' : '空'}仓可平`,
          `No open ${targetPosSide === 'LONG' ? 'Long' : 'Short'} position to close`
        ),
      };
    }

    const closeSize = Math.min(targetPos.size, remainingSize);
    const dir = targetPos.side === 'LONG' ? 1 : -1;

    let grossPnl = (price - targetPos.entryPrice) * closeSize * dir;
    const closeFee = closeSize * price * feeRate;

    if (forcedAction === 'LIQUIDATION') {
      const posMode: MarginMode = targetPos.marginMode ?? activeMarginMode;
      if (posMode === 'CROSS') {
        if (!skipCrossWipeCap) {
          const lockedOrderMargin = session.openOrders.reduce(
            (acc, o) => acc + o.reservedMargin,
            0
          );
          const crossLoss = Math.max(targetPos.margin, session.walletBalance - lockedOrderMargin);
          grossPnl = -crossLoss + closeFee;
        }
      } else {
        grossPnl = -targetPos.margin + closeFee;
      }
    }

    const netClosePnl = grossPnl - closeFee;
    session.walletBalance = Math.max(0, session.walletBalance + netClosePnl);

    const remainingPosSize = Number((targetPos.size - closeSize).toFixed(6));
    const action: TradeAction =
      forcedAction ?? (remainingPosSize > 0 ? 'PARTIAL_CLOSE' : 'CLOSE');

    let nextTargetPos: Position | null = null;
    if (remainingPosSize > 0) {
      const ratio = remainingPosSize / targetPos.size;
      nextTargetPos = {
        ...targetPos,
        size: remainingPosSize,
        margin: targetPos.margin * ratio,
      };
    }

    setPositionSlots(
      session,
      targetPosSide === 'LONG' ? nextTargetPos : slots.LONG,
      targetPosSide === 'SHORT' ? nextTargetPos : slots.SHORT
    );
    syncPositionAndOrders(session);

    const trade: TradeRecord = {
      id: uid('trd'),
      time,
      action,
      side: oppositeSide(targetPosSide),
      positionSide: targetPosSide,
      price,
      size: closeSize,
      fee: closeFee,
      grossPnl,
      realizedPnl: netClosePnl,
      balanceAfter: session.walletBalance,
      ...(slippageCost && slippageCost > 0
        ? { slippageCost: Number(slippageCost.toFixed(4)) }
        : {}),
    };
    session.trades.push(trade);
    return { trade };
  }

  // Branch B: Open or Add to `targetPosSide`
  if (positionMode === 'ONE_WAY' && oppPos) {
    const oppLabelZh = oppPos.side === 'LONG' ? '多' : '空';
    const oppLabelEn = oppPos.side === 'LONG' ? 'Long' : 'Short';
    return {
      error: msg(
        `单向持仓纪律已开启（禁止多空对锁）：当前持有${oppLabelZh}仓，请先平仓或切换到「平仓」标签操作`,
        `One-Way Discipline active (hedging disabled): close your ${oppLabelEn} position or switch to Close tab first`
      ),
    };
  }

  // B1: Open new position on `targetPosSide`
  if (!targetPos) {
    const marginRequired = (remainingSize * price) / leverage;
    const fee = remainingSize * price * feeRate;
    const avail = computeAvailableBalance(session);
    if (marginRequired + fee > avail + 1e-6) {
      return {
        error: msg(
          '可用保证金不足（需预留开仓手续费）',
          'Insufficient available margin (including entry fee)'
        ),
      };
    }

    session.walletBalance -= fee;
    const opened: Position = {
      side: targetPosSide,
      size: remainingSize,
      entryPrice: price,
      leverage,
      marginMode: activeMarginMode,
      margin: marginRequired,
      liquidationPrice: 0,
      takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
      takeProfitPct: takeProfit && takeProfit > 0 ? normalizeTpSlPct(takeProfitPct) : undefined,
      stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
      stopLossPct: stopLoss && stopLoss > 0 ? normalizeTpSlPct(stopLossPct) : undefined,
      openedAt: time,
    };
    setPositionSlots(
      session,
      targetPosSide === 'LONG' ? opened : slots.LONG,
      targetPosSide === 'SHORT' ? opened : slots.SHORT
    );
    syncPositionAndOrders(session);

    const trade: TradeRecord = {
      id: uid('trd'),
      time,
      action: 'OPEN',
      side: targetPosSide,
      positionSide: targetPosSide,
      price,
      size: remainingSize,
      fee,
      grossPnl: 0,
      realizedPnl: -fee,
      balanceAfter: session.walletBalance,
      ...(slippageCost && slippageCost > 0
        ? { slippageCost: Number(slippageCost.toFixed(4)) }
        : {}),
    };
    session.trades.push(trade);
    return { trade };
  }

  // B2: Add to existing position on `targetPosSide`
  const addedMargin = (remainingSize * price) / leverage;
  const fee = remainingSize * price * feeRate;
  const avail = computeAvailableBalance(session);
  if (addedMargin + fee > avail + 1e-6) {
    return { error: msg('可用保证金不足，无法加仓', 'Insufficient available margin to add') };
  }

  const totalSize = Number((targetPos.size + remainingSize).toFixed(6));
  const newEntry = (targetPos.size * targetPos.entryPrice + remainingSize * price) / totalSize;
  const totalMargin = targetPos.margin + addedMargin;
  const effectiveLeverage = Math.max(1, Math.round((totalSize * newEntry) / totalMargin));

  session.walletBalance -= fee;
  const updated: Position = {
    ...targetPos,
    size: totalSize,
    entryPrice: newEntry,
    margin: totalMargin,
    leverage: effectiveLeverage,
    takeProfit: takeProfit && takeProfit > 0 ? takeProfit : targetPos.takeProfit,
    takeProfitPct:
      takeProfit && takeProfit > 0 ? normalizeTpSlPct(takeProfitPct) : targetPos.takeProfitPct,
    stopLoss: stopLoss && stopLoss > 0 ? stopLoss : targetPos.stopLoss,
    stopLossPct:
      stopLoss && stopLoss > 0 ? normalizeTpSlPct(stopLossPct) : targetPos.stopLossPct,
  };
  setPositionSlots(
    session,
    targetPosSide === 'LONG' ? updated : slots.LONG,
    targetPosSide === 'SHORT' ? updated : slots.SHORT
  );
  syncPositionAndOrders(session);

  const trade: TradeRecord = {
    id: uid('trd'),
    time,
    action: 'ADD',
    side: targetPosSide,
    positionSide: targetPosSide,
    price,
    size: remainingSize,
    fee,
    grossPnl: 0,
    realizedPnl: -fee,
    balanceAfter: session.walletBalance,
    ...(slippageCost && slippageCost > 0
      ? { slippageCost: Number(slippageCost.toFixed(4)) }
      : {}),
  };
  session.trades.push(trade);
  return { trade };
}

export function placeMarketOrder(
  prevSession: ReplaySession,
  params: {
    side: OrderSide;
    markPrice: number;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
    /** Active 1m bar used when volatilitySlippageEnabled is true */
    currentBar?: Candle | null;
    macroEvents?: MacroEvent[];
  }
): { session: ReplaySession; error?: string; fillPrice?: number; slippageCost?: number } {
  const targetPosSide =
    params.positionSide ?? (params.reduceOnly ? oppositeSide(params.side) : params.side);

  let effectiveFillPrice = params.markPrice;
  let slippageCost = 0;

  if (prevSession.volatilitySlippageEnabled && params.markPrice > 0) {
    const quote = computeVolatilityExecutionCost(
      prevSession.symbol,
      params.currentBar,
      params.macroEvents ?? []
    );
    const adverseDir = params.side === 'LONG' ? 1 : -1;
    effectiveFillPrice = roundAssetPrice(
      Math.max(0.0001, params.markPrice * (1 + adverseDir * quote.totalAdversePct)),
      prevSession.symbol
    );
    slippageCost = Number((Math.abs(effectiveFillPrice - params.markPrice) * params.size).toFixed(4));
  }

  if (params.reduceOnly) {
    const targetPos = getPositionBySide(prevSession, targetPosSide);
    if (!targetPos) {
      return {
        session: prevSession,
        error: msg(
          `当前没有${targetPosSide === 'LONG' ? '多' : '空'}仓可平`,
          `No open ${targetPosSide === 'LONG' ? 'Long' : 'Short'} position to close`
        ),
      };
    }
  } else {
    const err = validateTpSl(targetPosSide, effectiveFillPrice, params.takeProfit, params.stopLoss);
    if (err) return { session: prevSession, error: err };
  }

  const next = structuredClone(prevSession);
  const res = applyFill(next, {
    side: params.side,
    price: effectiveFillPrice,
    size: params.size,
    leverage: params.leverage,
    feeRate: TAKER_FEE_RATE,
    time: next.currentClock,
    takeProfit: params.takeProfit,
    takeProfitPct: params.takeProfitPct,
    stopLoss: params.stopLoss,
    stopLossPct: params.stopLossPct,
    reduceOnly: params.reduceOnly,
    positionSide: targetPosSide,
    slippageCost,
  });

  if (res.error) {
    return { session: prevSession, error: res.error };
  }

  recordEquitySnapshot(next, params.markPrice);
  next.updatedAt = Date.now();
  return { session: next, fillPrice: effectiveFillPrice, slippageCost };
}

export function placeLimitOrder(
  prevSession: ReplaySession,
  params: {
    side: OrderSide;
    price: number;
    markPrice: number;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
    currentBar?: Candle | null;
    macroEvents?: MacroEvent[];
  }
): {
  session: ReplaySession;
  error?: string;
  filledImmediately?: boolean;
  fillPrice?: number;
  slippageCost?: number;
} {
  const {
    side,
    price,
    markPrice,
    size,
    leverage,
    takeProfit,
    takeProfitPct,
    stopLoss,
    stopLossPct,
    reduceOnly,
  } = params;
  if (price <= 0 || size <= 0) {
    return {
      session: prevSession,
      error: msg('请输入有效的委托价格和数量', 'Enter valid limit price and size'),
    };
  }

  const targetPosSide = params.positionSide ?? (reduceOnly ? oppositeSide(side) : side);

  if (reduceOnly) {
    const targetPos = getPositionBySide(prevSession, targetPosSide);
    if (!targetPos) {
      return {
        session: prevSession,
        error: msg(
          `当前无${targetPosSide === 'LONG' ? '多' : '空'}仓，无法提交限价平仓单`,
          `No open ${targetPosSide === 'LONG' ? 'Long' : 'Short'} position for limit close`
        ),
      };
    }

    // Strict logical guard for Limit Close:
    // Close Short (limit buy) MUST be strictly below markPrice; Close Long (limit sell) MUST be strictly above markPrice.
    const msgScale = getPriceScaleFactor(prevSession);
    if (markPrice > 0) {
      const markText = formatDisplayPriceRaw(markPrice, prevSession.symbol, msgScale);
      if (targetPosSide === 'SHORT' && price >= markPrice) {
        return {
          session: prevSession,
          error: msg(
            `限价平空须低于当前市价 (${markText})；反弹止损请设 SL`,
            `Limit Close Short must be below mark (${markText}); use SL for rebound stop`
          ),
        };
      }
      if (targetPosSide === 'LONG' && price <= markPrice) {
        return {
          session: prevSession,
          error: msg(
            `限价平多须高于当前市价 (${markText})；回落止损请设 SL`,
            `Limit Close Long must be above mark (${markText}); use SL for drop stop`
          ),
        };
      }
    }

    const pendingClose = getPendingReduceOnlySize(prevSession, targetPosSide);
    const maxClosable = Number((targetPos.size - pendingClose).toFixed(6));
    const unit = getDisplayBaseUnit(prevSession.symbol, msgScale);
    if (size > maxClosable + 1e-6) {
      const posQtyText = formatDisplayQty(targetPos.size, prevSession.symbol, msgScale);
      const pendQtyText = formatDisplayQty(pendingClose, prevSession.symbol, msgScale);
      const maxQtyText = formatDisplayQty(Math.max(0, maxClosable), prevSession.symbol, msgScale);
      return {
        session: prevSession,
        error: msg(
          `超出可平仓数量：当前持仓 ${posQtyText} ${unit}，已挂平仓单 ${pendQtyText} ${unit}，最多还可挂 ${maxQtyText} ${unit}`,
          `Exceeds closable size: position ${posQtyText} ${unit}, pending ${pendQtyText} ${unit}, max ${maxQtyText} ${unit}`
        ),
      };
    }
  } else {
    if (
      getPositionMode(prevSession) === 'ONE_WAY' &&
      getPositionBySide(prevSession, oppositeSide(targetPosSide))
    ) {
      const oppLabelZh = targetPosSide === 'LONG' ? '空' : '多';
      const oppLabelEn = targetPosSide === 'LONG' ? 'Short' : 'Long';
      return {
        session: prevSession,
        error: msg(
          `单向持仓纪律已开启（禁止多空对锁）：当前持有${oppLabelZh}仓，请先平仓或切换到「平仓」标签挂单`,
          `One-Way Discipline active (hedging disabled): close your ${oppLabelEn} position or use Close tab first`
        ),
      };
    }
    const err = validateTpSl(targetPosSide, price, takeProfit, stopLoss);
    if (err) return { session: prevSession, error: err };
  }

  // Immediate marketable limit order fills as Taker:
  // - When Volatility Spread & Slippage is ON, a limit order only crosses the book if it reaches
  //   Ask (for Buy Limit) or Bid (for Sell Limit). Hanging a limit right at mid/Last stays resting
  //   on the book as a Maker order waiting for half-spread penetration!
  // - When OFF (zero spread), Ask = Bid = markPrice, so price >= markPrice (Buy) or <= markPrice (Sell) fills immediately.
  let isImmediatelyMarketable: boolean;
  if (prevSession.volatilitySlippageEnabled && markPrice > 0) {
    const volQuote = computeVolatilityExecutionCost(
      prevSession.symbol,
      params.currentBar,
      params.macroEvents ?? []
    );
    const askPrice = markPrice * (1 + volQuote.halfSpreadPct);
    const bidPrice = markPrice * (1 - volQuote.halfSpreadPct);
    isImmediatelyMarketable =
      (side === 'LONG' && price >= askPrice - 1e-8) ||
      (side === 'SHORT' && price <= bidPrice + 1e-8);
  } else {
    isImmediatelyMarketable =
      (side === 'LONG' && price >= markPrice) || (side === 'SHORT' && price <= markPrice);
  }

  if (isImmediatelyMarketable) {
    const mktRes = placeMarketOrder(prevSession, {
      side,
      markPrice,
      size,
      leverage,
      takeProfit,
      takeProfitPct,
      stopLoss,
      stopLossPct,
      reduceOnly,
      positionSide: targetPosSide,
      currentBar: params.currentBar,
      macroEvents: params.macroEvents,
    });
    return {
      ...mktRes,
      filledImmediately: !mktRes.error,
    };
  }

  const next = structuredClone(prevSession);
  const reservedMargin = reduceOnly ? 0 : (size * price) / leverage;
  const avail = computeAvailableBalance(next);
  if (reservedMargin > avail + 1e-6) {
    return {
      session: prevSession,
      error: msg('可用保证金不足，无法挂限价单', 'Insufficient available margin for limit order'),
    };
  }

  const order: LimitOrder = {
    id: uid('ord'),
    side,
    price,
    size: Number(size.toFixed(6)),
    leverage,
    reservedMargin,
    reduceOnly,
    positionSide: targetPosSide,
    takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
    takeProfitPct: takeProfit && takeProfit > 0 ? normalizeTpSlPct(takeProfitPct) : undefined,
    stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
    stopLossPct: stopLoss && stopLoss > 0 ? normalizeTpSlPct(stopLossPct) : undefined,
    createdAt: next.currentClock,
  };
  next.openOrders.push(order);
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return { session: next };
}

export function placeConditionalOrder(
  prevSession: ReplaySession,
  params: {
    side: OrderSide;
    triggerPrice: number;
    execType: TriggerExecType;
    /** Execution limit price when execType === 'LIMIT' (defaults to triggerPrice for MARKET) */
    limitPrice?: number;
    markPrice: number;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
  }
): { session: ReplaySession; error?: string } {
  const {
    side,
    execType,
    markPrice,
    size,
    leverage,
    takeProfit,
    takeProfitPct,
    stopLoss,
    stopLossPct,
    reduceOnly,
  } = params;

  const roundedTrigger = roundAssetPrice(params.triggerPrice, prevSession.symbol);
  const roundedExecPrice =
    execType === 'LIMIT'
      ? roundAssetPrice(params.limitPrice ?? params.triggerPrice, prevSession.symbol)
      : roundedTrigger;

  if (!(roundedTrigger > 0) || !(roundedExecPrice > 0) || !(size > 0)) {
    return {
      session: prevSession,
      error: msg('请输入有效的触发价格和数量', 'Enter valid trigger price and size'),
    };
  }
  if (markPrice > 0 && Math.abs(roundedTrigger - markPrice) <= 1e-8) {
    return {
      session: prevSession,
      error: msg(
        '触发价不能等于当前市价，请设为高于或低于现价的突破位',
        'Trigger price cannot equal current mark price — place above or below mark'
      ),
    };
  }

  const triggerDirection: TriggerDirection = roundedTrigger > markPrice ? 'ABOVE' : 'BELOW';
  const targetPosSide = params.positionSide ?? (reduceOnly ? oppositeSide(side) : side);
  const msgScale = getPriceScaleFactor(prevSession);

  if (reduceOnly) {
    const targetPos = getPositionBySide(prevSession, targetPosSide);
    if (!targetPos) {
      return {
        session: prevSession,
        error: msg(
          `当前无${targetPosSide === 'LONG' ? '多' : '空'}仓，无法提交条件平仓单`,
          `No open ${targetPosSide === 'LONG' ? 'Long' : 'Short'} position for conditional close`
        ),
      };
    }
    const pendingClose = getPendingReduceOnlySize(prevSession, targetPosSide);
    const maxClosable = Number((targetPos.size - pendingClose).toFixed(6));
    const unit = getDisplayBaseUnit(prevSession.symbol, msgScale);
    if (size > maxClosable + 1e-6) {
      const maxQtyText = formatDisplayQty(Math.max(0, maxClosable), prevSession.symbol, msgScale);
      return {
        session: prevSession,
        error: msg(
          `超出可平仓数量（最多还可挂 ${maxQtyText} ${unit}）`,
          `Exceeds closable size (max ${maxQtyText} ${unit})`
        ),
      };
    }
  } else {
    if (
      getPositionMode(prevSession) === 'ONE_WAY' &&
      getPositionBySide(prevSession, oppositeSide(targetPosSide))
    ) {
      const oppLabelZh = targetPosSide === 'LONG' ? '空' : '多';
      const oppLabelEn = targetPosSide === 'LONG' ? 'Short' : 'Long';
      return {
        session: prevSession,
        error: msg(
          `单向持仓纪律已开启（禁止多空对锁）：当前持有${oppLabelZh}仓，请先平仓或切换到「平仓」标签`,
          `One-Way Discipline active (hedging disabled): close your ${oppLabelEn} position or use Close tab first`
        ),
      };
    }
    const err = validateTpSl(targetPosSide, roundedExecPrice, takeProfit, stopLoss);
    if (err) return { session: prevSession, error: err };
  }

  const next = structuredClone(prevSession);
  const reservedMargin = reduceOnly ? 0 : (size * roundedExecPrice) / leverage;
  const avail = computeAvailableBalance(next);
  if (reservedMargin > avail + 1e-6) {
    return {
      session: prevSession,
      error: msg('可用保证金不足，无法挂计划委托', 'Insufficient available margin for conditional order'),
    };
  }

  const order: LimitOrder = {
    id: uid('ord'),
    side,
    price: roundedExecPrice,
    triggerPrice: roundedTrigger,
    triggerDirection,
    triggerExecType: execType,
    size: Number(size.toFixed(6)),
    leverage,
    reservedMargin,
    reduceOnly,
    positionSide: targetPosSide,
    takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
    takeProfitPct: takeProfit && takeProfit > 0 ? normalizeTpSlPct(takeProfitPct) : undefined,
    stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
    stopLossPct: stopLoss && stopLoss > 0 ? normalizeTpSlPct(stopLossPct) : undefined,
    createdAt: next.currentClock,
  };
  next.openOrders.push(order);
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return { session: next };
}

/**
 * 1-click atomic Reverse: closes 100% of `side` position at market, then immediately opens
 * an opposite-side position with the same leverage and target size (clamped to affordable margin).
 */
export function reversePosition(
  prevSession: ReplaySession,
  side: OrderSide,
  markPrice: number,
  currentBar?: Candle | null,
  macroEvents?: MacroEvent[]
): {
  session: ReplaySession;
  error?: string;
  closeFillPrice?: number;
  openFillPrice?: number;
  reversedSize?: number;
  closeRealizedPnl?: number;
  totalSlippageCost?: number;
} {
  const pos = getPositionBySide(prevSession, side);
  if (!pos) {
    return { session: prevSession, error: msg('当前没有对应方向的持仓', 'No open position on this side') };
  }
  const oppSide = oppositeSide(side);
  const closeRes = placeMarketOrder(prevSession, {
    side: oppSide,
    positionSide: side,
    markPrice,
    size: pos.size,
    leverage: pos.leverage,
    reduceOnly: true,
    currentBar,
    macroEvents,
  });
  if (closeRes.error) {
    return { session: prevSession, error: closeRes.error };
  }
  const closedTrade = closeRes.session.trades[closeRes.session.trades.length - 1];
  const closeRealizedPnl = closedTrade?.realizedPnl ?? 0;

  // Compute max affordable size on the opposite side after close PnL/fees (reserving adverse slippage if enabled)
  const availAfterClose = computeAvailableBalance(closeRes.session);
  const openVolQuote = prevSession.volatilitySlippageEnabled
    ? computeVolatilityExecutionCost(prevSession.symbol, currentBar, macroEvents)
    : null;
  const worstOpenPrice =
    oppSide === 'LONG' && openVolQuote
      ? markPrice * (1 + openVolQuote.totalAdversePct * 1.05)
      : markPrice;
  const usableForMargin = availAfterClose / (1 + pos.leverage * TAKER_FEE_RATE * 1.15);
  const maxAffordable =
    worstOpenPrice > 0
      ? floorAssetQty((usableForMargin * pos.leverage) / worstOpenPrice, prevSession.symbol)
      : 0;
  const targetReverseSize = Math.min(pos.size, maxAffordable);

  if (targetReverseSize <= 0) {
    return {
      session: closeRes.session,
      closeFillPrice: closeRes.fillPrice,
      closeRealizedPnl,
      totalSlippageCost: closeRes.slippageCost ?? 0,
      error: msg(
        '原仓位已平仓，但可用余额不足以反手开新仓',
        'Original position closed, but available balance is insufficient to open opposite side'
      ),
    };
  }

  const openRes = placeMarketOrder(closeRes.session, {
    side: oppSide,
    positionSide: oppSide,
    markPrice,
    size: targetReverseSize,
    leverage: pos.leverage,
    reduceOnly: false,
    currentBar,
    macroEvents,
  });
  if (openRes.error) {
    return {
      session: closeRes.session,
      closeFillPrice: closeRes.fillPrice,
      closeRealizedPnl,
      totalSlippageCost: closeRes.slippageCost ?? 0,
      error: openRes.error,
    };
  }

  return {
    session: openRes.session,
    closeFillPrice: closeRes.fillPrice,
    openFillPrice: openRes.fillPrice,
    reversedSize: targetReverseSize,
    closeRealizedPnl,
    totalSlippageCost: Number(((closeRes.slippageCost ?? 0) + (openRes.slippageCost ?? 0)).toFixed(4)),
  };
}

/**
 * 1-click atomic Close All: closes every open Long and/or Short position at market price.
 */
export function closeAllPositions(
  prevSession: ReplaySession,
  markPrice: number,
  currentBar?: Candle | null,
  macroEvents?: MacroEvent[]
): {
  session: ReplaySession;
  closedCount: number;
  totalRealizedPnl: number;
  totalSlippageCost: number;
} {
  let cur = prevSession;
  let closedCount = 0;
  let totalRealizedPnl = 0;
  let totalSlippageCost = 0;

  for (const side of ['LONG', 'SHORT'] as OrderSide[]) {
    const pos = getPositionBySide(cur, side);
    if (!pos) continue;
    const res = placeMarketOrder(cur, {
      side: oppositeSide(side),
      positionSide: side,
      markPrice,
      size: pos.size,
      leverage: pos.leverage,
      reduceOnly: true,
      currentBar,
      macroEvents,
    });
    if (!res.error) {
      cur = res.session;
      closedCount += 1;
      const lastTr = cur.trades[cur.trades.length - 1];
      totalRealizedPnl += lastTr?.realizedPnl ?? 0;
      totalSlippageCost += res.slippageCost ?? 0;
    }
  }

  return {
    session: cur,
    closedCount,
    totalRealizedPnl,
    totalSlippageCost: Number(totalSlippageCost.toFixed(4)),
  };
}

export function cancelLimitOrder(prevSession: ReplaySession, orderId: string): ReplaySession {
  const next = structuredClone(prevSession);
  next.openOrders = next.openOrders.filter((o) => o.id !== orderId);
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return next;
}

export interface UpdateLimitOrderParams {
  price?: number;
  triggerPrice?: number;
  size?: number;
  leverage?: number;
  takeProfit?: number | null;
  takeProfitPct?: number;
  stopLoss?: number | null;
  stopLossPct?: number;
}

export function updateLimitOrder(
  prevSession: ReplaySession,
  orderId: string,
  updates: UpdateLimitOrderParams,
  markPrice: number
): { session: ReplaySession; error?: string } {
  const spec = getAssetSpec(prevSession.symbol);
  const idx = prevSession.openOrders.findIndex((o) => o.id === orderId);
  if (idx < 0) {
    return {
      session: prevSession,
      error: msg('该限价委托不存在或已成交', 'Limit order no longer exists'),
    };
  }

  const existing = prevSession.openOrders[idx];
  const isConditional = Boolean(existing.triggerPrice && existing.triggerPrice > 0);
  const roundedTrigger = isConditional
    ? updates.triggerPrice !== undefined
      ? roundAssetPrice(updates.triggerPrice, prevSession.symbol)
      : existing.triggerPrice!
    : undefined;
  const roundedPrice =
    updates.price !== undefined
      ? roundAssetPrice(updates.price, prevSession.symbol)
      : isConditional && existing.triggerExecType === 'MARKET' && roundedTrigger
        ? roundedTrigger
        : existing.price;
  if (!(roundedPrice > 0) || (isConditional && !(roundedTrigger && roundedTrigger > 0))) {
    return {
      session: prevSession,
      error: msg('委托价格无效', 'Invalid limit price'),
    };
  }

  const nextSize =
    updates.size !== undefined ? Number(updates.size.toFixed(6)) : existing.size;
  if (!(nextSize > 0)) {
    return {
      session: prevSession,
      error: msg('委托数量无效', 'Invalid order size'),
    };
  }

  const nextLeverage = existing.reduceOnly
    ? existing.leverage
    : updates.leverage !== undefined
      ? Math.max(1, Math.min(100, Math.round(updates.leverage)))
      : existing.leverage;

  // Prevent accidentally crossing markPrice into immediate market fill (regular limit orders)
  const msgScale = getPriceScaleFactor(prevSession);
  if (markPrice > 0) {
    const markText = formatDisplayPriceRaw(markPrice, prevSession.symbol, msgScale);
    if (isConditional && roundedTrigger) {
      if (Math.abs(roundedTrigger - markPrice) <= 1e-8) {
        return {
          session: prevSession,
          error: msg(
            `计划委托触发价不能等于当前市价 (${markText})，已恢复原价`,
            `Trigger price cannot equal mark (${markText}) — reverted`
          ),
        };
      }
    } else {
      if (existing.side === 'LONG' && roundedPrice >= markPrice) {
        return {
          session: prevSession,
          error: msg(
            `限价买单须低于当前市价 (${markText})，已恢复原价`,
            `Buy limit must stay below mark (${markText}) — reverted`
          ),
        };
      }
      if (existing.side === 'SHORT' && roundedPrice <= markPrice) {
        return {
          session: prevSession,
          error: msg(
            `限价卖单须高于当前市价 (${markText})，已恢复原价`,
            `Sell limit must stay above mark (${markText}) — reverted`
          ),
        };
      }
    }
  }

  const nextTp =
    updates.takeProfit === null
      ? undefined
      : updates.takeProfit !== undefined
        ? updates.takeProfit > 0
          ? updates.takeProfit
          : undefined
        : existing.takeProfit;
  const nextSl =
    updates.stopLoss === null
      ? undefined
      : updates.stopLoss !== undefined
        ? updates.stopLoss > 0
          ? updates.stopLoss
          : undefined
        : existing.stopLoss;
  const nextTpPct = nextTp
    ? updates.takeProfitPct !== undefined
      ? normalizeTpSlPct(updates.takeProfitPct)
      : existing.takeProfitPct
    : undefined;
  const nextSlPct = nextSl
    ? updates.stopLossPct !== undefined
      ? normalizeTpSlPct(updates.stopLossPct)
      : existing.stopLossPct
    : undefined;

  if (existing.reduceOnly) {
    const targetPosSide = getOrderTargetPositionSide(existing);
    const targetPos = getPositionBySide(prevSession, targetPosSide);
    if (!targetPos) {
      return {
        session: prevSession,
        error: msg('对应持仓已不存在，无法修改平仓单', 'Target position no longer exists'),
      };
    }
    const otherPending = Number(
      prevSession.openOrders
        .filter(
          (o) =>
            o.id !== orderId &&
            o.reduceOnly &&
            getOrderTargetPositionSide(o) === targetPosSide
        )
        .reduce((acc, o) => acc + o.size, 0)
        .toFixed(6)
    );
    const maxAllowed = Number((targetPos.size - otherPending).toFixed(6));
    if (nextSize > maxAllowed + 1e-6) {
      const pScale = getPriceScaleFactor(prevSession);
      const dispMax = formatDisplayQty(Math.max(0, maxAllowed), prevSession.symbol, pScale);
      const dispUnit = getDisplayBaseUnit(prevSession.symbol, pScale);
      return {
        session: prevSession,
        error: msg(
          `超出剩余可平仓数量（最多可设 ${dispMax} ${dispUnit}）`,
          `Exceeds remaining closable size (max ${dispMax} ${dispUnit})`
        ),
      };
    }
  } else {
    const tpSlErr = validateTpSl(existing.side, roundedPrice, nextTp, nextSl);
    if (tpSlErr) {
      return { session: prevSession, error: tpSlErr };
    }
  }

  const next = structuredClone(prevSession);
  const target = next.openOrders[idx];
  const nextReservedMargin = target.reduceOnly
    ? 0
    : (nextSize * roundedPrice) / nextLeverage;
  const deltaMargin = nextReservedMargin - target.reservedMargin;
  const avail = computeAvailableBalance(next);
  if (deltaMargin > avail + 1e-6) {
    return {
      session: prevSession,
      error: msg(
        '可用保证金不足，无法应用修改后的委托参数',
        'Insufficient available margin for updated limit order'
      ),
    };
  }

  target.price = roundedPrice;
  if (isConditional && roundedTrigger) {
    target.triggerPrice = roundedTrigger;
    if (markPrice > 0) {
      target.triggerDirection = roundedTrigger > markPrice ? 'ABOVE' : 'BELOW';
    }
  }
  target.size = nextSize;
  target.leverage = nextLeverage;
  target.reservedMargin = nextReservedMargin;
  if (!target.reduceOnly) {
    target.takeProfit = nextTp;
    target.takeProfitPct = nextTpPct;
    target.stopLoss = nextSl;
    target.stopLossPct = nextSlPct;
  }
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return { session: next };
}

export function updateLimitOrderPrice(
  prevSession: ReplaySession,
  orderId: string,
  newPrice: number,
  markPrice: number
): { session: ReplaySession; error?: string } {
  const existing = prevSession.openOrders.find((o) => o.id === orderId);
  if (existing?.triggerPrice && existing.triggerPrice > 0) {
    return updateLimitOrder(
      prevSession,
      orderId,
      existing.triggerExecType === 'LIMIT'
        ? { triggerPrice: newPrice }
        : { triggerPrice: newPrice, price: newPrice },
      markPrice
    );
  }
  return updateLimitOrder(prevSession, orderId, { price: newPrice }, markPrice);
}

export function updatePositionTpSl(
  prevSession: ReplaySession,
  markPrice: number,
  takeProfit?: number,
  stopLoss?: number,
  targetSide?: OrderSide,
  takeProfitPct?: number,
  stopLossPct?: number
): { session: ReplaySession; error?: string } {
  const side = targetSide ?? prevSession.position?.side;
  const pos = side ? getPositionBySide(prevSession, side) : null;
  if (!pos || !side) {
    return { session: prevSession, error: msg('当前没有持仓', 'No active position') };
  }
  const err = validateTpSl(side, markPrice, takeProfit, stopLoss);
  if (err) {
    return { session: prevSession, error: err };
  }
  const next = structuredClone(prevSession);
  const slots = getPositionSlots(next);
  const nextTarget = slots[side];
  if (nextTarget) {
    const resolvedTp = takeProfit && takeProfit > 0 ? takeProfit : undefined;
    const resolvedSl = stopLoss && stopLoss > 0 ? stopLoss : undefined;
    nextTarget.takeProfit = resolvedTp;
    nextTarget.takeProfitPct = resolvedTp
      ? takeProfitPct !== undefined
        ? normalizeTpSlPct(takeProfitPct)
        : nextTarget.takeProfitPct
      : undefined;
    nextTarget.stopLoss = resolvedSl;
    nextTarget.stopLossPct = resolvedSl
      ? stopLossPct !== undefined
        ? normalizeTpSlPct(stopLossPct)
        : nextTarget.stopLossPct
      : undefined;
    setPositionSlots(next, slots.LONG, slots.SHORT);
  }
  next.updatedAt = Date.now();
  return { session: next };
}

export function recordEquitySnapshot(session: ReplaySession, markPrice: number): void {
  const equity = computeAccountEquity(session, markPrice);
  if (equity > session.peakEquity) {
    session.peakEquity = equity;
  }
  const dd = session.peakEquity > 0 ? ((session.peakEquity - equity) / session.peakEquity) * 100 : 0;
  if (dd > session.maxDrawdownPct) {
    session.maxDrawdownPct = dd;
  }

  const hist = session.equityHistory;
  const last = hist[hist.length - 1];
  if (
    !last ||
    session.currentClock - last.time >= 900 ||
    Math.abs(equity - last.equity) / Math.max(1, last.equity) > 0.005
  ) {
    hist.push({
      time: session.currentClock,
      equity,
      balance: session.walletBalance,
      drawdownPct: dd,
    });
  }
}

interface SegmentCandidate {
  kind: 'LIQ' | 'SL' | 'TP' | 'LIMIT' | 'TRIGGER' | 'ALERT';
  /** Execution price before SL/TP adverse slippage */
  price: number;
  /** Mid-price along [curP, endP] where the event triggers (defaults to price) */
  triggerMid?: number;
  positionSide?: OrderSide;
  orderId?: string;
  drawingId?: string;
}

function isPriceInSegment(price: number, pStart: number, pEnd: number): boolean {
  const lo = Math.min(pStart, pEnd);
  const hi = Math.max(pStart, pEnd);
  return price >= lo - 1e-8 && price <= hi + 1e-8;
}

/**
 * Processes a single 1m candle (`bar.time` covers `[bar.time, bar.time + 60)`),
 * stepping `session.currentClock` to `bar.time + 60` and resolving intra-bar limit fills,
 * stop-loss, take-profit, liquidations, price alerts, and upcoming macro calendar triggers.
 */
export function processMinuteBar(
  session: ReplaySession,
  bar: Candle,
  macroEvents: MacroEvent[]
): ReplayTriggerEvent[] {
  const triggers: ReplayTriggerEvent[] = [];
  const nextClock = bar.time + 60;
  const autoPause: AutoPauseConfig = session.autoPause;
  const volQuote = session.volatilitySlippageEnabled
    ? computeVolatilityExecutionCost(session.symbol, bar, macroEvents)
    : null;

  const waypoints =
    bar.close >= bar.open
      ? [bar.open, bar.low, bar.high, bar.close]
      : [bar.open, bar.high, bar.low, bar.close];

  for (let seg = 0; seg < 3; seg++) {
    let curP = waypoints[seg];
    const endP = waypoints[seg + 1];
    let safetyCounter = 0;

    while (safetyCounter++ < 25) {
      const candidates: SegmentCandidate[] = [];
      const activePositions = getActivePositions(session);

      for (const pos of activePositions) {
        // Liquidation check
        if (pos.liquidationPrice > 0) {
          if (pos.side === 'LONG' && Math.min(curP, endP) <= pos.liquidationPrice) {
            const fillP = curP <= pos.liquidationPrice ? curP : pos.liquidationPrice;
            candidates.push({ kind: 'LIQ', price: fillP, positionSide: pos.side });
          } else if (pos.side === 'SHORT' && Math.max(curP, endP) >= pos.liquidationPrice) {
            const fillP = curP >= pos.liquidationPrice ? curP : pos.liquidationPrice;
            candidates.push({ kind: 'LIQ', price: fillP, positionSide: pos.side });
          }
        }
        // Stop-Loss check (when volatilitySlippageEnabled is on, widened Bid/Ask spread can sweep tight stops!)
        if (pos.stopLoss && pos.stopLoss > 0) {
          const halfSpread = volQuote ? volQuote.halfSpreadPct : 0;
          if (pos.side === 'LONG' && Math.min(curP, endP) * (1 - halfSpread) <= pos.stopLoss) {
            const curBid = curP * (1 - halfSpread);
            const triggeredAtStart = curBid <= pos.stopLoss;
            const fillP = triggeredAtStart ? curBid : pos.stopLoss;
            const triggerMid = triggeredAtStart
              ? curP
              : halfSpread > 0
                ? pos.stopLoss / (1 - halfSpread)
                : pos.stopLoss;
            candidates.push({ kind: 'SL', price: fillP, triggerMid, positionSide: pos.side });
          } else if (
            pos.side === 'SHORT' &&
            Math.max(curP, endP) * (1 + halfSpread) >= pos.stopLoss
          ) {
            const curAsk = curP * (1 + halfSpread);
            const triggeredAtStart = curAsk >= pos.stopLoss;
            const fillP = triggeredAtStart ? curAsk : pos.stopLoss;
            const triggerMid = triggeredAtStart
              ? curP
              : halfSpread > 0
                ? pos.stopLoss / (1 + halfSpread)
                : pos.stopLoss;
            candidates.push({ kind: 'SL', price: fillP, triggerMid, positionSide: pos.side });
          }
        }
        // Take-Profit check
        if (pos.takeProfit && pos.takeProfit > 0) {
          if (pos.side === 'LONG' && Math.max(curP, endP) >= pos.takeProfit) {
            const fillP = curP >= pos.takeProfit ? curP : pos.takeProfit;
            candidates.push({ kind: 'TP', price: fillP, positionSide: pos.side });
          } else if (pos.side === 'SHORT' && Math.min(curP, endP) <= pos.takeProfit) {
            const fillP = curP <= pos.takeProfit ? curP : pos.takeProfit;
            candidates.push({ kind: 'TP', price: fillP, positionSide: pos.side });
          }
        }
      }

      // Open Limit & Conditional (Breakout Trigger) Orders check:
      const limitHalfSpread = volQuote ? volQuote.halfSpreadPct : 0;
      for (const ord of session.openOrders) {
        if (ord.triggerPrice && ord.triggerPrice > 0) {
          const dir: TriggerDirection = ord.triggerDirection ?? (ord.side === 'LONG' ? 'ABOVE' : 'BELOW');
          if (dir === 'ABOVE' && Math.max(curP, endP) >= ord.triggerPrice - 1e-8) {
            const hitP = curP >= ord.triggerPrice - 1e-8 ? curP : ord.triggerPrice;
            if (isPriceInSegment(hitP, curP, endP)) {
              candidates.push({
                kind: 'TRIGGER',
                price: hitP,
                triggerMid: hitP,
                orderId: ord.id,
              });
            }
          } else if (dir === 'BELOW' && Math.min(curP, endP) <= ord.triggerPrice + 1e-8) {
            const hitP = curP <= ord.triggerPrice + 1e-8 ? curP : ord.triggerPrice;
            if (isPriceInSegment(hitP, curP, endP)) {
              candidates.push({
                kind: 'TRIGGER',
                price: hitP,
                triggerMid: hitP,
                orderId: ord.id,
              });
            }
          }
          continue;
        }
        if (
          ord.side === 'LONG' &&
          Math.min(curP, endP) * (1 + limitHalfSpread) <= ord.price + 1e-8
        ) {
          const curAsk = curP * (1 + limitHalfSpread);
          if (curAsk <= ord.price + 1e-8) {
            const fillP =
              limitHalfSpread > 0
                ? Math.min(ord.price, roundAssetPrice(curAsk, session.symbol))
                : curP;
            candidates.push({
              kind: 'LIMIT',
              price: fillP,
              triggerMid: curP,
              orderId: ord.id,
            });
          } else {
            const triggerMid =
              limitHalfSpread > 0 ? ord.price / (1 + limitHalfSpread) : ord.price;
            if (isPriceInSegment(triggerMid, curP, endP)) {
              candidates.push({
                kind: 'LIMIT',
                price: ord.price,
                triggerMid,
                orderId: ord.id,
              });
            }
          }
        } else if (
          ord.side === 'SHORT' &&
          Math.max(curP, endP) * (1 - limitHalfSpread) >= ord.price - 1e-8
        ) {
          const curBid = curP * (1 - limitHalfSpread);
          if (curBid >= ord.price - 1e-8) {
            const fillP =
              limitHalfSpread > 0
                ? Math.max(ord.price, roundAssetPrice(curBid, session.symbol))
                : curP;
            candidates.push({
              kind: 'LIMIT',
              price: fillP,
              triggerMid: curP,
              orderId: ord.id,
            });
          } else {
            const triggerMid =
              limitHalfSpread > 0 ? ord.price / (1 - limitHalfSpread) : ord.price;
            if (isPriceInSegment(triggerMid, curP, endP)) {
              candidates.push({
                kind: 'LIMIT',
                price: ord.price,
                triggerMid,
                orderId: ord.id,
              });
            }
          }
        }
      }

      // Price Alerts check
      for (const d of session.drawings) {
        if (d.type === 'hline' && d.isAlert && !d.alertTriggered && d.points[0]) {
          const alertP = d.points[0].price;
          if (isPriceInSegment(alertP, curP, endP)) {
            candidates.push({ kind: 'ALERT', price: alertP, drawingId: d.id });
          }
        }
      }

      if (candidates.length === 0) break;

      // Pick the candidate closest to curP along the mid-price path
      candidates.sort(
        (a, b) =>
          Math.abs((a.triggerMid ?? a.price) - curP) -
          Math.abs((b.triggerMid ?? b.price) - curP)
      );
      const hit = candidates[0];

      const spec = getAssetSpec(session.symbol);
      const displayScale = getPriceScaleFactor(session);
      const fmtP = (v: number) => formatDisplayPriceRaw(v, session.symbol, displayScale);
      const priceSuffix = displayScale !== 1 ? '' : ` ${spec.quoteUnit}`;
      const qtyUnit = getDisplayBaseUnit(session.symbol, displayScale);

      if (hit.kind === 'LIQ' && hit.positionSide) {
        const hitPos = getPositionBySide(session, hit.positionSide);
        if (hitPos) {
          const oppSide = oppositeSide(hitPos.side);
          const origLiq = hitPos.liquidationPrice;
          const isGapFill = Math.abs(hit.price - origLiq) > 1e-4;
          const posMode: MarginMode = hitPos.marginMode ?? session.marginMode ?? 'ISOLATED';
          const modeLabel = posMode === 'CROSS' ? msg('全仓', 'Cross') : msg('逐仓', 'Isolated');
          const sideLabel = hitPos.side === 'LONG' ? msg('多仓', 'Long') : msg('空仓', 'Short');

          // In Cross mode with both hedged legs open, liquidate the opposite leg first at hit.price
          if (posMode === 'CROSS') {
            const hedgedOther = getPositionBySide(session, oppSide);
            if (hedgedOther) {
              applyFill(session, {
                side: hitPos.side,
                positionSide: oppSide,
                price: hit.price,
                size: hedgedOther.size,
                leverage: hedgedOther.leverage,
                feeRate: TAKER_FEE_RATE,
                time: nextClock,
                forcedAction: 'LIQUIDATION',
                reduceOnly: true,
                skipCrossWipeCap: true,
              });
            }
          }

          applyFill(session, {
            side: oppSide,
            positionSide: hitPos.side,
            price: hit.price,
            size: hitPos.size,
            leverage: hitPos.leverage,
            feeRate: TAKER_FEE_RATE,
            time: nextClock,
            forcedAction: 'LIQUIDATION',
            reduceOnly: true,
          });
          triggers.push({
            type: 'LIQUIDATED',
            time: nextClock,
            message: isGapFill
              ? msg(
                  `${modeLabel}${sideLabel}跳空强平（按开盘价成交）@ ${fmtP(hit.price)}${priceSuffix}`,
                  `${modeLabel} ${sideLabel} liquidated on gap open @ ${fmtP(hit.price)}${priceSuffix}`
                )
              : msg(
                  `${modeLabel}${sideLabel}已触发强平 @ ${fmtP(hit.price)}${priceSuffix}`,
                  `${modeLabel} ${sideLabel} liquidated @ ${fmtP(hit.price)}${priceSuffix}`
                ),
            shouldPause: true,
          });
        }
      } else if (hit.kind === 'SL' && hit.positionSide) {
        const hitPos = getPositionBySide(session, hit.positionSide);
        if (hitPos) {
          const oppSide = oppositeSide(hitPos.side);
          const origSl = hitPos.stopLoss ?? hit.price;
          const slPct = hitPos.stopLossPct && hitPos.stopLossPct < 100 ? hitPos.stopLossPct : 100;
          const minQty = Math.pow(10, -spec.qtyDecimals);
          const triggerSize =
            slPct >= 100
              ? hitPos.size
              : Math.min(
                  hitPos.size,
                  Math.max(floorAssetQty((hitPos.size * slPct) / 100, session.symbol), minQty)
                );
          const isPartial = triggerSize < hitPos.size - 1e-6;
          const isGapFill = Math.abs(hit.price - origSl) > 1e-4;
          let execPrice = hit.price;
          let slipCost = 0;
          if (volQuote && volQuote.slippagePct > 0) {
            const adverseDir = hitPos.side === 'LONG' ? -1 : 1;
            const rawSlipped = hit.price * (1 + adverseDir * volQuote.slippagePct);
            const bandLo = bar.low * 0.994;
            const bandHi = bar.high * 1.006;
            execPrice = roundAssetPrice(
              Math.max(bandLo, Math.min(bandHi, rawSlipped)),
              session.symbol
            );
            slipCost = Number((Math.abs(execPrice - origSl) * triggerSize).toFixed(4));
          }
          const sideLabel = hitPos.side === 'LONG' ? msg('多仓', 'Long') : msg('空仓', 'Short');
          const pctLabelZh = isPartial ? `部分止损 (${slPct}%)` : '止损';
          const pctLabelEn = isPartial ? `Partial SL (${slPct}%)` : 'Stop Loss';
          const slipNoteZh =
            slipCost >= 0.01 ? `（滑点 -${slipCost.toFixed(2)} ${spec.quoteUnit}）` : '';
          const slipNoteEn =
            slipCost >= 0.01 ? ` (slippage -${slipCost.toFixed(2)} ${spec.quoteUnit})` : '';
          applyFill(session, {
            side: oppSide,
            positionSide: hitPos.side,
            price: execPrice,
            size: triggerSize,
            leverage: hitPos.leverage,
            feeRate: TAKER_FEE_RATE,
            time: nextClock,
            forcedAction: 'SL',
            reduceOnly: true,
            slippageCost: slipCost,
          });
          // Clear the fired SL leg on any remaining position so it does not re-trigger
          const remPos = getPositionBySide(session, hitPos.side);
          if (remPos) {
            remPos.stopLoss = undefined;
            remPos.stopLossPct = undefined;
          }
          triggers.push({
            type: 'SL_HIT',
            time: nextClock,
            message: isGapFill
              ? msg(
                  `${sideLabel}${pctLabelZh}已触发（跳空按开盘价成交）@ ${fmtP(execPrice)}${priceSuffix}（原止损 ${fmtP(origSl)}）${slipNoteZh}`,
                  `${sideLabel} ${pctLabelEn} triggered (Gap fill at open) @ ${fmtP(execPrice)}${priceSuffix} (SL ${fmtP(origSl)})${slipNoteEn}`
                )
              : msg(
                  `${sideLabel}${pctLabelZh}已触发 @ ${fmtP(execPrice)}${priceSuffix}${slipNoteZh}`,
                  `${sideLabel} ${pctLabelEn} triggered @ ${fmtP(execPrice)}${priceSuffix}${slipNoteEn}`
                ),
            shouldPause: autoPause.onTpSl || isGapFill,
            realizedPnl: session.trades[session.trades.length - 1]?.realizedPnl,
          });
        }
      } else if (hit.kind === 'TP' && hit.positionSide) {
        const hitPos = getPositionBySide(session, hit.positionSide);
        if (hitPos) {
          const oppSide = oppositeSide(hitPos.side);
          const origTp = hitPos.takeProfit ?? hit.price;
          const tpPct =
            hitPos.takeProfitPct && hitPos.takeProfitPct < 100 ? hitPos.takeProfitPct : 100;
          const minQty = Math.pow(10, -spec.qtyDecimals);
          const triggerSize =
            tpPct >= 100
              ? hitPos.size
              : Math.min(
                  hitPos.size,
                  Math.max(floorAssetQty((hitPos.size * tpPct) / 100, session.symbol), minQty)
                );
          const isPartial = triggerSize < hitPos.size - 1e-6;
          const isGapFill = Math.abs(hit.price - origTp) > 1e-4;
          let execPrice = hit.price;
          let slipCost = 0;
          if (volQuote && volQuote.slippagePct > 0) {
            const adverseDir = hitPos.side === 'LONG' ? -1 : 1;
            const rawSlipped = hit.price * (1 + adverseDir * volQuote.slippagePct * 0.5);
            const bandLo = bar.low * 0.994;
            const bandHi = bar.high * 1.006;
            execPrice = roundAssetPrice(
              Math.max(bandLo, Math.min(bandHi, rawSlipped)),
              session.symbol
            );
            slipCost = Number((Math.abs(execPrice - origTp) * triggerSize).toFixed(4));
          }
          const sideLabel = hitPos.side === 'LONG' ? msg('多仓', 'Long') : msg('空仓', 'Short');
          const pctLabelZh = isPartial ? `部分止盈 (${tpPct}%)` : '止盈';
          const pctLabelEn = isPartial ? `Partial TP (${tpPct}%)` : 'Take Profit';
          const slipNoteZh =
            slipCost >= 0.01 ? `（滑点 -${slipCost.toFixed(2)} ${spec.quoteUnit}）` : '';
          const slipNoteEn =
            slipCost >= 0.01 ? ` (slippage -${slipCost.toFixed(2)} ${spec.quoteUnit})` : '';
          applyFill(session, {
            side: oppSide,
            positionSide: hitPos.side,
            price: execPrice,
            size: triggerSize,
            leverage: hitPos.leverage,
            feeRate: TAKER_FEE_RATE,
            time: nextClock,
            forcedAction: 'TP',
            reduceOnly: true,
            slippageCost: slipCost,
          });
          // Clear the fired TP leg on any remaining position so it does not re-trigger
          const remPos = getPositionBySide(session, hitPos.side);
          if (remPos) {
            remPos.takeProfit = undefined;
            remPos.takeProfitPct = undefined;
          }
          triggers.push({
            type: 'TP_HIT',
            time: nextClock,
            message: isGapFill
              ? msg(
                  `${sideLabel}${pctLabelZh}已触发（跳空按开盘价成交）@ ${fmtP(execPrice)}${priceSuffix}${slipNoteZh}`,
                  `${sideLabel} ${pctLabelEn} triggered (Gap fill at open) @ ${fmtP(execPrice)}${priceSuffix}${slipNoteEn}`
                )
              : msg(
                  `${sideLabel}${pctLabelZh}已触发 @ ${fmtP(execPrice)}${priceSuffix}${slipNoteZh}`,
                  `${sideLabel} ${pctLabelEn} triggered @ ${fmtP(execPrice)}${priceSuffix}${slipNoteEn}`
                ),
            shouldPause: autoPause.onTpSl,
            realizedPnl: session.trades[session.trades.length - 1]?.realizedPnl,
          });
        }
      } else if (hit.kind === 'TRIGGER' && hit.orderId) {
        const idx = session.openOrders.findIndex((o) => o.id === hit.orderId);
        if (idx >= 0) {
          const [ord] = session.openOrders.splice(idx, 1);
          const execType: TriggerExecType = ord.triggerExecType ?? 'MARKET';
          if (execType === 'LIMIT') {
            // Convert conditional Stop-Limit into an active Limit order evaluated on the remaining path
            const activatedLimit: LimitOrder = {
              ...ord,
              triggerPrice: undefined,
              triggerDirection: undefined,
              triggerExecType: undefined,
            };
            session.openOrders.push(activatedLimit);
            triggers.push({
              type: 'ORDER_FILLED',
              time: nextClock,
              message: msg(
                `条件委托已触发（触发价 ${fmtP(hit.price)}），转为限价单 @ ${fmtP(ord.price)}`,
                `Conditional order triggered @ ${fmtP(hit.price)} — live Limit @ ${fmtP(ord.price)}`
              ),
              shouldPause: false,
            });
          } else {
            // Stop-Market executes immediately as Taker (with dynamic spread & slippage if enabled)
            let execPrice = hit.price;
            let slipCost = 0;
            if (volQuote && volQuote.totalAdversePct > 0) {
              const adverseDir = ord.side === 'LONG' ? 1 : -1;
              const rawSlipped = hit.price * (1 + adverseDir * volQuote.totalAdversePct);
              const bandLo = bar.low * 0.994;
              const bandHi = bar.high * 1.006;
              execPrice = roundAssetPrice(
                Math.max(bandLo, Math.min(bandHi, rawSlipped)),
                session.symbol
              );
              slipCost = Number((Math.abs(execPrice - hit.price) * ord.size).toFixed(4));
            }
            const res = applyFill(session, {
              side: ord.side,
              positionSide: getOrderTargetPositionSide(ord),
              price: execPrice,
              size: ord.size,
              leverage: ord.leverage,
              feeRate: TAKER_FEE_RATE,
              time: nextClock,
              takeProfit: ord.takeProfit,
              takeProfitPct: ord.takeProfitPct,
              stopLoss: ord.stopLoss,
              stopLossPct: ord.stopLossPct,
              reduceOnly: ord.reduceOnly,
              slippageCost: slipCost,
            });
            if (!res.error) {
              const label = ord.reduceOnly
                ? ord.side === 'SHORT'
                  ? msg('条件市价平多成交', 'Stop Market Close Long filled')
                  : msg('条件市价平空成交', 'Stop Market Close Short filled')
                : ord.side === 'LONG'
                  ? msg('突破追多条件单成交', 'Stop Market Long filled')
                  : msg('破位追空条件单成交', 'Stop Market Short filled');
              const slipNoteZh =
                slipCost >= 0.01 ? `（滑点 -${slipCost.toFixed(2)} ${spec.quoteUnit}）` : '';
              const slipNoteEn =
                slipCost >= 0.01 ? ` (slip -${slipCost.toFixed(2)} ${spec.quoteUnit})` : '';
              triggers.push({
                type: 'ORDER_FILLED',
                time: nextClock,
                message: `${label}: ${formatDisplayQty(ord.size, session.symbol, displayScale)} ${qtyUnit} @ ${fmtP(execPrice)}${slipNoteZh || slipNoteEn ? msg(slipNoteZh, slipNoteEn) : ''}`,
                shouldPause: autoPause.onOrderFill,
                realizedPnl: ord.reduceOnly
                  ? session.trades[session.trades.length - 1]?.realizedPnl
                  : undefined,
              });
            }
          }
        }
      } else if (hit.kind === 'LIMIT' && hit.orderId) {
        const idx = session.openOrders.findIndex((o) => o.id === hit.orderId);
        if (idx >= 0) {
          const [ord] = session.openOrders.splice(idx, 1);
          const fillPrice = hit.price;
          const res = applyFill(session, {
            side: ord.side,
            positionSide: getOrderTargetPositionSide(ord),
            price: fillPrice,
            size: ord.size,
            leverage: ord.leverage,
            feeRate: MAKER_FEE_RATE,
            time: nextClock,
            takeProfit: ord.takeProfit,
            takeProfitPct: ord.takeProfitPct,
            stopLoss: ord.stopLoss,
            stopLossPct: ord.stopLossPct,
            reduceOnly: ord.reduceOnly,
          });
          if (!res.error) {
            const label = ord.reduceOnly
              ? ord.side === 'SHORT'
                ? msg('限价平多成交', 'Limit Close Long filled')
                : msg('限价平空成交', 'Limit Close Short filled')
              : ord.side === 'LONG'
                ? msg('限价买入/做多成交', 'Limit Long filled')
                : msg('限价卖出/做空成交', 'Limit Short filled');
            triggers.push({
              type: 'ORDER_FILLED',
              time: nextClock,
              message: `${label}: ${formatDisplayQty(ord.size, session.symbol, displayScale)} ${qtyUnit} @ ${fmtP(fillPrice)}`,
              shouldPause: autoPause.onOrderFill,
              realizedPnl: ord.reduceOnly
                ? session.trades[session.trades.length - 1]?.realizedPnl
                : undefined,
            });
          }
        }
      } else if (hit.kind === 'ALERT' && hit.drawingId) {
        const d: DrawingItem | undefined = session.drawings.find((item) => item.id === hit.drawingId);
        if (d) {
          d.alertTriggered = true;
          triggers.push({
            type: 'ALERT_CROSSED',
            time: nextClock,
            message: msg(
              `价格触碰预警线 @ ${fmtP(hit.price)}${priceSuffix}`,
              `Price alert hit @ ${fmtP(hit.price)}${priceSuffix}`
            ),
            shouldPause: autoPause.onPriceAlert,
          });
        }
      }

      curP = hit.triggerMid ?? hit.price;
    }
  }

  session.currentClock = nextClock;

  // Macro Economic Calendar checks (only if user opted in)
  if (session.calendarEnabled && macroEvents.length > 0) {
    for (const ev of macroEvents) {
      const warnKey = `warn_${ev.id}`;
      const relKey = `rel_${ev.id}`;
      if (
        ev.impact === 3 &&
        nextClock >= ev.time - 900 &&
        nextClock < ev.time &&
        !session.notifiedMacroIds.includes(warnKey)
      ) {
        session.notifiedMacroIds.push(warnKey);
        triggers.push({
          type: 'MACRO_UPCOMING',
          time: nextClock,
          message: msg(
            `宏观预警：15分钟内即将公布【${ev.title}】(预期 ${ev.forecast})`,
            `Macro Alert: ${ev.title} in 15m (Forecast ${ev.forecast})`
          ),
          shouldPause: autoPause.onMacroEvent,
        });
      }
      if (
        nextClock >= ev.time &&
        nextClock <= ev.time + 300 &&
        !session.notifiedMacroIds.includes(relKey)
      ) {
        session.notifiedMacroIds.push(relKey);
        triggers.push({
          type: 'MACRO_RELEASED',
          time: nextClock,
          message: msg(
            `数据公布：【${ev.title}】公布值 ${ev.actual} (预期 ${ev.forecast} / 前值 ${ev.previous})`,
            `Released: ${ev.title} — Actual ${ev.actual} (Est. ${ev.forecast} / Prev. ${ev.previous})`
          ),
          shouldPause: false,
        });
      }
    }
  }

  recordEquitySnapshot(session, bar.close);

  if (session.currentClock >= session.endTime) {
    session.status = 'COMPLETED';
  }

  return triggers;
}
