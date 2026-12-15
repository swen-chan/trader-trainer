import {
  AutoPauseConfig,
  Candle,
  DrawingItem,
  LimitOrder,
  MacroEvent,
  MarginMode,
  OrderSide,
  Position,
  ReplaySession,
  ReplayTriggerEvent,
  TradeAction,
  TradeRecord,
} from '../types/trading';
import { getAssetSpec, roundAssetPrice } from '../data/assets';

export const MAKER_FEE_RATE = 0.0002; // 0.02%
export const TAKER_FEE_RATE = 0.0005; // 0.05%
export const MAINT_MARGIN_RATE = 0.004; // 0.4%
export const WEEKEND_GAP_SECONDS = 12 * 3600; // >= 12h gap distinguishes weekend/holiday closure from 1h daily rollover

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

export function computeUnrealizedPnl(position: Position | null, markPrice: number): number {
  if (!position || markPrice <= 0) return 0;
  const dir = position.side === 'LONG' ? 1 : -1;
  return (markPrice - position.entryPrice) * position.size * dir;
}

export function computeAccountEquity(session: ReplaySession, markPrice: number): number {
  return Math.max(0, session.walletBalance + computeUnrealizedPnl(session.position, markPrice));
}

export function computeAvailableBalance(session: ReplaySession): number {
  const posMargin = session.position?.margin ?? 0;
  const orderMargin = session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0);
  return Math.max(0, session.walletBalance - posMargin - orderMargin);
}

export function getPendingReduceOnlySize(session: ReplaySession): number {
  if (!session.position) return 0;
  const oppSide: OrderSide = session.position.side === 'LONG' ? 'SHORT' : 'LONG';
  return Number(
    session.openOrders
      .filter((o) => o.reduceOnly && o.side === oppSide)
      .reduce((acc, o) => acc + o.size, 0)
      .toFixed(6)
  );
}

/**
 * Keeps Reduce-Only close orders synchronized with active position size
 * and dynamically updates Cross Margin liquidation price whenever account balance or orders change.
 */
export function syncPositionAndOrders(session: ReplaySession): void {
  const pos = session.position;

  if (!pos) {
    // Auto-cancel any orphaned reduce-only close orders once position is flat
    session.openOrders = session.openOrders.filter((o) => !o.reduceOnly);
    return;
  }

  const oppSide: OrderSide = pos.side === 'LONG' ? 'SHORT' : 'LONG';
  let remainingClosable = pos.size;
  const cleanedOrders: LimitOrder[] = [];

  for (const ord of session.openOrders) {
    if (!ord.reduceOnly) {
      cleanedOrders.push(ord);
      continue;
    }
    if (ord.side !== oppSide) {
      // Position reversed direction; drop stale reduce-only order
      continue;
    }
    if (remainingClosable <= 1e-6) {
      continue;
    }
    const clampedSize = Number(Math.min(ord.size, remainingClosable).toFixed(6));
    if (clampedSize > 0) {
      cleanedOrders.push({ ...ord, size: clampedSize });
      remainingClosable = Number((remainingClosable - clampedSize).toFixed(6));
    }
  }
  session.openOrders = cleanedOrders;

  const mode: MarginMode = pos.marginMode ?? session.marginMode ?? 'ISOLATED';
  if (mode === 'CROSS') {
    const lockedOrderMargin = session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0);
    const crossBacking = Math.max(pos.margin, session.walletBalance - lockedOrderMargin);
    pos.liquidationPrice = computeLiquidationPrice(
      pos.side,
      pos.entryPrice,
      pos.leverage,
      'CROSS',
      pos.size,
      crossBacking
    );
  } else {
    pos.liquidationPrice = computeLiquidationPrice(pos.side, pos.entryPrice, pos.leverage, 'ISOLATED');
  }
}

