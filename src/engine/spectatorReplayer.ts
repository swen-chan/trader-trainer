import {
  Candle,
  DrawingItem,
  Position,
  PositionSlots,
  ReplaySession,
  Timeframe,
  TradeRecord,
} from '../types/trading';
import { LeaderboardEntry } from '../data/leaderboardService';
import { ReplayTape, expandReplayTapeTrades } from '../utils/replayTape';
import { loadIndicatorPrefs } from '../data/indicatorPrefs';

export interface SpectatorCue {
  kind: 'INCOMING' | 'FILLED_OPEN' | 'FILLED_PROFIT' | 'FILLED_LOSS';
  trade: TradeRecord;
  secondsDelta: number; // >0 means upcoming in N seconds; <=0 means happened |N| seconds ago
}

export interface SpectatorSnapshot {
  clock: number;
  visibleTrades: TradeRecord[];
  positions: PositionSlots;
  walletBalance: number;
  unrealizedPnl: number;
  equity: number;
  returnPct: number;
  realizedPnlTotal: number;
  equitySeries: { time: number; equity: number; balance: number; drawdownPct: number }[];
  cue: SpectatorCue | null;
  smartSpeedMps: number; // recommended playback minutes per real second
}

/**
 * Deterministically reconstructs live open position slots, wallet balance, equity,
 * and active cinematic cues at any playback timestamp `clock` along a ReplayTape.
 * Supports instantaneous scrubbing both forwards and backwards.
 */
