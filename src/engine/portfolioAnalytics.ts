import { normalizeSymbol } from '../data/assets';
import { formatReviewTagLabel } from '../data/reviewTags';
import { MarketSymbol, OrderSide, ReplaySession, TradeRecord } from '../types/trading';
import { computeArchiveAnalytics } from './analytics';

export type PortfolioStatusFilter = 'COMPLETED' | 'ALL';
export type PortfolioSymbolFilter = 'ALL' | MarketSymbol;
export type PortfolioWindowFilter = 'ALL' | '7D' | '30D' | '90D';

export interface PortfolioFilter {
  status: PortfolioStatusFilter;
  symbol: PortfolioSymbolFilter;
  window: PortfolioWindowFilter;
  nowMs?: number;
}

export interface PortfolioCurvePoint {
  sessionId: string;
  name: string;
  scenarioId?: string;
  symbol: MarketSymbol;
  timestampMs: number;
  sessionPnl: number;
  sessionReturnPct: number;
  cumulativePnl: number;
  cumulativeReturnPct: number;
  closedTrades: number;
}

export interface DirectionBreakdown {
  side: OrderSide;
  closedTrades: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  netPnl: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  profitFactor: number;
}

export interface SymbolBreakdown {
  symbol: MarketSymbol;
  sessionCount: number;
  profitableSessions: number;
  closedTrades: number;
  winRatePct: number;
  avgReturnPct: number;
  netPnl: number;
  profitFactor: number;
}

export type HoldingBucketId = 'SCALP_1H' | 'INTRADAY_4H' | 'SWING_24H' | 'POSITION_24H_PLUS';

export interface HoldingBucketBreakdown {
  id: HoldingBucketId;
  closedTrades: number;
  winCount: number;
  winRatePct: number;
  netPnl: number;
  avgDurationMin: number;
}

export interface TagBreakdown {
  tag: string;
  sessionCount: number;
  profitableSessions: number;
  sessionWinRatePct: number;
  avgReturnPct: number;
  netPnl: number;
  closedTrades: number;
  tradeWinRatePct: number;
}

export interface PortfolioInsight {
  tone: 'positive' | 'warn' | 'neutral';
  zh: string;
  en: string;
}

export interface PortfolioAnalytics {
  totalSessionsInVault: number;
  sessionCount: number;
  profitableSessions: number;
  losingSessions: number;
  sessionWinRatePct: number;
  totalNetPnl: number;
  avgReturnPct: number;
  bestReturnPct: number;
  worstReturnPct: number;
  avgMaxDrawdownPct: number;
  closedTradeCount: number;
  winCount: number;
  lossCount: number;
  tradeWinRatePct: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number;
  profitFactor: number;
  expectancy: number;
  totalFees: number;
  totalSlippage: number;
  currentStreak: number; // positive = consecutive winning sessions, negative = consecutive losing
  curve: PortfolioCurvePoint[];
  directions: {
    LONG: DirectionBreakdown;
    SHORT: DirectionBreakdown;
  };
  bySymbol: SymbolBreakdown[];
  holdingBuckets: HoldingBucketBreakdown[];
  byTag: TagBreakdown[];
  taggedSessionCount: number;
  insights: PortfolioInsight[];
}

const CLOSING_ACTIONS = new Set(['PARTIAL_CLOSE', 'CLOSE', 'REVERSE', 'TP', 'SL', 'LIQUIDATION']);

function resolveClosedPositionSide(t: TradeRecord): OrderSide {
  if (t.positionSide === 'LONG' || t.positionSide === 'SHORT') {
    return t.positionSide;
  }
  // Fallback for legacy single-slot trades where `side` was the position side on close
  return t.side;
}

function classifyHoldingBucket(durationSec: number): HoldingBucketId {
  if (durationSec < 3600) return 'SCALP_1H';
  if (durationSec < 4 * 3600) return 'INTRADAY_4H';
  if (durationSec < 24 * 3600) return 'SWING_24H';
  return 'POSITION_24H_PLUS';
}

function createEmptyDirection(side: OrderSide): DirectionBreakdown {
  return {
    side,
    closedTrades: 0,
    winCount: 0,
    lossCount: 0,
    winRatePct: 0,
    netPnl: 0,
    avgWin: 0,
    avgLoss: 0,
    payoffRatio: 0,
    profitFactor: 0,
  };
}

