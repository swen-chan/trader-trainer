export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

export type MarketSymbol = 'BTCUSDT' | 'XAUUSD' | 'US100' | 'US500' | 'CN50';

export const ALL_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

export const TIMEFRAME_LABELS: Record<Timeframe, string> = {
  '1m': '1分',
  '5m': '5分',
  '15m': '15分',
  '1h': '1小时',
  '4h': '4小时',
  '1d': '日线',
  '1w': '周线',
};

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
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
export type OrderType = 'MARKET' | 'LIMIT' | 'TRIGGER';
export type TriggerDirection = 'ABOVE' | 'BELOW';
export type TriggerExecType = 'MARKET' | 'LIMIT';
export type MarginMode = 'ISOLATED' | 'CROSS';
export type PositionMode = 'HEDGE' | 'ONE_WAY';

export interface PositionSlots {
  LONG: Position | null;
  SHORT: Position | null;
}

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
  /** Percentage of position to close when TP triggers (1..100; omitted = 100%) */
  takeProfitPct?: number;
  stopLoss?: number;
  /** Percentage of position to close when SL triggers (1..100; omitted = 100%) */
  stopLossPct?: number;
  openedAt: number;
}

export interface LimitOrder {
  id: string;
  side: OrderSide;
  price: number;
  /** Optional conditional/breakout trigger price (when set, order waits until price crosses triggerPrice) */
  triggerPrice?: number;
  /** Crossing direction required to fire triggerPrice ('ABOVE' => price >= trigger, 'BELOW' => price <= trigger) */
  triggerDirection?: TriggerDirection;
  /** Execution type once triggerPrice fires: 'MARKET' (Stop Market) or 'LIMIT' (Stop Limit at `price`) */
  triggerExecType?: TriggerExecType;
  /** Quantity in BTC */
  size: number;
  leverage: number;
  /** Reserved margin in USDT (0 if reduceOnly) */
  reservedMargin: number;
  reduceOnly?: boolean;
  /** Target position slot ('LONG' | 'SHORT'); inferred from side + reduceOnly if omitted */
  positionSide?: OrderSide;
  takeProfit?: number;
  takeProfitPct?: number;
  stopLoss?: number;
  stopLossPct?: number;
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
  /** Position slot affected ('LONG' | 'SHORT'); inferred for legacy trades if omitted */
  positionSide?: OrderSide;
  price: number;
  size: number;
  fee: number;
  /** Realized PnL before fee or net realized PnL? Net realized PnL (gross PnL - close fee) */
  realizedPnl: number;
  grossPnl: number;
  balanceAfter: number;
  /** Extra execution cost (in quote currency) from volatility-scaled spread & slippage */
  slippageCost?: number;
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
  showMacd?: boolean;
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  showRsi?: boolean;
  rsiPeriod?: number;
  maList: MaItemConfig[];
}

export interface DrawingPoint {
  time: number;
  price: number;
}

export interface DrawingItem {
  id: string;
  type: 'hline' | 'trendline' | 'rr_long' | 'rr_short' | 'rect' | 'fib' | 'note';
  /**
   * For hline / note: [ { time, price } ]
   * For trendline / rect / fib: [ start, end ]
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

export type PlaybackSpeed = number; // continuous minutes per 1 real second (1..60, stops at 1m / 5m / 15m / 1h)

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
  /** Optional net realized PnL in quote currency for closing events (drives sound & profit celebration) */
  realizedPnl?: number;
}

export type DatasetSource = 'BINANCE' | 'DUKASCOPY' | 'SYNTHETIC_FALLBACK';

export interface ReplaySession {
  id: string;
  name: string;
  scenarioId?: string;
  /** Quick Play mystery mode: hides calendar date & event title until settlement reveal */
  isBlindReveal?: boolean;
  /** Official Daily Challenge UTC date key (YYYY-MM-DD) when launched from Daily Challenge */
  dailyChallengeDate?: string;
  /** Attempt ordinal (1..3) for that Daily Challenge day */
  dailyAttemptNumber?: number;
  symbol: MarketSymbol;
  /** Locks the session to the dataset source it started on so resuming never teleports prices */
  dataSource?: DatasetSource;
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
  positionMode?: PositionMode;
  /** Legacy/primary single position mirror (kept in sync with `positions` for compatibility) */
  position: Position | null;
  /** Dual-slot positions supporting Hedge Mode (simultaneous Long + Short) */
  positions?: PositionSlots;
  openOrders: LimitOrder[];
  trades: TradeRecord[];
  equityHistory: EquityPoint[];
  peakEquity: number;
  maxDrawdownPct: number;
  drawings: DrawingItem[];
  pinnedTimeframes: Timeframe[];
  /** Set when the user explicitly unpins 1m so legacy migration does not re-add it */
  tf1mDismissed?: boolean;
  layoutMode: 'SINGLE' | 'DUAL';
  leftTimeframe: Timeframe;
  rightTimeframe: Timeframe;
  indicators: IndicatorConfig;
  autoPause: AutoPauseConfig;
  /** Optional realistic execution mode: scales spread & slippage with 1m bar volatility and macro release windows */
  volatilitySlippageEnabled?: boolean;
  /** Optional proportional/indexed price mode: normalizes session start price to 100.00 during active play */
  indexedPriceEnabled?: boolean;
  /** Real market anchor price at session.startTime used to scale prices to base 100.00 */
  indexedPriceAnchor?: number;
  calendarEnabled: boolean;
  notifiedMacroIds: string[];
  /** Optional post-session trader journal / review note */
  reviewNote?: string;
  /** Optional head-to-head benchmark when launched via "Challenge Same Market" from Leaderboard */
  challengeTarget?: {
    username: string;
    returnPct: number;
    maxDrawdownPct: number;
    sessionLabel: string;
  };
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