export function setSessionMarginMode(
  prevSession: ReplaySession,
  mode: MarginMode
): { session: ReplaySession; error?: string } {
  if ((prevSession.marginMode ?? 'ISOLATED') === mode) {
    return { session: prevSession };
  }
  if (prevSession.position || prevSession.openOrders.length > 0) {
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
    stopLoss?: number;
    forcedAction?: 'TP' | 'SL' | 'LIQUIDATION';
    reduceOnly?: boolean;
  }
): { error?: string; trade?: TradeRecord } {
  const { side, price, leverage, feeRate, time, takeProfit, stopLoss, forcedAction, reduceOnly } = params;
  const remainingSize = Number(params.size.toFixed(6));
  if (remainingSize <= 0 || price <= 0) {
    return { error: msg('下单数量或价格无效', 'Invalid order size or price') };
  }

  const activeMarginMode: MarginMode = session.marginMode ?? 'ISOLATED';
  const pos = session.position;

  // Case 1: No current position
  if (!pos) {
    if (reduceOnly) {
      return { error: msg('当前无持仓可平', 'No open position to reduce') };
    }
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
    session.position = {
      side,
      size: remainingSize,
      entryPrice: price,
      leverage,
      marginMode: activeMarginMode,
      margin: marginRequired,
      liquidationPrice: 0,
      takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
      stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
      openedAt: time,
    };

    syncPositionAndOrders(session);

    const trade: TradeRecord = {
      id: uid('trd'),
      time,
      action: 'OPEN',
      side,
      price,
      size: remainingSize,
      fee,
      grossPnl: 0,
      realizedPnl: -fee,
      balanceAfter: session.walletBalance,
    };
    session.trades.push(trade);
    return { trade };
  }

  // Case 2: Same direction -> Add to position
  if (pos.side === side) {
    if (reduceOnly) {
      return {
        error: msg(
          '只减仓委托方向与当前持仓相同，已忽略',
          'Reduce-Only order matches current position side'
        ),
      };
    }
    const addedMargin = (remainingSize * price) / leverage;
    const fee = remainingSize * price * feeRate;
    const avail = computeAvailableBalance(session);
    if (addedMargin + fee > avail + 1e-6) {
      return { error: msg('可用保证金不足，无法加仓', 'Insufficient available margin to add') };
    }

    const totalSize = Number((pos.size + remainingSize).toFixed(6));
    const newEntry = (pos.size * pos.entryPrice + remainingSize * price) / totalSize;
    const totalMargin = pos.margin + addedMargin;
    const effectiveLeverage = Math.max(1, Math.round((totalSize * newEntry) / totalMargin));

    session.walletBalance -= fee;
    session.position = {
      ...pos,
      size: totalSize,
      entryPrice: newEntry,
      margin: totalMargin,
      leverage: effectiveLeverage,
      takeProfit: takeProfit && takeProfit > 0 ? takeProfit : pos.takeProfit,
      stopLoss: stopLoss && stopLoss > 0 ? stopLoss : pos.stopLoss,
    };

    syncPositionAndOrders(session);

    const trade: TradeRecord = {
      id: uid('trd'),
      time,
      action: 'ADD',
      side,
      price,
      size: remainingSize,
      fee,
      grossPnl: 0,
      realizedPnl: -fee,
      balanceAfter: session.walletBalance,
    };
    session.trades.push(trade);
    return { trade };
  }

  // Case 3: Opposite direction -> Close, Partial Close, or Reverse
  const closeSize = Math.min(pos.size, remainingSize);
  const excessSize = reduceOnly ? 0 : Number((remainingSize - closeSize).toFixed(6));
  const dir = pos.side === 'LONG' ? 1 : -1;

  let grossPnl = (price - pos.entryPrice) * closeSize * dir;
  let closeFee = closeSize * price * feeRate;

  // On liquidation: Isolated loses allocated pos.margin; Cross loses entire unreserved backing balance
  if (forcedAction === 'LIQUIDATION') {
    const posMode: MarginMode = pos.marginMode ?? activeMarginMode;
    if (posMode === 'CROSS') {
      const lockedOrderMargin = session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0);
      const crossLoss = Math.max(pos.margin, session.walletBalance - lockedOrderMargin);
      grossPnl = -crossLoss + closeFee;
    } else {
      grossPnl = -pos.margin + closeFee;
    }
  }

  const netClosePnl = grossPnl - closeFee;
  session.walletBalance = Math.max(0, session.walletBalance + netClosePnl);

  const remainingPosSize = Number((pos.size - closeSize).toFixed(6));
  let action: TradeAction = forcedAction ?? (remainingPosSize > 0 ? 'PARTIAL_CLOSE' : 'CLOSE');

  if (remainingPosSize > 0) {
    const ratio = remainingPosSize / pos.size;
    session.position = {
      ...pos,
      size: remainingPosSize,
      margin: pos.margin * ratio,
    };
  } else {
    session.position = null;
  }

  // If reversing into opposite direction with leftover size
  if (excessSize > 0 && !forcedAction) {
    const revMargin = (excessSize * price) / leverage;
    const revFee = excessSize * price * feeRate;
    const avail = computeAvailableBalance(session);
    if (revMargin + revFee <= avail + 1e-6) {
      session.walletBalance -= revFee;
      closeFee += revFee;
      action = 'REVERSE';
      session.position = {
        side,
        size: excessSize,
        entryPrice: price,
        leverage,
        marginMode: activeMarginMode,
        margin: revMargin,
        liquidationPrice: 0,
        takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
        stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
        openedAt: time,
      };
    }
  }

  syncPositionAndOrders(session);

  const executedTotalSize = excessSize > 0 && action === 'REVERSE' ? closeSize + excessSize : closeSize;
  const trade: TradeRecord = {
    id: uid('trd'),
    time,
    action,
    side,
    price,
    size: executedTotalSize,
    fee: closeFee,
    grossPnl,
    realizedPnl: grossPnl - closeFee,
    balanceAfter: session.walletBalance,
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
    stopLoss?: number;
    reduceOnly?: boolean;
  }
): { session: ReplaySession; error?: string } {
  if (params.reduceOnly) {
    if (!prevSession.position) {
      return { session: prevSession, error: msg('当前没有持仓可平', 'No open position to close') };
    }
    if (prevSession.position.side === params.side) {
      return {
        session: prevSession,
        error: msg(
          '只减仓方向须与当前持仓相反（多仓请卖空平仓，空仓请买多平仓）',
          'Reduce-Only side must oppose your current position'
        ),
      };
    }
  } else {
    const err = validateTpSl(params.side, params.markPrice, params.takeProfit, params.stopLoss);
    if (err) return { session: prevSession, error: err };
  }

  const next = structuredClone(prevSession);
  const res = applyFill(next, {
    side: params.side,
    price: params.markPrice,
    size: params.size,
    leverage: params.leverage,
    feeRate: TAKER_FEE_RATE,
    time: next.currentClock,
    takeProfit: params.takeProfit,
    stopLoss: params.stopLoss,
    reduceOnly: params.reduceOnly,
  });

  if (res.error) {
    return { session: prevSession, error: res.error };
  }

  recordEquitySnapshot(next, params.markPrice);
  next.updatedAt = Date.now();
  return { session: next };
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
    stopLoss?: number;
    reduceOnly?: boolean;
  }
): { session: ReplaySession; error?: string } {
  const { side, price, markPrice, size, leverage, takeProfit, stopLoss, reduceOnly } = params;
  if (price <= 0 || size <= 0) {
    return {
      session: prevSession,
      error: msg('请输入有效的委托价格和数量', 'Enter valid limit price and size'),
    };
  }

  if (reduceOnly) {
    if (!prevSession.position) {
      return {
        session: prevSession,
        error: msg('当前无持仓，无法提交限价平仓单', 'No open position for limit close'),
      };
    }
    if (prevSession.position.side === side) {
      return {
        session: prevSession,
        error: msg(
          '限价平仓方向须与当前持仓相反（多仓请卖空，空仓请买多）',
          'Limit close side must oppose your current position'
        ),
      };
    }
    const pendingClose = getPendingReduceOnlySize(prevSession);
    const maxClosable = Number((prevSession.position.size - pendingClose).toFixed(6));
    const unit = getAssetSpec(prevSession.symbol).baseUnit;
    if (size > maxClosable + 1e-6) {
      return {
        session: prevSession,
        error: msg(
          `超出可平仓数量：当前持仓 ${prevSession.position.size} ${unit}，已挂平仓单 ${pendingClose} ${unit}，最多还可挂 ${Math.max(0, maxClosable)} ${unit}`,
          `Exceeds closable size: position ${prevSession.position.size} ${unit}, pending ${pendingClose} ${unit}, max ${Math.max(0, maxClosable)} ${unit}`
        ),
      };
    }
  } else {
    const err = validateTpSl(side, price, takeProfit, stopLoss);
    if (err) return { session: prevSession, error: err };
  }

  // Immediate marketable limit order fills as Taker at markPrice
  const isImmediatelyMarketable =
    (side === 'LONG' && price >= markPrice) || (side === 'SHORT' && price <= markPrice);

  if (isImmediatelyMarketable) {
    return placeMarketOrder(prevSession, {
      side,
      markPrice,
      size,
      leverage,
      takeProfit,
      stopLoss,
      reduceOnly,
    });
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
    takeProfit: takeProfit && takeProfit > 0 ? takeProfit : undefined,
    stopLoss: stopLoss && stopLoss > 0 ? stopLoss : undefined,
    createdAt: next.currentClock,
  };
  next.openOrders.push(order);
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return { session: next };
}

