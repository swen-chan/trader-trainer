export type Timeframe = '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

export type MarketSymbol = 'BTCUSDT' | 'XAUUSD' | 'US100';

export const ALL_TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d', '1w'];

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  '5m': '5分',
  '15m': '15分',
  '1h': '1小时',
  '4h': '4小时',
  '1d': '日线',
  '1w': '周线',
};

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
  '1w': 604800,
};

export interface Candle {
  /** UTC timestamp in seconds (candle open time) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type OrderSide = 'LONG' | 'SHORT';
export type OrderType = 'MARKET' | 'LIMIT';
export type MarginMode = 'ISOLATED' | 'CROSS';

export interface Position {
  side: OrderSide;
  /** Position quantity in BTC */
  size: number;
  /** Weighted average entry price in USDT */
  entryPrice: number;
  leverage: number;
  marginMode?: MarginMode;
  /** Initial margin allocated in USDT */
  margin: number;
  /** Estimated liquidation price in USDT (0 if unliquidatable e.g. 1x long) */
  liquidationPrice: number;
  takeProfit?: number;
  stopLoss?: number;
  openedAt: number;
}

export interface LimitOrder {
  id: string;
  side: OrderSide;
  price: number;
  /** Quantity in BTC */
  size: number;
  leverage: number;
  /** Reserved margin in USDT (0 if reduceOnly) */
  reservedMargin: number;
  reduceOnly?: boolean;
  takeProfit?: number;
  stopLoss?: number;
  createdAt: number;
}

export type TradeAction =
  | 'OPEN'
  | 'ADD'
  | 'PARTIAL_CLOSE'
  | 'CLOSE'
  | 'REVERSE'
  | 'TP'
  | 'SL'
  | 'LIQUIDATION';

export interface TradeRecord {
  id: string;
  /** Simulation timestamp in UTC seconds */
  time: number;
  action: TradeAction;
  side: OrderSide;
  price: number;
  size: number;
  fee: number;
  /** Realized PnL before fee or net realized PnL? Net realized PnL (gross PnL - close fee) */
  realizedPnl: number;
  grossPnl: number;
  balanceAfter: number;
  note?: string;
}

export interface EquityPoint {
  time: number;
  equity: number;
  balance: number;
  drawdownPct: number;
}

export interface MaItemConfig {
  id: string;
  type: 'MA' | 'EMA';
  period: number;
  color: string;
  enabled: boolean;
}

export interface IndicatorConfig {
  showVolume: boolean;
  showAxisLabels?: boolean;
  maList: MaItemConfig[];
}

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface DrawingItem {
  id: string;
  type: 'hline' | 'trendline' | 'rr_long' | 'rr_short';
  /**
   * For hline: [ { time, price } ]
   * For trendline: [ start, end ]
   * For rr_long / rr_short: [ { time: startTime, price: entryPrice }, { time: endTime, price: tpPrice }, { time: endTime, price: slPrice } ]
   */
  points: DrawingPoint[];
  color: string;
  isAlert?: boolean;
  alertTriggered?: boolean;
  extendRight?: boolean;
  label?: string;
}

export interface MacroEvent {
  id: string;
  /** UTC timestamp in seconds */
  time: number;
  title: string;
  category: 'CPI' | 'FOMC' | 'NFP' | 'GDP' | 'CRYPTO';
  impact: 2 | 3;
  previous: string;
  forecast: string;
  actual: string;
}

export type PlaybackSpeed = 5 | 15 | 60; // minutes per 1 real second: 5m/s, 15m/s, 60m/s (1h/s)

export interface AutoPauseConfig {
  onOrderFill: boolean;
  onTpSl: boolean;
  onPriceAlert: boolean;
  onMacroEvent: boolean;
}

export interface ReplayTriggerEvent {
  type: 'ORDER_FILLED' | 'TP_HIT' | 'SL_HIT' | 'LIQUIDATED' | 'ALERT_CROSSED' | 'MACRO_UPCOMING' | 'MACRO_RELEASED';
  time: number;
  message: string;
  shouldPause: boolean;
}

export interface ReplaySession {
  id: string;
  name: string;
  scenarioId?: string;
  symbol: MarketSymbol;
  /** Simulation start UTC seconds */
  startTime: number;
  /** Simulation end UTC seconds */
  endTime: number;
  /** Current simulation clock UTC seconds */
  currentClock: number;
  status: 'ACTIVE' | 'COMPLETED';
  initialCapital: number;
  walletBalance: number;
  marginMode?: MarginMode;
  position: Position | null;
  openOrders: LimitOrder[];
  trades: TradeRecord[];
  equityHistory: EquityPoint[];
  peakEquity: number;
  maxDrawdownPct: number;
  drawings: DrawingItem[];
  pinnedTimeframes: Timeframe[];
  layoutMode: 'SINGLE' | 'DUAL';
  leftTimeframe: Timeframe;
  rightTimeframe: Timeframe;
  indicators: IndicatorConfig;
  autoPause: AutoPauseConfig;
  calendarEnabled: boolean;
  notifiedMacroIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ScenarioPreset {
  id: string;
  symbol?: MarketSymbol;
  title: string;
  titleEn?: string;
  tag: string;
  tagEn?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  summary: string;
  summaryEn?: string;
}