function windowToCutoffMs(window: PortfolioWindowFilter, nowMs: number): number {
  if (window === '7D') return nowMs - 7 * 86400000;
  if (window === '30D') return nowMs - 30 * 86400000;
  if (window === '90D') return nowMs - 90 * 86400000;
  return 0;
}

export function computePortfolioAnalytics(
  allSessions: ReplaySession[],
  filter: PortfolioFilter = { status: 'COMPLETED', symbol: 'ALL', window: 'ALL' }
): PortfolioAnalytics {
  const nowMs = filter.nowMs ?? Date.now();
  const cutoffMs = windowToCutoffMs(filter.window, nowMs);

  const filtered = allSessions
    .filter((s) => {
      if (filter.status === 'COMPLETED' && s.status !== 'COMPLETED') return false;
      const sym = normalizeSymbol(s.symbol);
      if (filter.symbol !== 'ALL' && sym !== filter.symbol) return false;
      const ts = s.updatedAt || s.createdAt || 0;
      if (cutoffMs > 0 && ts < cutoffMs) return false;
      return true;
    })
    .sort((a, b) => (a.createdAt || a.updatedAt || 0) - (b.createdAt || b.updatedAt || 0));

  let profitableSessions = 0;
  let losingSessions = 0;
  let totalNetPnl = 0;
  let sumReturnPct = 0;
  let bestReturnPct = -Infinity;
  let worstReturnPct = Infinity;
  let sumMaxDdPct = 0;

  let closedTradeCount = 0;
  let winCount = 0;
  let lossCount = 0;
  let sumWins = 0;
  let sumLossesAbs = 0;
  let totalFees = 0;
  let totalSlippage = 0;

  const dirAccum: Record<
    OrderSide,
    { closed: number; wins: number; losses: number; sumW: number; sumLAbs: number; netPnl: number }
  > = {
    LONG: { closed: 0, wins: 0, losses: 0, sumW: 0, sumLAbs: 0, netPnl: 0 },
    SHORT: { closed: 0, wins: 0, losses: 0, sumW: 0, sumLAbs: 0, netPnl: 0 },
  };

  const symAccum = new Map<
    MarketSymbol,
    {
      sessions: number;
      profitable: number;
      sumRet: number;
      netPnl: number;
      closed: number;
      wins: number;
      sumW: number;
      sumLAbs: number;
    }
  >();

  const holdAccum: Record<
    HoldingBucketId,
    { closed: number; wins: number; netPnl: number; sumDurMin: number }
  > = {
    SCALP_1H: { closed: 0, wins: 0, netPnl: 0, sumDurMin: 0 },
    INTRADAY_4H: { closed: 0, wins: 0, netPnl: 0, sumDurMin: 0 },
    SWING_24H: { closed: 0, wins: 0, netPnl: 0, sumDurMin: 0 },
    POSITION_24H_PLUS: { closed: 0, wins: 0, netPnl: 0, sumDurMin: 0 },
  };

  const tagAccum = new Map<
    string,
    {
      sessions: number;
      profitable: number;
      sumRet: number;
      netPnl: number;
      closed: number;
      wins: number;
    }
  >();

  let taggedSessionCount = 0;
  let cumulativePnl = 0;
  let cumulativeReturnPct = 0;
  const curve: PortfolioCurvePoint[] = [];

  for (const session of filtered) {
    const sym = normalizeSymbol(session.symbol);
    const st = computeArchiveAnalytics(session);

    if (st.netPnl > 0) profitableSessions++;
    else if (st.netPnl < 0) losingSessions++;

    totalNetPnl += st.netPnl;
    sumReturnPct += st.returnPct;
    if (st.returnPct > bestReturnPct) bestReturnPct = st.returnPct;
    if (st.returnPct < worstReturnPct) worstReturnPct = st.returnPct;
    sumMaxDdPct += st.maxDrawdownPct;
    totalFees += st.totalFees;

    cumulativePnl += st.netPnl;
    cumulativeReturnPct += st.returnPct;

    curve.push({
      sessionId: session.id,
      name: session.name,
      scenarioId: session.scenarioId,
      symbol: sym,
      timestampMs: session.updatedAt || session.createdAt || nowMs,
      sessionPnl: Number(st.netPnl.toFixed(2)),
      sessionReturnPct: Number(st.returnPct.toFixed(2)),
      cumulativePnl: Number(cumulativePnl.toFixed(2)),
      cumulativeReturnPct: Number(cumulativeReturnPct.toFixed(2)),
      closedTrades: st.closedTradeCount,
    });

    let symEntry = symAccum.get(sym);
    if (!symEntry) {
      symEntry = {
        sessions: 0,
        profitable: 0,
        sumRet: 0,
        netPnl: 0,
        closed: 0,
        wins: 0,
        sumW: 0,
        sumLAbs: 0,
      };
      symAccum.set(sym, symEntry);
    }
    symEntry.sessions++;
    if (st.netPnl > 0) symEntry.profitable++;
    symEntry.sumRet += st.returnPct;
    symEntry.netPnl += st.netPnl;

    // Track per-slot open timestamps to measure closed-trade holding duration
    const openTimeBySide: Partial<Record<OrderSide, number>> = {};

    for (const t of session.trades) {
      totalSlippage += t.slippageCost ?? 0;
      const posSide = resolveClosedPositionSide(t);

      if (t.action === 'OPEN') {
        openTimeBySide[posSide] = t.time;
      } else if (t.action === 'ADD') {
        if (openTimeBySide[posSide] === undefined) {
          openTimeBySide[posSide] = t.time;
        }
      } else if (CLOSING_ACTIONS.has(t.action)) {
        closedTradeCount++;
        symEntry.closed++;

        const d = dirAccum[posSide];
        d.closed++;
        d.netPnl += t.realizedPnl;

        if (t.realizedPnl > 0) {
          winCount++;
          sumWins += t.realizedPnl;
          d.wins++;
          d.sumW += t.realizedPnl;
          symEntry.wins++;
          symEntry.sumW += t.realizedPnl;
        } else if (t.realizedPnl < 0) {
          lossCount++;
          sumLossesAbs += Math.abs(t.realizedPnl);
          d.losses++;
          d.sumLAbs += Math.abs(t.realizedPnl);
          symEntry.sumLAbs += Math.abs(t.realizedPnl);
        }

        const openedAt = openTimeBySide[posSide];
        if (openedAt !== undefined && t.time >= openedAt) {
          const durSec = t.time - openedAt;
          const bucket = holdAccum[classifyHoldingBucket(durSec)];
          bucket.closed++;
          if (t.realizedPnl > 0) bucket.wins++;
          bucket.netPnl += t.realizedPnl;
          bucket.sumDurMin += durSec / 60;
        }

        if (t.action === 'CLOSE' || t.action === 'LIQUIDATION') {
          delete openTimeBySide[posSide];
        } else if (t.action === 'REVERSE') {
          delete openTimeBySide[posSide];
          const opposite: OrderSide = posSide === 'LONG' ? 'SHORT' : 'LONG';
          openTimeBySide[opposite] = t.time;
        } else if (t.action === 'TP' || t.action === 'SL') {
          // Only clear open time if it wasn't clearly a partial close note
          if (!t.note || !t.note.includes('%')) {
            delete openTimeBySide[posSide];
          }
        }
      }
    }

    const tags = Array.isArray(session.reviewTags) ? session.reviewTags : [];
    if (tags.length > 0) {
      taggedSessionCount++;
      for (const tag of new Set(tags)) {
        let te = tagAccum.get(tag);
        if (!te) {
          te = { sessions: 0, profitable: 0, sumRet: 0, netPnl: 0, closed: 0, wins: 0 };
          tagAccum.set(tag, te);
        }
        te.sessions++;
        if (st.netPnl > 0) te.profitable++;
        te.sumRet += st.returnPct;
        te.netPnl += st.netPnl;
        te.closed += st.closedTradeCount;
        te.wins += st.winCount;
      }
    }
  }

  // Compute current winning / losing session streak from newest backwards
  let currentStreak = 0;
  for (let i = curve.length - 1; i >= 0; i--) {
    const pnl = curve[i].sessionPnl;
    if (pnl === 0) break;
    if (currentStreak === 0) {
      currentStreak = pnl > 0 ? 1 : -1;
    } else if (currentStreak > 0 && pnl > 0) {
      currentStreak++;
    } else if (currentStreak < 0 && pnl < 0) {
      currentStreak--;
    } else {
      break;
    }
  }

  const sessionCount = filtered.length;
  const sessionWinRatePct = sessionCount > 0 ? (profitableSessions / sessionCount) * 100 : 0;
  const avgReturnPct = sessionCount > 0 ? sumReturnPct / sessionCount : 0;
  const avgMaxDrawdownPct = sessionCount > 0 ? sumMaxDdPct / sessionCount : 0;

  const tradeWinRatePct = closedTradeCount > 0 ? (winCount / closedTradeCount) * 100 : 0;
  const avgWin = winCount > 0 ? sumWins / winCount : 0;
  const avgLoss = lossCount > 0 ? sumLossesAbs / lossCount : 0;
  const payoffRatio = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? Infinity : 0;
  const profitFactor = sumLossesAbs > 0 ? sumWins / sumLossesAbs : sumWins > 0 ? Infinity : 0;
  const expectancy =
    closedTradeCount > 0 ? (sumWins - sumLossesAbs) / closedTradeCount : 0;

  const buildDir = (side: OrderSide): DirectionBreakdown => {
    const d = dirAccum[side];
    if (d.closed === 0) return createEmptyDirection(side);
    const aw = d.wins > 0 ? d.sumW / d.wins : 0;
    const al = d.losses > 0 ? d.sumLAbs / d.losses : 0;
    return {
      side,
      closedTrades: d.closed,
      winCount: d.wins,
      lossCount: d.losses,
      winRatePct: (d.wins / d.closed) * 100,
      netPnl: Number(d.netPnl.toFixed(2)),
      avgWin: aw,
      avgLoss: al,
      payoffRatio: al > 0 ? aw / al : aw > 0 ? Infinity : 0,
      profitFactor: d.sumLAbs > 0 ? d.sumW / d.sumLAbs : d.sumW > 0 ? Infinity : 0,
    };
  };

  const directions = {
    LONG: buildDir('LONG'),
    SHORT: buildDir('SHORT'),
  };

  const bySymbol: SymbolBreakdown[] = Array.from(symAccum.entries())
    .map(([symbol, v]) => ({
      symbol,
      sessionCount: v.sessions,
      profitableSessions: v.profitable,
      closedTrades: v.closed,
      winRatePct: v.closed > 0 ? (v.wins / v.closed) * 100 : 0,
      avgReturnPct: v.sessions > 0 ? v.sumRet / v.sessions : 0,
      netPnl: Number(v.netPnl.toFixed(2)),
      profitFactor: v.sumLAbs > 0 ? v.sumW / v.sumLAbs : v.sumW > 0 ? Infinity : 0,
    }))
    .sort((a, b) => b.netPnl - a.netPnl);

  const bucketOrder: HoldingBucketId[] = [
    'SCALP_1H',
    'INTRADAY_4H',
    'SWING_24H',
    'POSITION_24H_PLUS',
  ];
  const holdingBuckets: HoldingBucketBreakdown[] = bucketOrder.map((id) => {
    const b = holdAccum[id];
    return {
      id,
      closedTrades: b.closed,
      winCount: b.wins,
      winRatePct: b.closed > 0 ? (b.wins / b.closed) * 100 : 0,
      netPnl: Number(b.netPnl.toFixed(2)),
      avgDurationMin: b.closed > 0 ? b.sumDurMin / b.closed : 0,
    };
  });

  const byTag: TagBreakdown[] = Array.from(tagAccum.entries())
    .map(([tag, v]) => ({
      tag,
      sessionCount: v.sessions,
      profitableSessions: v.profitable,
      sessionWinRatePct: v.sessions > 0 ? (v.profitable / v.sessions) * 100 : 0,
      avgReturnPct: v.sessions > 0 ? v.sumRet / v.sessions : 0,
      netPnl: Number(v.netPnl.toFixed(2)),
      closedTrades: v.closed,
      tradeWinRatePct: v.closed > 0 ? (v.wins / v.closed) * 100 : 0,
    }))
    .sort((a, b) => b.netPnl - a.netPnl);

  // Build concise, data-driven diagnostic insights
  const insights: PortfolioInsight[] = [];
  if (directions.LONG.closedTrades >= 3 && directions.SHORT.closedTrades >= 3) {
    const gap = directions.LONG.netPnl - directions.SHORT.netPnl;
    if (Math.abs(gap) >= 150) {
      const better = gap > 0 ? directions.LONG : directions.SHORT;
      const worse = gap > 0 ? directions.SHORT : directions.LONG;
      const betterZh = better.side === 'LONG' ? '做多' : '做空';
      const worseZh = worse.side === 'LONG' ? '做多' : '做空';
      insights.push({
        tone: worse.netPnl < 0 ? 'warn' : 'positive',
        zh: `${betterZh}优势明显（胜率 ${better.winRatePct.toFixed(1)}%，净盈亏 ${better.netPnl >= 0 ? '+' : ''}${better.netPnl.toFixed(0)} USDT）；${worseZh}贡献 ${worse.netPnl >= 0 ? '+' : ''}${worse.netPnl.toFixed(0)} USDT。`,
        en: `Stronger edge on ${better.side} (${better.winRatePct.toFixed(1)}% WR, ${better.netPnl >= 0 ? '+' : ''}${better.netPnl.toFixed(0)} USDT) vs ${worse.side} (${worse.netPnl >= 0 ? '+' : ''}${worse.netPnl.toFixed(0)} USDT).`,
      });
    }
  }

  if (bySymbol.length >= 2) {
    const topSym = bySymbol[0];
    const bottomSym = bySymbol[bySymbol.length - 1];
    if (topSym.netPnl > 0 && bottomSym.netPnl < 0) {
      insights.push({
        tone: 'neutral',
        zh: `最擅长标的为 ${topSym.symbol}（均收益 ${topSym.avgReturnPct >= 0 ? '+' : ''}${topSym.avgReturnPct.toFixed(1)}%）；${bottomSym.symbol} 累计回撤 ${bottomSym.netPnl.toFixed(0)} USDT，建议重点复盘。`,
        en: `Best instrument: ${topSym.symbol} (avg ${topSym.avgReturnPct >= 0 ? '+' : ''}${topSym.avgReturnPct.toFixed(1)}%); ${bottomSym.symbol} dragged ${bottomSym.netPnl.toFixed(0)} USDT.`,
      });
    }
  }

  const activeHoldBuckets = holdingBuckets.filter((b) => b.closedTrades >= 3);
  if (activeHoldBuckets.length >= 2) {
    const bestHold = [...activeHoldBuckets].sort((a, b) => b.netPnl - a.netPnl)[0];
    const holdLabelZh: Record<HoldingBucketId, string> = {
      SCALP_1H: '<1小时超短',
      INTRADAY_4H: '1~4小时日内',
      SWING_24H: '4~24小时波段',
      POSITION_24H_PLUS: '>24小时趋势持仓',
    };
    const holdLabelEn: Record<HoldingBucketId, string> = {
      SCALP_1H: '<1h scalps',
      INTRADAY_4H: '1-4h intraday',
      SWING_24H: '4-24h swings',
      POSITION_24H_PLUS: '>24h position holds',
    };
    if (bestHold.netPnl > 0) {
      insights.push({
        tone: 'positive',
        zh: `核心盈利来自「${holdLabelZh[bestHold.id]}」持仓（胜率 ${bestHold.winRatePct.toFixed(1)}%，净赚 +${bestHold.netPnl.toFixed(0)} USDT）。`,
        en: `Primary profit driver: ${holdLabelEn[bestHold.id]} (${bestHold.winRatePct.toFixed(1)}% WR, +${bestHold.netPnl.toFixed(0)} USDT).`,
      });
    }
  }

  if (byTag.length > 0) {
    const worstTag = byTag[byTag.length - 1];
    if (worstTag.netPnl < -100) {
      insights.push({
        tone: 'warn',
        zh: `「${formatReviewTagLabel(worstTag.tag, 'zh')}」标签关联了 ${worstTag.sessionCount} 局，累计损耗 ${worstTag.netPnl.toFixed(0)} USDT，是当前最大止损漏斗。`,
        en: `"${formatReviewTagLabel(worstTag.tag, 'en')}" appeared in ${worstTag.sessionCount} session(s) totaling ${worstTag.netPnl.toFixed(0)} USDT — top leak to fix.`,
      });
    }
  }

  return {
    totalSessionsInVault: allSessions.length,
    sessionCount,
    profitableSessions,
    losingSessions,
    sessionWinRatePct,
    totalNetPnl: Number(totalNetPnl.toFixed(2)),
    avgReturnPct,
    bestReturnPct: Number.isFinite(bestReturnPct) ? bestReturnPct : 0,
    worstReturnPct: Number.isFinite(worstReturnPct) ? worstReturnPct : 0,
    avgMaxDrawdownPct,
    closedTradeCount,
    winCount,
    lossCount,
    tradeWinRatePct,
    avgWin,
    avgLoss,
    payoffRatio,
    profitFactor,
    expectancy,
    totalFees: Number(totalFees.toFixed(2)),
    totalSlippage: Number(totalSlippage.toFixed(2)),
    currentStreak,
    curve,
    directions,
    bySymbol,
    holdingBuckets,
    byTag,
    taggedSessionCount,
    insights: insights.slice(0, 3),
  };
}
