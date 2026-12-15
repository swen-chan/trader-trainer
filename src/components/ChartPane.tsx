import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  LineStyle,
  Logical,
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
  getBucketTime,
  lowerBoundTime,
} from '../engine/aggregator';
import {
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
import { formatAssetPrice, getAssetSpec, roundAssetPrice } from '../data/assets';
import { formatUSDT, tradeActionLabel } from '../utils/format';
import { useI18n } from '../i18n/I18nContext';

export type DrawingToolMode =
  | 'CURSOR'
  | 'HLINE'
  | 'ALERT_LINE'
  | 'TRENDLINE'
  | 'RR_LONG'
  | 'RR_SHORT';

export interface RRPrefillParams {
  side: OrderSide;
  entryPrice: number;
  takeProfit: number;
  stopLoss: number;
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
  openOrders: LimitOrder[];
  trades: TradeRecord[];
  drawings: DrawingItem[];
  activeTool: DrawingToolMode;
  onAddDrawing: (item: DrawingItem) => void;
  onUpdateDrawing: (item: DrawingItem) => void;
  onRemoveDrawing: (id: string) => void;
  onResetTool: () => void;
  onUpdateTpSl?: (tp?: number, sl?: number) => string | undefined;
  onModifyLimitOrder?: (orderId: string, newPrice: number) => string | undefined;
  onCancelOrder?: (orderId: string) => void;
  onPrefillOrderFromRR?: (params: RRPrefillParams) => void;
  macroEvents: MacroEvent[];
  calendarEnabled: boolean;
  focusRequest?: { time: number; seq: number } | null;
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
    };

interface OrderPillDragState {
  kind: 'TP' | 'SL' | 'LIMIT';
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
  openOrders,
  trades,
  drawings,
  activeTool,
  onAddDrawing,
  onUpdateDrawing,
  onRemoveDrawing,
  onResetTool,
  onUpdateTpSl,
  onModifyLimitOrder,
  onCancelOrder,
  onPrefillOrderFromRR,
  macroEvents,
  calendarEnabled,
  focusRequest,
}) => {
  const { lang, tr } = useI18n();
  const assetSpec = getAssetSpec(symbol);
  const fmtPrice = useCallback((v: number) => formatAssetPrice(v, symbol), [symbol]);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const maSeriesMapRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map());
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const prevTimeframeRef = useRef<Timeframe | null>(null);

  const [hoverLegend, setHoverLegend] = useState<HoverLegend | null>(null);
  const [hoverMaValues, setHoverMaValues] = useState<Record<string, number> | null>(null);

  // Trendline creation state (supports BOTH click-move-click AND press-drag-release!)
  const [draftPoint, setDraftPoint] = useState<DrawingPoint | null>(null);
  const [cursorCoord, setCursorCoord] = useState<{ x: number; y: number } | null>(null);
  const draftPressPixelRef = useRef<{ x: number; y: number } | null>(null);

  // Selection & hover & drag-editing for existing drawings & interactive order pills
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dragEdit, setDragEdit] = useState<DragEditState | null>(null);
  const [pillDrag, setPillDrag] = useState<OrderPillDragState | null>(null);
  const pillDragRef = useRef<OrderPillDragState | null>(null);
  pillDragRef.current = pillDrag;
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 500,
  });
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

  const refreshOverlay = useCallback(() => {
    setOverlayTick((v) => (v + 1) % 1000000);
  }, []);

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
    [timeframe, currentClock, symbol]
  );

  // Keyboard Delete / Backspace removes currently selected support line or trendline
  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onRemoveDrawing(selectedId);
        setSelectedId(null);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, onRemoveDrawing]);

  // Global window drag handler while dragging an existing support line or trendline endpoint/body
  useEffect(() => {
    if (!dragEdit) return;

    const onWinMove = (e: MouseEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width - 50, e.clientX - rect.left));
      const y = Math.max(4, Math.min(rect.height - 24, e.clientY - rect.top));
      const pt = pixelToChartPoint(x, y);
      if (!pt) return;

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
          price: Math.max(1, Number((dragEdit.origPoints[0].price + deltaPrice).toFixed(1))),
        };
        const p1: DrawingPoint = {
          time: dragEdit.origPoints[1].time + deltaLogical * tfSec,
          price: Math.max(1, Number((dragEdit.origPoints[1].price + deltaPrice).toFixed(1))),
        };
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [p0, p1],
        });
      } else if (dragEdit.kind === 'RR_TP' && dragEdit.drawing.points.length >= 3) {
        const isLong = dragEdit.drawing.type === 'rr_long';
        const entryP = dragEdit.drawing.points[0].price;
        const clamped = isLong
          ? Math.max(Number((entryP + 0.5).toFixed(1)), pt.price)
          : Math.min(Number(Math.max(1, entryP - 0.5).toFixed(1)), pt.price);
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
          ? Math.min(Number(Math.max(1, entryP - 0.5).toFixed(1)), pt.price)
          : Math.max(Number((entryP + 0.5).toFixed(1)), pt.price);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            dragEdit.drawing.points[0],
            dragEdit.drawing.points[1],
            { ...dragEdit.drawing.points[2], price: clamped },
          ],
        });
      } else if (dragEdit.kind === 'RR_ENTRY' && dragEdit.drawing.points.length >= 3) {
        const isLong = dragEdit.drawing.type === 'rr_long';
        const tpP = dragEdit.drawing.points[1].price;
        const slP = dragEdit.drawing.points[2].price;
        const lowBound = Math.min(tpP, slP) + 0.5;
        const highBound = Math.max(tpP, slP) - 0.5;
        const clamped =
          highBound > lowBound
            ? Math.max(lowBound, Math.min(highBound, pt.price))
            : isLong
              ? Math.max(1, pt.price)
              : Math.max(1, pt.price);
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            { ...dragEdit.drawing.points[0], price: Number(clamped.toFixed(1)) },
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
          price: Math.max(1, Number((p.price + deltaPrice).toFixed(1))),
        });
        onUpdateDrawing({
          ...dragEdit.drawing,
          points: [
            shiftPt(dragEdit.origPoints[0]),
            shiftPt(dragEdit.origPoints[1]),
            shiftPt(dragEdit.origPoints[2]),
          ],
        });
      }
    };

    const onWinUp = () => {
      setDragEdit(null);
    };

    window.addEventListener('mousemove', onWinMove);
    window.addEventListener('mouseup', onWinUp);
    return () => {
      window.removeEventListener('mousemove', onWinMove);
      window.removeEventListener('mouseup', onWinUp);
    };
  }, [dragEdit, onUpdateDrawing, pixelToChartPoint, timeframe]);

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
      const minStep = Math.pow(10, -assetSpec.priceDecimals);
      if (!current || !current.moved || Math.abs(current.livePrice - current.origPrice) < minStep) {
        return;
      }
      if (current.kind === 'TP' && position) {
        onUpdateTpSl?.(current.livePrice, position.stopLoss);
      } else if (current.kind === 'SL' && position) {
        onUpdateTpSl?.(position.takeProfit, current.livePrice);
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
  }, [pillDrag !== null, position, onUpdateTpSl, onModifyLimitOrder, symbol, assetSpec.priceDecimals]);

  // Keep candlestick price scale precision in sync with selected asset (e.g., 2 decimals for Gold)
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    const prec = getAssetSpec(symbol).priceDecimals;
    cs.applyOptions({
      priceFormat: {
        type: 'price',
        precision: prec,
        minMove: Math.pow(10, -prec),
      },
    });
  }, [symbol]);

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
        scaleMargins: { top: 0.11, bottom: 0.22 },
      },
      timeScale: {
        borderColor: '#1e2329',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 12,
        barSpacing: 8,
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#00d084',
      downColor: '#f04452',
      borderUpColor: '#00d084',
      borderDownColor: '#f04452',
      wickUpColor: '#00d084',
      wickDownColor: '#f04452',
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol_scale',
    });
    chart.priceScale('vol_scale').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    chart.subscribeClick(() => {
      setSelectedId(null);
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverLegend(null);
        setHoverMaValues(null);
        return;
      }
      const data = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      const volData = param.seriesData.get(volumeSeries) as { value: number } | undefined;
      if (data) {
        const chg = data.open > 0 ? ((data.close - data.open) / data.open) * 100 : 0;
        setHoverLegend({
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
          volume: volData?.value ?? 0,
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

    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      refreshOverlay();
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
      volumeSeriesRef.current = null;
    };
  }, [refreshOverlay]);

  // Update Candlestick, Volume, and MA/EMA data
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const chartCandles = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    candleSeries.setData(chartCandles);

    if (indicators.showVolume) {
      volumeSeries.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(14, 203, 129, 0.35)' : 'rgba(246, 70, 93, 0.35)',
        }))
      );
    } else {
      volumeSeries.setData([]);
    }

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
          priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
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
        to: total + 12,
      });
    }

    refreshOverlay();
  }, [candles, indicators, computedMaMap, timeframe, refreshOverlay]);

  // Render B/S Trade Markers & Macro Event Markers
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    const markers: SeriesMarker<Time>[] = [];
    const minCandleTime = candles[0]?.time ?? 0;

    for (const trade of trades) {
      if (trade.time > currentClock) continue;
      const bucket = getBucketTime(Math.max(minCandleTime, trade.time - 1), timeframe);
      const isBuy = trade.side === 'LONG';
      const label = tradeActionLabel(trade.action, trade.side, lang);
      markers.push({
        time: bucket as UTCTimestamp,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: trade.action === 'LIQUIDATION' ? '#f97316' : isBuy ? '#00d084' : '#f04452',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        text: `${label} @${fmtPrice(trade.price)}`,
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
  }, [trades, macroEvents, calendarEnabled, currentClock, timeframe, candles, lang]);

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

    if (position) {
      const isLong = position.side === 'LONG';
      addLine({
        price: position.entryPrice,
        color: isLong ? '#00d084' : '#f04452',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: '',
      });

      if (position.takeProfit && position.takeProfit > 0) {
        addLine({
          price: position.takeProfit,
          color: '#00d084',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        });
      }

      if (position.stopLoss && position.stopLoss > 0) {
        addLine({
          price: position.stopLoss,
          color: '#f04452',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '',
        });
      }

      if (position.liquidationPrice > 0) {
        addLine({
          price: position.liquidationPrice,
          color: '#f97316',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title:
            lang === 'en'
              ? `LIQ (${position.marginMode === 'CROSS' ? 'Cross' : 'Iso'})`
              : `强平(${position.marginMode === 'CROSS' ? '全仓' : '逐仓'})`,
        });
      }
    }

    for (const ord of openOrders) {
      addLine({
        price: ord.price,
        color: ord.reduceOnly ? '#e2e8f0' : ord.side === 'LONG' ? '#00d084' : '#f04452',
        lineWidth: 1,
        lineStyle: LineStyle.LargeDashed,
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
  }, [position, openOrders, drawings, selectedId, hoveredId, lang, tr]);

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

  // Clear draft trendline point if user switches back to CURSOR
  useEffect(() => {
    if (activeTool !== 'TRENDLINE') {
      setDraftPoint(null);
      draftPressPixelRef.current = null;
    }
  }, [activeTool]);

  // Creation handlers: supports BOTH click-move-click AND press-drag-release!
  const handleStageMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === 'CURSOR') return;
    const el = containerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pt = pixelToChartPoint(x, y);
    if (!pt) return;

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
      onResetTool();
      return;
    }

    if (activeTool === 'RR_LONG' || activeTool === 'RR_SHORT') {
      const candleSeries = candleSeriesRef.current;
      const topP = candleSeries?.coordinateToPrice(stageSize.height * 0.2) ?? null;
      const botP = candleSeries?.coordinateToPrice(stageSize.height * 0.8) ?? null;
      const visibleSpan =
        topP && botP && topP > botP ? topP - botP : pt.price * 0.04;
      const riskDist = Number(Math.max(pt.price * 0.002, visibleSpan * 0.14).toFixed(1));
      const rewardDist = Number((riskDist * 2).toFixed(1));
      const endTime = pt.time + 18 * TIMEFRAME_SECONDS[timeframe];
      const isLong = activeTool === 'RR_LONG';
      const tpPrice = isLong
        ? Number((pt.price + rewardDist).toFixed(1))
        : Number(Math.max(1, pt.price - rewardDist).toFixed(1));
      const slPrice = isLong
        ? Number(Math.max(1, pt.price - riskDist).toFixed(1))
        : Number((pt.price + riskDist).toFixed(1));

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
      onResetTool();
      return;
    }

    if (activeTool === 'TRENDLINE') {
      if (!draftPoint) {
        // Anchor Point 1 immediately; user can either hold & drag to Point 2 OR release & move freely to click Point 2!
        setDraftPoint({ time: pt.time, price: pt.price });
        setCursorCoord({ x, y });
        draftPressPixelRef.current = { x, y };
      } else {
        // Second click completes Point 2!
        const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        onAddDrawing({
          id,
          type: 'trendline',
          points: [draftPoint, { time: pt.time, price: pt.price }],
          color: '#38bdf8',
          extendRight: false,
        });
        setDraftPoint(null);
        draftPressPixelRef.current = null;
        setSelectedId(id);
        onResetTool();
      }
    }
  };

  const handleStageMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (activeTool === 'TRENDLINE' && draftPoint && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      setCursorCoord({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
  };

  const handleStageMouseUp = (e: React.MouseEvent<SVGSVGElement>) => {
    if (
      activeTool === 'TRENDLINE' &&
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
      // If user held & dragged >= 10px, finish Point 2 right on mouse release!
      if (dist >= 10) {
        const pt = pixelToChartPoint(x, y);
        if (pt) {
          const id = `drw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          onAddDrawing({
            id,
            type: 'trendline',
            points: [draftPoint, { time: pt.time, price: pt.price }],
            color: '#38bdf8',
            extendRight: false,
          });
          setDraftPoint(null);
          draftPressPixelRef.current = null;
          setSelectedId(id);
          onResetTool();
          return;
        }
      }
      // Otherwise it was a single click at Point 1 -> keep draftPoint open so user can move freely to click Point 2
      draftPressPixelRef.current = null;
    }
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

  // Project TradingView-style On-Chart Interactive Pills (Position, TP, SL, Open Limit Orders)
  interface ProjectedPill {
    key: string;
    kind: 'POS' | 'TP' | 'SL' | 'LIMIT';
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
  }

  const projectedPills = useMemo<ProjectedPill[]>(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries || candles.length === 0) return [];

    const raw: Omit<ProjectedPill, 'displayY' | 'laneOffsetPx'>[] = [];
    const maxY = stageSize.height - 28;

    const pushIfVisible = (item: Omit<ProjectedPill, 'displayY' | 'laneOffsetPx'>) => {
      if (item.y >= 10 && item.y <= maxY) {
        raw.push(item);
      }
    };

    if (position) {
      const isLong = position.side === 'LONG';
      const posY = candleSeries.priceToCoordinate(position.entryPrice);
      if (posY !== null) {
        const livePnl =
          (isLong ? markPrice - position.entryPrice : position.entryPrice - markPrice) *
          position.size;
        pushIfVisible({
          key: 'pill-pos',
          kind: 'POS',
          y: Number(posY),
          price: position.entryPrice,
          tag: `${isLong ? tr('多仓', 'LONG') : tr('空仓', 'SHORT')} ${position.leverage}x`,
          metricText: `${position.size} · ${livePnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(livePnl))}`,
          metricTone: livePnl >= 0 ? 'up' : 'down',
          tone: isLong ? 'long' : 'short',
          draggable: false,
          removable: false,
          isDragging: false,
        });
      }

      if (position.takeProfit && position.takeProfit > 0) {
        const isDraggingThis = pillDrag?.kind === 'TP';
        const effPrice = isDraggingThis ? pillDrag.livePrice : position.takeProfit;
        const tpY = isDraggingThis
          ? pillDrag.liveY
          : candleSeries.priceToCoordinate(position.takeProfit);
        if (tpY !== null) {
          const estPnl =
            (isLong ? effPrice - position.entryPrice : position.entryPrice - effPrice) *
            position.size;
          pushIfVisible({
            key: 'pill-tp',
            kind: 'TP',
            y: Number(tpY),
            price: effPrice,
            tag: 'TP',
            metricText: `${position.size} · ${estPnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estPnl))}`,
            metricTone: estPnl >= 0 ? 'up' : 'down',
            tone: 'tp',
            draggable: Boolean(onUpdateTpSl),
            removable: Boolean(onUpdateTpSl),
            isDragging: isDraggingThis,
          });
        }
      }

      if (position.stopLoss && position.stopLoss > 0) {
        const isDraggingThis = pillDrag?.kind === 'SL';
        const effPrice = isDraggingThis ? pillDrag.livePrice : position.stopLoss;
        const slY = isDraggingThis
          ? pillDrag.liveY
          : candleSeries.priceToCoordinate(position.stopLoss);
        if (slY !== null) {
          const estPnl =
            (isLong ? effPrice - position.entryPrice : position.entryPrice - effPrice) *
            position.size;
          pushIfVisible({
            key: 'pill-sl',
            kind: 'SL',
            y: Number(slY),
            price: effPrice,
            tag: 'SL',
            metricText: `${position.size} · ${estPnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estPnl))}`,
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
      const isDraggingThis = pillDrag?.kind === 'LIMIT' && pillDrag.orderId === ord.id;
      const effPrice = isDraggingThis ? pillDrag.livePrice : ord.price;
      const ordY = isDraggingThis
        ? pillDrag.liveY
        : candleSeries.priceToCoordinate(ord.price);
      if (ordY === null) continue;

      const tag = ord.reduceOnly
        ? ord.side === 'SHORT'
          ? tr('限价平多', 'Limit Close L')
          : tr('限价平空', 'Limit Close S')
        : ord.side === 'LONG'
          ? tr('限价买多', 'Limit Long')
          : tr('限价卖空', 'Limit Short');

      let metricText = `${ord.size} ${assetSpec.baseUnit}`;
      let metricTone: 'up' | 'down' | 'neutral' = 'neutral';
      if (ord.reduceOnly && position) {
        const estClosePnl =
          (position.side === 'LONG'
            ? effPrice - position.entryPrice
            : position.entryPrice - effPrice) * ord.size;
        metricText = `${ord.size} · ${estClosePnl >= 0 ? '+' : '-'}$${formatUSDT(Math.abs(estClosePnl))}`;
        metricTone = estClosePnl >= 0 ? 'up' : 'down';
      }

      pushIfVisible({
        key: `pill-ord-${ord.id}`,
        kind: 'LIMIT',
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

    // Smart collision avoidance so close pills remain individually clickable & readable
    raw.sort((a, b) => a.y - b.y);
    const canStaggerHoriz = stageSize.width >= 600;
    const laneLastY: number[] = [-999, -999];
    const resolved: ProjectedPill[] = [];

    for (const item of raw) {
      if (item.isDragging) {
        resolved.push({ ...item, displayY: item.y, laneOffsetPx: 0 });
        continue;
      }
      if (Math.abs(item.y - laneLastY[0]) >= 25) {
        laneLastY[0] = item.y;
        resolved.push({ ...item, displayY: item.y, laneOffsetPx: 0 });
      } else if (canStaggerHoriz && Math.abs(item.y - laneLastY[1]) >= 25) {
        laneLastY[1] = item.y;
        resolved.push({ ...item, displayY: item.y, laneOffsetPx: 235 });
      } else {
        const nudgedY = Math.min(maxY, laneLastY[0] + 25);
        laneLastY[0] = nudgedY;
        resolved.push({ ...item, displayY: nudgedY, laneOffsetPx: 0 });
      }
    }

    return resolved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    position,
    openOrders,
    markPrice,
    pillDrag,
    candles,
    stageSize,
    overlayTick,
    tr,
    onUpdateTpSl,
    onModifyLimitOrder,
    onCancelOrder,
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

  const visibleTabs = useMemo(() => {
    const set = new Set<Timeframe>(pinnedTimeframes);
    set.add(timeframe);
    return (['5m', '15m', '1h', '4h', '1d', '1w'] as Timeframe[]).filter((t) => set.has(t));
  }, [pinnedTimeframes, timeframe]);

  const chartAreaWidth = Math.max(120, stageSize.width - 70);

  return (
    <div
      className="chart-pane-wrapper"
      onWheel={refreshOverlay}
      onMouseMove={refreshOverlay}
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
      <div className="chart-canvas-stage">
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

        <svg
          className={`drawing-svg-overlay ${activeTool !== 'CURSOR' ? 'drawing-active' : ''}`}
          onMouseDown={handleStageMouseDown}
          onMouseMove={handleStageMouseMove}
          onMouseUp={handleStageMouseUp}
        >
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
                                    ? Number((entryPrice + rew).toFixed(1))
                                    : Number(Math.max(1, entryPrice - rew).toFixed(1)),
                                },
                                {
                                  ...d.points[2],
                                  price: nextIsLong
                                    ? Number(Math.max(1, entryPrice - rsk).toFixed(1))
                                    : Number((entryPrice + rsk).toFixed(1)),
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

          {/* 3. Live Rubber-band Preview while drawing a new Trendline */}
          {draftStartCoord && cursorCoord && (
            <g>
              <line
                x1={draftStartCoord.x}
                y1={draftStartCoord.y}
                x2={cursorCoord.x}
                y2={cursorCoord.y}
                stroke="#38bdf8"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
              <circle
                cx={draftStartCoord.x}
                cy={draftStartCoord.y}
                r={5.5}
                fill="#0b0e11"
                stroke="#38bdf8"
                strokeWidth={2}
              />
              <circle cx={cursorCoord.x} cy={cursorCoord.y} r={4.5} fill="#38bdf8" />
              {draftCursorPrice !== null && draftCursorPrice > 0 && (
                <g transform={`translate(${Math.min(chartAreaWidth - 78, cursorCoord.x + 10)}, ${Math.max(18, cursorCoord.y - 10)})`}>
                  <rect x={0} y={-12} width={72} height={18} rx={4} fill="#1e2329" stroke="#38bdf8" />
                  <text x={36} y={1} textAnchor="middle" fill="#eaecef" fontSize={10.5}>
                    {fmtPrice(draftCursorPrice)}
                  </text>
                </g>
              )}
            </g>
          )}
        </svg>

        {/* TradingView-Style Interactive On-Chart Pills (Position, TP, SL, Open Limit Orders) */}
        {projectedPills.length > 0 && (
          <div className="chart-pills-overlay">
            {projectedPills.map((pill) => (
              <div
                key={pill.key}
                className={`chart-order-pill tone-${pill.tone} ${
                  pill.draggable ? 'is-draggable' : ''
                } ${pill.isDragging ? 'is-dragging' : ''}`}
                style={{
                  top: `${pill.displayY}px`,
                  right: `${76 + pill.laneOffsetPx}px`,
                }}
                title={
                  pill.draggable
                    ? tr(
                        '按住上下拖动可直接改价，点击 × 取消',
                        'Drag vertically to modify price, click × to cancel'
                      )
                    : undefined
                }
                onMouseDown={(ev) => {
                  if (!pill.draggable || pill.kind === 'POS') return;
                  if (ev.button !== 0) return;
                  ev.stopPropagation();
                  ev.preventDefault();
                  setPillDrag({
                    kind: pill.kind,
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
                <span className="pill-seg-price">{fmtPrice(pill.price)}</span>
                {pill.removable && (
                  <button
                    type="button"
                    className="pill-seg-close"
                    aria-label={tr('取消或清除', 'Cancel or clear')}
                    onMouseDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      if (pill.kind === 'TP' && position) {
                        onUpdateTpSl?.(undefined, position.stopLoss);
                      } else if (pill.kind === 'SL' && position) {
                        onUpdateTpSl?.(position.takeProfit, undefined);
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
                    '移动鼠标寻找第 2 个锚点并点击确认（画完后可随时拖动任意端点）',
                    'Move to second anchor point and click to confirm (drag endpoints anytime)'
                  )
                : tr(
                    '点第 1 个点后拉动找第 2 个点（支持「点一下→拉动→再点」或「按住直接拖拽」）',
                    'Click first point and move to second point (click-move-click or press-drag)'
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
            <button onClick={onResetTool}>{tr('取消 (Esc)', 'Cancel (Esc)')}</button>
          </div>
        )}
      </div>
    </div>
  );
};
