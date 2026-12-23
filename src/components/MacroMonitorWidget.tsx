import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Globe } from 'lucide-react';
import { MarketSymbol } from '../types/trading';
import { MacroAssetId, MacroSnapshot, getAllMacroSnapshots } from '../data/macroMarkets';
import { useI18n } from '../i18n/I18nContext';

export type MacroModalViewId = MacroAssetId | 'NEWS';

interface MacroMonitorWidgetProps {
  currentClock: number;
  symbol?: MarketSymbol;
  onInspectView: (viewId: MacroModalViewId) => void;
}

interface PulseRecord {
  seq: number;
  dir: 'up' | 'down' | 'rate';
}

function buildSparklinePath(values: number[], width = 50, height = 17): { path: string; up: boolean } {
  if (values.length < 2) return { path: '', up: true };
  let min = values[0];
  let max = values[0];
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const pts = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = height - 2 - ((v - min) / span) * (height - 4);
    return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return {
    path: pts.join(' '),
    up: values[values.length - 1] >= values[0],
  };
}

function parseNumeric(text: string): number {
  const n = parseFloat(text.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export const MacroMonitorWidget: React.FC<MacroMonitorWidgetProps> = ({
  currentClock,
  onInspectView,
}) => {
  const { lang, tr } = useI18n();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem('trader_trainer_macro_top_collapsed_v1');
      if (stored === '0') return false;
      return true; // Default compact collapsed bar at top-right so order controls stay prime
    } catch {
      return true;
    }
  });
  const [listMaxHeight, setListMaxHeight] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem('trader_trainer_macro_height_v1'));
      if (Number.isFinite(saved) && saved >= 72 && saved <= 360) return saved;
    } catch {
      // ignore
    }
    return null;
  });
  const [isDraggingHeight, setIsDraggingHeight] = useState<boolean>(false);
  const dragStartRef = useRef<{ startY: number; startH: number }>({ startY: 0, startH: 180 });
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('trader_trainer_macro_top_collapsed_v1', collapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [collapsed]);

  useEffect(() => {
    if (!isDraggingHeight) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (e: MouseEvent) => {
      // Located at top of sidebar: dragging downward increases height
      const delta = e.clientY - dragStartRef.current.startY;
      const next = Math.max(72, Math.min(360, Math.round(dragStartRef.current.startH + delta)));
      setListMaxHeight(next);
    };
    const onUp = () => {
      setIsDraggingHeight(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingHeight]);

  useEffect(() => {
    if (listMaxHeight === null) return;
    try {
      localStorage.setItem('trader_trainer_macro_height_v1', String(listMaxHeight));
    } catch {
      // ignore
    }
  }, [listMaxHeight]);

  // Calm 30-minute cadence so NASDAQ / S&P 500 stay visually steady
  const clockBucket = Math.floor(currentClock / 1800) * 1800 || currentClock;

  const snapshots: MacroSnapshot[] = useMemo(
    () => getAllMacroSnapshots(clockBucket, lang),
    [clockBucket, lang]
  );

  // Only pulse FED Rate on actual rate decisions, and DXY on significant moves (>= 0.35% since last anchor).
  // NASDAQ and S&P 500 remain completely static (no pulse animations).
  const prevFedTextRef = useRef<string | null>(null);
  const lastDxyAnchorRef = useRef<number | null>(null);
  const [pulseMap, setPulseMap] = useState<Partial<Record<MacroAssetId, PulseRecord>>>({});

  useEffect(() => {
    const fedSnap = snapshots.find((s) => s.id === 'FED');
    const dxySnap = snapshots.find((s) => s.id === 'DXY');
    const nextUpdates: Partial<Record<MacroAssetId, PulseRecord['dir']>> = {};

    if (fedSnap) {
      if (prevFedTextRef.current !== null && prevFedTextRef.current !== fedSnap.valueText) {
        nextUpdates.FED = 'rate';
      }
      prevFedTextRef.current = fedSnap.valueText;
    }

    if (dxySnap) {
      const curDxy = parseNumeric(dxySnap.valueText);
      if (lastDxyAnchorRef.current === null) {
        lastDxyAnchorRef.current = curDxy;
      } else if (lastDxyAnchorRef.current > 0) {
        const movePct = Math.abs((curDxy - lastDxyAnchorRef.current) / lastDxyAnchorRef.current) * 100;
        if (movePct >= 0.35) {
          nextUpdates.DXY = curDxy >= lastDxyAnchorRef.current ? 'up' : 'down';
          lastDxyAnchorRef.current = curDxy;
        }
      }
    }

    if (Object.keys(nextUpdates).length > 0) {
      setPulseMap((prev) => {
        const merged = { ...prev };
        for (const [k, dir] of Object.entries(nextUpdates)) {
          const id = k as MacroAssetId;
          merged[id] = {
            seq: (prev[id]?.seq ?? 0) + 1,
            dir: dir!,
          };
        }
        return merged;
      });
    }
  }, [snapshots]);

  return (
    <div className={`macro-widget-box macro-top-dock ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="macro-widget-header">
        <button
          type="button"
          className="macro-widget-title-btn"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? tr('展开宏观与美股完整列表', 'Expand full macro monitor') : tr('收起宏观与美股环境', 'Collapse macro monitor')}
        >
          <Globe size={13} />
          <span>{tr('宏观与美股环境', 'Macro & US Equities')}</span>
          {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
        <button
          type="button"
          className="macro-expand-btn"
          onClick={() => onInspectView('NASDAQ')}
          title={tr('打开宏观与美股图表', 'Open macro charts')}
        >
          <span>{tr('看图表', 'Charts')}</span>
          <ExternalLink size={11} />
        </button>
      </div>

      {collapsed ? (
        <button
          type="button"
          className="macro-collapsed-summary"
          onClick={() => setCollapsed(false)}
          title={tr('点击展开完整 4 项宏观行情与迷你走势', 'Click to expand all 4 macro indicators')}
        >
          {snapshots.map((item) => (
            <span key={item.id} className="macro-mini-chip">
              <b>{item.code}</b>
              <span
                className={
                  item.isRate
                    ? 'text-muted'
                    : item.changePct >= 0
                      ? 'text-up'
                      : 'text-down'
                }
              >
                {item.isRate ? item.valueText : item.subText}
              </span>
            </span>
          ))}
        </button>
      ) : (
        <>
          <div
            ref={listRef}
            className="macro-rows-list"
            style={listMaxHeight !== null ? { maxHeight: `${listMaxHeight}px`, overflowY: 'auto' } : undefined}
          >
        {snapshots.map((item) => {
          const spark = buildSparklinePath(item.sparkline);
          const strokeColor = item.isRate
            ? '#cbd5e1'
            : item.changePct >= 0
              ? '#00d084'
              : '#f04452';
          const pulse = pulseMap[item.id];

          return (
            <button
              key={item.id}
              type="button"
              className={`macro-row-btn ${
                pulse && pulse.seq > 0 ? `row-pulse-${pulse.dir}` : ''
              }`}
              onClick={() => onInspectView(item.id)}
              title={tr(`点击打开 ${item.name} 走势图`, `Open ${item.name} chart`)}
            >
              <div className="macro-row-left">
                <strong>{item.code}</strong>
                <small>{item.name}</small>
              </div>

              <svg width={50} height={17} className="macro-spark-svg">
                {spark.path && (
                  <path
                    d={spark.path}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={1.5}
                  />
                )}
              </svg>

              <div className="macro-row-right">
                <strong
                  key={pulse ? `${item.id}_p_${pulse.seq}` : item.id}
                  className={
                    pulse && pulse.seq > 0
                      ? `macro-val-pop pulse-dir-${pulse.dir}`
                      : ''
                  }
                >
                  {item.valueText}
                </strong>
                <small
                  className={
                    item.isRate
                      ? 'text-muted'
                      : item.changePct >= 0
                        ? 'text-up'
                        : 'text-down'
                  }
                >
                  {item.subText}
                </small>
              </div>
            </button>
          );
        })}
          </div>
          <div
            className={`macro-resizer-bar macro-resizer-bottom ${isDraggingHeight ? 'dragging' : ''}`}
            title={tr('上下拖动调节宏观面板高度（双击恢复默认）', 'Drag to resize macro panel (double-click to reset)')}
            onMouseDown={(e) => {
              e.preventDefault();
              dragStartRef.current = {
                startY: e.clientY,
                startH: listRef.current?.clientHeight ?? listMaxHeight ?? 180,
              };
              setIsDraggingHeight(true);
            }}
            onDoubleClick={() => {
              setListMaxHeight(null);
              try {
                localStorage.removeItem('trader_trainer_macro_height_v1');
              } catch {
                // ignore
              }
            }}
          >
            <span className="h-resizer-grip" />
          </div>
        </>
      )}
    </div>
  );
};
