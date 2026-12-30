import {
  MCP_ASSET_SPECS,
  McpCandle,
  McpMarketSymbol,
  floorMcpQty,
  normalizeMcpSymbol,
  roundMcpPrice,
} from './mcpMarketData.js';
import type { StoredReplayTape } from '../leaderboard.js';

export type McpOrderSide = 'LONG' | 'SHORT';
export type McpMarginMode = 'ISOLATED' | 'CROSS';
export type McpPositionMode = 'HEDGE' | 'ONE_WAY';

export interface McpPosition {
  side: McpOrderSide;
  size: number;
  entryPrice: number;
  leverage: number;
  marginMode?: McpMarginMode;
  margin: number;
  liquidationPrice: number;
  takeProfit?: number;
  takeProfitPct?: number;
  stopLoss?: number;
  stopLossPct?: number;
  openedAt: number;
}

export interface McpLimitOrder {
  id: string;
  side: McpOrderSide;
  price: number;
  triggerPrice?: number;
  triggerDirection?: 'ABOVE' | 'BELOW';
  triggerExecType?: 'MARKET' | 'LIMIT';
  size: number;
  leverage: number;
  reservedMargin: number;
  reduceOnly?: boolean;
  positionSide?: McpOrderSide;
  takeProfit?: number;
  takeProfitPct?: number;
  stopLoss?: number;
  stopLossPct?: number;
  createdAt: number;
}

export interface McpTradeRecord {
  id: string;
  time: number;
  action: 'OPEN' | 'ADD' | 'PARTIAL_CLOSE' | 'CLOSE' | 'REVERSE' | 'TP' | 'SL' | 'LIQUIDATION';
  side: McpOrderSide;
  positionSide?: McpOrderSide;
  price: number;
  size: number;
  fee: number;
  realizedPnl: number;
  grossPnl: number;
  balanceAfter: number;
  slippageCost?: number;
  note?: string;
}

export interface McpEquityPoint {
  time: number;
  equity: number;
  balance: number;
  drawdownPct: number;
}

/**
 * 100% schema-compatible with frontend `ReplaySession` in `src/types/trading.ts`
 * so MCP AI runs seamlessly open, review, and replay on tradertrainer.app!
 */
export interface McpReplaySession {
  id: string;
  name: string;
  scenarioId?: string;
  isBlindReveal?: boolean;
  dailyChallengeDate?: string;
  dailyAttemptNumber?: number;
  symbol: McpMarketSymbol;
  dataSource?: 'BINANCE' | 'DUKASCOPY' | 'SYNTHETIC_FALLBACK';
  startTime: number;
  endTime: number;
  currentClock: number;
  status: 'ACTIVE' | 'COMPLETED';
  initialCapital: number;
  walletBalance: number;
  marginMode: McpMarginMode;
  positionMode: McpPositionMode;
  position: McpPosition | null;
  positions: { LONG: McpPosition | null; SHORT: McpPosition | null };
  openOrders: McpLimitOrder[];
  trades: McpTradeRecord[];
  equityHistory: McpEquityPoint[];
  peakEquity: number;
  maxDrawdownPct: number;
  drawings: unknown[];
  pinnedTimeframes: string[];
  layoutMode: 'SINGLE' | 'DUAL';
  leftTimeframe: string;
  rightTimeframe: string;
  indicators: { showVolume: boolean; maList: unknown[] };
  autoPause: {
    onOrderFill: boolean;
    onTpSl: boolean;
    onPriceAlert: boolean;
    onMacroEvent: boolean;
  };
  volatilitySlippageEnabled?: boolean;
  indexedPriceEnabled?: boolean;
  indexedPriceAnchor?: number;
  calendarEnabled: boolean;
  notifiedMacroIds: string[];
  reviewNote?: string;
  /** MCP metadata preserved inside JSONB payload */
  mcpSource?: 'AI_BLIND' | 'QUANT_BACKTEST';
  aiModel?: string;
  createdAt: number;
  updatedAt: number;
}

export interface McpStepEvent {
  type: 'ORDER_FILLED' | 'TP_HIT' | 'SL_HIT' | 'LIQUIDATED';
  time: number;
  message: string;
  realizedPnl?: number;
}

const MMR = 0.005;

