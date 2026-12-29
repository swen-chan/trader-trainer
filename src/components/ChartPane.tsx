import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
  Logical,
  LogicalRange,
  SeriesMarker,
  Time,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';
import {
  LinePoint,
  buildTimeframeSeries,
  calculateEMA,
  calculateMA,
  calculateMACD,
  calculateRSI,
  getBucketTime,
  lowerBoundTime,
} from '../engine/aggregator';
import {
  ALL_TIMEFRAMES,
  Candle,
  DrawingItem,
  DrawingPoint,
  IndicatorConfig,
  LimitOrder,
  MacroEvent,
  MarketSymbol,
  OrderSide,
  Position,
  TIMEFRAME_LABELS,
  TIMEFRAME_SECONDS,
  Timeframe,
  TradeRecord,
} from '../types/trading';
import { formatAssetPrice, getAssetSpec, roundAssetPrice as roundRawAssetPrice } from '../data/assets';
import { INDEXED_PRICE_DECIMALS } from '../utils/priceScale';
import { VolatilityExecutionQuote } from '../engine/matchingEngine';
import { COLOR_PALETTES, ColorPaletteId } from '../utils/tradingPrefs';
import { formatRelativeDayClock } from '../data/scenarios';
import { TradeTrajectory, buildTradeTrajectories } from '../engine/tradeTrajectories';
import { formatUSDT, tradeActionLabel } from '../utils/format';
import {
  CandleObstacle,
  PlacedTrajectoryBadge,
  ScreenRect,
  clipSegmentToRect,
  layoutTrajectoryBadges,
  rectOverlapsCandles,
} from '../utils/trajectoryBadgeLayout';
import {
  MagnetMode,
  MagnetSnapResult,
  constrainAngle45,
  formatMeasureDuration,
  snapPriceToCandleOHLC,
} from '../utils/chartInteraction';
import { useI18n } from '../i18n/I18nContext';

export type TradeTrajectoryMode = 'ALL' | 'HOVER' | 'OFF';

function formatCompactSize(size: number): string {
  const abs = Math.abs(size);
  const decimals = abs >= 100 ? 1 : abs >= 1 ? 2 : 4;
  return Number(size.toFixed(decimals)).toString();
}

export type DrawingToolMode =
  | 'CURSOR'
  | 'HLINE'
  | 'ALERT_LINE'
  | 'TRENDLINE'
  | 'RECT'
  | 'FIB'
  | 'NOTE'
  | 'RULER'
  | 'RR_LONG'
  | 'RR_SHORT';

const FIB_LEVELS: { ratio: number; color: string; bold?: boolean }[] = [
  { ratio: 0, color: '#94a3b8' },
  { ratio: 0.236, color: '#64748b' },
  { ratio: 0.382, color: '#38bdf8' },
  { ratio: 0.5, color: '#f2f4f7', bold: true },
  { ratio: 0.618, color: '#f59e0b', bold: true },
  { ratio: 0.786, color: '#a855f7' },
  { ratio: 1, color: '#94a3b8' },
];

const DRAWING_ZONE_COLORS = ['#38bdf8', '#00d084', '#f04452', '#f59e0b'];
const NOTE_TONE_COLORS = ['#f2f4f7', '#00d084', '#f04452', '#f59e0b'];

export interface RRPrefillParams {
  side: OrderSide;
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
}

export interface ChartQuickTradeConfig {
  enabled: boolean;
  notional: number;
  leverage: number;
  volQuote?: VolatilityExecutionQuote | null;
  disabled?: boolean;
  onChangeNotional: (notional: number) => void;
  onChangeLeverage: (leverage: number) => void;
  onQuickMarketOrder: (side: OrderSide, notional: number, leverage: number) => void;
  onClose: () => void;
}

interface ChartPaneProps {
  paneId: string;
  symbol: MarketSymbol;
  timeframe: Timeframe;
  pinnedTimeframes: Timeframe[];
  onChangeTimeframe: (tf: Timeframe) => void;
  preWarmBars: Candle[];
  minuteBars: Candle[];
  currentClock: number;
  markPrice: number;
  indicators: IndicatorConfig;
  position: Position | null;
  positions?: Position[];
  openOrders: LimitOrder[];
  trades: TradeRecord[];
  drawings: DrawingItem[];
  activeTool: DrawingToolMode;
  magnetMode?: MagnetMode;
  onAddDrawing: (item: DrawingItem) => void;
  onUpdateDrawing: (item: DrawingItem) => void;
  onRemoveDrawing: (id: string) => void;
  onResetTool: () => void;
  onUpdateTpSl?: (tp?: number, sl?: number, side?: OrderSide) => string | undefined;
  onModifyLimitOrder?: (orderId: string, newPrice: number) => string | undefined;
  onCancelOrder?: (orderId: string) => void;
  onPrefillOrderFromRR?: (params: RRPrefillParams) => void;
  onCloseVolume?: () => void;
  onCloseMacd?: () => void;
  onCloseRsi?: () => void;
  macroEvents: MacroEvent[];
  calendarEnabled: boolean;
  showTradeTrajectories?: boolean;
  trajectoryMode?: TradeTrajectoryMode;
  focusRequest?: { time: number; seq: number } | null;
  /** Light mystery mode: formats X-axis & crosshair timestamps relative to sessionStartTime */
  maskDates?: boolean;
  sessionStartTime?: number;
  /** Proportional/indexed price display mode (session start normalized to 100.00) */
  isIndexedPrice?: boolean;
  /** Semantic up/down candle & overlay color palette */
  colorPalette?: ColorPaletteId;
  /** Optional UpsideMAX-style draggable quick-trade floating bar on chart */
  quickTrade?: ChartQuickTradeConfig;
}

interface HoverLegend {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  changePct: number;
}

type DragEditState =
  | {
      kind: 'HLINE';
      drawing: DrawingItem;
    }
  | {
      kind: 'TREND_PT';
      drawing: DrawingItem;
      pointIndex: 0 | 1;
    }
  | {
      kind: 'TREND_BODY';
      drawing: DrawingItem;
      startLogical: number;
      startPrice: number;
      origPoints: [DrawingPoint, DrawingPoint];
    }
  | {
      kind: 'RR_TP' | 'RR_SL' | 'RR_ENTRY' | 'RR_RIGHT';
      drawing: DrawingItem;
    }
  | {
      kind: 'RR_BODY';
      drawing: DrawingItem;
      startLogical: number;
      startPrice: number;
      origPoints: [DrawingPoint, DrawingPoint, DrawingPoint];
    }
  | {
      kind: 'NOTE_BODY';
      drawing: DrawingItem;
      startLogical: number;
      startPrice: number;
      origPoint: DrawingPoint;
    };

interface OrderPillDragState {
  kind: 'TP' | 'SL' | 'LIMIT';
  positionSide?: OrderSide;
  orderId?: string;
  origPrice: number;
  livePrice: number;
  liveY: number;
  startClientY: number;
  moved: boolean;
}

function timeToLogicalIndex(candles: Candle[], tf: Timeframe, targetTime: number): number | null {
  if (candles.length === 0) return null;
  const tfSec = TIMEFRAME_SECONDS[tf];
  const bucket = getBucketTime(targetTime, tf);
  const firstTime = candles[0].time;
  const lastTime = candles[candles.length - 1].time;

  if (bucket > lastTime) {
    return candles.length - 1 + (bucket - lastTime) / tfSec;
  }
  if (bucket < firstTime) {
    return -((firstTime - bucket) / tfSec);
  }
  const idx = lowerBoundTime(candles, bucket);
  return Math.min(candles.length - 1, idx);
}

function logicalIndexToTime(candles: Candle[], tf: Timeframe, logical: number): number | null {
  if (candles.length === 0) return null;
  const tfSec = TIMEFRAME_SECONDS[tf];
  const rounded = Math.round(logical);
  if (rounded >= 0 && rounded < candles.length) {
    return candles[rounded].time;
  }
  if (rounded >= candles.length) {
    const lastTime = candles[candles.length - 1].time;
    return lastTime + (rounded - (candles.length - 1)) * tfSec;
  }
  const firstTime = candles[0].time;
  return firstTime + rounded * tfSec;
}