export function cancelLimitOrder(prevSession: ReplaySession, orderId: string): ReplaySession {
  const next = structuredClone(prevSession);
  next.openOrders = next.openOrders.filter((o) => o.id !== orderId);
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return next;
}

export function updateLimitOrderPrice(
  prevSession: ReplaySession,
  orderId: string,
  newPrice: number,
  markPrice: number
): { session: ReplaySession; error?: string } {
  const spec = getAssetSpec(prevSession.symbol);
  const roundedPrice = roundAssetPrice(newPrice, prevSession.symbol);
  if (!(roundedPrice > 0)) {
    return {
      session: prevSession,
      error: msg('委托价格无效', 'Invalid limit price'),
    };
  }

  const idx = prevSession.openOrders.findIndex((o) => o.id === orderId);
  if (idx < 0) {
    return {
      session: prevSession,
      error: msg('该限价委托不存在或已成交', 'Limit order no longer exists'),
    };
  }

  const existing = prevSession.openOrders[idx];

  // Prevent accidentally dragging a resting limit order across markPrice into immediate market fill
  if (markPrice > 0) {
    const markText = markPrice.toFixed(spec.priceDecimals);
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

  if (!existing.reduceOnly) {
    const tpSlErr = validateTpSl(
      existing.side,
      roundedPrice,
      existing.takeProfit,
      existing.stopLoss
    );
    if (tpSlErr) {
      return { session: prevSession, error: tpSlErr };
    }
  }

  const next = structuredClone(prevSession);
  const target = next.openOrders[idx];
  const nextReservedMargin = target.reduceOnly
    ? 0
    : (target.size * roundedPrice) / target.leverage;
  const deltaMargin = nextReservedMargin - target.reservedMargin;
  const avail = computeAvailableBalance(next);
  if (deltaMargin > avail + 1e-6) {
    return {
      session: prevSession,
      error: msg('可用保证金不足，无法调高该挂单价格', 'Insufficient margin for higher limit price'),
    };
  }

  target.price = roundedPrice;
  target.reservedMargin = nextReservedMargin;
  syncPositionAndOrders(next);
  next.updatedAt = Date.now();
  return { session: next };
}

export function updatePositionTpSl(
  prevSession: ReplaySession,
  markPrice: number,
  takeProfit?: number,
  stopLoss?: number
): { session: ReplaySession; error?: string } {
  if (!prevSession.position) {
    return { session: prevSession, error: msg('当前没有持仓', 'No active position') };
  }
  const err = validateTpSl(prevSession.position.side, markPrice, takeProfit, stopLoss);
  if (err) {
    return { session: prevSession, error: err };
  }
  const next = structuredClone(prevSession);
  if (next.position) {
    next.position.takeProfit = takeProfit && takeProfit > 0 ? takeProfit : undefined;
    next.position.stopLoss = stopLoss && stopLoss > 0 ? stopLoss : undefined;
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
  kind: 'LIQ' | 'SL' | 'TP' | 'LIMIT' | 'ALERT';
  price: number;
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
      const pos = session.position;

      if (pos) {
        // Liquidation check
        if (pos.liquidationPrice > 0) {
          if (pos.side === 'LONG' && Math.min(curP, endP) <= pos.liquidationPrice) {
            const fillP = curP <= pos.liquidationPrice ? curP : pos.liquidationPrice;
            candidates.push({ kind: 'LIQ', price: fillP });
          } else if (pos.side === 'SHORT' && Math.max(curP, endP) >= pos.liquidationPrice) {
            const fillP = curP >= pos.liquidationPrice ? curP : pos.liquidationPrice;
            candidates.push({ kind: 'LIQ', price: fillP });
          }
        }
        // Stop-Loss check
        if (pos.stopLoss && pos.stopLoss > 0) {
          if (pos.side === 'LONG' && Math.min(curP, endP) <= pos.stopLoss) {
            const fillP = curP <= pos.stopLoss ? curP : pos.stopLoss;
            candidates.push({ kind: 'SL', price: fillP });
          } else if (pos.side === 'SHORT' && Math.max(curP, endP) >= pos.stopLoss) {
            const fillP = curP >= pos.stopLoss ? curP : pos.stopLoss;
            candidates.push({ kind: 'SL', price: fillP });
          }
        }
        // Take-Profit check
        if (pos.takeProfit && pos.takeProfit > 0) {
          if (pos.side === 'LONG' && Math.max(curP, endP) >= pos.takeProfit) {
            const fillP = curP >= pos.takeProfit ? curP : pos.takeProfit;
            candidates.push({ kind: 'TP', price: fillP });
          } else if (pos.side === 'SHORT' && Math.min(curP, endP) <= pos.takeProfit) {
            const fillP = curP <= pos.takeProfit ? curP : pos.takeProfit;
            candidates.push({ kind: 'TP', price: fillP });
          }
        }
      }

      // Open Limit Orders check (with true gap-open price improvement if market gaps past limit)
      for (const ord of session.openOrders) {
        if (ord.side === 'LONG' && Math.min(curP, endP) <= ord.price) {
          const fillP = curP <= ord.price ? curP : ord.price;
          if (isPriceInSegment(fillP, curP, endP)) {
            candidates.push({ kind: 'LIMIT', price: fillP, orderId: ord.id });
          }
        } else if (ord.side === 'SHORT' && Math.max(curP, endP) >= ord.price) {
          const fillP = curP >= ord.price ? curP : ord.price;
          if (isPriceInSegment(fillP, curP, endP)) {
            candidates.push({ kind: 'LIMIT', price: fillP, orderId: ord.id });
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

      // Pick the candidate closest to curP along the path
      candidates.sort((a, b) => Math.abs(a.price - curP) - Math.abs(b.price - curP));
      const hit = candidates[0];

      const spec = getAssetSpec(session.symbol);
      const fmtP = (v: number) => v.toFixed(spec.priceDecimals);

      if (hit.kind === 'LIQ' && session.position) {
        const oppSide: OrderSide = session.position.side === 'LONG' ? 'SHORT' : 'LONG';
        const size = session.position.size;
        const origLiq = session.position.liquidationPrice;
        const isGapFill = Math.abs(hit.price - origLiq) > 1e-4;
        const modeLabel =
          session.position.marginMode === 'CROSS' ? msg('全仓', 'Cross') : msg('逐仓', 'Isolated');
        applyFill(session, {
          side: oppSide,
          price: hit.price,
          size,
          leverage: session.position.leverage,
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
                `${modeLabel}持仓跳空强平（按开盘价成交）@ ${fmtP(hit.price)} ${spec.quoteUnit}`,
                `${modeLabel} liquidated on gap open @ ${fmtP(hit.price)} ${spec.quoteUnit}`
              )
            : msg(
                `${modeLabel}持仓已触发强平 @ ${fmtP(hit.price)} ${spec.quoteUnit}`,
                `${modeLabel} position liquidated @ ${fmtP(hit.price)} ${spec.quoteUnit}`
              ),
          shouldPause: true,
        });
      } else if (hit.kind === 'SL' && session.position) {
        const oppSide: OrderSide = session.position.side === 'LONG' ? 'SHORT' : 'LONG';
        const size = session.position.size;
        const origSl = session.position.stopLoss ?? hit.price;
        const isGapFill = Math.abs(hit.price - origSl) > 1e-4;
        applyFill(session, {
          side: oppSide,
          price: hit.price,
          size,
          leverage: session.position.leverage,
          feeRate: TAKER_FEE_RATE,
          time: nextClock,
          forcedAction: 'SL',
          reduceOnly: true,
        });
        triggers.push({
          type: 'SL_HIT',
          time: nextClock,
          message: isGapFill
            ? msg(
                `止损已触发（跳空按开盘价成交）@ ${fmtP(hit.price)} ${spec.quoteUnit}（原止损 ${fmtP(origSl)}）`,
                `Stop Loss triggered (Gap fill at open) @ ${fmtP(hit.price)} ${spec.quoteUnit} (SL ${fmtP(origSl)})`
              )
            : msg(
                `止损已触发 @ ${fmtP(hit.price)} ${spec.quoteUnit}`,
                `Stop Loss triggered @ ${fmtP(hit.price)} ${spec.quoteUnit}`
              ),
          shouldPause: autoPause.onTpSl || isGapFill,
        });
      } else if (hit.kind === 'TP' && session.position) {
        const oppSide: OrderSide = session.position.side === 'LONG' ? 'SHORT' : 'LONG';
        const size = session.position.size;
        const origTp = session.position.takeProfit ?? hit.price;
        const isGapFill = Math.abs(hit.price - origTp) > 1e-4;
        applyFill(session, {
          side: oppSide,
          price: hit.price,
          size,
          leverage: session.position.leverage,
          feeRate: TAKER_FEE_RATE,
          time: nextClock,
          forcedAction: 'TP',
          reduceOnly: true,
        });
        triggers.push({
          type: 'TP_HIT',
          time: nextClock,
          message: isGapFill
            ? msg(
                `止盈已触发（跳空按开盘价成交）@ ${fmtP(hit.price)} ${spec.quoteUnit}`,
                `Take Profit triggered (Gap fill at open) @ ${fmtP(hit.price)} ${spec.quoteUnit}`
              )
            : msg(
                `止盈已触发 @ ${fmtP(hit.price)} ${spec.quoteUnit}`,
                `Take Profit triggered @ ${fmtP(hit.price)} ${spec.quoteUnit}`
              ),
          shouldPause: autoPause.onTpSl,
        });
      } else if (hit.kind === 'LIMIT' && hit.orderId) {
        const idx = session.openOrders.findIndex((o) => o.id === hit.orderId);
        if (idx >= 0) {
          const [ord] = session.openOrders.splice(idx, 1);
          const fillPrice = hit.price;
          const res = applyFill(session, {
            side: ord.side,
            price: fillPrice,
            size: ord.size,
            leverage: ord.leverage,
            feeRate: MAKER_FEE_RATE,
            time: nextClock,
            takeProfit: ord.takeProfit,
            stopLoss: ord.stopLoss,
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
              message: `${label}: ${ord.size} ${spec.baseUnit} @ ${fmtP(fillPrice)}`,
              shouldPause: autoPause.onOrderFill,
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
              `价格触碰预警线 @ ${fmtP(hit.price)} ${spec.quoteUnit}`,
              `Price alert hit @ ${fmtP(hit.price)} ${spec.quoteUnit}`
            ),
            shouldPause: autoPause.onPriceAlert,
          });
        }
      }

      curP = hit.price;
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
