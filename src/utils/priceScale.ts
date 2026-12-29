import {
  Candle,
  DrawingItem,
  LimitOrder,
  MarketSymbol,
  Position,
  ReplaySession,
  TradeRecord,
} from '../types/trading';
import {
  floorAssetQty,
  formatAssetPrice,
  formatAssetQty,
  getAssetSpec,
  roundAssetPrice,
} from '../data/assets';

export const INDEXED_BASE_PRICE = 100;
export const INDEXED_PRICE_DECIMALS = 4;
export const INDEXED_QTY_UNIT = 'U';

type IndexableSession = Pick<
  ReplaySession,
  'indexedPriceEnabled' | 'indexedPriceAnchor' | 'status'
>;

/**
 * Returns true when proportional/indexed price display (start = 100.00) is actively
 * masking real prices (automatically reveals real prices once status === 'COMPLETED').
 */
export function isSessionPriceIndexed(
  session: IndexableSession | null | undefined,
  anchorOverride?: number
): boolean {
  if (!session || !session.indexedPriceEnabled) return false;
  if (session.status === 'COMPLETED') return false;
  const anchor = anchorOverride && anchorOverride > 0 ? anchorOverride : session.indexedPriceAnchor;
  return typeof anchor === 'number' && Number.isFinite(anchor) && anchor > 0;
}

/**
 * Scale factor mapping real market price -> display price (`displayPrice = realPrice * scale`).
 * Returns `1` when indexed mode is inactive or anchor is unavailable.
 */
export function getPriceScaleFactor(
  session: IndexableSession | null | undefined,
  anchorOverride?: number
): number {
  if (!isSessionPriceIndexed(session, anchorOverride)) return 1;
  const anchor =
    anchorOverride && anchorOverride > 0
      ? anchorOverride
      : (session?.indexedPriceAnchor ?? 0);
  if (!Number.isFinite(anchor) || anchor <= 0) return 1;
  return INDEXED_BASE_PRICE / anchor;
}

export function isIndexedScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > 0 && Math.abs(scale - 1) > 1e-12;
}

export function toDisplayPrice(realPrice: number, scale: number): number {
  if (!Number.isFinite(realPrice)) return 0;
  return scale === 1 ? realPrice : realPrice * scale;
}

export function toRealPrice(
  displayPrice: number,
  scale: number,
  symbol: MarketSymbol
): number {
  if (!Number.isFinite(displayPrice)) return 0;
  if (scale === 1) return displayPrice;
  return roundAssetPrice(displayPrice / scale, symbol);
}

/**
 * Converts real asset quantity -> display quantity so that
 * `displayQty * displayPrice === realQty * realPrice` (exact notional & PnL invariance).
 */
export function toDisplayQty(realQty: number, scale: number): number {
  if (!Number.isFinite(realQty)) return 0;
  return scale === 1 ? realQty : realQty / scale;
}

export function toRealQty(
  displayQty: number,
  scale: number,
  symbol: MarketSymbol
): number {
  if (!Number.isFinite(displayQty)) return 0;
  if (scale === 1) return floorAssetQty(displayQty, symbol);
  return floorAssetQty(displayQty * scale, symbol);
}

export function getDisplayPriceDecimals(symbol: MarketSymbol, scale: number): number {
  return scale !== 1 ? INDEXED_PRICE_DECIMALS : getAssetSpec(symbol).priceDecimals;
}

export function getDisplayBaseUnit(symbol: MarketSymbol, scale: number): string {
  return scale !== 1 ? INDEXED_QTY_UNIT : getAssetSpec(symbol).baseUnit;
}

export function formatDisplayPrice(
  realPrice: number,
  symbol: MarketSymbol,
  scale: number
): string {
  if (scale === 1) return formatAssetPrice(realPrice, symbol);
  const val = realPrice * scale;
  if (!Number.isFinite(val)) return (0).toFixed(INDEXED_PRICE_DECIMALS);
  return val.toLocaleString('en-US', {
    minimumFractionDigits: INDEXED_PRICE_DECIMALS,
    maximumFractionDigits: INDEXED_PRICE_DECIMALS,
  });
}