export function computeSpectatorSnapshot(
  tape: ReplayTape,
  allTrades: TradeRecord[],
  clock: number,
  markPrice: number
): SpectatorSnapshot {
  const visibleTrades: TradeRecord[] = [];
  const slots: PositionSlots = { LONG: null, SHORT: null };
  let walletBalance = tape.initialCapital;
  let realizedPnlTotal = 0;

  for (const tr of allTrades) {
    if (tr.time > clock) break;
    visibleTrades.push(tr);
    walletBalance = tr.balanceAfter;
    realizedPnlTotal += tr.realizedPnl;

    const slotSide =
      tr.positionSide ??
      (tr.action === 'OPEN' || tr.action === 'ADD'
        ? tr.side
        : tr.side === 'LONG'
          ? 'SHORT'
          : 'LONG');

    if (tr.action === 'OPEN') {
      slots[slotSide] = {
        side: slotSide,
        size: tr.size,
        entryPrice: tr.price,
        leverage: 10,
        marginMode: tape.marginMode,
        margin: (tr.price * tr.size) / 10,
        liquidationPrice: 0,
        openedAt: tr.time,
      };
    } else if (tr.action === 'ADD') {
      const cur = slots[slotSide];
      if (!cur) {
        slots[slotSide] = {
          side: slotSide,
          size: tr.size,
          entryPrice: tr.price,
          leverage: 10,
          marginMode: tape.marginMode,
          margin: (tr.price * tr.size) / 10,
          liquidationPrice: 0,
          openedAt: tr.time,
        };
      } else {
        const nextSize = cur.size + tr.size;
        const avgEntry =
          nextSize > 0 ? (cur.entryPrice * cur.size + tr.price * tr.size) / nextSize : tr.price;
        slots[slotSide] = {
          ...cur,
          size: Number(nextSize.toFixed(6)),
          entryPrice: avgEntry,
          margin: (avgEntry * nextSize) / cur.leverage,
        };
      }
    } else if (tr.action === 'PARTIAL_CLOSE') {
      const cur = slots[slotSide];
      if (cur) {
        const rem = Number((cur.size - tr.size).toFixed(6));
        if (rem <= 1e-6) {
          slots[slotSide] = null;
        } else {
          slots[slotSide] = {
            ...cur,
            size: rem,
            margin: (cur.entryPrice * rem) / cur.leverage,
          };
        }
      }
    } else if (
      tr.action === 'CLOSE' ||
      tr.action === 'TP' ||
      tr.action === 'SL' ||
      tr.action === 'LIQUIDATION'
    ) {
      slots[slotSide] = null;
    } else if (tr.action === 'REVERSE') {
      const opp = slotSide === 'LONG' ? 'SHORT' : 'LONG';
      slots[opp] = null;
      slots[slotSide] = {
        side: slotSide,
        size: tr.size,
        entryPrice: tr.price,
        leverage: 10,
        marginMode: tape.marginMode,
        margin: (tr.price * tr.size) / 10,
        liquidationPrice: 0,
        openedAt: tr.time,
      };
    }
  }

  let unrealizedPnl = 0;
  for (const pos of [slots.LONG, slots.SHORT]) {
    if (!pos || !(markPrice > 0)) continue;
    const dir = pos.side === 'LONG' ? 1 : -1;
    unrealizedPnl += (markPrice - pos.entryPrice) * pos.size * dir;
  }

  // Build progressive equity curve from stored tape points up to `clock`
  const equitySeries: { time: number; equity: number; balance: number; drawdownPct: number }[] = [];
  let peak = tape.initialCapital;
  for (const pt of tape.equity) {
    if (pt.t > clock) break;
    if (pt.e > peak) peak = pt.e;
    const dd = peak > 0 ? Math.max(0, ((peak - pt.e) / peak) * 100) : 0;
    equitySeries.push({ time: pt.t, equity: pt.e, balance: pt.e, drawdownPct: dd });
  }

  const liveEquity =
    clock >= tape.settledAt && tape.equity.length > 0
      ? tape.equity[tape.equity.length - 1].e
      : Math.max(0, walletBalance + unrealizedPnl);

  if (equitySeries.length === 0 || equitySeries[equitySeries.length - 1].time < clock) {
    if (liveEquity > peak) peak = liveEquity;
    const dd = peak > 0 ? Math.max(0, ((peak - liveEquity) / peak) * 100) : 0;
    equitySeries.push({
      time: clock,
      equity: liveEquity,
      balance: walletBalance,
      drawdownPct: dd,
    });
  }

  const returnPct =
    tape.initialCapital > 0 ? ((liveEquity - tape.initialCapital) / tape.initialCapital) * 100 : 0;

  // Determine live cinematic cue & smart highlight speed
  let cue: SpectatorCue | null = null;
  let lastTrade: TradeRecord | null = null;
  let nextTrade: TradeRecord | null = null;

  for (const tr of allTrades) {
    if (tr.time <= clock) {
      lastTrade = tr;
    } else {
      nextTrade = tr;
      break;
    }
  }

  const secsSinceLast = lastTrade ? clock - lastTrade.time : Infinity;
  const secsUntilNext = nextTrade ? nextTrade.time - clock : Infinity;

  if (lastTrade && secsSinceLast <= 180) {
    const isClose =
      lastTrade.action === 'CLOSE' ||
      lastTrade.action === 'PARTIAL_CLOSE' ||
      lastTrade.action === 'TP' ||
      lastTrade.action === 'SL' ||
      lastTrade.action === 'LIQUIDATION';
    cue = {
      kind: !isClose
        ? 'FILLED_OPEN'
        : lastTrade.realizedPnl >= 0
          ? 'FILLED_PROFIT'
          : 'FILLED_LOSS',
      trade: lastTrade,
      secondsDelta: -secsSinceLast,
    };
  } else if (nextTrade && secsUntilNext <= 900) {
    cue = {
      kind: 'INCOMING',
      trade: nextTrade,
      secondsDelta: secsUntilNext,
    };
  }

  const hasOpenPos = Boolean(slots.LONG || slots.SHORT);
  // Strictly 3 transparent pacing tiers matching the UI tooltip:
  // 2m/s around executions, 12m/s while holding an open position, 60m/s (1h/s) when flat.
  let smartSpeedMps = 60;
  if (secsUntilNext <= 600 || secsSinceLast <= 180) {
    smartSpeedMps = 2; // Dramatic slow-motion around entry/exit execution
  } else if (hasOpenPos) {
    smartSpeedMps = 12; // Steady watch while position is live
  } else {
    smartSpeedMps = 60; // Fast-forward flat waiting periods (1h/s)
  }

  return {
    clock,
    visibleTrades,
    positions: slots,
    walletBalance,
    unrealizedPnl,
    equity: liveEquity,
    returnPct,
    realizedPnlTotal,
    equitySeries,
    cue,
    smartSpeedMps,
  };
}

