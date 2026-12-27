import {
  Candle,
  DatasetSource,
  DrawingItem,
  MarginMode,
  OrderSide,
  PositionMode,
  ReplaySession,
  Timeframe,
  TradeAction,
  TradeRecord,
} from '../types/trading';

export interface ReplayTapeTrade {
  t: number;
  a: TradeAction;
  s: OrderSide;
  ps?: OrderSide;
  p: number;
  q: number;
  f: number;
  rp: number;
  gp: number;
  ba: number;
}

export interface ReplayTapeDrawing {
  ty: DrawingItem['type'];
  pts: { t: number; p: number }[];
  c: string;
  er?: boolean;
  lb?: string;
}

export interface ReplayTapeEquity {
  t: number;
  e: number;
}

export interface ReplayTape {
  v: 1;
  startTime: number;
  endTime: number;
  settledAt: number;
  dataSource: DatasetSource;
  initialCapital: number;
  positionMode: PositionMode;
  marginMode: MarginMode;
  defaultTimeframe: Timeframe;
  trades: ReplayTapeTrade[];
  drawings: ReplayTapeDrawing[];
  equity: ReplayTapeEquity[];
}

const MAX_TAPE_TRADES = 300;
const MAX_TAPE_DRAWINGS = 40;
const MAX_TAPE_EQUITY_POINTS = 120;

function roundNum(n: number, decimals: number): number {
  if (!Number.isFinite(n)) return 0;
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

function downsampleEquity(
  points: { time: number; equity: number }[],
  maxPoints = MAX_TAPE_EQUITY_POINTS
): ReplayTapeEquity[] {
  if (points.length === 0) return [];
  if (points.length <= maxPoints) {
    return points.map((pt) => ({
      t: Math.round(pt.time),
      e: roundNum(pt.equity, 2),
    }));
  }
  const out: ReplayTapeEquity[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i / (maxPoints - 1)) * (points.length - 1));
    const pt = points[idx];
    out.push({
      t: Math.round(pt.time),
      e: roundNum(pt.equity, 2),
    });
  }
  return out;
}

/**
 * Compacts a settled ReplaySession into a lightweight ReplayTape (~3-8 KB)
 * suitable for storing alongside leaderboard rankings for V1/V2 spectator replay.
 * Intentionally excludes private reviewNote text.
 */
export function buildReplayTape(session: ReplaySession): ReplayTape {
  const trades: ReplayTapeTrade[] = session.trades.slice(0, MAX_TAPE_TRADES).map((tr) => ({
    t: Math.round(tr.time),
    a: tr.action,
    s: tr.side,
    ...(tr.positionSide ? { ps: tr.positionSide } : {}),
    p: roundNum(tr.price, 4),
    q: roundNum(tr.size, 6),
    f: roundNum(tr.fee, 4),
    rp: roundNum(tr.realizedPnl, 2),
    gp: roundNum(tr.grossPnl, 2),
    ba: roundNum(tr.balanceAfter, 2),
  }));

  const drawings: ReplayTapeDrawing[] = session.drawings
    .slice(0, MAX_TAPE_DRAWINGS)
    .filter((d) => Array.isArray(d.points) && d.points.length > 0)
    .map((d) => ({
      ty: d.type,
      pts: d.points.slice(0, 4).map((pt) => ({
        t: Math.round(pt.time),
        p: roundNum(pt.price, 4),
      })),
      c: (d.color || '#38bdf8').slice(0, 24),
      ...(d.extendRight ? { er: true } : {}),
      ...(d.label ? { lb: d.label.replace(/[<>&]/g, '').trim().slice(0, 48) } : {}),
    }));

  return {
    v: 1,
    startTime: Math.round(session.startTime),
    endTime: Math.round(session.endTime),
    settledAt: Math.round(session.currentClock),
    dataSource: session.dataSource ?? 'SYNTHETIC_FALLBACK',
    initialCapital: roundNum(session.initialCapital, 2),
    positionMode: session.positionMode ?? 'HEDGE',
    marginMode: session.marginMode ?? 'ISOLATED',
    defaultTimeframe: session.leftTimeframe ?? '15m',
    trades,
    drawings,
    equity: downsampleEquity(session.equityHistory),
  };
}

/**
 * Expands compact ReplayTape trades back into TradeRecord[] for chart rendering & V1/V2 replay.
 */
export function expandReplayTapeTrades(tape: ReplayTape): TradeRecord[] {
  return tape.trades.map((tr, idx) => ({
    id: `tape_tr_${idx}`,
    time: tr.t,
    action: tr.a,
    side: tr.s,
    positionSide: tr.ps,
    price: tr.p,
    size: tr.q,
    fee: tr.f,
    realizedPnl: tr.rp,
    grossPnl: tr.gp,
    balanceAfter: tr.ba,
  }));
}

/**
 * Verifies every recorded execution price lies within its corresponding historical 1m candle
 * [low, high] band (allowing a small 0.6% tolerance for weekend gaps / open-bar ticks).
 * Returns false if any trade price cannot be reconciled against real market candles.
 */
export function verifyReplayTapeAgainstCandles(
  tape: ReplayTape,
  minuteBars: Candle[],
  tolerancePct = 0.006
): boolean {
  if (tape.trades.length === 0 || minuteBars.length === 0) return false;
  for (const tr of tape.trades) {
    // Binary search for the bar at or immediately before tr.t
    let lo = 0;
    let hi = minuteBars.length - 1;
    let matchIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (minuteBars[mid].time <= tr.t) {
        matchIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (matchIdx < 0) return false;

    // In matchingEngine.ts, a 1m bar with open time `T` covers [T, T+60) and stamps fills
    // at `nextClock = T + 60` (which equals the NEXT bar's open time!).
    // Therefore, when `minuteBars[matchIdx].time === tr.t`, the executing bar is `matchIdx - 1`.
    // Checking `[matchIdx - 1, matchIdx]` covers both close-stamped fills and exact-open fills
    // while still strictly rejecting forged prices outside real historical candle bands.
    const candidateIndices =
      minuteBars[matchIdx].time === tr.t && matchIdx > 0
        ? [matchIdx - 1, matchIdx]
        : [matchIdx];

    let matched = false;
    for (const idx of candidateIndices) {
      const bar = minuteBars[idx];
      const minOk = bar.low * (1 - tolerancePct);
      const maxOk = bar.high * (1 + tolerancePct);
      if (tr.p >= minOk && tr.p <= maxOk) {
        matched = true;
        break;
      }
    }
    if (!matched) return false;
  }
  return true;
}