export function formatDisplayPriceRaw(
  realPrice: number,
  symbol: MarketSymbol,
  scale: number
): string {
  const dec = getDisplayPriceDecimals(symbol, scale);
  const val = realPrice * scale;
  if (!Number.isFinite(val)) return (0).toFixed(dec);
  return val.toFixed(dec);
}

export function formatDisplayQty(
  realQty: number,
  symbol: MarketSymbol,
  scale: number
): string {
  if (scale === 1) return formatAssetQty(realQty, symbol);
  const q = realQty / scale;
  if (!Number.isFinite(q)) return '0';
  const abs = Math.abs(q);
  const dec = abs >= 100 ? 2 : abs >= 1 ? 2 : 4;
  return q.toFixed(dec);
}

export function scaleCandles(candles: Candle[], scale: number): Candle[] {
  if (scale === 1 || candles.length === 0) return candles;
  return candles.map((c) => ({
    ...c,
    open: c.open * scale,
    high: c.high * scale,
    low: c.low * scale,
    close: c.close * scale,
  }));
}

export function scalePosition(pos: Position | null, scale: number): Position | null {
  if (!pos || scale === 1) return pos;
  return {
    ...pos,
    entryPrice: pos.entryPrice * scale,
    liquidationPrice: pos.liquidationPrice * scale,
    size: pos.size / scale,
    takeProfit: pos.takeProfit ? pos.takeProfit * scale : undefined,
    stopLoss: pos.stopLoss ? pos.stopLoss * scale : undefined,
  };
}

export function scalePositions(positions: Position[], scale: number): Position[] {
  if (scale === 1 || positions.length === 0) return positions;
  return positions.map((p) => scalePosition(p, scale)!);
}

export function scaleOpenOrders(orders: LimitOrder[], scale: number): LimitOrder[] {
  if (scale === 1 || orders.length === 0) return orders;
  return orders.map((o) => ({
    ...o,
    price: o.price * scale,
    triggerPrice: o.triggerPrice ? o.triggerPrice * scale : undefined,
    size: o.size / scale,
    takeProfit: o.takeProfit ? o.takeProfit * scale : undefined,
    stopLoss: o.stopLoss ? o.stopLoss * scale : undefined,
  }));
}

export function scaleTrades(trades: TradeRecord[], scale: number): TradeRecord[] {
  if (scale === 1 || trades.length === 0) return trades;
  return trades.map((t) => ({
    ...t,
    price: t.price * scale,
    size: t.size / scale,
  }));
}

export function scaleDrawings(drawings: DrawingItem[], scale: number): DrawingItem[] {
  if (scale === 1 || drawings.length === 0) return drawings;
  return drawings.map((d) => ({
    ...d,
    points: d.points.map((pt) => ({ ...pt, price: pt.price * scale })),
  }));
}

export function unscaleDrawings(
  drawings: DrawingItem[],
  scale: number,
  symbol: MarketSymbol
): DrawingItem[] {
  if (scale === 1 || drawings.length === 0) return drawings;
  return drawings.map((d) => ({
    ...d,
    points: d.points.map((pt) => ({
      ...pt,
      price: roundAssetPrice(pt.price / scale, symbol),
    })),
  }));
}

/**
 * Resolves the real anchor open price at `session.startTime` from 1m candle history.
 */
export function resolveSessionStartAnchor(
  minuteBars: Candle[],
  startTime: number
): number | undefined {
  if (!minuteBars || minuteBars.length === 0) return undefined;
  let lo = 0;
  let hi = minuteBars.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (minuteBars[mid].time >= startTime) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  const bar = ans >= 0 ? minuteBars[ans] : minuteBars[minuteBars.length - 1];
  if (bar && Number.isFinite(bar.open) && bar.open > 0) {
    return bar.open;
  }
  return undefined;
}