export function expandReplayTapeDrawings(tape: ReplayTape): DrawingItem[] {
  return tape.drawings.map((d, idx) => ({
    id: `tape_draw_${idx}`,
    type: d.ty,
    points: d.pts.map((pt) => ({ time: pt.t, price: pt.p })),
    color: d.c,
    extendRight: d.er,
    label: d.lb,
  }));
}

/**
 * Builds a read-only ReplaySession facade from a LeaderboardEntry + ReplayTape
 * at any spectator playback clock so ChartPane renders it natively.
 */
export function buildSpectatorSession(params: {
  entry: LeaderboardEntry;
  tape: ReplayTape;
  snapshot: SpectatorSnapshot;
  timeframe: Timeframe;
  showDrawings: boolean;
}): ReplaySession {
  const { entry, tape, snapshot, timeframe, showDrawings } = params;
  const primaryPos: Position | null = snapshot.positions.LONG ?? snapshot.positions.SHORT ?? null;
  const allDrawings = showDrawings ? expandReplayTapeDrawings(tape) : [];

  return {
    id: `spectate_${entry.id}`,
    name: entry.sessionLabel,
    scenarioId: entry.scenarioId,
    symbol: entry.symbol ?? 'BTCUSDT',
    dataSource: tape.dataSource,
    startTime: tape.startTime,
    endTime: tape.endTime,
    currentClock: snapshot.clock,
    status: 'COMPLETED',
    initialCapital: tape.initialCapital,
    walletBalance: snapshot.walletBalance,
    marginMode: tape.marginMode,
    positionMode: tape.positionMode,
    position: primaryPos,
    positions: snapshot.positions,
    openOrders: [],
    trades: snapshot.visibleTrades,
    equityHistory: snapshot.equitySeries,
    peakEquity: Math.max(tape.initialCapital, snapshot.equity),
    maxDrawdownPct: entry.maxDrawdownPct,
    drawings: allDrawings,
    pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    layoutMode: 'SINGLE',
    leftTimeframe: timeframe,
    rightTimeframe: '4h',
    indicators: loadIndicatorPrefs(),
    autoPause: {
      onOrderFill: false,
      onTpSl: false,
      onPriceAlert: false,
      onMacroEvent: false,
    },
    calendarEnabled: false,
    notifiedMacroIds: [],
    createdAt: entry.submittedAt,
    updatedAt: entry.submittedAt,
  };
}

/** Helper to find a good lead-in starting clock right before the first trade (max 2h prior) */
export function computeSpectatorLeadInClock(tape: ReplayTape, allTrades: TradeRecord[]): number {
  if (allTrades.length === 0) return tape.startTime;
  const firstTime = allTrades[0].time;
  return Math.max(tape.startTime, firstTime - 2400); // Start ~40 minutes before first action
}

export function getSpectatorMarkPrice(minuteBars: Candle[], clock: number): number {
  if (minuteBars.length === 0) return 0;
  let lo = 0;
  let hi = minuteBars.length - 1;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (minuteBars[mid].time <= clock) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return minuteBars[idx]?.close ?? minuteBars[0].close;
}

export function getAllTapeTrades(tape: ReplayTape): TradeRecord[] {
  return expandReplayTapeTrades(tape).sort((a, b) => a.time - b.time);
}
