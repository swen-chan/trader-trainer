import React, { useMemo } from 'react';
import { Bot, Crosshair, Swords, Trophy, User } from 'lucide-react';
import { LeaderboardEntry } from '../data/leaderboardService';
import { formatAssetPrice, getAssetSpec } from '../data/assets';
import { SpectatorSnapshot } from '../engine/spectatorReplayer';
import { TradeRecord } from '../types/trading';
import { ReplayTape } from '../utils/replayTape';
import { formatPct, formatUSDT, formatUTC, tradeActionLabel } from '../utils/format';
import { localizeSessionName } from '../utils/sessionName';
import { useI18n } from '../i18n/I18nContext';

interface SpectatorSidePanelProps {
  entry: LeaderboardEntry;
  tape: ReplayTape;
  allTrades: TradeRecord[];
  snapshot: SpectatorSnapshot;
  markPrice: number;
  widthPx: number;
  onJumpToTrade: (tradeTime: number) => void;
  onChallengeSame: () => void;
}

export const SpectatorSidePanel: React.FC<SpectatorSidePanelProps> = ({
  entry,
  tape,
  allTrades,
  snapshot,
  markPrice,
  widthPx,
  onJumpToTrade,
  onChallengeSame,
}) => {
  const { lang, tr } = useI18n();
  const spec = getAssetSpec(entry.symbol);
  const activePositions = [snapshot.positions.LONG, snapshot.positions.SHORT].filter(
    (p): p is NonNullable<typeof p> => Boolean(p)
  );

  // Progressive SVG equity curve up to current playback clock
  const curveGeom = useMemo(() => {
    const pts = snapshot.equitySeries;
    const w = 320;
    const h = 84;
    const padX = 8;
    const padY = 10;
    if (pts.length < 2) return null;
    let minEq = tape.initialCapital;
    let maxEq = tape.initialCapital;
    for (const p of pts) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
    }
    const span = Math.max(10, maxEq - minEq);
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (w - padX * 2);
    const toY = (eq: number) => h - padY - ((eq - minEq) / span) * (h - padY * 2);
    const path = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(p.equity).toFixed(1)}`)
      .join(' ');
    return { w, h, path, baseY: toY(tape.initialCapital), isUp: snapshot.returnPct >= 0 };
  }, [snapshot.equitySeries, snapshot.returnPct, tape.initialCapital]);

  const sessionTitle = localizeSessionName(entry.sessionLabel, lang, entry.scenarioId);

  return (
    <aside className="order-panel spectator-side-panel" style={{ width: `${widthPx}px` }}>
      {/* Trader Identity & Final Benchmark */}
      <div className="ssp-profile-card">
        <div className="ssp-profile-top">
          <div className="ssp-trader-badge">
            {entry.traderType === 'AI' ? <Bot size={13} /> : <User size={13} />}
            <strong>@{entry.username}</strong>
            {entry.traderType === 'AI' && (
              <span className="lb-ai-badge">{entry.aiModel || 'AI'}</span>
            )}
          </div>
          <span className="ssp-final-chip">
            <Trophy size={11} />
            {tr('终局', 'Final')} {formatPct(entry.returnPct)}
          </span>
        </div>
        <div className="ssp-session-title">{sessionTitle}</div>
        <div className="ssp-meta-row">
          <span>{spec.symbol}</span>
          <span>·</span>
          <span>
            {tr('胜率', 'WR')} {entry.winRatePct.toFixed(1)}%
          </span>
          <span>·</span>
          <span>
            {tr('最大回撤', 'DD')} -{entry.maxDrawdownPct.toFixed(2)}%
          </span>
        </div>
      </div>

      {/* Live Playback Equity & PnL */}
      <div className="ssp-live-kpi-grid">
        <div className="ssp-kpi-cell">
          <small>{tr('当前回放净值', 'Live Equity')}</small>
          <strong>
            {formatUSDT(snapshot.equity)} {spec.quoteUnit}
          </strong>
        </div>
        <div className="ssp-kpi-cell">
          <small>{tr('当前收益率', 'Live Return')}</small>
          <strong className={snapshot.returnPct >= 0 ? 'text-up' : 'text-down'}>
            {formatPct(snapshot.returnPct)}
          </strong>
        </div>
      </div>

      {/* Progressive Equity Curve */}
      {curveGeom && (
        <div className="ssp-curve-box">
          <svg viewBox={`0 0 ${curveGeom.w} ${curveGeom.h}`} className="ssp-curve-svg">
            <line
              x1={8}
              y1={curveGeom.baseY}
              x2={curveGeom.w - 8}
              y2={curveGeom.baseY}
              stroke="#333a47"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <path
              d={curveGeom.path}
              fill="none"
              stroke={curveGeom.isUp ? '#00d084' : '#f04452'}
              strokeWidth={2}
            />
          </svg>
        </div>
      )}

      {/* Live Open Position(s) at Current Clock */}
      <div className="ssp-section-block">
        <div className="ssp-section-header">
          <span>{tr('此刻持仓状态', 'Active Position at Clock')}</span>
          <span className="mono-cell">{activePositions.length}</span>
        </div>
        {activePositions.length === 0 ? (
          <div className="ssp-empty-pos">
            {tr('此刻空仓观望中...', 'Flat / Waiting for setup...')}
          </div>
        ) : (
          <div className="ssp-pos-list">
            {activePositions.map((pos) => {
              const dir = pos.side === 'LONG' ? 1 : -1;
              const uPnl = (markPrice - pos.entryPrice) * pos.size * dir;
              return (
                <div key={pos.side} className={`ssp-pos-row ${pos.side.toLowerCase()}`}>
                  <div className="ssp-pos-left">
                    <span className={`side-pill ${pos.side === 'LONG' ? 'pill-long' : 'pill-short'}`}>
                      {pos.side === 'LONG' ? tr('多仓', 'LONG') : tr('空仓', 'SHORT')}
                    </span>
                    <span className="mono-cell">
                      {pos.size} {spec.baseUnit} @ {formatAssetPrice(pos.entryPrice, entry.symbol)}
                    </span>
                  </div>
                  <strong className={`mono-cell ${uPnl >= 0 ? 'text-up' : 'text-down'}`}>
                    {formatUSDT(uPnl, true)}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Clickable Execution Script List */}
      <div className="ssp-section-block ssp-trades-block">
        <div className="ssp-section-header">
          <span>{tr('操作决策节点（点击直达）', 'Trade Timeline (Click to Jump)')}</span>
          <span className="mono-cell">
            {snapshot.visibleTrades.length} / {allTrades.length}
          </span>
        </div>
        <div className="ssp-trades-scroll">
          {allTrades.map((t, idx) => {
            const reached = t.time <= snapshot.clock;
            const isClose =
              t.action === 'CLOSE' ||
              t.action === 'PARTIAL_CLOSE' ||
              t.action === 'TP' ||
              t.action === 'SL' ||
              t.action === 'LIQUIDATION';
            return (
              <button
                key={t.id}
                type="button"
                className={`ssp-trade-row ${reached ? 'reached' : 'upcoming'}`}
                onClick={() => onJumpToTrade(t.time)}
                title={tr('跳转到此笔交易前 4 分钟观看盘面', 'Jump 4m before this trade')}
              >
                <span className="ssp-tr-idx">{String(idx + 1).padStart(2, '0')}</span>
                <span className={`side-pill ${t.side === 'LONG' ? 'pill-long' : 'pill-short'}`}>
                  {tradeActionLabel(t.action, t.side, lang)}
                </span>
                <div className="ssp-tr-mid">
                  <span className="mono-cell">{formatAssetPrice(t.price, entry.symbol)}</span>
                  <small>{formatUTC(t.time).slice(5, 16)}</small>
                </div>
                <div className="ssp-tr-right">
                  {isClose ? (
                    <b className={t.realizedPnl >= 0 ? 'text-up' : 'text-down'}>
                      {formatUSDT(t.realizedPnl, true)}
                    </b>
                  ) : (
                    <Crosshair size={12} className="text-muted" />
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Primary CTA: Challenge This Exact Market */}
      <button type="button" className="ssp-challenge-cta" onClick={onChallengeSame}>
        <Swords size={15} />
        <span>{tr('挑战同款历史行情', 'Challenge Same Market')}</span>
      </button>
    </aside>
  );
};