function makeId(prefix: string): string {
  const buf = new Uint8Array(6);
  globalThis.crypto.getRandomValues(buf);
  return `${prefix}_${Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function getActivePositions(s: McpReplaySession): McpPosition[] {
  const list: McpPosition[] = [];
  if (s.positions?.LONG) list.push(s.positions.LONG);
  if (s.positions?.SHORT) list.push(s.positions.SHORT);
  if (list.length === 0 && s.position) list.push(s.position);
  return list;
}

function syncPrimaryPosition(s: McpReplaySession): void {
  s.position = s.positions.LONG ?? s.positions.SHORT ?? null;
}

export function computeUnrealizedPnl(pos: McpPosition, markPrice: number): number {
  const diff = pos.side === 'LONG' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
  return diff * pos.size;
}

export function computeAccountEquity(s: McpReplaySession, markPrice: number): number {
  let eq = s.walletBalance;
  for (const p of getActivePositions(s)) {
    eq += p.margin + computeUnrealizedPnl(p, markPrice);
  }
  for (const o of s.openOrders) {
    eq += o.reservedMargin;
  }
  return eq;
}

export function computeLiquidationPrice(
  side: McpOrderSide,
  entryPrice: number,
  size: number,
  margin: number,
  symbol: McpMarketSymbol
): number {
  if (size <= 0 || entryPrice <= 0) return 0;
  const maintenance = entryPrice * size * MMR;
  const buffer = Math.max(0, margin - maintenance) / size;
  const raw = side === 'LONG' ? Math.max(0, entryPrice - buffer) : entryPrice + buffer;
  return roundMcpPrice(raw, symbol);
}

export function computeVolatilitySlippageBps(
  symbol: McpMarketSymbol,
  bar?: McpCandle,
  enabled?: boolean
): number {
  if (!enabled) return 0;
  const spec = MCP_ASSET_SPECS[symbol];
  let mult = 1.0;
  if (bar && bar.open > 0) {
    const rangePct = ((bar.high - bar.low) / bar.open) * 100;
    const baseline = symbol === 'BTCUSDT' ? 0.14 : 0.06;
    mult = Math.min(6.0, Math.max(1.0, rangePct / baseline));
  }
  return spec.baseSpreadBps * mult;
}

function applyMarketExecPrice(
  rawPrice: number,
  execSide: McpOrderSide,
  symbol: McpMarketSymbol,
  slippageBps: number
): { execPrice: number; slippagePerUnit: number } {
  if (slippageBps <= 0) return { execPrice: roundMcpPrice(rawPrice, symbol), slippagePerUnit: 0 };
  const shift = rawPrice * (slippageBps / 10000);
  const moved = execSide === 'LONG' ? rawPrice + shift : Math.max(MCP_ASSET_SPECS[symbol].priceTick, rawPrice - shift);
  const execPrice = roundMcpPrice(moved, symbol);
  return { execPrice, slippagePerUnit: Math.abs(execPrice - rawPrice) };
}

export function computeRiskBasedOrderSize(params: {
  symbol: McpMarketSymbol;
  side: McpOrderSide;
  entryPrice: number;
  stopLoss: number;
  leverage: number;
  riskAmountQuote: number;
  availableMargin: number;
  isMakerOpen: boolean;
}): { size: number; clamped: boolean; actualRisk: number; error?: string } {
  const spec = MCP_ASSET_SPECS[params.symbol];
  const { side, entryPrice, stopLoss, leverage, riskAmountQuote, availableMargin, isMakerOpen } =
    params;
  if (!(entryPrice > 0) || !(stopLoss > 0)) {
    return { size: 0, clamped: false, actualRisk: 0, error: 'Entry and stopLoss must be > 0' };
  }
  if (side === 'LONG' && stopLoss >= entryPrice) {
    return { size: 0, clamped: false, actualRisk: 0, error: 'LONG stopLoss must be below entryPrice' };
  }
  if (side === 'SHORT' && stopLoss <= entryPrice) {
    return { size: 0, clamped: false, actualRisk: 0, error: 'SHORT stopLoss must be above entryPrice' };
  }
  if (!(riskAmountQuote > 0)) {
    return { size: 0, clamped: false, actualRisk: 0, error: 'riskAmount must be > 0' };
  }
  const openFee = isMakerOpen ? spec.makerFeeRate : spec.takerFeeRate;
  const closeFee = spec.takerFeeRate;
  const unitRisk = Math.abs(entryPrice - stopLoss) + entryPrice * openFee + stopLoss * closeFee;
  if (unitRisk <= 0) return { size: 0, clamped: false, actualRisk: 0, error: 'Invalid stop distance' };

  const rawQty = floorMcpQty(riskAmountQuote / unitRisk, params.symbol);
  const marginPerUnit = entryPrice / leverage + entryPrice * openFee;
  const maxQty = marginPerUnit > 0 ? floorMcpQty(availableMargin / marginPerUnit, params.symbol) : 0;
  const finalQty = Math.min(rawQty, maxQty);
  return {
    size: finalQty,
    clamped: rawQty > maxQty,
    actualRisk: Number((finalQty * unitRisk).toFixed(2)),
    error: finalQty < spec.minQty ? 'Insufficient margin or risk budget for minimum order size' : undefined,
  };
}

export function computeBreakevenStopPrice(pos: McpPosition, symbol: McpMarketSymbol): number {
  const spec = MCP_ASSET_SPECS[symbol];
  const roundTripFee = spec.takerFeeRate * 2;
  const raw =
    pos.side === 'LONG'
      ? pos.entryPrice * (1 + roundTripFee)
      : pos.entryPrice * (1 - roundTripFee);
  const ticks = raw / spec.priceTick;
  const roundedTicks = pos.side === 'LONG' ? Math.ceil(ticks - 1e-9) : Math.floor(ticks + 1e-9);
  return Number((roundedTicks * spec.priceTick).toFixed(spec.priceDecimals));
}

export function placeMarketOrderServer(
  s: McpReplaySession,
  params: {
    side: McpOrderSide;
    size: number;
    leverage: number;
    markPrice: number;
    time: number;
    takeProfit?: number;
    stopLoss?: number;
    reduceOnly?: boolean;
    positionSide?: McpOrderSide;
    bar?: McpCandle;
    note?: string;
  }
): { ok: boolean; error?: string; trade?: McpTradeRecord } {
  const spec = MCP_ASSET_SPECS[s.symbol];
  const qty = floorMcpQty(params.size, s.symbol);
  if (qty < spec.minQty) {
    return { ok: false, error: `Size ${params.size} is below minimum ${spec.minQty}` };
  }
  const lev = Math.max(1, Math.min(spec.maxLeverage, Math.round(params.leverage)));
  const slipBps = computeVolatilitySlippageBps(s.symbol, params.bar, s.volatilitySlippageEnabled);
  const targetSlot: McpOrderSide = params.positionSide ?? params.side;

  // Reduce-only close of existing position
  if (params.reduceOnly) {
    const pos = s.positions[targetSlot];
    if (!pos) return { ok: false, error: `No open ${targetSlot} position to close` };
    const closeQty = floorMcpQty(Math.min(pos.size, qty), s.symbol);
    const closeExecSide: McpOrderSide = pos.side === 'LONG' ? 'SHORT' : 'LONG';
    const { execPrice, slippagePerUnit } = applyMarketExecPrice(
      params.markPrice,
      closeExecSide,
      s.symbol,
      slipBps
    );
    const grossPnl =
      (pos.side === 'LONG' ? execPrice - pos.entryPrice : pos.entryPrice - execPrice) * closeQty;
    const fee = execPrice * closeQty * spec.takerFeeRate;
    const realizedPnl = grossPnl - fee;
    const ratio = closeQty / pos.size;
    const releasedMargin = pos.margin * ratio;
    s.walletBalance = Math.max(0, s.walletBalance + releasedMargin + realizedPnl);

    const remaining = floorMcpQty(pos.size - closeQty, s.symbol);
    if (remaining < spec.minQty) {
      s.positions[targetSlot] = null;
    } else {
      pos.size = remaining;
      pos.margin = Math.max(0, pos.margin - releasedMargin);
      pos.liquidationPrice = computeLiquidationPrice(
        pos.side,
        pos.entryPrice,
        pos.size,
        pos.margin,
        s.symbol
      );
    }
    syncPrimaryPosition(s);

    const trade: McpTradeRecord = {
      id: makeId('trd'),
      time: params.time,
      action: remaining < spec.minQty ? 'CLOSE' : 'PARTIAL_CLOSE',
      side: pos.side,
      positionSide: pos.side,
      price: execPrice,
      size: closeQty,
      fee: Number(fee.toFixed(4)),
      realizedPnl: Number(realizedPnl.toFixed(4)),
      grossPnl: Number(grossPnl.toFixed(4)),
      balanceAfter: Number(s.walletBalance.toFixed(2)),
      slippageCost: Number((slippagePerUnit * closeQty).toFixed(4)),
      note: params.note,
    };
    s.trades.push(trade);
    recordEquitySnapshot(s, params.time, params.markPrice);
    return { ok: true, trade };
  }

  // One-Way mode: opening opposite side closes existing position first
  const oppositeSlot: McpOrderSide = params.side === 'LONG' ? 'SHORT' : 'LONG';
  if (s.positionMode === 'ONE_WAY' && s.positions[oppositeSlot]) {
    const opp = s.positions[oppositeSlot]!;
    const closeRes = placeMarketOrderServer(s, {
      side: params.side,
      positionSide: oppositeSlot,
      size: Math.min(opp.size, qty),
      leverage: lev,
      markPrice: params.markPrice,
      time: params.time,
      reduceOnly: true,
      bar: params.bar,
      note: 'One-way close',
    });
    if (!closeRes.ok) return closeRes;
    const leftover = floorMcpQty(qty - Math.min(opp.size, qty), s.symbol);
    if (leftover < spec.minQty) {
      return closeRes;
    }
    return placeMarketOrderServer(s, { ...params, size: leftover });
  }

  const { execPrice, slippagePerUnit } = applyMarketExecPrice(
    params.markPrice,
    params.side,
    s.symbol,
    slipBps
  );
  const notional = execPrice * qty;
  const reqMargin = notional / lev;
  const openFee = notional * spec.takerFeeRate;
  if (reqMargin + openFee > s.walletBalance + 1e-6) {
    return {
      ok: false,
      error: `Insufficient available margin (need ${(reqMargin + openFee).toFixed(2)}, have ${s.walletBalance.toFixed(2)})`,
    };
  }

  // Validate TP/SL directions if provided
  if (params.takeProfit !== undefined) {
    if (params.side === 'LONG' && params.takeProfit <= execPrice) {
      return { ok: false, error: 'LONG takeProfit must be above entry price' };
    }
    if (params.side === 'SHORT' && params.takeProfit >= execPrice) {
      return { ok: false, error: 'SHORT takeProfit must be below entry price' };
    }
  }
  if (params.stopLoss !== undefined) {
    if (params.side === 'LONG' && params.stopLoss >= execPrice) {
      return { ok: false, error: 'LONG stopLoss must be below entry price' };
    }
    if (params.side === 'SHORT' && params.stopLoss <= execPrice) {
      return { ok: false, error: 'SHORT stopLoss must be above entry price' };
    }
  }

  s.walletBalance -= reqMargin + openFee;
  const existing = s.positions[params.side];
  const action: 'OPEN' | 'ADD' = existing ? 'ADD' : 'OPEN';

  if (existing) {
    const newSize = floorMcpQty(existing.size + qty, s.symbol);
    const newEntry = roundMcpPrice(
      (existing.entryPrice * existing.size + execPrice * qty) / newSize,
      s.symbol
    );
    existing.size = newSize;
    existing.entryPrice = newEntry;
    existing.margin += reqMargin;
    existing.leverage = lev;
    existing.liquidationPrice = computeLiquidationPrice(
      existing.side,
      existing.entryPrice,
      existing.size,
      existing.margin,
      s.symbol
    );
    if (params.takeProfit !== undefined) existing.takeProfit = roundMcpPrice(params.takeProfit, s.symbol);
    if (params.stopLoss !== undefined) existing.stopLoss = roundMcpPrice(params.stopLoss, s.symbol);
  } else {
    s.positions[params.side] = {
      side: params.side,
      size: qty,
      entryPrice: execPrice,
      leverage: lev,
      marginMode: s.marginMode,
      margin: reqMargin,
      liquidationPrice: computeLiquidationPrice(params.side, execPrice, qty, reqMargin, s.symbol),
      takeProfit: params.takeProfit !== undefined ? roundMcpPrice(params.takeProfit, s.symbol) : undefined,
      stopLoss: params.stopLoss !== undefined ? roundMcpPrice(params.stopLoss, s.symbol) : undefined,
      openedAt: params.time,
    };
  }
  syncPrimaryPosition(s);

  const trade: McpTradeRecord = {
    id: makeId('trd'),
    time: params.time,
    action,
    side: params.side,
    positionSide: params.side,
    price: execPrice,
    size: qty,
    fee: Number(openFee.toFixed(4)),
    realizedPnl: Number((-openFee).toFixed(4)),
    grossPnl: 0,
    balanceAfter: Number(s.walletBalance.toFixed(2)),
    slippageCost: Number((slippagePerUnit * qty).toFixed(4)),
    note: params.note,
  };
  s.trades.push(trade);
  recordEquitySnapshot(s, params.time, params.markPrice);
  return { ok: true, trade };
}

export function placeRestingOrderServer(
  s: McpReplaySession,
  params: {
    orderType: 'LIMIT' | 'STOP_MARKET' | 'STOP_LIMIT';
    side: McpOrderSide;
    size: number;
    leverage: number;
    markPrice: number;
    price?: number;
    triggerPrice?: number;
    time: number;
    takeProfit?: number;
    stopLoss?: number;
  }
): { ok: boolean; error?: string; order?: McpLimitOrder } {
  const spec = MCP_ASSET_SPECS[s.symbol];
  const qty = floorMcpQty(params.size, s.symbol);
  if (qty < spec.minQty) return { ok: false, error: `Size below minQty ${spec.minQty}` };
  const lev = Math.max(1, Math.min(spec.maxLeverage, Math.round(params.leverage)));

  const limitPrice = roundMcpPrice(params.price ?? params.triggerPrice ?? params.markPrice, s.symbol);
  if (!(limitPrice > 0)) return { ok: false, error: 'Order price must be > 0' };

  let triggerPrice: number | undefined;
  let triggerDirection: 'ABOVE' | 'BELOW' | undefined;
  let triggerExecType: 'MARKET' | 'LIMIT' | undefined;

  if (params.orderType === 'STOP_MARKET' || params.orderType === 'STOP_LIMIT') {
    if (!(params.triggerPrice && params.triggerPrice > 0)) {
      return { ok: false, error: 'triggerPrice is required for STOP_MARKET / STOP_LIMIT orders' };
    }
    triggerPrice = roundMcpPrice(params.triggerPrice, s.symbol);
    triggerDirection = triggerPrice >= params.markPrice ? 'ABOVE' : 'BELOW';
    triggerExecType = params.orderType === 'STOP_MARKET' ? 'MARKET' : 'LIMIT';
  }

  const refPrice = triggerExecType === 'MARKET' && triggerPrice ? triggerPrice : limitPrice;
  const reqMargin = (refPrice * qty) / lev;
  const estFee = refPrice * qty * spec.takerFeeRate;
  if (reqMargin + estFee > s.walletBalance + 1e-6) {
    return { ok: false, error: `Insufficient margin for resting order (need ${(reqMargin + estFee).toFixed(2)})` };
  }

  s.walletBalance -= reqMargin;
  const order: McpLimitOrder = {
    id: makeId('ord'),
    side: params.side,
    price: limitPrice,
    triggerPrice,
    triggerDirection,
    triggerExecType,
    size: qty,
    leverage: lev,
    reservedMargin: reqMargin,
    positionSide: params.side,
    takeProfit: params.takeProfit ? roundMcpPrice(params.takeProfit, s.symbol) : undefined,
    stopLoss: params.stopLoss ? roundMcpPrice(params.stopLoss, s.symbol) : undefined,
    createdAt: params.time,
  };
  s.openOrders.push(order);
  return { ok: true, order };
}

export function cancelOrderServer(s: McpReplaySession, orderId: string): boolean {
  const idx = s.openOrders.findIndex((o) => o.id === orderId);
  if (idx < 0) return false;
  const [removed] = s.openOrders.splice(idx, 1);
  s.walletBalance += removed.reservedMargin;
  return true;
}

export function recordEquitySnapshot(s: McpReplaySession, time: number, markPrice: number): void {
  const eq = computeAccountEquity(s, markPrice);
  if (eq > s.peakEquity) s.peakEquity = eq;
  const dd = s.peakEquity > 0 ? Math.max(0, ((s.peakEquity - eq) / s.peakEquity) * 100) : 0;
  if (dd > s.maxDrawdownPct) s.maxDrawdownPct = Number(dd.toFixed(2));

  const last = s.equityHistory[s.equityHistory.length - 1];
  // Downsample curve points to ~15m intervals (or always record on trades / settlement) to keep JSON compact
  if (!last || time - last.time >= 900 || Math.abs(eq - last.equity) > s.initialCapital * 0.005) {
    s.equityHistory.push({
      time,
      equity: Number(eq.toFixed(2)),
      balance: Number(s.walletBalance.toFixed(2)),
      drawdownPct: Number(dd.toFixed(2)),
    });
    if (s.equityHistory.length > 600) {
      // Keep evenly thinned points + most recent
      const thinned: McpEquityPoint[] = [];
      for (let i = 0; i < s.equityHistory.length; i += 2) {
        thinned.push(s.equityHistory[i]);
      }
      thinned.push(s.equityHistory[s.equityHistory.length - 1]);
      s.equityHistory = thinned;
    }
  }
}

export function processMinuteBarServer(s: McpReplaySession, bar: McpCandle): McpStepEvent[] {
  const events: McpStepEvent[] = [];
  const spec = MCP_ASSET_SPECS[s.symbol];
  const slipBps = computeVolatilitySlippageBps(s.symbol, bar, s.volatilitySlippageEnabled);

  // 1. Check pending limit / conditional trigger orders
  for (let i = s.openOrders.length - 1; i >= 0; i--) {
    const o = s.openOrders[i];
    if (o.triggerPrice !== undefined && o.triggerDirection) {
      const triggered =
        o.triggerDirection === 'ABOVE'
          ? bar.high >= o.triggerPrice
          : bar.low <= o.triggerPrice;
      if (!triggered) continue;

      if (o.triggerExecType === 'MARKET') {
        s.openOrders.splice(i, 1);
        s.walletBalance += o.reservedMargin;
        const fillBase =
          o.triggerDirection === 'ABOVE'
            ? Math.max(bar.open, o.triggerPrice)
            : Math.min(bar.open, o.triggerPrice);
        const res = placeMarketOrderServer(s, {
          side: o.side,
          size: o.size,
          leverage: o.leverage,
          markPrice: fillBase,
          time: bar.time,
          takeProfit: o.takeProfit,
          stopLoss: o.stopLoss,
          bar,
          note: 'Stop Market Fill',
        });
        if (res.ok) {
          events.push({
            type: 'ORDER_FILLED',
            time: bar.time,
            message: `Stop Market ${o.side} filled @ ${res.trade?.price}`,
          });
        }
        continue;
      } else {
        // Convert to resting limit order once triggered
        o.triggerPrice = undefined;
        o.triggerDirection = undefined;
        o.triggerExecType = undefined;
      }
    }

    // Standard Limit fill (half dynamic spread penetration when volatility slippage is enabled)
    const pen = slipBps > 0 ? o.price * ((slipBps * 0.5) / 10000) : 0;
    const hit = o.side === 'LONG' ? bar.low <= o.price - pen : bar.high >= o.price + pen;
    if (!hit) continue;

    s.openOrders.splice(i, 1);
    s.walletBalance += o.reservedMargin;
    const fillPrice = roundMcpPrice(
      o.side === 'LONG' ? Math.min(bar.open, o.price) : Math.max(bar.open, o.price),
      s.symbol
    );
    const notional = fillPrice * o.size;
    const fee = notional * spec.makerFeeRate;
    const reqMargin = notional / o.leverage;
    if (reqMargin + fee > s.walletBalance + 1e-6) continue;

    s.walletBalance -= reqMargin + fee;
    const existing = s.positions[o.side];
    if (existing) {
      const nextSize = floorMcpQty(existing.size + o.size, s.symbol);
      existing.entryPrice = roundMcpPrice(
        (existing.entryPrice * existing.size + fillPrice * o.size) / nextSize,
        s.symbol
      );
      existing.size = nextSize;
      existing.margin += reqMargin;
      existing.liquidationPrice = computeLiquidationPrice(
        existing.side,
        existing.entryPrice,
        existing.size,
        existing.margin,
        s.symbol
      );
    } else {
      s.positions[o.side] = {
        side: o.side,
        size: o.size,
        entryPrice: fillPrice,
        leverage: o.leverage,
        marginMode: s.marginMode,
        margin: reqMargin,
        liquidationPrice: computeLiquidationPrice(o.side, fillPrice, o.size, reqMargin, s.symbol),
        takeProfit: o.takeProfit,
        stopLoss: o.stopLoss,
        openedAt: bar.time,
      };
    }
    syncPrimaryPosition(s);
    s.trades.push({
      id: makeId('trd'),
      time: bar.time,
      action: existing ? 'ADD' : 'OPEN',
      side: o.side,
      positionSide: o.side,
      price: fillPrice,
      size: o.size,
      fee: Number(fee.toFixed(4)),
      realizedPnl: Number((-fee).toFixed(4)),
      grossPnl: 0,
      balanceAfter: Number(s.walletBalance.toFixed(2)),
      note: 'Limit Fill',
    });
    events.push({
      type: 'ORDER_FILLED',
      time: bar.time,
      message: `Limit ${o.side} filled @ ${fillPrice}`,
    });
  }

  // 2. Check open positions for Liquidation, SL (conservative priority), and TP
  for (const side of ['LONG', 'SHORT'] as const) {
    const pos = s.positions[side];
    if (!pos) continue;

    // Liquidation check
    const liqHit =
      pos.liquidationPrice > 0 &&
      (side === 'LONG' ? bar.low <= pos.liquidationPrice : bar.high >= pos.liquidationPrice);
    if (liqHit) {
      const liqPrice = pos.liquidationPrice;
      const fee = liqPrice * pos.size * spec.takerFeeRate;
      const loss = -pos.margin;
      s.positions[side] = null;
      syncPrimaryPosition(s);
      s.trades.push({
        id: makeId('trd'),
        time: bar.time,
        action: 'LIQUIDATION',
        side,
        positionSide: side,
        price: liqPrice,
        size: pos.size,
        fee: Number(fee.toFixed(4)),
        realizedPnl: Number(loss.toFixed(4)),
        grossPnl: Number(loss.toFixed(4)),
        balanceAfter: Number(s.walletBalance.toFixed(2)),
        note: 'Liquidated',
      });
      events.push({
        type: 'LIQUIDATED',
        time: bar.time,
        message: `${side} position liquidated @ ${liqPrice}`,
        realizedPnl: Number(loss.toFixed(2)),
      });
      continue;
    }

    // Stop Loss check (conservative: SL evaluated before TP on same bar)
    if (pos.stopLoss !== undefined) {
      const slHit = side === 'LONG' ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;
      if (slHit) {
        const triggerBase =
          side === 'LONG' ? Math.min(bar.open, pos.stopLoss) : Math.max(bar.open, pos.stopLoss);
        const closeRes = placeMarketOrderServer(s, {
          side: side === 'LONG' ? 'SHORT' : 'LONG',
          positionSide: side,
          size: pos.size,
          leverage: pos.leverage,
          markPrice: triggerBase,
          time: bar.time,
          reduceOnly: true,
          bar,
          note: 'SL',
        });
        if (closeRes.trade) {
          closeRes.trade.action = 'SL';
          events.push({
            type: 'SL_HIT',
            time: bar.time,
            message: `${side} Stop Loss hit @ ${closeRes.trade.price} (PnL ${closeRes.trade.realizedPnl.toFixed(2)})`,
            realizedPnl: closeRes.trade.realizedPnl,
          });
        }
        continue;
      }
    }

    // Take Profit check
    if (pos.takeProfit !== undefined) {
      const tpHit = side === 'LONG' ? bar.high >= pos.takeProfit : bar.low <= pos.takeProfit;
      if (tpHit) {
        const triggerBase =
          side === 'LONG' ? Math.max(bar.open, pos.takeProfit) : Math.min(bar.open, pos.takeProfit);
        const closeRes = placeMarketOrderServer(s, {
          side: side === 'LONG' ? 'SHORT' : 'LONG',
          positionSide: side,
          size: pos.size,
          leverage: pos.leverage,
          markPrice: triggerBase,
          time: bar.time,
          reduceOnly: true,
          bar,
          note: 'TP',
        });
        if (closeRes.trade) {
          closeRes.trade.action = 'TP';
          events.push({
            type: 'TP_HIT',
            time: bar.time,
            message: `${side} Take Profit hit @ ${closeRes.trade.price} (PnL +${closeRes.trade.realizedPnl.toFixed(2)})`,
            realizedPnl: closeRes.trade.realizedPnl,
          });
        }
      }
    }
  }

  s.currentClock = bar.time;
  s.updatedAt = Date.now();
  recordEquitySnapshot(s, bar.time, bar.close);
  return events;
}

const CLOSING_ACTIONS = new Set(['PARTIAL_CLOSE', 'CLOSE', 'REVERSE', 'TP', 'SL', 'LIQUIDATION']);

export interface McpSessionStats {
  finalEquity: number;
  netPnl: number;
  returnPct: number;
  maxDrawdownPct: number;
  calmarScore: number;
  totalExecutions: number;
  closedTradeCount: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  profitFactor: number;
  expectancy: number;
  totalFees: number;
  totalSlippage: number;
}

export function computeServerSessionStats(s: McpReplaySession, markPrice: number): McpSessionStats {
  const finalEquity =
    s.status === 'COMPLETED' && s.equityHistory.length > 0
      ? s.equityHistory[s.equityHistory.length - 1].equity
      : computeAccountEquity(s, markPrice);
  const netPnl = finalEquity - s.initialCapital;
  const returnPct = s.initialCapital > 0 ? (netPnl / s.initialCapital) * 100 : 0;

  let totalFees = 0;
  let totalSlippage = 0;
  let closedTradeCount = 0;
  let winCount = 0;
  let lossCount = 0;
  let sumWins = 0;
  let sumLossesAbs = 0;

  for (const t of s.trades) {
    totalFees += t.fee;
    totalSlippage += t.slippageCost ?? 0;
    if (CLOSING_ACTIONS.has(t.action)) {
      closedTradeCount++;
      if (t.realizedPnl > 0) {
        winCount++;
        sumWins += t.realizedPnl;
      } else if (t.realizedPnl < 0) {
        lossCount++;
        sumLossesAbs += Math.abs(t.realizedPnl);
      }
    }
  }

  const winRatePct = closedTradeCount > 0 ? (winCount / closedTradeCount) * 100 : 0;
  const avgWin = winCount > 0 ? sumWins / winCount : 0;
  const avgLoss = lossCount > 0 ? sumLossesAbs / lossCount : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? 99.99 : 0;
  const profitFactor = sumLossesAbs > 0 ? sumWins / sumLossesAbs : sumWins > 0 ? 99.99 : 0;
  const expectancy = closedTradeCount > 0 ? (sumWins - sumLossesAbs) / closedTradeCount : 0;
  const calmarScore = returnPct / Math.max(1, s.maxDrawdownPct);

  return {
    finalEquity: Number(finalEquity.toFixed(2)),
    netPnl: Number(netPnl.toFixed(2)),
    returnPct: Number(returnPct.toFixed(2)),
    maxDrawdownPct: Number(s.maxDrawdownPct.toFixed(2)),
    calmarScore: Number(calmarScore.toFixed(2)),
    totalExecutions: s.trades.length,
    closedTradeCount,
    winCount,
    lossCount,
    winRatePct: Number(winRatePct.toFixed(1)),
    avgWin: Number(avgWin.toFixed(2)),
    avgLoss: Number(avgLoss.toFixed(2)),
    payoffRatio: Number(Math.min(99.99, payoffRatio).toFixed(2)),
    profitFactor: Number(Math.min(99.99, profitFactor).toFixed(2)),
    expectancy: Number(expectancy.toFixed(2)),
    totalFees: Number(totalFees.toFixed(2)),
    totalSlippage: Number(totalSlippage.toFixed(2)),
  };
}

export function buildServerReplayTape(s: McpReplaySession): StoredReplayTape {
  return {
    v: 1,
    startTime: s.startTime,
    endTime: s.endTime,
    settledAt: s.currentClock,
    dataSource: s.dataSource ?? 'SYNTHETIC_FALLBACK',
    initialCapital: s.initialCapital,
    positionMode: s.positionMode ?? 'HEDGE',
    marginMode: s.marginMode ?? 'ISOLATED',
    defaultTimeframe: s.leftTimeframe || '15m',
    trades: s.trades.slice(0, 600).map((t) => ({
      t: t.time,
      a: t.action,
      s: t.side,
      ps: t.positionSide,
      p: t.price,
      q: t.size,
      f: t.fee,
      rp: t.realizedPnl,
      gp: t.grossPnl,
      ba: t.balanceAfter,
    })),
    drawings: [],
    equity: s.equityHistory.slice(-240).map((pt) => ({ t: pt.time, e: pt.equity })),
  };
}

export function computePortfolioCoachSummary(sessions: McpReplaySession[]): {
  sessionCount: number;
  settledCount: number;
  totalNetPnl: number;
  avgReturnPct: number;
  tradeWinRatePct: number;
  profitFactor: number;
  payoffRatio: number;
  expectancy: number;
  longVsShort: {
    LONG: { trades: number; winRatePct: number; netPnl: number };
    SHORT: { trades: number; winRatePct: number; netPnl: number };
  };
  bySymbol: Array<{ symbol: McpMarketSymbol; sessions: number; avgReturnPct: number; netPnl: number }>;
} {
  const settled = sessions.filter((s) => s.status === 'COMPLETED');
  const pool = settled.length > 0 ? settled : sessions;

  let totalNetPnl = 0;
  let sumRet = 0;
  let closed = 0;
  let wins = 0;
  let losses = 0;
  let sumW = 0;
  let sumLAbs = 0;
  const dir = {
    LONG: { trades: 0, wins: 0, netPnl: 0 },
    SHORT: { trades: 0, wins: 0, netPnl: 0 },
  };
  const symMap = new Map<McpMarketSymbol, { sessions: number; sumRet: number; netPnl: number }>();

  for (const s of pool) {
    const sym = normalizeMcpSymbol(s.symbol);
    const lastEq = s.equityHistory?.[s.equityHistory.length - 1]?.equity ?? s.walletBalance ?? s.initialCapital;
    const init = s.initialCapital || 10000;
    const pnl = lastEq - init;
    const ret = (pnl / init) * 100;
    totalNetPnl += pnl;
    sumRet += ret;
    const sm = symMap.get(sym) ?? { sessions: 0, sumRet: 0, netPnl: 0 };
    sm.sessions++;
    sm.sumRet += ret;
    sm.netPnl += pnl;
    symMap.set(sym, sm);

    for (const t of s.trades || []) {
      if (!CLOSING_ACTIONS.has(t.action)) continue;
      closed++;
      const ps: McpOrderSide = t.positionSide === 'SHORT' || (!t.positionSide && t.side === 'SHORT') ? 'SHORT' : 'LONG';
      dir[ps].trades++;
      dir[ps].netPnl += t.realizedPnl;
      if (t.realizedPnl > 0) {
        wins++;
        sumW += t.realizedPnl;
        dir[ps].wins++;
      } else if (t.realizedPnl < 0) {
        losses++;
        sumLAbs += Math.abs(t.realizedPnl);
      }
    }
  }

  const avgWin = wins > 0 ? sumW / wins : 0;
  const avgLoss = losses > 0 ? sumLAbs / losses : 0;

  return {
    sessionCount: sessions.length,
    settledCount: settled.length,
    totalNetPnl: Number(totalNetPnl.toFixed(2)),
    avgReturnPct: pool.length > 0 ? Number((sumRet / pool.length).toFixed(2)) : 0,
    tradeWinRatePct: closed > 0 ? Number(((wins / closed) * 100).toFixed(1)) : 0,
    profitFactor: sumLAbs > 0 ? Number((sumW / sumLAbs).toFixed(2)) : sumW > 0 ? 99.99 : 0,
    payoffRatio: avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : avgWin > 0 ? 99.99 : 0,
    expectancy: closed > 0 ? Number(((sumW - sumLAbs) / closed).toFixed(2)) : 0,
    longVsShort: {
      LONG: {
        trades: dir.LONG.trades,
        winRatePct: dir.LONG.trades > 0 ? Number(((dir.LONG.wins / dir.LONG.trades) * 100).toFixed(1)) : 0,
        netPnl: Number(dir.LONG.netPnl.toFixed(2)),
      },
      SHORT: {
        trades: dir.SHORT.trades,
        winRatePct: dir.SHORT.trades > 0 ? Number(((dir.SHORT.wins / dir.SHORT.trades) * 100).toFixed(1)) : 0,
        netPnl: Number(dir.SHORT.netPnl.toFixed(2)),
      },
    },
    bySymbol: Array.from(symMap.entries()).map(([symbol, v]) => ({
      symbol,
      sessions: v.sessions,
      avgReturnPct: Number((v.sumRet / v.sessions).toFixed(2)),
      netPnl: Number(v.netPnl.toFixed(2)),
    })),
  };
}