export const ChartPane: React.FC<ChartPaneProps> = ({
  paneId,
  symbol,
  timeframe,
  pinnedTimeframes,
  onChangeTimeframe,
  preWarmBars,
  minuteBars,
  currentClock,
  markPrice,
  indicators,
  position,
  positions,
  openOrders,
  trades,
  drawings,
  activeTool,
  magnetMode = 'OFF',
  onAddDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onResetTool,
  onUpdateTpSl,
  onModifyLimitOrder,
  onCancelOrder,
  onPrefillOrderFromRR,
  onCloseVolume,
  onCloseMacd,
  onCloseRsi,
  macroEvents,
  calendarEnabled,
  showTradeTrajectories = true,
  trajectoryMode,
  focusRequest,
  maskDates = false,
  sessionStartTime = 0,
  isIndexedPrice = false,
  colorPalette = 'GREEN_UP',
  quickTrade,
}) => {
  const effectiveTrajectoryMode: TradeTrajectoryMode =
    trajectoryMode ?? (showTradeTrajectories ? 'ALL' : 'OFF');
  const activePositions = useMemo<Position[]>(
    () => (positions ? positions : position ? [position] : []),
    [positions, position]
  );
  const { lang, tr } = useI18n();
  const pal = COLOR_PALETTES[colorPalette] ?? COLOR_PALETTES.GREEN_UP;
  const assetSpec = getAssetSpec(symbol);
  const effectivePriceDecimals = isIndexedPrice ? INDEXED_PRICE_DECIMALS : assetSpec.priceDecimals;
  const effectiveBaseUnit = isIndexedPrice ? 'U' : assetSpec.baseUnit;
  const roundAssetPrice = useCallback(
    (v: number, sym: MarketSymbol) =>
      isIndexedPrice ? Number(v.toFixed(INDEXED_PRICE_DECIMALS)) : roundRawAssetPrice(v, sym),
    [isIndexedPrice]
  );
  const fmtPrice = useCallback(
    (v: number) =>
      isIndexedPrice
        ? v.toLocaleString('en-US', {
            minimumFractionDigits: INDEXED_PRICE_DECIMALS,
            maximumFractionDigits: INDEXED_PRICE_DECIMALS,
          })
        : formatAssetPrice(v, symbol),
    [symbol, isIndexedPrice]
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const maSeriesMapRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const prevTimeframeRef = useRef<Timeframe | null>(null);

  // Synchronized Resizable Sub-Pane Refs (Volume, MACD & RSI)
  const volContainerRef = useRef<HTMLDivElement | null>(null);
  const volChartRef = useRef<IChartApi | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  const macdContainerRef = useRef<HTMLDivElement | null>(null);
  const macdChartRef = useRef<IChartApi | null>(null);
  const macdDifSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdDeaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdHistSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);

  const rsiContainerRef = useRef<HTMLDivElement | null>(null);
  const rsiChartRef = useRef<IChartApi | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const syncingRangeRef = useRef<boolean>(false);
  const syncingCrosshairRef = useRef<boolean>(false);

  // User-resizable heights for Volume / MACD / RSI sub-panes (persisted in localStorage)
  const [paneHeights, setPaneHeights] = useState<{ vol: number; macd: number; rsi: number }>(() => {
    try {
      const raw = localStorage.getItem('trader_trainer_subpane_heights_v1');
      if (raw) {
        const p = JSON.parse(raw) as Partial<{ vol: number; macd: number; rsi: number }>;
        return {
          vol: typeof p.vol === 'number' ? Math.max(54, Math.min(260, p.vol)) : 78,
          macd: typeof p.macd === 'number' ? Math.max(64, Math.min(320, p.macd)) : 116,
          rsi: typeof p.rsi === 'number' ? Math.max(64, Math.min(280, p.rsi)) : 98,
        };
      }
    } catch {
      // ignore
    }
    return { vol: 78, macd: 116, rsi: 98 };
  });
  const [resizingSubpane, setResizingSubpane] = useState<{
    pane: 'vol' | 'macd' | 'rsi';
    startY: number;
    startHeight: number;
  } | null>(null);
  const paneHeightsRef = useRef(paneHeights);
  paneHeightsRef.current = paneHeights;

  const [hoverLegend, setHoverLegend] = useState<HoverLegend | null>(null);
  const [hoverMaValues, setHoverMaValues] = useState<Record<string, number> | null>(null);
  const [hoverTimeSec, setHoverTimeSec] = useState<number | null>(null);

  // Trendline creation state (supports BOTH click-move-click AND press-drag-release!)
  const [draftPoint, setDraftPoint] = useState<DrawingPoint | null>(null);
  const [cursorCoord, setCursorCoord] = useState<{ x: number; y: number } | null>(null);
  const [draftAngleDeg, setDraftAngleDeg] = useState<0 | 45 | 90 | null>(null);
  const [magnetSnap, setMagnetSnap] = useState<MagnetSnapResult | null>(null);
  const draftPressPixelRef = useRef<{ x: number; y: number } | null>(null);

  // Temporary Measure Ruler state (Shift + Click/Drag in Cursor mode OR Ruler tool)
  const [measureState, setMeasureState] = useState<{
    start: DrawingPoint;
    end: DrawingPoint;
    active: boolean;
  } | null>(null);
  const measurePressPixelRef = useRef<{ x: number; y: number } | null>(null);

  // Selection & hover & drag-editing for existing drawings & interactive order pills
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredTrajId, setHoveredTrajId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState<{
    id: string;
    text: string;
    color: string;
  } | null>(null);
  const [dragEdit, setDragEdit] = useState<DragEditState | null>(null);
  const [pillDrag, setPillDrag] = useState<OrderPillDragState | null>(null);
  const pillDragRef = useRef<OrderPillDragState | null>(null);
  pillDragRef.current = pillDrag;
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 500,
  });
  // Draggable Quick-Trade bar position (persisted in localStorage)
  const [qtPos, setQtPos] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem('trader_trainer_qt_pos');
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return { x: Math.max(8, parsed.x), y: Math.max(44, parsed.y) };
        }
      }
    } catch {
      // ignore
    }
    return { x: 14, y: 54 };
  });
  const qtDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = qtDragRef.current;
      if (!d) return;
      const maxX = Math.max(12, stageSize.width - 330);
      const maxY = Math.max(48, stageSize.height - 64);
      const nx = Math.max(8, Math.min(maxX, d.origX + (e.clientX - d.startX)));
      const ny = Math.max(42, Math.min(maxY, d.origY + (e.clientY - d.startY)));
      setQtPos({ x: nx, y: ny });
    };
    const onUp = () => {
      if (!qtDragRef.current) return;
      qtDragRef.current = null;
      setQtPos((cur) => {
        try {
          localStorage.setItem('trader_trainer_qt_pos', JSON.stringify(cur));
        } catch {
          // ignore
        }
        return cur;
      });
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [stageSize.width, stageSize.height]);
  const [overlayTick, setOverlayTick] = useState(0);

  // Build zero-lookahead candles for this timeframe
  const candles = useMemo(
    () => buildTimeframeSeries(timeframe, preWarmBars, minuteBars, currentClock),
    [timeframe, preWarmBars, minuteBars, currentClock]
  );

  const candlesRef = useRef<Candle[]>(candles);
  candlesRef.current = candles;

  const computedMaMap = useMemo(() => {
    const map = new Map<string, LinePoint[]>();
    for (const ma of indicators.maList) {
      if (!ma.enabled) continue;
      const pts =
        ma.type === 'EMA' ? calculateEMA(candles, ma.period) : calculateMA(candles, ma.period);
      map.set(ma.id, pts);
    }
    return map;
  }, [candles, indicators.maList]);

  const showVolume = Boolean(indicators.showVolume);
  const showMacd = Boolean(indicators.showMacd);
  const macdFast = indicators.macdFast ?? 12;
  const macdSlow = indicators.macdSlow ?? 26;
  const macdSignal = indicators.macdSignal ?? 9;

  const showRsi = Boolean(indicators.showRsi);
  const rsiPeriod = indicators.rsiPeriod ?? 14;

  const displayedVolume = useMemo(() => {
    if (candles.length === 0) return null;
    if (hoverTimeSec !== null) {
      const idx = lowerBoundTime(candles, hoverTimeSec);
      if (idx < candles.length && candles[idx].time === hoverTimeSec) {
        const c = candles[idx];
        return { value: c.volume, isUp: c.close >= c.open };
      }
    }
    const last = candles[candles.length - 1];
    return { value: last.volume, isUp: last.close >= last.open };
  }, [candles, hoverTimeSec]);

  const computedMacd = useMemo(() => {
    if (!showMacd) return null;
    return calculateMACD(candles, macdFast, macdSlow, macdSignal);
  }, [showMacd, candles, macdFast, macdSlow, macdSignal]);

  const computedRsi = useMemo(() => {
    if (!showRsi) return null;
    return calculateRSI(candles, rsiPeriod);
  }, [showRsi, candles, rsiPeriod]);

  const displayedMacd = useMemo(() => {
    if (!computedMacd) return null;
    const findVal = (arr: { time: number; value: number }[]): number | null => {
      if (arr.length === 0) return null;
      if (hoverTimeSec !== null) {
        const hit = arr.find((p) => p.time === hoverTimeSec);
        if (hit) return hit.value;
      }
      return arr[arr.length - 1].value;
    };
    return {
      dif: findVal(computedMacd.dif),
      dea: findVal(computedMacd.dea),
      hist: findVal(computedMacd.hist),
    };
  }, [computedMacd, hoverTimeSec]);

  const displayedRsi = useMemo(() => {
    if (!computedRsi || computedRsi.length === 0) return null;
    if (hoverTimeSec !== null) {
      const hit = computedRsi.find((p) => p.time === hoverTimeSec);
      if (hit) return hit.value;
    }
    return computedRsi[computedRsi.length - 1].value;
  }, [computedRsi, hoverTimeSec]);

  const syncCrosshairFrom = useCallback(
    (source: 'MAIN' | 'VOL' | 'MACD' | 'RSI', time: Time | null) => {
      if (syncingCrosshairRef.current) return;
      syncingCrosshairRef.current = true;
      const syncOne = (
        chart: IChartApi | null,
        series: ISeriesApi<'Candlestick' | 'Histogram' | 'Line'> | null
      ) => {
        if (!chart || !series) return;
        try {
          if (time !== null) {
            // Passing NaN as price draws the vertical crosshair & bottom time-axis pill without a bogus horizontal price line
            chart.setCrosshairPosition(NaN, time, series);
          } else {
            chart.clearCrosshairPosition();
          }
        } catch {
          // ignore if target sub-pane has no matching bar yet
        }
      };

      try {
        if (source !== 'MAIN') syncOne(chartRef.current, candleSeriesRef.current);
        if (source !== 'VOL') syncOne(volChartRef.current, volSeriesRef.current);
        if (source !== 'MACD') syncOne(macdChartRef.current, macdHistSeriesRef.current);
        if (source !== 'RSI') syncOne(rsiChartRef.current, rsiSeriesRef.current);
      } finally {
        syncingCrosshairRef.current = false;
      }
    },
    []
  );

  const syncLogicalRangeFrom = useCallback(
    (source: 'MAIN' | 'VOL' | 'MACD' | 'RSI', range: LogicalRange | null) => {
      if (!range || syncingRangeRef.current) return;
      syncingRangeRef.current = true;
      try {
        if (source !== 'MAIN' && chartRef.current) {
          chartRef.current.timeScale().setVisibleLogicalRange(range);
        }
        if (source !== 'VOL' && volChartRef.current) {
          volChartRef.current.timeScale().setVisibleLogicalRange(range);
        }
        if (source !== 'MACD' && macdChartRef.current) {
          macdChartRef.current.timeScale().setVisibleLogicalRange(range);
        }
        if (source !== 'RSI' && rsiChartRef.current) {
          rsiChartRef.current.timeScale().setVisibleLogicalRange(range);
        }
      } catch {
        // ignore while sub-pane is empty or initializing
      } finally {
        syncingRangeRef.current = false;
      }
    },
    []
  );

  // Drag-resize handler for Volume / MACD / RSI sub-panes
  useEffect(() => {
    if (!resizingSubpane) return;

    const minMap = { vol: 54, macd: 64, rsi: 64 };
    const maxMap = { vol: 260, macd: 320, rsi: 280 };

    const updateFromClientY = (clientY: number) => {
      const delta = resizingSubpane.startY - clientY;
      const rawNext = resizingSubpane.startHeight + delta;
      // Ensure main candlestick chart keeps at least 140px of vertical breathing room
      const totalAvail = wrapperRef.current?.clientHeight ?? 600;
      const curH = paneHeightsRef.current;
      const otherSubHeight =
        (resizingSubpane.pane !== 'vol' && showVolume ? curH.vol : 0) +
        (resizingSubpane.pane !== 'macd' && showMacd ? curH.macd : 0) +
        (resizingSubpane.pane !== 'rsi' && showRsi ? curH.rsi : 0);
      const dynamicMax = Math.max(
        minMap[resizingSubpane.pane],
        Math.min(maxMap[resizingSubpane.pane], totalAvail - 32 - 140 - otherSubHeight)
      );
      const clamped = Math.max(minMap[resizingSubpane.pane], Math.min(dynamicMax, Math.round(rawNext)));
      setPaneHeights((prev) => ({ ...prev, [resizingSubpane.pane]: clamped }));
    };

    const onMove = (e: MouseEvent) => {
      e.preventDefault();
      updateFromClientY(e.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) {
        updateFromClientY(e.touches[0].clientY);
      }
    };
    const onUp = () => {
      setResizingSubpane(null);
      try {
        localStorage.setItem(
          'trader_trainer_subpane_heights_v1',
          JSON.stringify(paneHeightsRef.current)
        );
      } catch {
        // ignore
      }
    };

    document.body.style.cursor = 'ns-resize';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onUp);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onUp);
    };
  }, [resizingSubpane, showVolume, showMacd, showRsi]);

  const latestLegend: HoverLegend | null = useMemo(() => {
    if (hoverLegend) return hoverLegend;
    const last = candles[candles.length - 1];
    if (!last) return null;
    const chg = last.open > 0 ? ((last.close - last.open) / last.open) * 100 : 0;
    return {
      open: last.open,
      high: last.high,
      low: last.low,
      close: last.close,
      volume: last.volume,
      changePct: chg,
    };
  }, [hoverLegend, candles]);

  const displayedMaValues = useMemo(() => {
    const out: { id: string; label: string; color: string; value: number | null }[] = [];
    for (const ma of indicators.maList) {
      if (!ma.enabled) continue;
      let val: number | null = null;
      if (hoverMaValues && hoverMaValues[ma.id] !== undefined) {
        val = hoverMaValues[ma.id];
      } else {
        const pts = computedMaMap.get(ma.id);
        if (pts && pts.length > 0) {
          val = pts[pts.length - 1].value;
        }
      }
      out.push({
        id: ma.id,
        label: `${ma.type}(${ma.period})`,
        color: ma.color,
        value: val,
      });
    }
    return out;
  }, [indicators.maList, hoverMaValues, computedMaMap]);

  const rafOverlayRef = useRef<number | null>(null);
  const refreshOverlay = useCallback(() => {
    if (rafOverlayRef.current !== null) return;
    rafOverlayRef.current = window.requestAnimationFrame(() => {
      rafOverlayRef.current = null;
      setOverlayTick((v) => (v + 1) % 1000000);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (rafOverlayRef.current !== null) {
        window.cancelAnimationFrame(rafOverlayRef.current);
        rafOverlayRef.current = null;
      }
    };
  }, []);

  const minPriceTick = Math.pow(10, -effectivePriceDecimals);

  // Convert local (x, y) pixel in chart container to { time, price, logical }
  const pixelToChartPoint = useCallback(
    (x: number, y: number): { time: number; price: number; logical: number } | null => {
      const chart = chartRef.current;
      const candleSeries = candleSeriesRef.current;
      if (!chart || !candleSeries) return null;
      const price = candleSeries.coordinateToPrice(y);
      if (price === null || price <= 0) return null;
      const logical = chart.timeScale().coordinateToLogical(x);
      if (logical === null) return null;
      const t = logicalIndexToTime(candlesRef.current, timeframe, logical) ?? currentClock;
      return {
        time: t,
        price: roundAssetPrice(price, symbol),
        logical,
      };
    },
    [timeframe, currentClock, symbol, roundAssetPrice]
  );

  // Resolve chart point with optional Shift 0°/45°/90° angle lock and OHLC Magnet Snap
  const resolveInteractivePoint = useCallback(
    (
      x: number,
      y: number,
      opts?: {
        allowMagnet?: boolean;
        shiftKey?: boolean;
        angleAnchor?: DrawingPoint | null;
      }
    ): {
      time: number;
      price: number;
      logical: number;
      snapped: MagnetSnapResult | null;
      displayCoord: { x: number; y: number };
      angleDeg: 0 | 45 | 90 | null;
    } | null => {
      const chart = chartRef.current;
      const candleSeries = candleSeriesRef.current;
      if (!chart || !candleSeries) return null;

      if (opts?.shiftKey && opts.angleAnchor) {
        const anchorLogical = timeToLogicalIndex(
          candlesRef.current,
          timeframe,
          opts.angleAnchor.time
        );
        const ax =
          anchorLogical !== null
            ? chart.timeScale().logicalToCoordinate(anchorLogical as Logical)
            : null;
        const ay = candleSeries.priceToCoordinate(opts.angleAnchor.price);
        if (ax !== null && ay !== null) {
          const locked = constrainAngle45({ x: Number(ax), y: Number(ay) }, { x, y });
          const pt = pixelToChartPoint(locked.x, locked.y);
          if (pt) {
            const lockedPrice =
              locked.angleDeg === 0
                ? roundAssetPrice(opts.angleAnchor.price, symbol)
                : pt.price;
            const lockedY = locked.angleDeg === 0 ? Number(ay) : locked.y;
            return {
              time: pt.time,
              price: lockedPrice,
              logical: pt.logical,
              snapped: null,
              displayCoord: { x: locked.x, y: lockedY },
              angleDeg: locked.angleDeg,
            };
          }
        }
      }

      const rawPt = pixelToChartPoint(x, y);
      if (!rawPt) return null;

      if (opts?.allowMagnet !== false && magnetMode !== 'OFF') {
        const barIndex = Math.round(rawPt.logical);
        const barX = chart.timeScale().logicalToCoordinate(barIndex as Logical);
        const snap = snapPriceToCandleOHLC({
          candles: candlesRef.current,
          barIndex,
          rawY: y,
          barX: barX !== null ? Number(barX) : x,
          mode: magnetMode,
          priceToY: (p) => candleSeries.priceToCoordinate(p),
        });
        if (snap) {
          return {
            time: snap.candleTime,
            price: roundAssetPrice(snap.price, symbol),
            logical: barIndex,
            snapped: snap,
            displayCoord: { x: snap.x, y: snap.y },
            angleDeg: null,
          };
        }
      }

      return {
        ...rawPt,
        snapped: null,
        displayCoord: { x, y },
        angleDeg: null,
      };
    },
    [magnetMode, pixelToChartPoint, symbol, timeframe]
  );

  // Keyboard Delete / Backspace removes selected drawing; Escape also clears Measure Ruler
  useEffect(() => {
    if (!selectedId && !measureState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (selectedId && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        onRemoveDrawing(selectedId);
        setSelectedId(null);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
        setMeasureState(null);
        measurePressPixelRef.current = null;
        setMagnetSnap(null);
        setDraftAngleDeg(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, measureState, onRemoveDrawing]);

  // Clear magnet preview indicator when magnet is off or idle in cursor mode
  useEffect(() => {
    if (magnetMode === 'OFF' || (activeTool === 'CURSOR' && !dragEdit && !measureState?.active)) {
      setMagnetSnap(null);
    }
  }, [magnetMode, activeTool, dragEdit, measureState?.active]);

  // Clear frozen Measure Ruler when switching to another drawing tool
  useEffect(() => {
    if (activeTool !== 'CURSOR' && activeTool !== 'RULER') {
      setMeasureState(null);
      measurePressPixelRef.current = null;
    }
  }, [activeTool]);

  // Global window drag handler while dragging an existing support line or trendline endpoint/body
  useEffect(() => {
    if (!dragEdit) return;

    const onWinMove = (e: MouseEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width - 50, e.clientX - rect.left));
      const y = Math.max(4, Math.min(rect.height - 24, e.clientY - rect.top));

      const supportsMagnet =
        dragEdit.kind === 'HLINE' ||
        dragEdit.kind === 'TREND_PT' ||
        dragEdit.kind === 'RR_TP' ||
        dragEdit.kind === 'RR_SL' ||
        dragEdit.kind === 'RR_ENTRY';
      const shiftAnchor =
        dragEdit.kind === 'TREND_PT' && dragEdit.drawing.type === 'trendline'
          ? dragEdit.drawing.points[dragEdit.pointIndex === 0 ? 1 : 0] ?? null
          : null;

      const pt = resolveInteractivePoint(x, y, {
        allowMagnet: supportsMagnet,
        shiftKey: e.shiftKey && shiftAnchor !== null,
        angleAnchor: shiftAnchor,
      });
      if (!pt) return;
      setMagnetSnap(pt.snapped);

      if (dragEdit.kind === 'HLINE') {
        onUpdateDrawing({
          ...dragEdit.drawing,
          alertTriggered: false,
          points: [{ time: dragEdit.drawing.points[0]?.time ?? pt.time, price: pt.price }],
        });
      } else if (dragEdit.kind === 'TREND_PT') {
        const nextPts = [...dragEdit.drawing.points];
        nextPts[dragEdit.pointIndex] = { time: pt.time, price: pt.price };
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: nextPts,
        });
      } else if (dragEdit.kind === 'TREND_BODY') {
        const deltaLogical = Math.round(pt.logical - dragEdit.startLogical);
        const deltaPrice = pt.price - dragEdit.startPrice;
        const tfSec = TIMEFRAME_SECONDS[timeframe];
        const p0: DrawingPoint = {
          time: dragEdit.origPoints[0].time + deltaLogical * tfSec,
          price: roundAssetPrice(Math.max(minPriceTick, dragEdit.origPoints[0].price + deltaPrice), symbol),
        };
        const p1: DrawingPoint = {
          time: dragEdit.origPoints[1].time + deltaLogical * tfSec,
          price: roundAssetPrice(Math.max(minPriceTick, dragEdit.origPoints[1].price + deltaPrice), symbol),
        };
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [p0, p1],
        });
      } else if (dragEdit.kind === 'RR_TP' && dragEdit.drawing.points.length >= 3) {
        const isLong = dragEdit.drawing.type === 'rr_long';
        const entryP = dragEdit.drawing.points[0].price;
        const clamped = isLong
          ? roundAssetPrice(Math.max(entryP + minPriceTick, pt.price), symbol)
          : roundAssetPrice(Math.min(Math.max(minPriceTick, entryP - minPriceTick), pt.price), symbol);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            dragEdit.drawing.points[0],
            { ...dragEdit.drawing.points[1], price: clamped },
            dragEdit.drawing.points[2],
          ],
        });
      } else if (dragEdit.kind === 'RR_SL' && dragEdit.drawing.points.length >= 3) {
        const isLong = dragEdit.drawing.type === 'rr_long';
        const entryP = dragEdit.drawing.points[0].price;
        const clamped = isLong
          ? roundAssetPrice(Math.min(Math.max(minPriceTick, entryP - minPriceTick), pt.price), symbol)
          : roundAssetPrice(Math.max(entryP + minPriceTick, pt.price), symbol);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            dragEdit.drawing.points[0],
            dragEdit.drawing.points[1],
            { ...dragEdit.drawing.points[2], price: clamped },
          ],
        });
      } else if (dragEdit.kind === 'RR_ENTRY' && dragEdit.drawing.points.length >= 3) {
        const tpP = dragEdit.drawing.points[1].price;
        const slP = dragEdit.drawing.points[2].price;
        const lowBound = Math.min(tpP, slP) + minPriceTick;
        const highBound = Math.max(tpP, slP) - minPriceTick;
        const clamped =
          highBound > lowBound
            ? Math.max(lowBound, Math.min(highBound, pt.price))
            : Math.max(minPriceTick, pt.price);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            { ...dragEdit.drawing.points[0], price: roundAssetPrice(clamped, symbol) },
            dragEdit.drawing.points[1],
            dragEdit.drawing.points[2],
          ],
        });
      } else if (dragEdit.kind === 'RR_RIGHT' && dragEdit.drawing.points.length >= 3) {
        const tfSec = TIMEFRAME_SECONDS[timeframe];
        const minEndTime = dragEdit.drawing.points[0].time + 3 * tfSec;
        const nextEnd = Math.max(minEndTime, pt.time);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            dragEdit.drawing.points[0],
            { ...dragEdit.drawing.points[1], time: nextEnd },
            { ...dragEdit.drawing.points[2], time: nextEnd },
          ],
        });
      } else if (dragEdit.kind === 'RR_BODY') {
        const deltaLogical = Math.round(pt.logical - dragEdit.startLogical);
        const deltaPrice = pt.price - dragEdit.startPrice;
        const tfSec = TIMEFRAME_SECONDS[timeframe];
        const shiftPt = (p: DrawingPoint): DrawingPoint => ({
          time: p.time + deltaLogical * tfSec,
          price: roundAssetPrice(Math.max(minPriceTick, p.price + deltaPrice), symbol),
        });
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            shiftPt(dragEdit.origPoints[0]),
            shiftPt(dragEdit.origPoints[1]),
            shiftPt(dragEdit.origPoints[2]),
          ],
        });
      } else if (dragEdit.kind === 'NOTE_BODY') {
        const deltaLogical = Math.round(pt.logical - dragEdit.startLogical);
        const deltaPrice = pt.price - dragEdit.startPrice;
        const tfSec = TIMEFRAME_SECONDS[timeframe];
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            {
              time: dragEdit.origPoint.time + deltaLogical * tfSec,
              price: roundAssetPrice(Math.max(minPriceTick, dragEdit.origPoint.price + deltaPrice), symbol),
            },
          ],
        });
      }
    };

    const onWinUp = () => {
      setDragEdit(null);
      setMagnetSnap(null);
    };

    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, [dragEdit, onUpdateDrawing, resolveInteractivePoint, timeframe, symbol, minPriceTick]);

  // Global window drag handler while actively measuring with Measure Ruler (Shift+Drag or Ruler tool)
  useEffect(() => {
    if (!measureState?.active) return;

    const onWinMove = (e: MouseEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width - 72, e.clientX - rect.left));
      const y = Math.max(4, Math.min(rect.height - 26, e.clientY - rect.top));
      const pt = resolveInteractivePoint(x, y, { allowMagnet: true });
      if (!pt) return;
      setMagnetSnap(pt.snapped);
      setMeasureState((prev) =>
        prev && prev.active ? { ...prev, end: { time: pt.time, price: pt.price } } : prev
      );
    };

    const onWinUp = (e: MouseEvent) => {
      const pressPx = measurePressPixelRef.current;
      measurePressPixelRef.current = null;
      if (!pressPx || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (Math.hypot(x - pressPx.x, y - pressPx.y) >= 8) {
        setMeasureState((prev) => (prev ? { ...prev, active: false } : null));
        setMagnetSnap(null);
        if (activeTool === 'RULER') {
          onResetTool();
        }
      }
    };

    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, [measureState?.active, resolveInteractivePoint, activeTool, onResetTool]);

  // Global window drag handler while dragging an on-chart TP / SL / Limit Order pill vertically
  useEffect(() => {
    if (!pillDrag) return;

    const onWinMove = (e: MouseEvent) => {
      const el = containerRef.current;
      const candleSeries = candleSeriesRef.current;
      if (!el || !candleSeries) return;
      const rect = el.getBoundingClientRect();
      const y = Math.max(12, Math.min(rect.height - 28, e.clientY - rect.top));
      const p = candleSeries.coordinateToPrice(y);
      if (p === null || p <= 0) return;
      const roundedPrice = roundAssetPrice(p, symbol);
      setPillDrag((prev) => {
        if (!prev) return null;
        const moved = prev.moved || Math.abs(e.clientY - prev.startClientY) > 3;
        return {
          ...prev,
          liveY: y,
          livePrice: roundedPrice,
          moved,
        };
      });
    };

    const onWinUp = () => {
      const current = pillDragRef.current;
      setPillDrag(null);
      const minStep = Math.pow(10, -effectivePriceDecimals);
      if (!current || !current.moved || Math.abs(current.livePrice - current.origPrice) < minStep) {
        return;
      }
      if (current.kind === 'TP' || current.kind === 'SL') {
        const targetPos =
          activePositions.find((p) => p.side === current.positionSide) ?? activePositions[0];
        if (targetPos) {
          if (current.kind === 'TP') {
            onUpdateTpSl?.(current.livePrice, targetPos.stopLoss, targetPos.side);
          } else {
            onUpdateTpSl?.(targetPos.takeProfit, current.livePrice, targetPos.side);
          }
        }
      } else if (current.kind === 'LIMIT' && current.orderId) {
        onModifyLimitOrder?.(current.orderId, current.livePrice);
      }
    };

    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, [
    pillDrag !== null,
    activePositions,
    onUpdateTpSl,
    onModifyLimitOrder,
    symbol,
    effectivePriceDecimals,
    roundAssetPrice,
  ]);

  // Initialize Lightweight Chart instance once per pane
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    setStageSize({ width: el.clientWidth, height: el.clientHeight });

    const chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#090a0c' },
        textColor: '#8a93a2',
        fontFamily: "'JetBrains Mono', -apple-system, BlinkMacSystemFont, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#13171d' },
        horzLines: { color: '#13171d' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#474d57',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2b3139',
        },
        horzLine: {
          color: '#474d57',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#2b3139',
        },
      },
      rightPriceScale: {
        borderColor: '#1e2329',
        minimumWidth: 80,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor: '#1e2329',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 24,
        barSpacing: 8,
      },
    });

    const initPrec = effectivePriceDecimals;
    const candleSeries = chart.addCandlestickSeries({
      upColor: pal.up,
      downColor: pal.down,
      borderUpColor: pal.up,
      borderDownColor: pal.down,
      wickUpColor: pal.up,
      wickDownColor: pal.down,
      priceFormat: { type: 'price', precision: initPrec, minMove: Math.pow(10, -initPrec) },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;

    chart.subscribeClick(() => {
      setSelectedId(null);
      setMeasureState((prev) => (prev && !prev.active ? null : prev));
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverLegend(null);
        setHoverMaValues(null);
        setHoverTimeSec(null);
        syncCrosshairFrom('MAIN', null);
        return;
      }
      const tSec = Number(param.time);
      setHoverTimeSec(tSec);
      syncCrosshairFrom('MAIN', param.time);
      const data = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (data) {
        const idx = lowerBoundTime(candlesRef.current, tSec);
        const matchedVol =
          idx < candlesRef.current.length && candlesRef.current[idx].time === tSec
            ? candlesRef.current[idx].volume
            : 0;
        const chg = data.open > 0 ? ((data.close - data.open) / data.open) * 100 : 0;
        setHoverLegend({
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          volume: matchedVol,
          changePct: chg,
        });
      }

      const maHovered: Record<string, number> = {};
      for (const [id, series] of maSeriesMapRef.current.entries()) {
        const pt = param.seriesData.get(series) as { value?: number } | undefined;
        if (pt && typeof pt.value === 'number') {
          maHovered[id] = pt.value;
        }
      }
      setHoverMaValues(maHovered);
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      refreshOverlay();
      syncLogicalRangeFrom('MAIN', range);
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          setStageSize({ width, height });
          refreshOverlay();
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      maSeriesMapRef.current.clear();
      priceLinesRef.current = [];
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [refreshOverlay, syncLogicalRangeFrom, syncCrosshairFrom]);

  // Keep candlestick, MA & MACD price scale precision in sync with selected asset / indexed price mode
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    const prec = effectivePriceDecimals;
    const fmt = {
      type: 'price' as const,
      precision: prec,
      minMove: Math.pow(10, -prec),
    };
    cs.applyOptions({
      upColor: pal.up,
      downColor: pal.down,
      borderUpColor: pal.up,
      borderDownColor: pal.down,
      wickUpColor: pal.up,
      wickDownColor: pal.down,
      priceFormat: fmt,
    });
    for (const maSeries of maSeriesMapRef.current.values()) {
      maSeries.applyOptions({ priceFormat: fmt });
    }
    chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
    if (macdHistSeriesRef.current && macdDifSeriesRef.current && macdDeaSeriesRef.current) {
      const macdPrec = isIndexedPrice ? 4 : 2;
      const macdFmt = {
        type: 'price' as const,
        precision: macdPrec,
        minMove: Math.pow(10, -macdPrec),
      };
      macdHistSeriesRef.current.applyOptions({ priceFormat: macdFmt });
      macdDifSeriesRef.current.applyOptions({ priceFormat: macdFmt });
      macdDeaSeriesRef.current.applyOptions({ priceFormat: macdFmt });
      macdChartRef.current?.priceScale('right').applyOptions({ autoScale: true });
    }
  }, [symbol, effectivePriceDecimals, isIndexedPrice, showMacd, pal.up, pal.down]);

  // Show time-axis labels only on the bottom-most visible chart pane (Main, Volume, MACD, or RSI)
  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ visible: !showVolume && !showMacd && !showRsi });
    volChartRef.current?.timeScale().applyOptions({ visible: showVolume && !showMacd && !showRsi });
    macdChartRef.current?.timeScale().applyOptions({ visible: showMacd && !showRsi });
    rsiChartRef.current?.timeScale().applyOptions({ visible: showRsi });
  }, [showVolume, showMacd, showRsi]);

  // Apply light relative-day time formatting during Quick Play blind reveal; restore real dates on settle
  useEffect(() => {
    const charts = [chartRef.current, volChartRef.current, macdChartRef.current, rsiChartRef.current];
    if (maskDates && sessionStartTime > 0) {
      const fmtRel = (time: Time): string => {
        const ts = typeof time === 'number' ? time : Number(time);
        if (!Number.isFinite(ts)) return '';
        return formatRelativeDayClock(ts, sessionStartTime, true);
      };
      for (const c of charts) {
        if (!c) continue;
        c.applyOptions({
          localization: { timeFormatter: fmtRel },
          timeScale: { tickMarkFormatter: fmtRel },
        });
      }
    } else {
      for (const c of charts) {
        if (!c) continue;
        c.applyOptions({
          localization: { timeFormatter: undefined },
          timeScale: { tickMarkFormatter: undefined },
        });
      }
    }
  }, [maskDates, sessionStartTime, showVolume, showMacd, showRsi]);

  // Initialize synchronized resizable Volume sub-pane when toggled ON
  useEffect(() => {
    if (!showVolume) return;
    const el = volContainerRef.current;
    if (!el) return;

    const sub = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#090a0c' },
        textColor: '#8a93a2',
        fontFamily: "'JetBrains Mono', -apple-system, BlinkMacSystemFont, monospace",
        fontSize: 10.5,
      },
      grid: {
        vertLines: { color: '#13171d' },
        horzLines: { color: '#13171d' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
        horzLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
      },
      rightPriceScale: {
        borderColor: '#1e2329',
        minimumWidth: 80,
        scaleMargins: { top: 0.22, bottom: 0.04 },
      },
      timeScale: {
        borderColor: '#1e2329',
        visible: !showMacd && !showRsi,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 24,
        barSpacing: 8,
      },
    });

    const vSeries = sub.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceLineVisible: false,
      lastValueVisible: true,
    });

    volChartRef.current = sub;
    volSeriesRef.current = vSeries;

    sub.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverTimeSec(null);
        syncCrosshairFrom('VOL', null);
        return;
      }
      setHoverTimeSec(Number(param.time));
      syncCrosshairFrom('VOL', param.time);
    });

    sub.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom('VOL', range);
      refreshOverlay();
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          sub.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      sub.remove();
      volChartRef.current = null;
      volSeriesRef.current = null;
    };
  }, [showVolume, syncLogicalRangeFrom, refreshOverlay]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update Volume sub-pane data
  useEffect(() => {
    if (!showVolume || !volSeriesRef.current) return;
    volSeriesRef.current.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? pal.upVol : pal.downVol,
      }))
    );
    const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;
    if (mainRange) {
      syncLogicalRangeFrom('MAIN', mainRange);
    }
  }, [showVolume, candles, syncLogicalRangeFrom, pal.upVol, pal.downVol]);

  // Initialize synchronized MACD sub-pane when toggled ON
  useEffect(() => {
    if (!showMacd) return;
    const el = macdContainerRef.current;
    if (!el) return;

    const sub = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#090a0c' },
        textColor: '#8a93a2',
        fontFamily: "'JetBrains Mono', -apple-system, BlinkMacSystemFont, monospace",
        fontSize: 10.5,
      },
      grid: {
        vertLines: { color: '#13171d' },
        horzLines: { color: '#13171d' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
        horzLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
      },
      rightPriceScale: {
        borderColor: '#1e2329',
        minimumWidth: 80,
        scaleMargins: { top: 0.16, bottom: 0.12 },
      },
      timeScale: {
        borderColor: '#1e2329',
        visible: !showRsi,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 24,
        barSpacing: 8,
      },
    });

    const histSeries = sub.addHistogramSeries({
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const difSeries = sub.addLineSeries({
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
    });
    const deaSeries = sub.addLineSeries({
      color: '#e5a93c',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
    });

    macdChartRef.current = sub;
    macdHistSeriesRef.current = histSeries;
    macdDifSeriesRef.current = difSeries;
    macdDeaSeriesRef.current = deaSeries;

    sub.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverTimeSec(null);
        syncCrosshairFrom('MACD', null);
        return;
      }
      setHoverTimeSec(Number(param.time));
      syncCrosshairFrom('MACD', param.time);
    });

    sub.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom('MACD', range);
      refreshOverlay();
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          sub.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      sub.remove();
      macdChartRef.current = null;
      macdHistSeriesRef.current = null;
      macdDifSeriesRef.current = null;
      macdDeaSeriesRef.current = null;
    };
  }, [showMacd, syncLogicalRangeFrom, refreshOverlay]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update MACD data (padded with leading WhitespaceData for 1:1 logical index lock with Main chart)
  useEffect(() => {
    if (!showMacd || !computedMacd || !macdChartRef.current) return;
    const difSeries = macdDifSeriesRef.current;
    const deaSeries = macdDeaSeriesRef.current;
    const histSeries = macdHistSeriesRef.current;
    if (!difSeries || !deaSeries || !histSeries) return;

    const difMap = new Map(computedMacd.dif.map((p) => [p.time, p.value]));
    const deaMap = new Map(computedMacd.dea.map((p) => [p.time, p.value]));
    const histMap = new Map(computedMacd.hist.map((p) => [p.time, p]));

    difSeries.setData(
      candles.map((c) => {
        const v = difMap.get(c.time);
        return v !== undefined
          ? { time: c.time as UTCTimestamp, value: v }
          : { time: c.time as UTCTimestamp };
      })
    );
    deaSeries.setData(
      candles.map((c) => {
        const v = deaMap.get(c.time);
        return v !== undefined
          ? { time: c.time as UTCTimestamp, value: v }
          : { time: c.time as UTCTimestamp };
      })
    );
    histSeries.setData(
      candles.map((c) => {
        const h = histMap.get(c.time);
        return h !== undefined
          ? { time: c.time as UTCTimestamp, value: h.value, color: h.color }
          : { time: c.time as UTCTimestamp };
      })
    );

    const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;
    if (mainRange) {
      syncLogicalRangeFrom('MAIN', mainRange);
    }
  }, [showMacd, computedMacd, candles, syncLogicalRangeFrom]);

  // Initialize synchronized RSI sub-pane when toggled ON
  useEffect(() => {
    if (!showRsi) return;
    const el = rsiContainerRef.current;
    if (!el) return;

    const sub = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: '#090a0c' },
        textColor: '#8a93a2',
        fontFamily: "'JetBrains Mono', -apple-system, BlinkMacSystemFont, monospace",
        fontSize: 10.5,
      },
      grid: {
        vertLines: { color: '#13171d' },
        horzLines: { color: '#13171d' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
        horzLine: { color: '#474d57', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#2b3139' },
      },
      rightPriceScale: {
        borderColor: '#1e2329',
        minimumWidth: 80,
        scaleMargins: { top: 0.14, bottom: 0.12 },
      },
      timeScale: {
        borderColor: '#1e2329',
        visible: true,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 24,
        barSpacing: 8,
      },
    });

    const rsiSeries = sub.addLineSeries({
      color: '#a855f7',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      crosshairMarkerVisible: false,
      autoscaleInfoProvider: () => ({
        priceRange: { minValue: 10, maxValue: 90 },
      }),
    });

    rsiSeries.createPriceLine({
      price: 70,
      color: 'rgba(240, 68, 82, 0.5)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '',
    });
    rsiSeries.createPriceLine({
      price: 50,
      color: 'rgba(148, 163, 184, 0.25)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: false,
      title: '',
    });
    rsiSeries.createPriceLine({
      price: 30,
      color: 'rgba(0, 208, 132, 0.5)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '',
    });

    rsiChartRef.current = sub;
    rsiSeriesRef.current = rsiSeries;

    sub.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverTimeSec(null);
        syncCrosshairFrom('RSI', null);
        return;
      }
      setHoverTimeSec(Number(param.time));
      syncCrosshairFrom('RSI', param.time);
    });

    sub.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom('RSI', range);
      refreshOverlay();
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          sub.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      sub.remove();
      rsiChartRef.current = null;
      rsiSeriesRef.current = null;
    };
  }, [showRsi, syncLogicalRangeFrom, refreshOverlay]);

  // Update RSI data (padded with leading WhitespaceData for 1:1 logical index lock with Main chart)
  useEffect(() => {
    if (!showRsi || !computedRsi || !rsiSeriesRef.current) return;
    const rsiMap = new Map(computedRsi.map((p) => [p.time, p.value]));
    rsiSeriesRef.current.setData(
      candles.map((c) => {
        const v = rsiMap.get(c.time);
        return v !== undefined
          ? { time: c.time as UTCTimestamp, value: v }
          : { time: c.time as UTCTimestamp };
      })
    );
    const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;
    if (mainRange) {
      syncLogicalRangeFrom('MAIN', mainRange);
    }
  }, [showRsi, computedRsi, candles, syncLogicalRangeFrom]);

  // Update Candlestick and MA/EMA data
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries) return;

    const chartCandles = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    candleSeries.setData(chartCandles);

    const showAxisLabels = indicators.showAxisLabels ?? true;
    const activeIds = new Set(indicators.maList.filter((m) => m.enabled).map((m) => m.id));
    for (const [id, s] of maSeriesMapRef.current.entries()) {
      if (!activeIds.has(id)) {
        chart.removeSeries(s);
        maSeriesMapRef.current.delete(id);
      }
    }

    for (const ma of indicators.maList) {
      if (!ma.enabled) continue;
      const labelTitle = `${ma.type}${ma.period}`;
      let lineSeries = maSeriesMapRef.current.get(ma.id);
      if (!lineSeries) {
        lineSeries = chart.addLineSeries({
          color: ma.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: showAxisLabels,
          title: showAxisLabels ? labelTitle : '',
          crosshairMarkerVisible: false,
          priceFormat: {
            type: 'price',
            precision: effectivePriceDecimals,
            minMove: Math.pow(10, -effectivePriceDecimals),
          },
        });
        maSeriesMapRef.current.set(ma.id, lineSeries);
      } else {
        lineSeries.applyOptions({
          color: ma.color,
          lastValueVisible: showAxisLabels,
          title: showAxisLabels ? labelTitle : '',
        });
      }

      const pts = computedMaMap.get(ma.id) ?? [];
      lineSeries.setData(
        pts.map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        }))
      );
    }

    if (prevTimeframeRef.current !== timeframe && candles.length > 0) {
      prevTimeframeRef.current = timeframe;
      const total = candles.length;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - 110),
        to: total + 24,
      });
    }

    refreshOverlay();
  }, [candles, indicators, computedMaMap, timeframe, refreshOverlay]);

  // Render Clean Geometric Trade Markers (No Cluttered On-Candle Text) & Macro Event Markers
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    const markers: SeriesMarker<Time>[] = [];
    const minCandleTime = candles[0]?.time ?? 0;
    const seenTradeMarker = new Set<string>();

    for (const trade of trades) {
      if (trade.time > currentClock) continue;
      const bucket = getBucketTime(Math.max(minCandleTime, trade.time - 1), timeframe);
      const isBuy = trade.side === 'LONG';
      const dedupeKey = `${bucket}:${isBuy ? 'B' : 'S'}`;
      if (seenTradeMarker.has(dedupeKey)) continue;
      seenTradeMarker.add(dedupeKey);
      markers.push({
        time: bucket as UTCTimestamp,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: trade.action === 'LIQUIDATION' ? '#f97316' : isBuy ? '#00d084' : '#f04452',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        size: 1,
        text: '',
      });
    }

    if (calendarEnabled) {
      for (const ev of macroEvents) {
        if (ev.time <= currentClock && ev.time >= minCandleTime) {
          const bucket = getBucketTime(ev.time, timeframe);
          markers.push({
            time: bucket as UTCTimestamp,
            position: 'aboveBar',
            color: '#f59e0b',
            shape: 'circle',
            text: `${ev.category}`,
          });
        }
      }
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    candleSeries.setMarkers(markers);
  }, [trades, macroEvents, calendarEnabled, currentClock, timeframe, candles]);

  // Render Position, TP/SL, Open Limit Orders, and Horizontal Line Drawings as PriceLines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const pl of priceLinesRef.current) {
      candleSeries.removePriceLine(pl);
    }
    priceLinesRef.current = [];

    const addLine = (opts: Parameters<ISeriesApi<'Candlestick'>['createPriceLine']>[0]) => {
      priceLinesRef.current.push(candleSeries.createPriceLine(opts));
    };

    const dualPositions = activePositions.length > 1;
    for (const pos of activePositions) {
      const isLong = pos.side === 'LONG';
      const sideTag = dualPositions ? (isLong ? tr('多', 'L') : tr('空', 'S')) : '';
      addLine({
        price: pos.entryPrice,
        color: isLong ? pal.up : pal.down,
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: '',
      });

      if (pos.takeProfit && pos.takeProfit > 0) {
        addLine({
          price: pos.takeProfit,
          color: pal.up,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        });
      }

      if (pos.stopLoss && pos.stopLoss > 0) {
        addLine({
          price: pos.stopLoss,
          color: pal.down,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        });
      }

      if (pos.liquidationPrice > 0) {
        addLine({
          price: pos.liquidationPrice,
          color: '#f97316',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title:
            lang === 'en'
              ? `LIQ${sideTag ? ` ${sideTag}` : ''} (${pos.marginMode === 'CROSS' ? 'Cross' : 'Iso'})`
              : `强平${sideTag}(${pos.marginMode === 'CROSS' ? '全仓' : '逐仓'})`,
        });
      }
    }

    for (const ord of openOrders) {
      const isCond = Boolean(ord.triggerPrice && ord.triggerPrice > 0);
      addLine({
        price: isCond ? ord.triggerPrice! : ord.price,
        color: isCond
          ? '#38bdf8'
          : ord.reduceOnly
            ? '#e2e8f0'
            : ord.side === 'LONG'
              ? pal.up
              : pal.down,
        lineWidth: 1,
        lineStyle: isCond ? LineStyle.Dashed : LineStyle.LargeDashed,
        axisLabelVisible: true,
        title: '',
      });
    }

    for (const d of drawings) {
      if (d.type === 'hline' && d.points[0]) {
        const isSelected = selectedId === d.id || hoveredId === d.id;
        addLine({
          price: d.points[0].price,
          color: d.isAlert ? (d.alertTriggered ? '#6b7280' : '#f59e0b') : d.color,
          lineWidth: isSelected ? 2 : 1,
          lineStyle: d.isAlert ? LineStyle.Dashed : LineStyle.Solid,
          axisLabelVisible: true,
          title: d.isAlert
            ? d.alertTriggered
              ? tr('预警(已触发)', 'Alert (Hit)')
              : tr('预警线', 'Alert')
            : tr('支撑/阻力', 'S/R'),
        });
      }
    }
  }, [activePositions, openOrders, drawings, selectedId, hoveredId, lang, tr, pal.up, pal.down]);

  // Focus jump when user clicks a historical trade row
  useEffect(() => {
    if (!focusRequest || !chartRef.current || candles.length === 0) return;
    const logical = timeToLogicalIndex(candles, timeframe, focusRequest.time);
    if (logical !== null) {
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: Math.max(0, logical - 45),
        to: logical + 25,
      });
    }
  }, [focusRequest, candles, timeframe]);

  const isTwoPointTool =
    activeTool === 'TRENDLINE' || activeTool === 'RECT' || activeTool === 'FIB';

  // Clear draft anchor point if user switches away from a two-point drawing tool
  useEffect(() => {
    if (!isTwoPointTool) {
      setDraftPoint(null);
      setDraftAngleDeg(null);
      draftPressPixelRef.current = null;
    }
  }, [isTwoPointTool]);

  const finishTwoPointDrawing = useCallback(
    (startPt: DrawingPoint, endPt: DrawingPoint) => {
      const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      if (activeTool === 'TRENDLINE') {
        onAddDrawing({
          id,
          type: 'trendline',
          points: [startPt, endPt],
          color: '#38bdf8',
          extendRight: false,
        });
      } else if (activeTool === 'RECT') {
        onAddDrawing({
          id,
          type: 'rect',
          points: [startPt, endPt],
          color: '#38bdf8',
        });
      } else if (activeTool === 'FIB') {
        onAddDrawing({
          id,
          type: 'fib',
          points: [startPt, endPt],
          color: '#f59e0b',
        });
      }
      setDraftPoint(null);
      setDraftAngleDeg(null);
      setMagnetSnap(null);
      draftPressPixelRef.current = null;
      setSelectedId(id);
      onResetTool();
    },
    [activeTool, onAddDrawing, onResetTool]
  );

  // Capture Shift + Left Click anywhere on plot area in CURSOR mode to start Measure Ruler
  const handleCanvasStageMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      activeTool !== 'CURSOR' ||
      !e.shiftKey ||
      e.button !== 0 ||
      dragEdit ||
      pillDrag ||
      measureState?.active
    ) {
      return;
    }
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl?.closest(
        '.chart-order-pill, .note-editor-popover, .svg-floating-toolbar, .chart-floating-legend, .drawing-hint-pill'
      )
    ) {
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || x > chartAreaWidth || y < 0 || y > chartAreaHeight) return;
    const pt = resolveInteractivePoint(x, y, { allowMagnet: true });
    if (!pt) return;

    e.stopPropagation();
    e.preventDefault();
    setSelectedId(null);
    setMagnetSnap(pt.snapped);
    setMeasureState({
      start: { time: pt.time, price: pt.price },
      end: { time: pt.time, price: pt.price },
      active: true,
    });
    measurePressPixelRef.current = { x: pt.displayCoord.x, y: pt.displayCoord.y };
  };

  // Creation handlers: supports BOTH click-move-click AND press-drag-release!
  const handleStageMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    // Click-move-click finish for Measure Ruler (both RULER tool & Shift+Click mode)
    if (measureState?.active) {
      const pt = resolveInteractivePoint(x, y, { allowMagnet: true });
      if (pt) {
        setMeasureState((prev) =>
          prev ? { ...prev, end: { time: pt.time, price: pt.price }, active: false } : null
        );
      } else {
        setMeasureState((prev) => (prev ? { ...prev, active: false } : null));
      }
      measurePressPixelRef.current = null;
      setMagnetSnap(null);
      if (activeTool === 'RULER') {
        onResetTool();
      }
      return;
    }

    if (activeTool === 'CURSOR') return;

    const pt = resolveInteractivePoint(x, y, {
      allowMagnet: true,
      shiftKey: e.shiftKey && activeTool === 'TRENDLINE' && draftPoint !== null,
      angleAnchor: activeTool === 'TRENDLINE' ? draftPoint : null,
    });
    if (!pt) return;

    if (activeTool === 'RULER') {
      setSelectedId(null);
      setMagnetSnap(pt.snapped);
      setMeasureState({
        start: { time: pt.time, price: pt.price },
        end: { time: pt.time, price: pt.price },
        active: true,
      });
      measurePressPixelRef.current = { x: pt.displayCoord.x, y: pt.displayCoord.y };
      return;
    }

    if (activeTool === 'HLINE' || activeTool === 'ALERT_LINE') {
      const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      onAddDrawing({
        id,
        type: 'hline',
        points: [{ time: pt.time, price: pt.price }],
        color: activeTool === 'ALERT_LINE' ? '#f59e0b' : '#a855f7',
        isAlert: activeTool === 'ALERT_LINE',
        alertTriggered: false,
      });
      setSelectedId(id);
      setMagnetSnap(null);
      onResetTool();
      return;
    }

    if (activeTool === 'NOTE') {
      const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const defaultLabel = tr('复盘标注', 'Review Note');
      onAddDrawing({
        id,
        type: 'note',
        points: [{ time: pt.time, price: pt.price }],
        color: '#f2f4f7',
        label: defaultLabel,
      });
      setSelectedId(id);
      setMagnetSnap(null);
      setEditingNote({ id, text: '', color: '#f2f4f7' });
      onResetTool();
      return;
    }

    if (activeTool === 'RR_LONG' || activeTool === 'RR_SHORT') {
      const candleSeries = candleSeriesRef.current;
      const topP = candleSeries?.coordinateToPrice(stageSize.height * 0.2) ?? null;
      const botP = candleSeries?.coordinateToPrice(stageSize.height * 0.8) ?? null;
      const visibleSpan =
        topP && botP && topP > botP ? topP - botP : pt.price * 0.04;
      const riskDist = roundAssetPrice(Math.max(pt.price * 0.002, visibleSpan * 0.14), symbol);
      const rewardDist = roundAssetPrice(riskDist * 2, symbol);
      const endTime = pt.time + 18 * TIMEFRAME_SECONDS[timeframe];
      const isLong = activeTool === 'RR_LONG';
      const tpPrice = isLong
        ? roundAssetPrice(pt.price + rewardDist, symbol)
        : roundAssetPrice(Math.max(minPriceTick, pt.price - rewardDist), symbol);
      const slPrice = isLong
        ? roundAssetPrice(Math.max(minPriceTick, pt.price - riskDist), symbol)
        : roundAssetPrice(pt.price + riskDist, symbol);

      const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      onAddDrawing({
        id,
        type: isLong ? 'rr_long' : 'rr_short',
        points: [
          { time: pt.time, price: pt.price },
          { time: endTime, price: tpPrice },
          { time: endTime, price: slPrice },
        ],
        color: isLong ? '#00d084' : '#f04452',
      });
      setSelectedId(id);
      setMagnetSnap(null);
      onResetTool();
      return;
    }

    if (isTwoPointTool) {
      if (!draftPoint) {
        setDraftPoint({ time: pt.time, price: pt.price });
        setCursorCoord(pt.displayCoord);
        draftPressPixelRef.current = pt.displayCoord;
      } else {
        finishTwoPointDrawing(draftPoint, { time: pt.time, price: pt.price });
      }
    }
  };

  const handleStageMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!containerRef.current) return;
    if (activeTool === 'CURSOR' && !measureState?.active) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pt = resolveInteractivePoint(x, y, {
      allowMagnet: true,
      shiftKey: e.shiftKey && activeTool === 'TRENDLINE' && draftPoint !== null,
      angleAnchor: activeTool === 'TRENDLINE' ? draftPoint : null,
    });
    if (!pt) {
      setMagnetSnap(null);
      return;
    }
    setMagnetSnap(pt.snapped);
    if (isTwoPointTool && draftPoint) {
      setCursorCoord(pt.displayCoord);
      setDraftAngleDeg(pt.angleDeg);
    }
  };

  const handleStageMouseUp = (e: React.MouseEvent<SVGSVGElement>) => {
    if (
      isTwoPointTool &&
      draftPoint &&
      draftPressPixelRef.current &&
      containerRef.current
    ) {
      const rect = containerRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dist = Math.hypot(
        x - draftPressPixelRef.current.x,
        y - draftPressPixelRef.current.y
      );
      if (dist >= 10) {
        const pt = resolveInteractivePoint(x, y, {
          allowMagnet: true,
          shiftKey: e.shiftKey && activeTool === 'TRENDLINE',
          angleAnchor: activeTool === 'TRENDLINE' ? draftPoint : null,
        });
        if (pt) {
          finishTwoPointDrawing(draftPoint, { time: pt.time, price: pt.price });
          return;
        }
      }
      draftPressPixelRef.current = null;
    }
  };

  const handleStageMouseLeave = () => {
    setMagnetSnap(null);
  };

  // Project horizontal support/alert lines onto SVG for hover/select/drag/delete right on chart!
  const projectedHlines = useMemo(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries || candles.length === 0) return [];
    const out: {
      drawing: DrawingItem;
      y: number;
      price: number;
    }[] = [];

    for (const d of drawings) {
      if (d.type !== 'hline' || !d.points[0]) continue;
      const y = candleSeries.priceToCoordinate(d.points[0].price);
      if (y === null || y < 0 || y > stageSize.height - 20) continue;
      out.push({ drawing: d, y, price: d.points[0].price });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, stageSize, overlayTick, selectedId, hoveredId]);

  // Project trendlines, ray extensions & draggable endpoints onto SVG coordinates
  const projectedTrendlines = useMemo(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];

    const maxDrawX = Math.max(100, stageSize.width - 68);
    const out: {
      drawing: DrawingItem;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      rayX2: number;
      rayY2: number;
    }[] = [];

    for (const d of drawings) {
      if (d.type !== 'trendline' || d.points.length < 2) continue;
      const l1 = timeToLogicalIndex(candles, timeframe, d.points[0].time);
      const l2 = timeToLogicalIndex(candles, timeframe, d.points[1].time);
      if (l1 === null || l2 === null) continue;
      const x1 = chart.timeScale().logicalToCoordinate(l1 as Logical);
      const x2 = chart.timeScale().logicalToCoordinate(l2 as Logical);
      const y1 = candleSeries.priceToCoordinate(d.points[0].price);
      const y2 = candleSeries.priceToCoordinate(d.points[1].price);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

      let rayX2: number = Number(x2);
      let rayY2: number = Number(y2);
      if (d.extendRight && Math.abs(x2 - x1) > 1) {
        const slope = (y2 - y1) / (x2 - x1);
        if (x2 > x1 && maxDrawX > x2) {
          rayX2 = maxDrawX;
          rayY2 = y1 + slope * (rayX2 - x1);
        } else if (x2 < x1 && x2 > 0) {
          rayX2 = 0;
          rayY2 = y1 + slope * (rayX2 - x1);
        }
      }

      out.push({ drawing: d, x1, y1, x2, y2, rayX2, rayY2 });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, timeframe, stageSize, overlayTick, selectedId, hoveredId]);

  // Project Long/Short Risk-Reward (R:R) Position Boxes onto SVG coordinates
  const projectedRRs = useMemo(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];

    const out: {
      drawing: DrawingItem;
      isLong: boolean;
      x1: number;
      x2: number;
      yEntry: number;
      yTp: number;
      ySl: number;
      entryPrice: number;
      tpPrice: number;
      slPrice: number;
      rewardPct: number;
      riskPct: number;
      rrRatio: number;
    }[] = [];

    for (const d of drawings) {
      if ((d.type !== 'rr_long' && d.type !== 'rr_short') || d.points.length < 3) continue;
      const [pEntry, pTp, pSl] = d.points;
      const l1 = timeToLogicalIndex(candles, timeframe, pEntry.time);
      const l2 = timeToLogicalIndex(candles, timeframe, pTp.time);
      if (l1 === null || l2 === null) continue;
      const x1Raw = chart.timeScale().logicalToCoordinate(l1 as Logical);
      const x2Raw = chart.timeScale().logicalToCoordinate(l2 as Logical);
      const yEntry = candleSeries.priceToCoordinate(pEntry.price);
      const yTp = candleSeries.priceToCoordinate(pTp.price);
      const ySl = candleSeries.priceToCoordinate(pSl.price);
      if (x1Raw === null || x2Raw === null || yEntry === null || yTp === null || ySl === null) {
        continue;
      }

      const x1 = Number(x1Raw);
      const x2 = Math.max(x1 + 52, Number(x2Raw));
      const isLong = d.type === 'rr_long';
      const rewardDist = isLong ? pTp.price - pEntry.price : pEntry.price - pTp.price;
      const riskDist = isLong ? pEntry.price - pSl.price : pSl.price - pEntry.price;
      const rewardPct = pEntry.price > 0 ? (rewardDist / pEntry.price) * 100 : 0;
      const riskPct = pEntry.price > 0 ? (riskDist / pEntry.price) * 100 : 0;
      const rrRatio = riskDist > 0 ? rewardDist / riskDist : 0;

      out.push({
        drawing: d,
        isLong,
        x1,
        x2,
        yEntry: Number(yEntry),
        yTp: Number(yTp),
        ySl: Number(ySl),
        entryPrice: pEntry.price,
        tpPrice: pTp.price,
        slPrice: pSl.price,
        rewardPct,
        riskPct,
        rrRatio,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, timeframe, stageSize, overlayTick, selectedId, hoveredId]);

  // Project Rectangle Zones / Supply-Demand Boxes onto SVG coordinates
  const projectedRects = useMemo(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];
    const out: {
      drawing: DrawingItem;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      left: number;
      top: number;
      width: number;
      height: number;
      pctSpan: number;
    }[] = [];

    for (const d of drawings) {
      if (d.type !== 'rect' || d.points.length < 2) continue;
      const l1 = timeToLogicalIndex(candles, timeframe, d.points[0].time);
      const l2 = timeToLogicalIndex(candles, timeframe, d.points[1].time);
      if (l1 === null || l2 === null) continue;
      const x1 = chart.timeScale().logicalToCoordinate(l1 as Logical);
      const x2 = chart.timeScale().logicalToCoordinate(l2 as Logical);
      const y1 = candleSeries.priceToCoordinate(d.points[0].price);
      const y2 = candleSeries.priceToCoordinate(d.points[1].price);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
      const loP = Math.min(d.points[0].price, d.points[1].price);
      const hiP = Math.max(d.points[0].price, d.points[1].price);
      const pctSpan = loP > 0 ? ((hiP - loP) / loP) * 100 : 0;
      out.push({
        drawing: d,
        x1: Number(x1),
        y1: Number(y1),
        x2: Number(x2),
        y2: Number(y2),
        left: Math.min(Number(x1), Number(x2)),
        top: Math.min(Number(y1), Number(y2)),
        width: Math.max(4, Math.abs(Number(x2) - Number(x1))),
        height: Math.max(4, Math.abs(Number(y2) - Number(y1))),
        pctSpan,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, timeframe, stageSize, overlayTick, selectedId, hoveredId]);

  // Project Fibonacci Retracements onto SVG coordinates
  const projectedFibs = useMemo(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];
    const out: {
      drawing: DrawingItem;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      leftX: number;
      rightX: number;
      levels: { ratio: number; price: number; y: number; color: string; bold?: boolean }[];
    }[] = [];

    for (const d of drawings) {
      if (d.type !== 'fib' || d.points.length < 2) continue;
      const p1 = d.points[0];
      const p2 = d.points[1];
      const l1 = timeToLogicalIndex(candles, timeframe, p1.time);
      const l2 = timeToLogicalIndex(candles, timeframe, p2.time);
      if (l1 === null || l2 === null) continue;
      const x1 = chart.timeScale().logicalToCoordinate(l1 as Logical);
      const x2 = chart.timeScale().logicalToCoordinate(l2 as Logical);
      const y1 = candleSeries.priceToCoordinate(p1.price);
      const y2 = candleSeries.priceToCoordinate(p2.price);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

      const leftX = Math.min(Number(x1), Number(x2));
      const rightX = Math.max(leftX + 120, Math.max(Number(x1), Number(x2)));
      const levels = FIB_LEVELS.map((lvl) => {
        // Classic TV Fib: 0% at point 2 (end), 100% at point 1 (start)
        const price = roundAssetPrice(p2.price + (p1.price - p2.price) * lvl.ratio, symbol);
        const y = candleSeries.priceToCoordinate(price);
        return y !== null ? { ...lvl, price, y: Number(y) } : null;
      }).filter((v): v is NonNullable<typeof v> => v !== null);

      out.push({
        drawing: d,
        x1: Number(x1),
        y1: Number(y1),
        x2: Number(x2),
        y2: Number(y2),
        leftX,
        rightX,
        levels,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, timeframe, stageSize, overlayTick, selectedId, hoveredId, symbol]);

  // Project Review Text Notes onto SVG coordinates
  const projectedNotes = useMemo(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];
    const out: {
      drawing: DrawingItem;
      x: number;
      y: number;
    }[] = [];

    for (const d of drawings) {
      if (d.type !== 'note' || !d.points[0]) continue;
      const l = timeToLogicalIndex(candles, timeframe, d.points[0].time);
      if (l === null) continue;
      const x = chart.timeScale().logicalToCoordinate(l as Logical);
      const y = candleSeries.priceToCoordinate(d.points[0].price);
      if (x === null || y === null) continue;
      out.push({ drawing: d, x: Number(x), y: Number(y) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawings, candles, timeframe, stageSize, overlayTick, selectedId, hoveredId]);

  const chartAreaWidth = Math.max(120, stageSize.width - 72);
  const chartAreaHeight = Math.max(80, stageSize.height - 26);
  const plotClipId = `chart-plot-clip-${paneId}`;

  // Visible candlestick bounding boxes shared by order-pill auto-fade and PnL badge anti-occlusion
  const visibleCandleObstacles = useMemo<CandleObstacle[]>(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return [];

    const visRange = chart.timeScale().getVisibleLogicalRange();
    const startIdx = visRange ? Math.max(0, Math.floor(visRange.from) - 2) : 0;
    const endIdx = visRange
      ? Math.min(candles.length - 1, Math.ceil(visRange.to) + 2)
      : candles.length - 1;

    const visCandles: { x: number; yTop: number; yBottom: number }[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
      const c = candles[i];
      const cx = chart.timeScale().logicalToCoordinate(i as Logical);
      if (cx === null) continue;
      const xNum = Number(cx);
      if (xNum < -24 || xNum > chartAreaWidth + 24) continue;
      const yHigh = candleSeries.priceToCoordinate(c.high);
      const yLow = candleSeries.priceToCoordinate(c.low);
      if (yHigh === null || yLow === null) continue;
      visCandles.push({
        x: xNum,
        yTop: Math.min(Number(yHigh), Number(yLow)),
        yBottom: Math.max(Number(yHigh), Number(yLow)),
      });
    }

    let barSpacing = 8;
    if (visCandles.length >= 2) {
      const deltas: number[] = [];
      for (let i = 1; i < Math.min(visCandles.length, 16); i++) {
        const d = visCandles[i].x - visCandles[i - 1].x;
        if (d > 0.5) deltas.push(d);
      }
      if (deltas.length > 0) {
        deltas.sort((a, b) => a - b);
        barSpacing = deltas[Math.floor(deltas.length / 2)];
      }
    }
    const candleHalfW = Math.max(2, Math.min(10, barSpacing * 0.44));
    return visCandles.map((c) => ({
      x: c.x,
      halfW: candleHalfW,
      yTop: c.yTop,
      yBottom: c.yBottom,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, stageSize, chartAreaWidth, overlayTick]);

  // Group trades by candle bucket time for instant non-occluding hover details
  const tradesByBucket = useMemo(() => {
    const map = new Map<number, TradeRecord[]>();
    const minCandleTime = candles[0]?.time ?? 0;
    for (const trade of trades) {
      if (trade.time > currentClock) continue;
      const bucket = getBucketTime(Math.max(minCandleTime, trade.time - 1), timeframe);
      const list = map.get(bucket);
      if (list) list.push(trade);
      else map.set(bucket, [trade]);
    }
    return map;
  }, [trades, currentClock, candles, timeframe]);

  // Floating hover tooltip when crosshair rests on a candle that has trade executions
  const hoveredTradeTooltip = useMemo(() => {
    if (hoverTimeSec === null || pillDrag !== null || draftPoint !== null) return null;
    const bucketTrades = tradesByBucket.get(hoverTimeSec);
    if (!bucketTrades || bucketTrades.length === 0) return null;

    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0) return null;

    const idx = lowerBoundTime(candles, hoverTimeSec);
    if (idx >= candles.length || candles[idx].time !== hoverTimeSec) return null;
    const c = candles[idx];
    const cx = chart.timeScale().logicalToCoordinate(idx as Logical);
    const yHigh = candleSeries.priceToCoordinate(c.high);
    const yLow = candleSeries.priceToCoordinate(c.low);
    if (cx === null || yHigh === null || yLow === null) return null;

    const tooltipW = 216;
    const tooltipH = Math.min(180, 26 + bucketTrades.length * 22);
    const x = Math.max(8, Math.min(chartAreaWidth - tooltipW - 8, Number(cx) - tooltipW / 2));
    const topSpace = Number(yHigh) - 46;
    const y =
      topSpace >= tooltipH + 12
        ? Math.max(44, Number(yHigh) - tooltipH - 14)
        : Math.min(stageSize.height - tooltipH - 28, Number(yLow) + 14);

    return {
      x,
      y: Math.max(42, y),
      trades: bucketTrades,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverTimeSec, pillDrag, draftPoint, tradesByBucket, candles, chartAreaWidth, stageSize, overlayTick]);

  interface ProjectedPill {
    key: string;
    kind: 'POS' | 'TP' | 'SL' | 'LIMIT';
    positionSide?: OrderSide;
    orderId?: string;
    y: number;
    displayY: number;
    laneOffsetPx: number;
    price: number;
    tag: string;
    metricText: string;
    metricTone: 'up' | 'down' | 'neutral';
    tone: 'long' | 'short' | 'tp' | 'sl' | 'reduce';
    draggable: boolean;
    removable: boolean;
    isDragging: boolean;
    estWidth: number;
    overlapsCandle: boolean;
  }

  const projectedPills = useMemo<ProjectedPill[]>(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries || candles.length === 0) return [];

    const raw: Omit<ProjectedPill, 'displayY' | 'laneOffsetPx' | 'estWidth' | 'overlapsCandle'>[] =
      [];
    const maxY = stageSize.height - 28;

    const pushIfVisible = (
      item: Omit<ProjectedPill, 'displayY' | 'laneOffsetPx' | 'estWidth' | 'overlapsCandle'>
    ) => {
      if (item.y >= 10 && item.y <= maxY) {
        raw.push(item);
      }
    };

    const dualPositions = activePositions.length > 1;
    for (const pos of activePositions) {
      const isLong = pos.side === 'LONG';
      const sideBadge = dualPositions ? (isLong ? tr('多', 'L') : tr('空', 'S')) : '';
      const compactPosSize = formatCompactSize(pos.size);
      const posY = candleSeries.priceToCoordinate(pos.entryPrice);
      if (posY !== null) {
        const livePnl =
          (isLong ? markPrice - pos.entryPrice : pos.entryPrice - markPrice) * pos.size;
        pushIfVisible({
          key: `pill-pos-${pos.side}`,
          kind: 'POS',
          positionSide: pos.side,
          y: Number(posY),
          price: pos.entryPrice,
          tag: `${isLong ? tr('多', 'L') : tr('空', 'S')} ${pos.leverage}x`,
          metricText: `${compactPosSize} · ${livePnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(livePnl))}`,
          metricTone: livePnl >= 0 ? 'up' : 'down',
          tone: isLong ? 'long' : 'short',
          draggable: false,
          removable: false,
          isDragging: false,
        });
      }

      if (pos.takeProfit && pos.takeProfit > 0) {
        const isDraggingThis = pillDrag?.kind === 'TP' && pillDrag.positionSide === pos.side;
        const effPrice = isDraggingThis ? pillDrag.livePrice : pos.takeProfit;
        const tpY = isDraggingThis
          ? pillDrag.liveY
          : candleSeries.priceToCoordinate(pos.takeProfit);
        if (tpY !== null) {
          const tpRatio = pos.takeProfitPct && pos.takeProfitPct < 100 ? pos.takeProfitPct / 100 : 1;
          const estPnl =
            (isLong ? effPrice - pos.entryPrice : pos.entryPrice - effPrice) * pos.size * tpRatio;
          const tpPctTag = pos.takeProfitPct && pos.takeProfitPct < 100 ? ` ${pos.takeProfitPct}%` : '';
          pushIfVisible({
            key: `pill-tp-${pos.side}`,
            kind: 'TP',
            positionSide: pos.side,
            y: Number(tpY),
            price: effPrice,
            tag: `${sideBadge ? `TP ${sideBadge}` : 'TP'}${tpPctTag}`,
            metricText: `${estPnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estPnl))}`,
            metricTone: estPnl >= 0 ? 'up' : 'down',
            tone: 'tp',
            draggable: Boolean(onUpdateTpSl),
            removable: Boolean(onUpdateTpSl),
            isDragging: isDraggingThis,
          });
        }
      }

      if (pos.stopLoss && pos.stopLoss > 0) {
        const isDraggingThis = pillDrag?.kind === 'SL' && pillDrag.positionSide === pos.side;
        const effPrice = isDraggingThis ? pillDrag.livePrice : pos.stopLoss;
        const slY = isDraggingThis
          ? pillDrag.liveY
          : candleSeries.priceToCoordinate(pos.stopLoss);
        if (slY !== null) {
          const slRatio = pos.stopLossPct && pos.stopLossPct < 100 ? pos.stopLossPct / 100 : 1;
          const estPnl =
            (isLong ? effPrice - pos.entryPrice : pos.entryPrice - effPrice) * pos.size * slRatio;
          const slPctTag = pos.stopLossPct && pos.stopLossPct < 100 ? ` ${pos.stopLossPct}%` : '';
          pushIfVisible({
            key: `pill-sl-${pos.side}`,
            kind: 'SL',
            positionSide: pos.side,
            y: Number(slY),
            price: effPrice,
            tag: `${sideBadge ? `SL ${sideBadge}` : 'SL'}${slPctTag}`,
            metricText: `${estPnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estPnl))}`,
            metricTone: estPnl >= 0 ? 'up' : 'down',
            tone: 'sl',
            draggable: Boolean(onUpdateTpSl),
            removable: Boolean(onUpdateTpSl),
            isDragging: isDraggingThis,
          });
        }
      }
    }

    for (const ord of openOrders) {
      const isCond = Boolean(ord.triggerPrice && ord.triggerPrice > 0);
      const anchorPrice = isCond ? ord.triggerPrice! : ord.price;
      const isDraggingThis = pillDrag?.kind === 'LIMIT' && pillDrag.orderId === ord.id;
      const effPrice = isDraggingThis ? pillDrag.livePrice : anchorPrice;
      const ordY = isDraggingThis
        ? pillDrag.liveY
        : candleSeries.priceToCoordinate(anchorPrice);
      if (ordY === null) continue;

      const compactOrdSize = formatCompactSize(ord.size);
      const targetPosSide: OrderSide =
        ord.positionSide ?? (ord.reduceOnly ? (ord.side === 'SHORT' ? 'LONG' : 'SHORT') : ord.side);
      const tag = isCond
        ? ord.reduceOnly
          ? targetPosSide === 'LONG'
            ? tr('条件平多', 'Stop Cls L')
            : tr('条件平空', 'Stop Cls S')
          : ord.side === 'LONG'
            ? tr('突破多', 'Stop L')
            : tr('破位空', 'Stop S')
        : ord.reduceOnly
          ? targetPosSide === 'LONG'
            ? tr('平多', 'Close L')
            : tr('平空', 'Close S')
          : ord.side === 'LONG'
            ? tr('开多', 'Open L')
            : tr('开空', 'Open S');

      let metricText = `${compactOrdSize} ${effectiveBaseUnit}`;
      let metricTone: 'up' | 'down' | 'neutral' = 'neutral';
      const matchingPos = ord.reduceOnly
        ? activePositions.find((p) => p.side === targetPosSide)
        : undefined;
      if (ord.reduceOnly && matchingPos) {
        const estClosePnl =
          (matchingPos.side === 'LONG'
            ? effPrice - matchingPos.entryPrice
            : matchingPos.entryPrice - effPrice) * ord.size;
        metricText = `${compactOrdSize} · ${estClosePnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estClosePnl))}`;
        metricTone = estClosePnl >= 0 ? 'up' : 'down';
      }

      pushIfVisible({
        key: `pill-ord-${ord.id}`,
        kind: 'LIMIT',
        positionSide: targetPosSide,
        orderId: ord.id,
        y: Number(ordY),
        price: effPrice,
        tag,
        metricText,
        metricTone,
        tone: ord.reduceOnly ? 'reduce' : ord.side === 'LONG' ? 'long' : 'short',
        draggable: Boolean(onModifyLimitOrder),
        removable: Boolean(onCancelOrder),
        isDragging: isDraggingThis,
      });
    }

    // Keep slim pills stacked neatly inside the right-hand corridor; only stagger horizontally if cramped
    raw.sort((a, b) => a.y - b.y);
    const canStaggerHoriz = stageSize.width >= 600;
    const laneLastY: number[] = [-999, -999];
    const resolved: ProjectedPill[] = [];

    for (const item of raw) {
      const priceChars = item.isDragging ? fmtPrice(item.price).length + 2 : 0;
      const estWidth = Math.max(
        82,
        Math.round(
          (item.tag.length + item.metricText.length + priceChars) * 6.4 +
            26 +
            (item.removable ? 20 : 0)
        )
      );

      let displayY = item.y;
      let laneOffsetPx = 0;
      if (item.isDragging) {
        displayY = item.y;
        laneOffsetPx = 0;
      } else if (Math.abs(item.y - laneLastY[0]) >= 23) {
        laneLastY[0] = item.y;
        displayY = item.y;
        laneOffsetPx = 0;
      } else if (laneLastY[0] + 23 <= maxY) {
        displayY = laneLastY[0] + 23;
        laneLastY[0] = displayY;
        laneOffsetPx = 0;
      } else if (canStaggerHoriz && Math.abs(item.y - laneLastY[1]) >= 23) {
        laneLastY[1] = item.y;
        displayY = item.y;
        laneOffsetPx = 148;
      } else {
        displayY = Math.min(maxY, laneLastY[0] + 23);
        laneLastY[0] = displayY;
        laneOffsetPx = 0;
      }

      const pillRight = stageSize.width - 68 - laneOffsetPx;
      const overlapsCandle =
        !item.isDragging &&
        rectOverlapsCandles(
          {
            x: Math.max(0, pillRight - estWidth),
            y: displayY - 10,
            w: estWidth,
            h: 20,
          },
          visibleCandleObstacles,
          4,
          4
        );

      resolved.push({
        ...item,
        displayY,
        laneOffsetPx,
        estWidth,
        overlapsCandle,
      });
    }

    return resolved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activePositions,
    openOrders,
    markPrice,
    pillDrag,
    candles,
    stageSize,
    overlayTick,
    visibleCandleObstacles,
    tr,
    fmtPrice,
    onUpdateTpSl,
    onModifyLimitOrder,
    onCancelOrder,
  ]);

  // Project Post-Trade Entry -> Exit Trajectories & auto-place compact PnL badges clear of candles
  const projectedTrajectories = useMemo(() => {
    if (effectiveTrajectoryMode === 'OFF') return [];
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || candles.length === 0 || trades.length === 0) return [];

    const trajectories = buildTradeTrajectories(trades, currentClock);
    const minCandleTime = candles[0]?.time ?? 0;
    const rawItems: {
      traj: TradeTrajectory;
      exitBucket: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      badgeText: string;
      badgeW: number;
      badgeH: number;
    }[] = [];

    for (const traj of trajectories) {
      const l1 = timeToLogicalIndex(candles, timeframe, traj.entryTime);
      const l2 = timeToLogicalIndex(candles, timeframe, traj.exitTime);
      if (l1 === null || l2 === null) continue;
      const x1 = chart.timeScale().logicalToCoordinate(l1 as Logical);
      const x2 = chart.timeScale().logicalToCoordinate(l2 as Logical);
      const y1 = candleSeries.priceToCoordinate(traj.entryPrice);
      const y2 = candleSeries.priceToCoordinate(traj.exitPrice);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

      const sign = traj.netPnl >= 0 ? '+' : '-';
      const autoTag =
        traj.action === 'TP'
          ? ' TP'
          : traj.action === 'SL'
            ? ' SL'
            : traj.action === 'LIQUIDATION'
              ? ' LIQ'
              : '';
      const badgeText = `${sign}$${formatUSDT(Math.abs(traj.netPnl))}${autoTag}`;
      const badgeW = Math.max(52, Math.round(badgeText.length * 6.0 + 12));
      const exitBucket = getBucketTime(Math.max(minCandleTime, traj.exitTime - 1), timeframe);

      rawItems.push({
        traj,
        exitBucket,
        x1: Number(x1),
        y1: Number(y1),
        x2: Number(x2),
        y2: Number(y2),
        badgeText,
        badgeW,
        badgeH: 17,
      });
    }

    if (rawItems.length === 0) return [];

    const avoidRects: ScreenRect[] = [
      // Top-left floating OHLC / MA legend area
      {
        x: 0,
        y: 0,
        w: Math.min(chartAreaWidth * 0.72, 460),
        h: indicators.maList.some((m) => m.enabled) ? 46 : 28,
      },
    ];
    for (const pill of projectedPills) {
      const pillRight = stageSize.width - 68 - pill.laneOffsetPx;
      avoidRects.push({
        x: Math.max(0, pillRight - pill.estWidth),
        y: pill.displayY - 11,
        w: pill.estWidth,
        h: 22,
      });
    }

    const placements: PlacedTrajectoryBadge[] = layoutTrajectoryBadges(
      rawItems.map((r) => ({
        id: r.traj.id,
        x1: r.x1,
        y1: r.y1,
        x2: r.x2,
        y2: r.y2,
        badgeW: r.badgeW,
        badgeH: r.badgeH,
      })),
      visibleCandleObstacles,
      {
        minX: 6,
        maxX: Math.max(90, chartAreaWidth - 6),
        minY: 10,
        maxY: Math.max(40, stageSize.height - 30),
        avoidRects,
      }
    );

    return rawItems.map((item, idx) => ({
      ...item,
      layout: placements[idx],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    effectiveTrajectoryMode,
    trades,
    currentClock,
    candles,
    timeframe,
    stageSize,
    chartAreaWidth,
    overlayTick,
    visibleCandleObstacles,
    projectedPills,
    indicators.maList,
    tr,
  ]);

  const draftStartCoord = useMemo(() => {
    if (!draftPoint || !chartRef.current || !candleSeriesRef.current) return null;
    const l = timeToLogicalIndex(candles, timeframe, draftPoint.time);
    if (l === null) return null;
    const x = chartRef.current.timeScale().logicalToCoordinate(l as Logical);
    const y = candleSeriesRef.current.priceToCoordinate(draftPoint.price);
    if (x === null || y === null) return null;
    return { x, y };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftPoint, candles, timeframe, overlayTick]);

  const draftCursorPrice = useMemo(() => {
    if (!draftPoint || !cursorCoord || !candleSeriesRef.current) return null;
    return candleSeriesRef.current.coordinateToPrice(cursorCoord.y);
  }, [draftPoint, cursorCoord]);

  // Project Measure Ruler box and readout card
  const projectedMeasure = useMemo(() => {
    if (!measureState || !chartRef.current || !candleSeriesRef.current || candles.length === 0) {
      return null;
    }
    const l1 = timeToLogicalIndex(candles, timeframe, measureState.start.time);
    const l2 = timeToLogicalIndex(candles, timeframe, measureState.end.time);
    if (l1 === null || l2 === null) return null;
    const x1Raw = chartRef.current.timeScale().logicalToCoordinate(l1 as Logical);
    const x2Raw = chartRef.current.timeScale().logicalToCoordinate(l2 as Logical);
    const y1Raw = candleSeriesRef.current.priceToCoordinate(measureState.start.price);
    const y2Raw = candleSeriesRef.current.priceToCoordinate(measureState.end.price);
    if (x1Raw === null || x2Raw === null || y1Raw === null || y2Raw === null) return null;

    const x1 = Number(x1Raw);
    const x2 = Number(x2Raw);
    const y1 = Number(y1Raw);
    const y2 = Number(y2Raw);
    const left = Math.min(x1, x2);
    const top = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    const priceDelta = measureState.end.price - measureState.start.price;
    const pctDelta =
      measureState.start.price > 0 ? (priceDelta / measureState.start.price) * 100 : 0;
    const barCount = Math.abs(Math.round(l2 - l1));
    const durationText = formatMeasureDuration(measureState.end.time - measureState.start.time, lang);
    const isUp = priceDelta >= 0;
    const sign = isUp ? '+' : '-';
    const line1 = `${sign}${fmtPrice(Math.abs(priceDelta))} (${sign}${Math.abs(pctDelta).toFixed(2)}%)`;
    const line2 =
      lang === 'zh'
        ? `${barCount} 根 · ${durationText}`
        : `${barCount} ${barCount === 1 ? 'bar' : 'bars'} · ${durationText}`;
    const cardW = Math.max(138, Math.round(Math.max(line1.length, line2.length) * 6.8 + 20));
    const cardH = 38;
    const cardX = Math.max(8, Math.min(chartAreaWidth - cardW - 8, (x1 + x2) / 2 - cardW / 2));
    const preferBelow = y2 >= y1;
    const cardY = preferBelow
      ? top + height + cardH + 14 <= chartAreaHeight
        ? top + height + 8
        : Math.max(8, top - cardH - 8)
      : top - cardH - 8 >= 8
        ? top - cardH - 8
        : Math.min(chartAreaHeight - cardH - 8, top + height + 8);

    return {
      x1,
      y1,
      x2,
      y2,
      left,
      top,
      width,
      height,
      isUp,
      line1,
      line2,
      cardW,
      cardH,
      cardX,
      cardY,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureState, candles, timeframe, chartAreaWidth, chartAreaHeight, overlayTick, lang, fmtPrice]);

  const visibleTabs = useMemo(() => {
    const set = new Set<Timeframe>(pinnedTimeframes);
    set.add(timeframe);
    return ALL_TIMEFRAMES.filter((t) => set.has(t));
  }, [pinnedTimeframes, timeframe]);

  return (
    <div
      ref={wrapperRef}
      className="chart-pane-wrapper"
      onWheel={refreshOverlay}
      onMouseMove={(e) => {
        if (e.buttons !== 0) refreshOverlay();
      }}
      onMouseUp={refreshOverlay}
      onDoubleClick={refreshOverlay}
    >
      {/* Pane Top Strip: Timeframe Selector */}
      <div className="chart-pane-header">
        <div className="tf-tabs">
          {visibleTabs.map((tf) => (
            <button
              key={tf}
              className={`tf-tab ${tf === timeframe ? 'active' : ''}`}
              onClick={() => onChangeTimeframe(tf)}
            >
              {lang === 'en' ? tf : TIMEFRAME_LABELS[tf]}
            </button>
          ))}
        </div>
      </div>

      {/* Chart Canvas + Floating OHLCV / EMA Values Overlay + SVG Interactive Drawings */}
      <div
        className="chart-canvas-stage"
        onMouseDownCapture={handleCanvasStageMouseDownCapture}
      >
        <div className="chart-floating-legend">
          {latestLegend && (
            <div className="ohlc-legend">
              <span>
                {tr('开', 'O')} <b>{fmtPrice(latestLegend.open)}</b>
              </span>
              <span>
                {tr('高', 'H')} <b>{fmtPrice(latestLegend.high)}</b>
              </span>
              <span>
                {tr('低', 'L')} <b>{fmtPrice(latestLegend.low)}</b>
              </span>
              <span>
                {tr('收', 'C')}{' '}
                <b className={latestLegend.changePct >= 0 ? 'text-up' : 'text-down'}>
                  {fmtPrice(latestLegend.close)}
                </b>
              </span>
              <span className={latestLegend.changePct >= 0 ? 'text-up' : 'text-down'}>
                ({latestLegend.changePct >= 0 ? '+' : ''}
                {latestLegend.changePct.toFixed(2)}%)
              </span>
              <span>
                {tr('量', 'V')} <b>{latestLegend.volume.toFixed(1)}</b>
              </span>
            </div>
          )}

          {displayedMaValues.length > 0 && (
            <div className="ma-values-row">
              {displayedMaValues.map((m) => (
                <span key={m.id} style={{ color: m.color }}>
                  {m.label}: <b>{m.value !== null ? fmtPrice(m.value) : '--'}</b>
                </span>
              ))}
            </div>
          )}
        </div>

        <div ref={containerRef} className="lw-chart-container" />

        {/* UpsideMAX-inspired Draggable Mini Quick-Trade Bar with live Bid/Ask Spread */}
        {quickTrade?.enabled && markPrice > 0 && (() => {
          const halfSp = quickTrade.volQuote ? quickTrade.volQuote.halfSpreadPct : 0;
          const askP = markPrice * (1 + halfSp);
          const bidP = markPrice * (1 - halfSp);
          const levChoices = [1, 5, 10, 20, 50];
          const nextLev = () => {
            const idx = levChoices.indexOf(quickTrade.leverage);
            quickTrade.onChangeLeverage(levChoices[(idx + 1) % levChoices.length]);
          };
          return (
            <div
              className={`chart-quick-trade-bar ${
                quickTrade.volQuote && (quickTrade.volQuote.isHighVol || quickTrade.volQuote.isMacroShock)
                  ? 'is-hot'
                  : ''
              }`}
              style={{ left: qtPos.x, top: qtPos.y }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="qt-drag-grip"
                title={tr('按住拖动快捷下单条位置', 'Drag to reposition Quick Trade bar')}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  qtDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: qtPos.x,
                    origY: qtPos.y,
                  };
                }}
              >
                ⋮⋮
              </button>
              <button
                type="button"
                className="qt-side-btn qt-buy"
                disabled={quickTrade.disabled}
                onClick={() =>
                  quickTrade.onQuickMarketOrder('LONG', quickTrade.notional, quickTrade.leverage)
                }
                title={tr('按当前卖一价市价开多 (⇧B)', 'Market Buy / Long at Ask (⇧B)')}
              >
                <span className="qt-side-lbl">{tr('买多', 'Buy')}</span>
                <strong className="qt-side-price">{fmtPrice(askP)}</strong>
              </button>
              <div className="qt-mid-input">
                <div className="qt-mid-top">
                  <span>{assetSpec.quoteUnit}</span>
                  <button
                    type="button"
                    className="qt-lev-chip"
                    onClick={nextLev}
                    title={tr('点击循环切换快捷杠杆 (1x/5x/10x/20x/50x)', 'Click to cycle quick leverage')}
                  >
                    {quickTrade.leverage}x
                  </button>
                </div>
                <input
                  type="number"
                  min="10"
                  step="any"
                  value={quickTrade.notional || ''}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    quickTrade.onChangeNotional(Number.isFinite(v) && v > 0 ? v : 0);
                  }}
                  aria-label={tr('快捷下单仓位价值', 'Quick order notional')}
                />
              </div>
              <button
                type="button"
                className="qt-side-btn qt-sell"
                disabled={quickTrade.disabled}
                onClick={() =>
                  quickTrade.onQuickMarketOrder('SHORT', quickTrade.notional, quickTrade.leverage)
                }
                title={tr('按当前买一价市价开空 (⇧S)', 'Market Sell / Short at Bid (⇧S)')}
              >
                <span className="qt-side-lbl">{tr('卖空', 'Sell')}</span>
                <strong className="qt-side-price">{fmtPrice(bidP)}</strong>
              </button>
              {quickTrade.volQuote && (
                <span
                  className="qt-spread-pill"
                  title={tr('实时动态点差倍率（买一/卖一已拉开）', 'Live dynamic spread multiplier')}
                >
                  {quickTrade.volQuote.multiplier.toFixed(1)}x
                </span>
              )}
              <button
                type="button"
                className="qt-close-btn"
                onClick={quickTrade.onClose}
                title={tr('隐藏图上快捷下单条（可在右上角偏好设置重新开启）', 'Hide Quick Trade bar')}
                aria-label="Hide quick trade bar"
              >
                ×
              </button>
            </div>
          );
        })()}

        <svg
          className={`drawing-svg-overlay ${activeTool !== 'CURSOR' || measureState?.active ? 'drawing-active' : ''}`}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
          onMouseLeave={handleStageMouseLeave}
        >
          <defs>
            <clipPath id={plotClipId}>
              <rect x={0} y={0} width={chartAreaWidth} height={chartAreaHeight} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${plotClipId})`}>
          {/* 0. Post-Trade Entry -> Exit Trajectory Lines with Spotlight Isolation */}
          {(() => {
            const hasTrajFocus =
              hoveredTrajId !== null ||
              (hoverTimeSec !== null &&
                projectedTrajectories.some((t) => t.exitBucket === hoverTimeSec));
            return [...projectedTrajectories]
              .sort((a, b) => {
                const aFocus =
                  a.traj.id === hoveredTrajId ||
                  (hoverTimeSec !== null && a.exitBucket === hoverTimeSec);
                const bFocus =
                  b.traj.id === hoveredTrajId ||
                  (hoverTimeSec !== null && b.exitBucket === hoverTimeSec);
                return aFocus === bFocus ? 0 : aFocus ? 1 : -1;
              })
              .map(({ traj, exitBucket, x1, y1, x2, y2, badgeText, badgeW, badgeH, layout }) => {
                const clipped = clipSegmentToRect(
                  x1,
                  y1,
                  x2,
                  y2,
                  0,
                  chartAreaWidth,
                  0,
                  chartAreaHeight
                );
                if (!clipped) return null;

                const isWin = traj.netPnl >= 0;
                const color = isWin ? '#00d084' : '#f04452';
                const isHovered = hoveredTrajId === traj.id;
                const isBucketActive = hoverTimeSec !== null && exitBucket === hoverTimeSec;
                const isFocused = isHovered || isBucketActive;
                const isDimmed = hasTrajFocus && !isFocused;
                const showBadge =
                  layout.visible && (effectiveTrajectoryMode === 'ALL' || isFocused);
                const entryOffVertical = clipped.clippedStart && (y1 < 0 || y1 > chartAreaHeight);
                const entryEdgeLabel = entryOffVertical
                  ? `${y1 < 0 ? '↑' : '↓'} ${
                      traj.side === 'LONG' ? tr('开多', 'Long') : tr('开空', 'Short')
                    } @${fmtPrice(traj.entryPrice)}`
                  : null;
                const entryEdgeW = entryEdgeLabel
                  ? Math.max(82, Math.round(entryEdgeLabel.length * 6.4 + 14))
                  : 0;
                const entryEdgeX = Math.max(
                  6,
                  Math.min(chartAreaWidth - entryEdgeW - 6, clipped.x1 - entryEdgeW / 2)
                );
                const entryEdgeY = y1 < 0 ? 6 : Math.max(6, chartAreaHeight - 23);

                return (
                  <g
                    key={traj.id}
                    className="trade-trajectory-group"
                    opacity={isDimmed ? 0.12 : 1}
                    style={{ transition: 'opacity 0.14s ease' }}
                    onMouseEnter={() => setHoveredTrajId(traj.id)}
                    onMouseLeave={() => setHoveredTrajId((prev) => (prev === traj.id ? null : prev))}
                  >
                    <line
                      x1={clipped.x1}
                      y1={clipped.y1}
                      x2={clipped.x2}
                      y2={clipped.y2}
                      stroke="transparent"
                      strokeWidth={12}
                      style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                    />
                    <line
                      x1={clipped.x1}
                      y1={clipped.y1}
                      x2={clipped.x2}
                      y2={clipped.y2}
                      stroke={color}
                      strokeWidth={isFocused ? 2.2 : 1.05}
                      strokeOpacity={
                        isFocused ? 0.95 : entryOffVertical ? 0.18 : 0.28
                      }
                      strokeDasharray={isFocused && !entryOffVertical ? undefined : '4 4'}
                      style={
                        isFocused
                          ? { filter: `drop-shadow(0 0 4px ${color})` }
                          : undefined
                      }
                    />
                    {/* Spotlight rings on visible entry & exit dots when hovered */}
                    {isFocused && (
                      <>
                        {!clipped.clippedStart && (
                          <circle
                            cx={x1}
                            cy={y1}
                            r={8}
                            fill="none"
                            stroke={color}
                            strokeOpacity={0.42}
                            strokeWidth={1.4}
                          />
                        )}
                        {!clipped.clippedEnd && (
                          <circle
                            cx={x2}
                            cy={y2}
                            r={8}
                            fill="none"
                            stroke={color}
                            strokeOpacity={0.48}
                            strokeWidth={1.4}
                          />
                        )}
                      </>
                    )}
                    {/* Entry hollow dot (only when inside plot area) */}
                    {!clipped.clippedStart && (
                      <circle
                        cx={x1}
                        cy={y1}
                        r={isFocused ? 4.4 : 2.6}
                        fill="#090a0c"
                        stroke={color}
                        strokeWidth={isFocused ? 2 : 1.4}
                      />
                    )}
                    {/* Exit filled dot (only when inside plot area) */}
                    {!clipped.clippedEnd && (
                      <circle cx={x2} cy={y2} r={isFocused ? 5 : 2.8} fill={color} />
                    )}
                    {/* Clarifying edge pill when hovering a trade whose entry is above/below this zoomed viewport */}
                    {isFocused && entryEdgeLabel && (
                      <g
                        transform={`translate(${entryEdgeX}, ${entryEdgeY})`}
                        style={{ pointerEvents: 'none' }}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={entryEdgeW}
                          height={17}
                          rx={3}
                          fill="#0d1015"
                          stroke={color}
                          strokeOpacity={0.85}
                          strokeWidth={1}
                        />
                        <text
                          x={entryEdgeW / 2}
                          y={11.8}
                          textAnchor="middle"
                          fill={color}
                          fontSize={9.5}
                          fontFamily="'JetBrains Mono', monospace"
                          fontWeight={600}
                        >
                          {entryEdgeLabel}
                        </text>
                      </g>
                    )}

                    {/* Auto-Avoided Minimal Trajectory PnL Badge + Subtle Leader */}
                    {showBadge && (
                      <>
                        {layout.showLeader && (
                          <>
                            <line
                              x1={layout.anchorX}
                              y1={layout.anchorY}
                              x2={layout.leaderX}
                              y2={layout.leaderY}
                              stroke={color}
                              strokeWidth={isFocused ? 1.4 : 0.85}
                              strokeOpacity={isFocused ? 0.9 : 0.26}
                              strokeDasharray="2 3"
                            />
                            <circle
                              cx={layout.anchorX}
                              cy={layout.anchorY}
                              r={isFocused ? 2.6 : 1.4}
                              fill={color}
                              fillOpacity={isFocused ? 0.96 : 0.42}
                            />
                          </>
                        )}
                        <g
                          transform={`translate(${layout.badgeX}, ${layout.badgeY})`}
                          style={{
                            pointerEvents: 'auto',
                            cursor: 'pointer',
                            filter: isFocused ? `drop-shadow(0 0 6px ${color}55)` : undefined,
                          }}
                          opacity={isFocused ? 1 : 0.78}
                        >
                          <rect
                            x={0}
                            y={0}
                            width={badgeW}
                            height={badgeH}
                            rx={3}
                            fill={isFocused ? '#0d1015' : 'rgba(9, 10, 12, 0.76)'}
                            stroke={color}
                            strokeOpacity={isFocused ? 0.98 : 0.38}
                            strokeWidth={isFocused ? 1.35 : 1}
                          />
                          <text
                            x={badgeW / 2}
                            y={11.8}
                            textAnchor="middle"
                            fill={color}
                            fontSize={9.5}
                            fontFamily="'JetBrains Mono', monospace"
                            fontWeight={600}
                          >
                            {badgeText}
                          </text>
                        </g>
                      </>
                    )}
                  </g>
                );
              });
          })()}

          {/* 0.5 Interactive Rectangle Zones (Supply / Demand / Range / Order Block) */}
          {projectedRects.map(({ drawing: d, x1, y1, x2, y2, left, top, width, height, pctSpan }) => {
            const isActive = selectedId === d.id || hoveredId === d.id;
            const toolbarX = Math.max(8, Math.min(chartAreaWidth - 156, left));
            const toolbarY = Math.max(6, top - 29);

            return (
              <g
                key={d.id}
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
              >
                <rect
                  x={left}
                  y={top}
                  width={width}
                  height={height}
                  fill={d.color}
                  fillOpacity={isActive ? 0.19 : 0.11}
                  stroke={d.color}
                  strokeWidth={isActive ? 1.8 : 1.2}
                  strokeOpacity={isActive ? 0.95 : 0.72}
                  className="rr-body-hit"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    const el = containerRef.current;
                    if (!el) return;
                    const r = el.getBoundingClientRect();
                    const pt = pixelToChartPoint(ev.clientX - r.left, ev.clientY - r.top);
                    if (!pt) return;
                    setDragEdit({
                      kind: 'TREND_BODY',
                      drawing: d,
                      startLogical: pt.logical,
                      startPrice: pt.price,
                      origPoints: [d.points[0], d.points[1]],
                    });
                  }}
                />

                {/* Subtle % Height Readout */}
                {width >= 44 && height >= 18 && (
                  <text
                    x={left + width - 6}
                    y={top + 13}
                    textAnchor="end"
                    fill={d.color}
                    fillOpacity={0.9}
                    fontSize={10}
                    fontFamily="'JetBrains Mono', monospace"
                    fontWeight={600}
                    style={{ pointerEvents: 'none' }}
                  >
                    {pctSpan.toFixed(2)}%
                  </text>
                )}

                {isActive && (
                  <>
                    <circle
                      cx={x1}
                      cy={y1}
                      r={5.5}
                      fill="#090a0c"
                      stroke={d.color}
                      strokeWidth={2}
                      className="trend-endpoint"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        ev.preventDefault();
                        setSelectedId(d.id);
                        setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 0 });
                      }}
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r={5.5}
                      fill="#090a0c"
                      stroke={d.color}
                      strokeWidth={2}
                      className="trend-endpoint"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        ev.preventDefault();
                        setSelectedId(d.id);
                        setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 1 });
                      }}
                    />
                    <g
                      className="svg-floating-toolbar"
                      transform={`translate(${toolbarX}, ${toolbarY})`}
                      onMouseDown={(ev) => ev.stopPropagation()}
                    >
                      <rect x={0} y={0} width={144} height={23} rx={3} fill="#111419" stroke="#38404b" />
                      {DRAWING_ZONE_COLORS.map((c, idx) => (
                        <circle
                          key={c}
                          cx={14 + idx * 18}
                          cy={11.5}
                          r={5}
                          fill={c}
                          stroke={d.color === c ? '#ffffff' : 'transparent'}
                          strokeWidth={1.5}
                          style={{ cursor: 'pointer' }}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onUpdateDrawing({ ...d, color: c });
                          }}
                        />
                      ))}
                      <line x1={82} y1={4} x2={82} y2={19} stroke="#2b313a" />
                      <text
                        x={113}
                        y={15}
                        textAnchor="middle"
                        fill="#f04452"
                        fontSize={10.5}
                        fontWeight={600}
                        style={{ cursor: 'pointer' }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onRemoveDrawing(d.id);
                          if (selectedId === d.id) setSelectedId(null);
                        }}
                      >
                        {tr('× 删除', '× Del')}
                      </text>
                    </g>
                  </>
                )}
              </g>
            );
          })}

          {/* 0.7 Interactive Fibonacci Retracements (0 / 0.236 / 0.382 / 0.5 / 0.618 / 0.786 / 1) */}
          {projectedFibs.map(({ drawing: d, x1, y1, x2, y2, leftX, rightX, levels }) => {
            const isActive = selectedId === d.id || hoveredId === d.id;
            const lvl50 = levels.find((l) => l.ratio === 0.5);
            const lvl618 = levels.find((l) => l.ratio === 0.618);
            const topY = Math.min(y1, y2);
            const toolbarX = Math.max(8, Math.min(chartAreaWidth - 96, leftX));
            const toolbarY = Math.max(6, topY - 28);

            return (
              <g
                key={d.id}
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
              >
                {/* Golden Pocket highlight (0.5 - 0.618) */}
                {lvl50 && lvl618 && (
                  <rect
                    x={leftX}
                    y={Math.min(lvl50.y, lvl618.y)}
                    width={rightX - leftX}
                    height={Math.max(2, Math.abs(lvl618.y - lvl50.y))}
                    fill="#f59e0b"
                    fillOpacity={isActive ? 0.13 : 0.07}
                    style={{ pointerEvents: 'none' }}
                  />
                )}

                {/* Diagonal anchor guide */}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#94a3b8"
                  strokeWidth={1}
                  strokeOpacity={0.55}
                  strokeDasharray="3 3"
                />

                {/* Draggable body hit-line along anchor diagonal */}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth={14}
                  className="trend-hit-stroke"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    const el = containerRef.current;
                    if (!el) return;
                    const r = el.getBoundingClientRect();
                    const pt = pixelToChartPoint(ev.clientX - r.left, ev.clientY - r.top);
                    if (!pt) return;
                    setDragEdit({
                      kind: 'TREND_BODY',
                      drawing: d,
                      startLogical: pt.logical,
                      startPrice: pt.price,
                      origPoints: [d.points[0], d.points[1]],
                    });
                  }}
                />

                {/* Horizontal Fib level lines & labels */}
                {levels.map((lvl) => (
                  <g key={lvl.ratio}>
                    <line
                      x1={leftX}
                      y1={lvl.y}
                      x2={rightX}
                      y2={lvl.y}
                      stroke={lvl.color}
                      strokeWidth={lvl.bold ? (isActive ? 1.8 : 1.4) : 1}
                      strokeOpacity={isActive ? 0.95 : 0.72}
                    />
                    <text
                      x={leftX + 4}
                      y={lvl.y - 3}
                      fill={lvl.color}
                      fontSize={10}
                      fontFamily="'JetBrains Mono', monospace"
                      fontWeight={lvl.bold ? 700 : 500}
                      style={{ pointerEvents: 'none' }}
                    >
                      {lvl.ratio} ({fmtPrice(lvl.price)})
                    </text>
                  </g>
                ))}

                {isActive && (
                  <>
                    <circle
                      cx={x1}
                      cy={y1}
                      r={5.5}
                      fill="#090a0c"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      className="trend-endpoint"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        ev.preventDefault();
                        setSelectedId(d.id);
                        setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 0 });
                      }}
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r={5.5}
                      fill="#090a0c"
                      stroke="#f59e0b"
                      strokeWidth={2}
                      className="trend-endpoint"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        ev.preventDefault();
                        setSelectedId(d.id);
                        setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 1 });
                      }}
                    />
                    <g
                      className="svg-floating-toolbar"
                      transform={`translate(${toolbarX}, ${toolbarY})`}
                      onMouseDown={(ev) => ev.stopPropagation()}
                    >
                      <rect x={0} y={0} width={88} height={22} rx={3} fill="#111419" stroke="#38404b" />
                      <text
                        x={44}
                        y={14.5}
                        textAnchor="middle"
                        fill="#f04452"
                        fontSize={10.5}
                        fontWeight={600}
                        style={{ cursor: 'pointer' }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onRemoveDrawing(d.id);
                          if (selectedId === d.id) setSelectedId(null);
                        }}
                      >
                        {tr('× 删除 Fib', '× Del Fib')}
                      </text>
                    </g>
                  </>
                )}
              </g>
            );
          })}

          {/* 1. Interactive Horizontal Support / Alert Lines (hover/select to drag up/down or delete!) */}
          {projectedHlines.map(({ drawing: d, y, price }) => {
            const isActive = selectedId === d.id || hoveredId === d.id;
            const badgeX = Math.max(90, chartAreaWidth - 155);

            return (
              <g
                key={d.id}
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
              >
                {/* Wide transparent hit zone for easy clicking & vertical dragging */}
                <line
                  x1={0}
                  y1={y}
                  x2={chartAreaWidth}
                  y2={y}
                  stroke="transparent"
                  strokeWidth={14}
                  className="hline-hit-stroke"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    setDragEdit({ kind: 'HLINE', drawing: d });
                  }}
                />

                {isActive && (
                  <>
                    {/* Drag grip indicator */}
                    <circle
                      cx={badgeX - 14}
                      cy={y}
                      r={4.5}
                      fill="#0b0e11"
                      stroke={d.isAlert ? '#f59e0b' : d.color}
                      strokeWidth={2}
                      className="hline-hit-stroke"
                      onMouseDown={(ev) => {
                        ev.stopPropagation();
                        ev.preventDefault();
                        setSelectedId(d.id);
                        setDragEdit({ kind: 'HLINE', drawing: d });
                      }}
                    />

                    {/* Floating Action Toolbar on the Horizontal Line: Toggle Alert + Delete */}
                    <g
                      className="svg-floating-toolbar"
                      transform={`translate(${badgeX}, ${Math.max(18, y - 22)})`}
                      onMouseDown={(ev) => ev.stopPropagation()}
                    >
                      <rect
                        x={0}
                        y={0}
                        width={142}
                        height={22}
                        rx={5}
                        fill="#1e2329"
                        stroke="#474d57"
                      />
                      <text
                        x={8}
                        y={14.5}
                        fill={d.isAlert ? '#e5a93c' : '#c084fc'}
                        fontSize={10.5}
                        style={{ cursor: 'pointer' }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onUpdateDrawing({
                            ...d,
                            isAlert: !d.isAlert,
                            alertTriggered: false,
                            color: !d.isAlert ? '#e5a93c' : '#a855f7',
                          });
                        }}
                      >
                        {d.isAlert ? tr('取消预警', 'Unarm') : tr('设为预警', 'Alert')}
                      </text>
                      <line x1={76} y1={4} x2={76} y2={18} stroke="#363d47" />
                      <text
                        x={84}
                        y={14.5}
                        fill="#f04452"
                        fontSize={10.5}
                        fontWeight={600}
                        style={{ cursor: 'pointer' }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onRemoveDrawing(d.id);
                          if (selectedId === d.id) setSelectedId(null);
                        }}
                      >
                        {tr('× 删除线', '× Delete')}
                      </text>
                      <title>
                        {fmtPrice(price)} {assetSpec.quoteUnit} (
                        {tr('上下拖动可调整价格，按 Delete 删除', 'Drag vertically to move, press Delete to remove')})
                      </title>
                    </g>
                  </>
                )}
              </g>
            );
          })}

          {/* 2. Interactive Trendlines (draggable endpoints A & B, body shift, ray extension, delete!) */}
          {projectedTrendlines.map(({ drawing: d, x1, y1, x2, y2, rayX2, rayY2 }) => {
            const isActive = selectedId === d.id || hoveredId === d.id;
            const midX = Math.max(60, Math.min(chartAreaWidth - 140, (x1 + x2) / 2 - 55));
            const midY = Math.max(20, Math.min(stageSize.height - 46, (y1 + y2) / 2 - 28));

            return (
              <g
                key={d.id}
                className="trendline-group"
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
              >
                {/* Optional Ray Extension dashed projection */}
                {d.extendRight && (rayX2 !== x2 || rayY2 !== y2) && (
                  <line
                    x1={x2}
                    y1={y2}
                    x2={rayX2}
                    y2={rayY2}
                    stroke={d.color}
                    strokeWidth={1.5}
                    strokeDasharray="5 4"
                    opacity={0.75}
                  />
                )}

                {/* Main visible line */}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={d.color}
                  strokeWidth={isActive ? 2.5 : 2}
                />

                {/* Wide invisible hit stroke for selecting & parallel-dragging the whole trendline */}
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth={14}
                  className="trendline-hit-stroke"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    const el = containerRef.current;
                    if (!el) return;
                    const rect = el.getBoundingClientRect();
                    const pt = pixelToChartPoint(ev.clientX - rect.left, ev.clientY - rect.top);
                    if (pt && d.points.length >= 2) {
                      setDragEdit({
                        kind: 'TREND_BODY',
                        drawing: d,
                        startLogical: pt.logical,
                        startPrice: pt.price,
                        origPoints: [d.points[0], d.points[1]],
                      });
                    }
                  }}
                />

                {/* Endpoint 1 Draggable Anchor Handle */}
                <circle
                  cx={x1}
                  cy={y1}
                  r={isActive ? 6 : 3.5}
                  fill={isActive ? '#0b0e11' : d.color}
                  stroke={d.color}
                  strokeWidth={2.2}
                  className="trendline-endpoint-handle"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 0 });
                  }}
                />

                {/* Endpoint 2 Draggable Anchor Handle */}
                <circle
                  cx={x2}
                  cy={y2}
                  r={isActive ? 6 : 3.5}
                  fill={isActive ? '#0b0e11' : d.color}
                  stroke={d.color}
                  strokeWidth={2.2}
                  className="trendline-endpoint-handle"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    setDragEdit({ kind: 'TREND_PT', drawing: d, pointIndex: 1 });
                  }}
                />

                {/* Floating Trendline Action Toolbar: Extend Ray + Delete */}
                {isActive && (
                  <g
                    className="svg-floating-toolbar"
                    transform={`translate(${midX}, ${midY})`}
                    onMouseDown={(ev) => ev.stopPropagation()}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={136}
                      height={22}
                      rx={5}
                      fill="#1e2329"
                      stroke="#474d57"
                    />
                    <text
                      x={8}
                      y={14.5}
                      fill={d.extendRight ? '#f2f4f7' : '#38bdf8'}
                      fontSize={10.5}
                      style={{ cursor: 'pointer' }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onUpdateDrawing({ ...d, extendRight: !d.extendRight });
                      }}
                    >
                      {d.extendRight ? tr('↗ 取消延长', '↗ Segment') : tr('↗ 向右延长', '↗ Ray')}
                    </text>
                    <line x1={74} y1={4} x2={74} y2={18} stroke="#363d47" />
                    <text
                      x={82}
                      y={14.5}
                      fill="#f04452"
                      fontSize={10.5}
                      fontWeight={600}
                      style={{ cursor: 'pointer' }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onRemoveDrawing(d.id);
                        if (selectedId === d.id) setSelectedId(null);
                      }}
                    >
                      {tr('× 删除线', '× Delete')}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 2.5 Interactive Risk-Reward (R:R) Position Tool Boxes */}
          {projectedRRs.map(
            ({
              drawing: d,
              isLong,
              x1,
              x2,
              yEntry,
              yTp,
              ySl,
              entryPrice,
              tpPrice,
              slPrice,
              rewardPct,
              riskPct,
              rrRatio,
            }) => {
              const isActive = selectedId === d.id || hoveredId === d.id;
              const boxW = Math.max(52, x2 - x1);
              const profitTop = Math.min(yEntry, yTp);
              const profitH = Math.max(2, Math.abs(yEntry - yTp));
              const riskTop = Math.min(yEntry, ySl);
              const riskH = Math.max(2, Math.abs(yEntry - ySl));
              const topEdge = Math.min(profitTop, riskTop);
              const toolbarX = Math.max(10, Math.min(chartAreaWidth - 216, x1));
              const toolbarY = Math.max(14, topEdge - 28);

              return (
                <g
                  key={d.id}
                  onMouseEnter={() => setHoveredId(d.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
                >
                  {/* Profit Zone (Green) */}
                  <rect
                    x={x1}
                    y={profitTop}
                    width={boxW}
                    height={profitH}
                    fill="rgba(0, 208, 132, 0.14)"
                    stroke={isActive ? '#00d084' : 'rgba(0, 208, 132, 0.55)'}
                    strokeWidth={isActive ? 1.5 : 1}
                    className="rr-body-hit"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      const el = containerRef.current;
                      if (!el) return;
                      const rect = el.getBoundingClientRect();
                      const pt = pixelToChartPoint(ev.clientX - rect.left, ev.clientY - rect.top);
                      if (pt && d.points.length >= 3) {
                        setDragEdit({
                          kind: 'RR_BODY',
                          drawing: d,
                          startLogical: pt.logical,
                          startPrice: pt.price,
                          origPoints: [d.points[0], d.points[1], d.points[2]],
                        });
                      }
                    }}
                  />

                  {/* Risk Zone (Red) */}
                  <rect
                    x={x1}
                    y={riskTop}
                    width={boxW}
                    height={riskH}
                    fill="rgba(240, 68, 82, 0.14)"
                    stroke={isActive ? '#f04452' : 'rgba(240, 68, 82, 0.55)'}
                    strokeWidth={isActive ? 1.5 : 1}
                    className="rr-body-hit"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      const el = containerRef.current;
                      if (!el) return;
                      const rect = el.getBoundingClientRect();
                      const pt = pixelToChartPoint(ev.clientX - rect.left, ev.clientY - rect.top);
                      if (pt && d.points.length >= 3) {
                        setDragEdit({
                          kind: 'RR_BODY',
                          drawing: d,
                          startLogical: pt.logical,
                          startPrice: pt.price,
                          origPoints: [d.points[0], d.points[1], d.points[2]],
                        });
                      }
                    }}
                  />

                  {/* Bone-White Entry Dividing Line */}
                  <line
                    x1={x1}
                    y1={yEntry}
                    x2={x2}
                    y2={yEntry}
                    stroke="#f2f4f7"
                    strokeWidth={1.5}
                  />

                  {/* Inline Zone Labels */}
                  {profitH >= 18 && boxW >= 90 && (
                    <text
                      x={x1 + 7}
                      y={isLong ? profitTop + 13 : profitTop + profitH - 5}
                      fill="#00d084"
                      fontSize={10.5}
                      fontWeight={600}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      TP {fmtPrice(tpPrice)} (+{rewardPct.toFixed(2)}%)
                    </text>
                  )}

                  {riskH >= 18 && boxW >= 90 && (
                    <text
                      x={x1 + 7}
                      y={isLong ? riskTop + riskH - 5 : riskTop + 13}
                      fill="#f04452"
                      fontSize={10.5}
                      fontWeight={600}
                      style={{ pointerEvents: 'none', userSelect: 'none' }}
                    >
                      SL {fmtPrice(slPrice)} (-{riskPct.toFixed(2)}%)
                    </text>
                  )}

                  {/* Center Entry & R:R Ratio Pill */}
                  <g
                    transform={`translate(${x1 + Math.max(6, boxW / 2 - 54)}, ${yEntry - 10})`}
                    style={{ pointerEvents: 'none', userSelect: 'none' }}
                  >
                    <rect
                      x={0}
                      y={0}
                      width={108}
                      height={20}
                      rx={3}
                      fill="#0e1116"
                      stroke={isLong ? '#00d084' : '#f04452'}
                      strokeWidth={1}
                    />
                    <text
                      x={54}
                      y={13.5}
                      textAnchor="middle"
                      fill="#f2f4f7"
                      fontSize={10.5}
                      fontWeight={600}
                    >
                      {isLong ? 'L' : 'S'} · R:R {rrRatio > 0 ? rrRatio.toFixed(2) : '--'}
                    </text>
                  </g>

                  {/* Edge Drag Hit Lines: TP edge, SL edge, Entry edge, Right width edge */}
                  <line
                    x1={x1}
                    y1={yTp}
                    x2={x2}
                    y2={yTp}
                    stroke="transparent"
                    strokeWidth={12}
                    className="hline-hit-stroke"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      setDragEdit({ kind: 'RR_TP', drawing: d });
                    }}
                  />
                  <line
                    x1={x1}
                    y1={ySl}
                    x2={x2}
                    y2={ySl}
                    stroke="transparent"
                    strokeWidth={12}
                    className="hline-hit-stroke"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      setDragEdit({ kind: 'RR_SL', drawing: d });
                    }}
                  />
                  <line
                    x1={x1}
                    y1={yEntry}
                    x2={x2}
                    y2={yEntry}
                    stroke="transparent"
                    strokeWidth={10}
                    className="hline-hit-stroke"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      setDragEdit({ kind: 'RR_ENTRY', drawing: d });
                    }}
                  />
                  <line
                    x1={x2}
                    y1={Math.min(yTp, ySl)}
                    x2={x2}
                    y2={Math.max(yTp, ySl)}
                    stroke="transparent"
                    strokeWidth={12}
                    className="rr-resize-x-hit"
                    onMouseDown={(ev) => {
                      if (activeTool !== 'CURSOR') return;
                      ev.stopPropagation();
                      ev.preventDefault();
                      setSelectedId(d.id);
                      setDragEdit({ kind: 'RR_RIGHT', drawing: d });
                    }}
                  />

                  {/* Visible Corner/Edge Handles when Active */}
                  {isActive && (
                    <>
                      <circle
                        cx={(x1 + x2) / 2}
                        cy={yTp}
                        r={5}
                        fill="#090a0c"
                        stroke="#00d084"
                        strokeWidth={2}
                        className="hline-hit-stroke"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          setSelectedId(d.id);
                          setDragEdit({ kind: 'RR_TP', drawing: d });
                        }}
                      />
                      <circle
                        cx={(x1 + x2) / 2}
                        cy={ySl}
                        r={5}
                        fill="#090a0c"
                        stroke="#f04452"
                        strokeWidth={2}
                        className="hline-hit-stroke"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          setSelectedId(d.id);
                          setDragEdit({ kind: 'RR_SL', drawing: d });
                        }}
                      />
                      <circle
                        cx={x1}
                        cy={yEntry}
                        r={5}
                        fill="#090a0c"
                        stroke="#f2f4f7"
                        strokeWidth={2}
                        className="hline-hit-stroke"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          setSelectedId(d.id);
                          setDragEdit({ kind: 'RR_ENTRY', drawing: d });
                        }}
                      />
                      <circle
                        cx={x2}
                        cy={yEntry}
                        r={5}
                        fill="#090a0c"
                        stroke="#f2f4f7"
                        strokeWidth={2}
                        className="rr-resize-x-hit"
                        onMouseDown={(ev) => {
                          ev.stopPropagation();
                          ev.preventDefault();
                          setSelectedId(d.id);
                          setDragEdit({ kind: 'RR_RIGHT', drawing: d });
                        }}
                      />

                      {/* Floating R:R Action Toolbar: Flip L/S · Fill Order · Delete */}
                      <g
                        className="svg-floating-toolbar"
                        transform={`translate(${toolbarX}, ${toolbarY})`}
                        onMouseDown={(ev) => ev.stopPropagation()}
                      >
                        <rect
                          x={0}
                          y={0}
                          width={210}
                          height={23}
                          rx={3}
                          fill="#111419"
                          stroke="#38404b"
                        />
                        <text
                          x={8}
                          y={15}
                          fill="#f2f4f7"
                          fontSize={10.5}
                          style={{ cursor: 'pointer' }}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            const rew = Math.abs(tpPrice - entryPrice);
                            const rsk = Math.abs(slPrice - entryPrice);
                            const nextIsLong = !isLong;
                            onUpdateDrawing({
                              ...d,
                              type: nextIsLong ? 'rr_long' : 'rr_short',
                              color: nextIsLong ? '#00d084' : '#f04452',
                              points: [
                                d.points[0],
                                {
                                  ...d.points[1],
                                  price: nextIsLong
                                    ? roundAssetPrice(entryPrice + rew, symbol)
                                    : roundAssetPrice(Math.max(minPriceTick, entryPrice - rew), symbol),
                                },
                                {
                                  ...d.points[2],
                                  price: nextIsLong
                                    ? roundAssetPrice(Math.max(minPriceTick, entryPrice - rsk), symbol)
                                    : roundAssetPrice(entryPrice + rsk, symbol),
                                },
                              ],
                            });
                          }}
                        >
                          {tr('⇄ 翻转', '⇄ Flip')}
                        </text>
                        <line x1={62} y1={4} x2={62} y2={19} stroke="#2b313a" />
                        <text
                          x={70}
                          y={15}
                          fill="#00d084"
                          fontSize={10.5}
                          fontWeight={600}
                          style={{ cursor: 'pointer' }}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onPrefillOrderFromRR?.({
                              side: isLong ? 'LONG' : 'SHORT',
                              entryPrice,
                              takeProfit: tpPrice,
                              stopLoss: slPrice,
                            });
                          }}
                        >
                          {tr('⚡ 一键填单', '⚡ Fill Order')}
                        </text>
                        <line x1={144} y1={4} x2={144} y2={19} stroke="#2b313a" />
                        <text
                          x={152}
                          y={15}
                          fill="#f04452"
                          fontSize={10.5}
                          fontWeight={600}
                          style={{ cursor: 'pointer' }}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onRemoveDrawing(d.id);
                            if (selectedId === d.id) setSelectedId(null);
                          }}
                        >
                          {tr('× 删除', '× Del')}
                        </text>
                      </g>
                    </>
                  )}
                </g>
              );
            }
          )}

          {/* 2.8 Live Horizontal Guide Line while dragging TP / SL / Limit Order Pill */}
          {pillDrag && (
            <line
              x1={0}
              y1={pillDrag.liveY}
              x2={chartAreaWidth}
              y2={pillDrag.liveY}
              stroke={
                pillDrag.kind === 'TP'
                  ? '#00d084'
                  : pillDrag.kind === 'SL'
                    ? '#f04452'
                    : '#f2f4f7'
              }
              strokeWidth={1.5}
              strokeDasharray="6 4"
            />
          )}

          {/* 2.9 Review Text Notes (Draggable Callout Pills — Double-Click to Edit) */}
          {projectedNotes.map(({ drawing: d, x, y }) => {
            const isActive = selectedId === d.id || hoveredId === d.id;
            const text = (d.label || '').trim() || tr('复盘标注', 'Review Note');
            const approxW = Math.min(260, Math.max(76, text.length * 10.5 + 22));
            const pillX = Math.max(6, Math.min(chartAreaWidth - approxW - 6, x + 10));
            const pillY = Math.max(24, Math.min(stageSize.height - 32, y - 28));

            return (
              <g
                key={d.id}
                onMouseEnter={() => setHoveredId(d.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === d.id ? null : prev))}
              >
                {/* Connector stem from candle anchor to note pill */}
                <line
                  x1={x}
                  y1={y}
                  x2={pillX + 6}
                  y2={pillY + 22}
                  stroke={d.color}
                  strokeWidth={1.2}
                  strokeOpacity={0.75}
                />
                <circle cx={x} cy={y} r={3.5} fill={d.color} />

                <g
                  transform={`translate(${pillX}, ${pillY})`}
                  className="rr-body-hit"
                  onMouseDown={(ev) => {
                    if (activeTool !== 'CURSOR') return;
                    ev.stopPropagation();
                    ev.preventDefault();
                    setSelectedId(d.id);
                    const el = containerRef.current;
                    if (!el) return;
                    const r = el.getBoundingClientRect();
                    const pt = pixelToChartPoint(ev.clientX - r.left, ev.clientY - r.top);
                    if (!pt || !d.points[0]) return;
                    setDragEdit({
                      kind: 'NOTE_BODY',
                      drawing: d,
                      startLogical: pt.logical,
                      startPrice: pt.price,
                      origPoint: d.points[0],
                    });
                  }}
                  onDoubleClick={(ev) => {
                    ev.stopPropagation();
                    setEditingNote({ id: d.id, text: d.label || '', color: d.color });
                  }}
                >
                  <rect
                    x={0}
                    y={0}
                    width={approxW}
                    height={23}
                    rx={3}
                    fill="#0d1015"
                    stroke={d.color}
                    strokeWidth={isActive ? 1.6 : 1}
                  />
                  <text
                    x={9}
                    y={15}
                    fill={d.color}
                    fontSize={11}
                    fontWeight={500}
                    style={{ userSelect: 'none' }}
                  >
                    {text.length > 22 ? `${text.slice(0, 22)}…` : text}
                  </text>
                </g>

                {isActive && (
                  <g
                    className="svg-floating-toolbar"
                    transform={`translate(${pillX}, ${Math.max(4, pillY - 25)})`}
                    onMouseDown={(ev) => ev.stopPropagation()}
                  >
                    <rect x={0} y={0} width={116} height={21} rx={3} fill="#111419" stroke="#38404b" />
                    <text
                      x={28}
                      y={14}
                      textAnchor="middle"
                      fill="#f2f4f7"
                      fontSize={10.5}
                      style={{ cursor: 'pointer' }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setEditingNote({ id: d.id, text: d.label || '', color: d.color });
                      }}
                    >
                      {tr('✎ 编辑', '✎ Edit')}
                    </text>
                    <line x1={58} y1={4} x2={58} y2={17} stroke="#2b313a" />
                    <text
                      x={87}
                      y={14}
                      textAnchor="middle"
                      fill="#f04452"
                      fontSize={10.5}
                      fontWeight={600}
                      style={{ cursor: 'pointer' }}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onRemoveDrawing(d.id);
                        if (selectedId === d.id) setSelectedId(null);
                      }}
                    >
                      {tr('× 删除', '× Del')}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* 3. Live Rubber-band Preview while drawing Trendline / Rectangle / Fibonacci */}
          {draftStartCoord && cursorCoord && (
            <g style={{ pointerEvents: 'none' }}>
              {activeTool === 'RECT' ? (
                <rect
                  x={Math.min(draftStartCoord.x, cursorCoord.x)}
                  y={Math.min(draftStartCoord.y, cursorCoord.y)}
                  width={Math.max(2, Math.abs(cursorCoord.x - draftStartCoord.x))}
                  height={Math.max(2, Math.abs(cursorCoord.y - draftStartCoord.y))}
                  fill="#38bdf8"
                  fillOpacity={0.14}
                  stroke="#38bdf8"
                  strokeWidth={1.6}
                  strokeDasharray="5 4"
                />
              ) : activeTool === 'FIB' ? (
                <>
                  <line
                    x1={draftStartCoord.x}
                    y1={draftStartCoord.y}
                    x2={cursorCoord.x}
                    y2={cursorCoord.y}
                    stroke="#f59e0b"
                    strokeWidth={1.2}
                    strokeDasharray="4 4"
                  />
                  {[0, 0.382, 0.5, 0.618, 1].map((r) => {
                    const ly = cursorCoord.y + (draftStartCoord.y - cursorCoord.y) * r;
                    const lx1 = Math.min(draftStartCoord.x, cursorCoord.x);
                    const lx2 = Math.max(lx1 + 110, Math.max(draftStartCoord.x, cursorCoord.x));
                    return (
                      <line
                        key={r}
                        x1={lx1}
                        y1={ly}
                        x2={lx2}
                        y2={ly}
                        stroke={r === 0.618 ? '#f59e0b' : '#94a3b8'}
                        strokeWidth={r === 0.618 || r === 0.5 ? 1.5 : 1}
                        strokeDasharray="4 3"
                      />
                    );
                  })}
                </>
              ) : (
                <line
                  x1={draftStartCoord.x}
                  y1={draftStartCoord.y}
                  x2={cursorCoord.x}
                  y2={cursorCoord.y}
                  stroke="#38bdf8"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              )}
              <circle
                cx={draftStartCoord.x}
                cy={draftStartCoord.y}
                r={5.5}
                fill="#0b0e11"
                stroke={activeTool === 'FIB' ? '#f59e0b' : '#38bdf8'}
                strokeWidth={2}
              />
              <circle
                cx={cursorCoord.x}
                cy={cursorCoord.y}
                r={4.5}
                fill={activeTool === 'FIB' ? '#f59e0b' : '#38bdf8'}
              />
              {draftCursorPrice !== null && draftCursorPrice > 0 && (
                <g transform={`translate(${Math.min(chartAreaWidth - 108, cursorCoord.x + 10)}, ${Math.max(18, cursorCoord.y - 10)})`}>
                  <rect
                    x={0}
                    y={-12}
                    width={draftAngleDeg !== null ? 102 : 72}
                    height={18}
                    rx={4}
                    fill="#1e2329"
                    stroke={activeTool === 'FIB' ? '#f59e0b' : '#38bdf8'}
                  />
                  <text
                    x={draftAngleDeg !== null ? 51 : 36}
                    y={1}
                    textAnchor="middle"
                    fill="#eaecef"
                    fontSize={10.5}
                    fontFamily="'JetBrains Mono', monospace"
                  >
                    {fmtPrice(draftCursorPrice)}
                    {draftAngleDeg !== null ? ` · ${draftAngleDeg}°` : ''}
                  </text>
                </g>
              )}
            </g>
          )}

          {/* 3.5 Temporary Measure Ruler (Shift + Click/Drag or Ruler Tool) */}
          {projectedMeasure && (
            <g style={{ pointerEvents: 'none' }}>
              <rect
                x={projectedMeasure.left}
                y={projectedMeasure.top}
                width={Math.max(2, projectedMeasure.width)}
                height={Math.max(2, projectedMeasure.height)}
                fill={projectedMeasure.isUp ? 'rgba(0, 208, 132, 0.14)' : 'rgba(240, 68, 82, 0.14)'}
                stroke={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                strokeWidth={1.2}
              />
              {/* Horizontal & vertical axis guides across center of measured box */}
              <line
                x1={projectedMeasure.x1}
                y1={(projectedMeasure.y1 + projectedMeasure.y2) / 2}
                x2={projectedMeasure.x2}
                y2={(projectedMeasure.y1 + projectedMeasure.y2) / 2}
                stroke={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                strokeWidth={1}
                strokeDasharray="3 3"
                strokeOpacity={0.75}
              />
              <line
                x1={(projectedMeasure.x1 + projectedMeasure.x2) / 2}
                y1={projectedMeasure.y1}
                x2={(projectedMeasure.x1 + projectedMeasure.x2) / 2}
                y2={projectedMeasure.y2}
                stroke={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                strokeWidth={1}
                strokeDasharray="3 3"
                strokeOpacity={0.75}
              />
              <circle
                cx={projectedMeasure.x1}
                cy={projectedMeasure.y1}
                r={3.5}
                fill="#090a0c"
                stroke={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                strokeWidth={1.8}
              />
              <circle
                cx={projectedMeasure.x2}
                cy={projectedMeasure.y2}
                r={3.5}
                fill={projectedMeasure.isUp ? '#00d084' : '#f04452'}
              />
              <g transform={`translate(${projectedMeasure.cardX}, ${projectedMeasure.cardY})`}>
                <rect
                  x={0}
                  y={0}
                  width={projectedMeasure.cardW}
                  height={projectedMeasure.cardH}
                  rx={4}
                  fill="rgba(13, 16, 21, 0.94)"
                  stroke={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                  strokeWidth={1}
                />
                <text
                  x={projectedMeasure.cardW / 2}
                  y={15}
                  textAnchor="middle"
                  fill={projectedMeasure.isUp ? '#00d084' : '#f04452'}
                  fontSize={11}
                  fontWeight={700}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {projectedMeasure.line1}
                </text>
                <text
                  x={projectedMeasure.cardW / 2}
                  y={30}
                  textAnchor="middle"
                  fill="#a6b0bf"
                  fontSize={10}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {projectedMeasure.line2}
                </text>
              </g>
            </g>
          )}

          {/* 3.8 Live OHLC Magnet Snap Target Indicator */}
          {magnetSnap && (
            <g style={{ pointerEvents: 'none' }}>
              <circle
                cx={magnetSnap.x}
                cy={magnetSnap.y}
                r={9}
                fill="rgba(56, 189, 248, 0.14)"
                stroke="#38bdf8"
                strokeWidth={1.2}
              />
              <circle
                cx={magnetSnap.x}
                cy={magnetSnap.y}
                r={3}
                fill="#38bdf8"
                stroke="#090a0c"
                strokeWidth={1.2}
              />
              <g
                transform={`translate(${Math.min(chartAreaWidth - 22, magnetSnap.x + 11)}, ${Math.max(14, magnetSnap.y - 12)})`}
              >
                <rect
                  x={0}
                  y={-9}
                  width={16}
                  height={14}
                  rx={3}
                  fill="#0e141c"
                  stroke="#38bdf8"
                  strokeWidth={0.9}
                />
                <text
                  x={8}
                  y={1.5}
                  textAnchor="middle"
                  fill="#7dd3fc"
                  fontSize={9}
                  fontWeight={700}
                  fontFamily="'JetBrains Mono', monospace"
                >
                  {magnetSnap.ohlc}
                </text>
              </g>
            </g>
          )}
          </g>
        </svg>

        {/* Inline Obsidian Review Note Editor Modal */}
        {editingNote && (
          <div
            className="note-editor-popover"
            onMouseDown={(ev) => ev.stopPropagation()}
          >
            <div className="note-editor-header">
              <span>{tr('复盘文字标注', 'Review Note')}</span>
              <div className="note-tone-swatches">
                {NOTE_TONE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`note-swatch ${editingNote.color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setEditingNote({ ...editingNote, color: c })}
                  />
                ))}
              </div>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={60}
              value={editingNote.text}
              placeholder={tr('例：假突破扫流动性 / 顺势回踩加仓', 'e.g. Liquidity sweep / Pullback entry')}
              onChange={(e) => setEditingNote({ ...editingNote, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const target = drawings.find((d) => d.id === editingNote.id);
                  if (target) {
                    onUpdateDrawing({
                      ...target,
                      label: editingNote.text.trim() || tr('复盘标注', 'Review Note'),
                      color: editingNote.color,
                    });
                  }
                  setEditingNote(null);
                } else if (e.key === 'Escape') {
                  setEditingNote(null);
                }
              }}
            />
            <div className="note-editor-actions">
              <button type="button" className="note-cancel-btn" onClick={() => setEditingNote(null)}>
                {tr('取消', 'Cancel')}
              </button>
              <button
                type="button"
                className="note-save-btn"
                onClick={() => {
                  const target = drawings.find((d) => d.id === editingNote.id);
                  if (target) {
                    onUpdateDrawing({
                      ...target,
                      label: editingNote.text.trim() || tr('复盘标注', 'Review Note'),
                      color: editingNote.color,
                    });
                  }
                  setEditingNote(null);
                }}
              >
                {tr('保存 (Enter)', 'Save')}
              </button>
            </div>
          </div>
        )}

        {/* Non-Occluding Trade Fill Hover Tooltip (replaces cluttered on-candle marker text) */}
        {hoveredTradeTooltip && (
          <div
            className="chart-trade-hover-tooltip"
            style={{
              left: `${hoveredTradeTooltip.x}px`,
              top: `${hoveredTradeTooltip.y}px`,
            }}
          >
            <div className="trade-tip-head">
              {tr(
                `本根 K 线成交 (${hoveredTradeTooltip.trades.length})`,
                `Candle Fills (${hoveredTradeTooltip.trades.length})`
              )}
            </div>
            {hoveredTradeTooltip.trades.map((t) => {
              const isBuy = t.side === 'LONG';
              const isClose =
                t.action === 'CLOSE' ||
                t.action === 'PARTIAL_CLOSE' ||
                t.action === 'TP' ||
                t.action === 'SL' ||
                t.action === 'LIQUIDATION' ||
                t.action === 'REVERSE';
              const toneClass =
                t.action === 'LIQUIDATION' ? 'is-liq' : isBuy ? 'is-buy' : 'is-sell';
              return (
                <div key={t.id} className="trade-tip-row">
                  <span className={`trade-tip-action ${toneClass}`}>
                    {tradeActionLabel(t.action, t.side, lang)}
                  </span>
                  <span className="trade-tip-price">@{fmtPrice(t.price)}</span>
                  <span className="trade-tip-size">{formatCompactSize(t.size)}</span>
                  {isClose && (
                    <span className={`trade-tip-pnl ${t.realizedPnl >= 0 ? 'up' : 'down'}`}>
                      {t.realizedPnl >= 0 ? '+' : '-'}${formatUSDT(Math.abs(t.realizedPnl))}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* TradingView-Style Slim On-Chart Pills (docked in right corridor, auto-fade if candles collide) */}
        {projectedPills.length > 0 && (
          <div className="chart-pills-overlay">
            {projectedPills.map((pill) => (
              <div
                key={pill.key}
                className={`chart-order-pill tone-${pill.tone} ${
                  pill.draggable ? 'is-draggable' : ''
                } ${pill.isDragging ? 'is-dragging' : ''} ${
                  pill.overlapsCandle ? 'is-candle-ghost' : ''
                }`}
                style={{
                  top: `${pill.displayY}px`,
                  right: `${68 + pill.laneOffsetPx}px`,
                }}
                title={
                  pill.draggable
                    ? tr(
                        `@${fmtPrice(pill.price)} · 按住上下拖动改价，点击 × 取消`,
                        `@${fmtPrice(pill.price)} · Drag vertically to modify price, click × to cancel`
                      )
                    : `@${fmtPrice(pill.price)}`
                }
                onMouseDown={(ev) => {
                  if (!pill.draggable || pill.kind === 'POS') return;
                  if (ev.button !== 0) return;
                  ev.stopPropagation();
                  ev.preventDefault();
                  setPillDrag({
                    kind: pill.kind,
                    positionSide: pill.positionSide,
                    orderId: pill.orderId,
                    origPrice: pill.price,
                    livePrice: pill.price,
                    liveY: pill.y,
                    startClientY: ev.clientY,
                    moved: false,
                  });
                }}
              >
                <span className="pill-seg-tag">{pill.tag}</span>
                <span className={`pill-seg-metric tone-${pill.metricTone}`}>
                  {pill.metricText}
                </span>
                {pill.isDragging && (
                  <span className="pill-seg-price">{fmtPrice(pill.price)}</span>
                )}
                {pill.removable && (
                  <button
                    type="button"
                    className="pill-seg-close"
                    aria-label={tr('取消或清除', 'Cancel or clear')}
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      const targetPos =
                        activePositions.find((p) => p.side === pill.positionSide) ??
                        activePositions[0];
                      if (pill.kind === 'TP' && targetPos) {
                        onUpdateTpSl?.(undefined, targetPos.stopLoss, targetPos.side);
                      } else if (pill.kind === 'SL' && targetPos) {
                        onUpdateTpSl?.(targetPos.takeProfit, undefined, targetPos.side);
                      } else if (pill.kind === 'LIMIT' && pill.orderId) {
                        onCancelOrder?.(pill.orderId);
                      }
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {activeTool !== 'CURSOR' && (
          <div className="drawing-hint-pill">
            {activeTool === 'HLINE' &&
              tr(
                '点击放置「支撑/阻力线」（画完可上下拖动调价或点 × 删除）',
                'Click to place S/R line (drag vertically to adjust or click × to delete)'
              )}
            {activeTool === 'ALERT_LINE' &&
              tr(
                '点击放置「价格预警线」（回放触及自动暂停，可拖动调整）',
                'Click to place Price Alert line (auto-pauses replay when touched)'
              )}
            {activeTool === 'TRENDLINE' &&
              (draftPoint
                ? tr(
                    '移动鼠标寻找第 2 个锚点并点击确认（按住 Shift 锁水平/45°，按住 ⌘/Ctrl 临时磁铁吸附）',
                    'Click second anchor to confirm (hold Shift for 0°/45° lock, ⌘/Ctrl for Magnet snap)'
                  )
                : tr(
                    '点击或拖拽绘制趋势线（按住 Shift 锁水平/45°，按住 ⌘/Ctrl 临时磁铁吸附）',
                    'Click or drag to draw Trendline (hold Shift for 0°/45° lock, ⌘/Ctrl for Magnet snap)'
                  ))}
            {activeTool === 'RR_LONG' &&
              tr(
                '点击图表放置「多头盈亏比」计划框（放置后可拖动 TP/入场/SL 边线或一键填单）',
                'Click chart to place Long R:R tool (drag TP/Entry/SL edges or click Fill Order)'
              )}
            {activeTool === 'RR_SHORT' &&
              tr(
                '点击图表放置「空头盈亏比」计划框（放置后可拖动 TP/入场/SL 边线或一键填单）',
                'Click chart to place Short R:R tool (drag TP/Entry/SL edges or click Fill Order)'
              )}
            {activeTool === 'RECT' &&
              (draftPoint
                ? tr(
                    '拉动确定矩形箱体 / 供需区的第 2 个角点并点击确认',
                    'Move to opposite corner of the zone box and click to confirm'
                  )
                : tr(
                    '点击或拖拽绘制「矩形供需区 / 箱体 / OB」（支持变色与角点拖拽）',
                    'Click or drag to draw a Rectangle Supply/Demand Zone (drag corners or recolor)'
                  ))}
            {activeTool === 'FIB' &&
              (draftPoint
                ? tr(
                    '拉动至波段终点并点击确认斐波那契回撤（自动标出 0.382 / 0.5 / 0.618 黄金口袋）',
                    'Move to swing end and click to anchor Fibonacci levels (0.382 / 0.5 / 0.618)'
                  )
                : tr(
                    '点击或拖拽波段起点到终点，绘制「斐波那契回撤」',
                    'Click or drag from swing start to swing end to plot Fibonacci Retracement'
                  ))}
            {activeTool === 'NOTE' &&
              tr(
                '点击 K 线任意位置添加「复盘文字标注」（支持拖动位置与双击编辑）',
                'Click anywhere on the chart to pin a Review Text Note (drag to move, double-click to edit)'
              )}
            {activeTool === 'RULER' &&
              tr(
                '点击或拖拽任意两根 K 线量取涨跌幅、点数与时长（平时按住 Shift+点击拖动也可随时测距）',
                'Click or drag between two points to measure %, price diff & duration (or hold Shift + drag anytime)'
              )}
            <button onClick={onResetTool}>{tr('取消 (Esc)', 'Cancel (Esc)')}</button>
          </div>
        )}
      </div>

      {/* Synchronized Resizable Volume Sub-Pane */}
      {showVolume && (
        <div
          className="indicator-subpane indicator-subpane-vol"
          style={{ height: `${paneHeights.vol}px` }}
        >
          <div
            className={`subpane-resizer ${resizingSubpane?.pane === 'vol' ? 'dragging' : ''}`}
            title={tr('上下拖动调节成交量高度（双击恢复默认）', 'Drag vertically to resize Volume (double-click to reset)')}
            onMouseDown={(e) => {
              e.preventDefault();
              setResizingSubpane({ pane: 'vol', startY: e.clientY, startHeight: paneHeights.vol });
            }}
            onTouchStart={(e) => {
              if (e.touches[0]) {
                setResizingSubpane({
                  pane: 'vol',
                  startY: e.touches[0].clientY,
                  startHeight: paneHeights.vol,
                });
              }
            }}
            onDoubleClick={() => setPaneHeights((prev) => ({ ...prev, vol: 78 }))}
          >
            <span className="subpane-resizer-grip" />
          </div>
          <div className="subpane-legend">
            <span className="subpane-title">VOL</span>
            <span className={displayedVolume?.isUp ? 'text-up' : 'text-down'}>
              <b>{displayedVolume ? displayedVolume.value.toFixed(1) : '--'}</b>
            </span>
            {onCloseVolume && (
              <button
                type="button"
                className="subpane-close-btn"
                onClick={onCloseVolume}
                title={tr('隐藏成交量副图', 'Hide Volume')}
              >
                ×
              </button>
            )}
          </div>
          <div ref={volContainerRef} className="subpane-chart-host" />
        </div>
      )}

      {/* Synchronized Resizable Optional MACD Sub-Pane */}
      {showMacd && (
        <div
          className="indicator-subpane indicator-subpane-macd"
          style={{ height: `${paneHeights.macd}px` }}
        >
          <div
            className={`subpane-resizer ${resizingSubpane?.pane === 'macd' ? 'dragging' : ''}`}
            title={tr('上下拖动调节 MACD 高度（双击恢复默认）', 'Drag vertically to resize MACD (double-click to reset)')}
            onMouseDown={(e) => {
              e.preventDefault();
              setResizingSubpane({
                pane: 'macd',
                startY: e.clientY,
                startHeight: paneHeights.macd,
              });
            }}
            onTouchStart={(e) => {
              if (e.touches[0]) {
                setResizingSubpane({
                  pane: 'macd',
                  startY: e.touches[0].clientY,
                  startHeight: paneHeights.macd,
                });
              }
            }}
            onDoubleClick={() => setPaneHeights((prev) => ({ ...prev, macd: 116 }))}
          >
            <span className="subpane-resizer-grip" />
          </div>
          <div className="subpane-legend">
            <span className="subpane-title">
              MACD({macdFast},{macdSlow},{macdSignal})
            </span>
            <span style={{ color: '#38bdf8' }}>
              DIF:{' '}
              <b>
                {displayedMacd?.dif !== null && displayedMacd?.dif !== undefined
                  ? displayedMacd.dif.toFixed(2)
                  : '--'}
              </b>
            </span>
            <span style={{ color: '#e5a93c' }}>
              DEA:{' '}
              <b>
                {displayedMacd?.dea !== null && displayedMacd?.dea !== undefined
                  ? displayedMacd.dea.toFixed(2)
                  : '--'}
              </b>
            </span>
            <span
              className={
                (displayedMacd?.hist ?? 0) >= 0 ? 'text-up' : 'text-down'
              }
            >
              HIST:{' '}
              <b>
                {displayedMacd?.hist !== null && displayedMacd?.hist !== undefined
                  ? displayedMacd.hist.toFixed(2)
                  : '--'}
              </b>
            </span>
            {onCloseMacd && (
              <button
                type="button"
                className="subpane-close-btn"
                onClick={onCloseMacd}
                title={tr('关闭 MACD 副图', 'Hide MACD')}
              >
                ×
              </button>
            )}
          </div>
          <div ref={macdContainerRef} className="subpane-chart-host" />
        </div>
      )}

      {/* Synchronized Resizable Optional RSI Sub-Pane */}
      {showRsi && (
        <div
          className="indicator-subpane indicator-subpane-rsi"
          style={{ height: `${paneHeights.rsi}px` }}
        >
          <div
            className={`subpane-resizer ${resizingSubpane?.pane === 'rsi' ? 'dragging' : ''}`}
            title={tr('上下拖动调节 RSI 高度（双击恢复默认）', 'Drag vertically to resize RSI (double-click to reset)')}
            onMouseDown={(e) => {
              e.preventDefault();
              setResizingSubpane({ pane: 'rsi', startY: e.clientY, startHeight: paneHeights.rsi });
            }}
            onTouchStart={(e) => {
              if (e.touches[0]) {
                setResizingSubpane({
                  pane: 'rsi',
                  startY: e.touches[0].clientY,
                  startHeight: paneHeights.rsi,
                });
              }
            }}
            onDoubleClick={() => setPaneHeights((prev) => ({ ...prev, rsi: 98 }))}
          >
            <span className="subpane-resizer-grip" />
          </div>
          <div className="subpane-legend">
            <span className="subpane-title">RSI({rsiPeriod})</span>
            <span style={{ color: '#a855f7' }}>
              <b>{displayedRsi !== null ? displayedRsi.toFixed(2) : '--'}</b>
            </span>
            <span className="subpane-ref-hint">70 / 30</span>
            {onCloseRsi && (
              <button
                type="button"
                className="subpane-close-btn"
                onClick={onCloseRsi}
                title={tr('关闭 RSI 副图', 'Hide RSI')}
              >
                ×
              </button>
            )}
          </div>
          <div ref={rsiContainerRef} className="subpane-chart-host" />
        </div>
      )}
    </div>
  );
};
