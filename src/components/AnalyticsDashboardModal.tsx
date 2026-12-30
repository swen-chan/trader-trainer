import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Cloud,
  Flame,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ALL_SYMBOLS, ASSET_SPECS } from '../data/assets';
import {
  HoldingBucketId,
  PortfolioStatusFilter,
  PortfolioSymbolFilter,
  PortfolioWindowFilter,
  computePortfolioAnalytics,
} from '../engine/portfolioAnalytics';
import { useI18n } from '../i18n/I18nContext';
import { ReplaySession } from '../types/trading';
import { formatPct, formatUSDT } from '../utils/format';
import { localizeSessionName } from '../utils/sessionName';

interface AnalyticsDashboardModalProps {
  sessions: ReplaySession[];
  onClose: () => void;
}

const HOLD_LABELS: Record<HoldingBucketId, { zh: string; en: string }> = {
  SCALP_1H: { zh: '< 1 小时', en: '< 1h' },
  INTRADAY_4H: { zh: '1 – 4 小时', en: '1–4h' },
  SWING_24H: { zh: '4 – 24 小时', en: '4–24h' },
  POSITION_24H_PLUS: { zh: '> 24 小时', en: '> 24h' },
};

function fmtRatio(val: number): string {
  if (!Number.isFinite(val)) return '∞';
  return val.toFixed(2);
}

export const AnalyticsDashboardModal: React.FC<AnalyticsDashboardModalProps> = ({
  sessions,
  onClose,
}) => {
  const { lang, tr } = useI18n();
  const { user, openAuthModal } = useAuth();

  const settledCount = useMemo(
    () => sessions.filter((s) => s.status === 'COMPLETED').length,
    [sessions]
  );

  // Default to COMPLETED when user has settled sessions; fall back to ALL if user only has active sessions
  const [statusFilter, setStatusFilter] = useState<PortfolioStatusFilter>(() =>
    settledCount > 0 ? 'COMPLETED' : 'ALL'
  );
  const [symbolFilter, setSymbolFilter] = useState<PortfolioSymbolFilter>('ALL');
  const [windowFilter, setWindowFilter] = useState<PortfolioWindowFilter>('ALL');
  const [hoveredCurveIdx, setHoveredCurveIdx] = useState<number | null>(null);

  const data = useMemo(
    () =>
      computePortfolioAnalytics(sessions, {
        status: statusFilter,
        symbol: symbolFilter,
        window: windowFilter,
      }),
    [sessions, statusFilter, symbolFilter, windowFilter]
  );

  // SVG Cumulative PnL Curve geometry
  const curveGeom = useMemo(() => {
    const width = 760;
    const height = 190;
    const padX = 20;
    const padY = 18;
    const pts = data.curve;
    if (pts.length === 0) {
      return { width, height, linePath: '', areaPath: '', zeroY: height / 2, coords: [] as Array<{ x: number; y: number; idx: number }> };
    }
    const vals = [0, ...pts.map((p) => p.cumulativePnl)];
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const span = Math.max(100, rawMax - rawMin);
    const minV = rawMin - span * 0.08;
    const maxV = rawMax + span * 0.08;
    const toY = (v: number) =>
      padY + ((maxV - v) / Math.max(1, maxV - minV)) * (height - padY * 2);

    const zeroY = toY(0);
    const count = pts.length;
    const usableW = width - padX * 2;
    const coords = pts.map((p, idx) => {
      const x = count === 1 ? width / 2 : padX + ((idx + 1) / count) * usableW;
      return { x, y: toY(p.cumulativePnl), idx };
    });

    const startX = padX;
    const lineParts = [`M ${startX.toFixed(1)} ${zeroY.toFixed(1)}`];
    for (const c of coords) {
      lineParts.push(`L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`);
    }
    const linePath = lineParts.join(' ');
    const lastX = coords[coords.length - 1]?.x ?? startX;
    const areaPath = `${linePath} L ${lastX.toFixed(1)} ${zeroY.toFixed(1)} L ${startX.toFixed(1)} ${zeroY.toFixed(1)} Z`;

    return { width, height, linePath, areaPath, zeroY, coords, minV: rawMin, maxV: rawMax };
  }, [data.curve]);

  const hoveredPoint =
    hoveredCurveIdx !== null && data.curve[hoveredCurveIdx] ? data.curve[hoveredCurveIdx] : null;

  const totalDirTrades = data.directions.LONG.closedTrades + data.directions.SHORT.closedTrades;
  const longSharePct = totalDirTrades > 0 ? (data.directions.LONG.closedTrades / totalDirTrades) * 100 : 50;
  const maxHoldAbsPnl = Math.max(
    1,
    ...data.holdingBuckets.map((b) => Math.abs(b.netPnl))
  );

  return (
    <div
      className="analytics-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tr('个人交易数据面板', 'Trader Analytics Dashboard')}
      onClick={onClose}
    >
      <div className="analytics-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <header className="analytics-header">
          <div className="analytics-title-block">
            <span className="analytics-eyebrow">
              <BarChart3 size={12} />
              {tr('PORTFOLIO ANALYTICS / 个人交易数据面板', 'PORTFOLIO ANALYTICS')}
            </span>
            <div className="analytics-title-row">
              <h2>{tr('全历史复盘表现与交易归因', 'Performance & Edge Attribution')}</h2>
              {user ? (
                <span className="analytics-cloud-badge">
                  <Cloud size={11} />
                  {tr(`已同步 ${user.displayName} 云端存档`, `Synced · ${user.displayName}`)}
                </span>
              ) : (
                <button
                  type="button"
                  className="analytics-signin-hint"
                  onClick={() => {
                    onClose();
                    openAuthModal();
                  }}
                >
                  <Cloud size={11} />
                  <span>{tr('登录同步跨设备战绩', 'Sign in to sync across devices')}</span>
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            className="analytics-close-btn"
            onClick={onClose}
            aria-label={tr('关闭数据面板', 'Close analytics dashboard')}
          >
            <X size={17} />
          </button>
        </header>

        {/* Filter Bar */}
        <div className="analytics-filter-bar">
          <div className="analytics-filter-group" role="group" aria-label={tr('状态筛选', 'Status')}>
            <button
              type="button"
              className={statusFilter === 'COMPLETED' ? 'active' : ''}
              onClick={() => setStatusFilter('COMPLETED')}
            >
              {tr(`仅已结算 (${settledCount})`, `Settled (${settledCount})`)}
            </button>
            <button
              type="button"
              className={statusFilter === 'ALL' ? 'active' : ''}
              onClick={() => setStatusFilter('ALL')}
            >
              {tr(`全部存档 (${sessions.length})`, `All (${sessions.length})`)}
            </button>
          </div>

          <div className="analytics-filter-group" role="group" aria-label={tr('标的筛选', 'Symbol')}>
            <button
              type="button"
              className={symbolFilter === 'ALL' ? 'active' : ''}
              onClick={() => setSymbolFilter('ALL')}
            >
              {tr('全部标的', 'All Markets')}
            </button>
            {ALL_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                className={symbolFilter === sym ? 'active' : ''}
                onClick={() => setSymbolFilter(sym)}
              >
                {ASSET_SPECS[sym].shortLabel}
              </button>
            ))}
          </div>

          <div className="analytics-filter-group" role="group" aria-label={tr('时间范围', 'Range')}>
            {(['ALL', '7D', '30D', '90D'] as PortfolioWindowFilter[]).map((w) => (
              <button
                key={w}
                type="button"
                className={windowFilter === w ? 'active' : ''}
                onClick={() => setWindowFilter(w)}
              >
                {w === 'ALL'
                  ? tr('全周期', 'All Time')
                  : w === '7D'
                    ? tr('近 7 天', '7D')
                    : w === '30D'
                      ? tr('近 30 天', '30D')
                      : tr('近 90 天', '90D')}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="analytics-body">
          {data.sessionCount === 0 ? (
            <div className="analytics-empty-state">
              <Activity size={28} />
              <h3>
                {sessions.length === 0
                  ? tr('还没有可统计的训练存档', 'No replay sessions recorded yet')
                  : tr('当前筛选条件下暂无存档', 'No sessions match current filters')}
              </h3>
              <p>
                {sessions.length === 0
                  ? tr(
                      '先完成一局模拟复盘并点击结算，系统会自动聚合你的累计收益曲线、多空胜率、持仓时长表现与分标的战绩。',
                      'Complete and settle a replay session to unlock your cumulative PnL curve, Long/Short edge, holding duration stats, and per-market breakdown.'
                    )
                  : tr(
                      '可以切换为「全部存档」或放宽标的 / 时间范围筛选查看历史表现。',
                      'Try switching to "All" status or broadening the market / timeframe filters.'
                    )}
              </p>
            </div>
          ) : (
            <>
              {/* Top 6 KPI Strip */}
              <section className="analytics-kpi-grid">
                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('累计净盈亏', 'Cumulative Net PnL')}</span>
                  <strong className={`kpi-value ${data.totalNetPnl >= 0 ? 'text-up' : 'text-down'}`}>
                    {formatUSDT(data.totalNetPnl, true)} <small>USDT</small>
                  </strong>
                  <span className="kpi-sub">
                    {tr('场均收益', 'Avg / Session')}{' '}
                    <b className={data.avgReturnPct >= 0 ? 'text-up' : 'text-down'}>
                      {formatPct(data.avgReturnPct)}
                    </b>
                  </span>
                </div>

                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('平仓交易胜率', 'Trade Win Rate')}</span>
                  <strong className="kpi-value">{data.tradeWinRatePct.toFixed(1)}%</strong>
                  <span className="kpi-sub">
                    {data.winCount}W / {data.lossCount}L · {data.closedTradeCount}{' '}
                    {tr('笔平仓', 'closed')}
                  </span>
                </div>

                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('盈利因子 / 盈亏比', 'Profit Factor / Payoff')}</span>
                  <strong className="kpi-value">
                    {fmtRatio(data.profitFactor)}{' '}
                    <small className="kpi-muted">/ {fmtRatio(data.payoffRatio)}:1</small>
                  </strong>
                  <span className="kpi-sub">
                    {tr('均盈', 'Avg W')} {formatUSDT(data.avgWin)} · {tr('均亏', 'Avg L')}{' '}
                    {formatUSDT(data.avgLoss)}
                  </span>
                </div>

                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('单笔交易期望值', 'Expectancy / Trade')}</span>
                  <strong className={`kpi-value ${data.expectancy >= 0 ? 'text-up' : 'text-down'}`}>
                    {formatUSDT(data.expectancy, true)} <small>USDT</small>
                  </strong>
                  <span className="kpi-sub">
                    {tr('场均最大回撤', 'Avg Max DD')} -{data.avgMaxDrawdownPct.toFixed(1)}%
                  </span>
                </div>

                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('场次胜率 / 当前连胜', 'Session Win Rate / Streak')}</span>
                  <strong className="kpi-value">
                    {data.sessionWinRatePct.toFixed(0)}%
                    {data.currentStreak !== 0 && (
                      <span
                        className={`analytics-streak-pill ${data.currentStreak > 0 ? 'is-up' : 'is-down'}`}
                      >
                        <Flame size={11} />
                        {data.currentStreak > 0
                          ? tr(`${data.currentStreak}连胜`, `${data.currentStreak}W`)
                          : tr(`${Math.abs(data.currentStreak)}连亏`, `${Math.abs(data.currentStreak)}L`)}
                      </span>
                    )}
                  </strong>
                  <span className="kpi-sub">
                    {data.profitableSessions}/{data.sessionCount} {tr('局盈利', 'profitable')} ·{' '}
                    {tr('最佳', 'Best')} {formatPct(data.bestReturnPct)}
                  </span>
                </div>

                <div className="analytics-kpi-card">
                  <span className="kpi-label">{tr('累计成本磨损', 'Total Friction Cost')}</span>
                  <strong className="kpi-value">{formatUSDT(data.totalFees)} <small>USDT</small></strong>
                  <span className="kpi-sub">
                    {data.totalSlippage >= 0.01
                      ? tr(
                          `手续费 + 滑点 ${formatUSDT(data.totalSlippage)}`,
                          `Fees + Slippage ${formatUSDT(data.totalSlippage)}`
                        )
                      : tr('累计开平仓手续费总额', 'Total execution fees paid')}
                  </span>
                </div>
              </section>

              {/* Automated Diagnostic Insights */}
              {data.insights.length > 0 && (
                <section className="analytics-insights">
                  {data.insights.map((ins, i) => (
                    <div key={i} className={`analytics-insight-chip is-${ins.tone}`}>
                      <Sparkles size={13} />
                      <span>{lang === 'en' ? ins.en : ins.zh}</span>
                    </div>
                  ))}
                </section>
              )}

              {/* Cumulative Net PnL Curve */}
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <div>
                    <h3>{tr('累计净盈亏曲线（按场次）', 'Cumulative Net PnL Curve')}</h3>
                    <span className="analytics-panel-sub">
                      {tr(
                        `按时间顺序统计 ${data.sessionCount} 局模拟训练 · 悬浮圆点查看单局表现`,
                        `Chronological cumulative PnL across ${data.sessionCount} session(s) · Hover dots for details`
                      )}
                    </span>
                  </div>
                  {hoveredPoint ? (
                    <div className="analytics-curve-tooltip">
                      <span className="arch-sym-badge">{hoveredPoint.symbol}</span>
                      <strong>
                        {hoveredPoint.isUnrevealed
                          ? tr('盲测进行中 · 结算后揭晓', 'Blind Drill · Unrevealed')
                          : localizeSessionName(hoveredPoint.name, lang, hoveredPoint.scenarioId)}
                      </strong>
                      <span className={hoveredPoint.sessionPnl >= 0 ? 'text-up' : 'text-down'}>
                        {formatUSDT(hoveredPoint.sessionPnl, true)} ({formatPct(hoveredPoint.sessionReturnPct)})
                      </span>
                      <span className="tooltip-cum">
                        {tr('累计', 'Cum')} {formatUSDT(hoveredPoint.cumulativePnl, true)}
                      </span>
                    </div>
                  ) : (
                    <div className="analytics-curve-range">
                      <span>
                        {tr('最差单局', 'Worst')}{' '}
                        <b className="text-down">{formatPct(data.worstReturnPct)}</b>
                      </span>
                      <span>
                        {tr('最佳单局', 'Best')}{' '}
                        <b className="text-up">{formatPct(data.bestReturnPct)}</b>
                      </span>
                    </div>
                  )}
                </div>

                <div className="analytics-svg-wrap">
                  <svg
                    viewBox={`0 0 ${curveGeom.width} ${curveGeom.height}`}
                    className="analytics-curve-svg"
                    onMouseLeave={() => setHoveredCurveIdx(null)}
                  >
                    <defs>
                      <linearGradient id="ttCurvePos" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#00d084" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#00d084" stopOpacity="0.02" />
                      </linearGradient>
                      <linearGradient id="ttCurveNeg" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f04452" stopOpacity="0.28" />
                        <stop offset="100%" stopColor="#f04452" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <line
                      x1={16}
                      y1={curveGeom.zeroY}
                      x2={curveGeom.width - 16}
                      y2={curveGeom.zeroY}
                      stroke="#38404b"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />
                    {curveGeom.areaPath && (
                      <path
                        d={curveGeom.areaPath}
                        fill={data.totalNetPnl >= 0 ? 'url(#ttCurvePos)' : 'url(#ttCurveNeg)'}
                      />
                    )}
                    {curveGeom.linePath && (
                      <path
                        d={curveGeom.linePath}
                        fill="none"
                        stroke={data.totalNetPnl >= 0 ? '#00d084' : '#f04452'}
                        strokeWidth={2.2}
                      />
                    )}
                    {curveGeom.coords.map((c) => {
                      const pt = data.curve[c.idx];
                      const isActive = hoveredCurveIdx === c.idx;
                      return (
                        <g
                          key={pt.sessionId}
                          onMouseEnter={() => setHoveredCurveIdx(c.idx)}
                          style={{ cursor: 'pointer' }}
                        >
                          <circle cx={c.x} cy={c.y} r={10} fill="transparent" />
                          <circle
                            cx={c.x}
                            cy={c.y}
                            r={isActive ? 5 : 3.2}
                            fill={pt.sessionPnl >= 0 ? '#00d084' : '#f04452'}
                            stroke="#090a0c"
                            strokeWidth={1.5}
                          />
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </section>

              {/* 2-Column Attribution: Long/Short + Holding Duration */}
              <div className="analytics-two-col">
                {/* Long vs Short */}
                <section className="analytics-panel">
                  <div className="analytics-panel-head">
                    <h3>{tr('多空方向归因 (Long vs Short)', 'Direction Edge (Long vs Short)')}</h3>
                    <span className="analytics-panel-sub">
                      {totalDirTrades} {tr('笔平仓成交', 'closed trades')}
                    </span>
                  </div>

                  <div className="analytics-split-bar" aria-hidden="true">
                    <div
                      className="split-long"
                      style={{ width: `${Math.max(8, Math.min(92, longSharePct))}%` }}
                    />
                    <div
                      className="split-short"
                      style={{ width: `${Math.max(8, Math.min(92, 100 - longSharePct))}%` }}
                    />
                  </div>

                  <div className="analytics-dir-grid">
                    {(['LONG', 'SHORT'] as const).map((side) => {
                      const d = data.directions[side];
                      const isLong = side === 'LONG';
                      return (
                        <div key={side} className={`analytics-dir-card ${isLong ? 'is-long' : 'is-short'}`}>
                          <div className="dir-head">
                            <span className={`dir-badge ${isLong ? 'text-up' : 'text-down'}`}>
                              {isLong ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
                              {isLong ? tr('做多 LONG', 'LONG') : tr('做空 SHORT', 'SHORT')}
                            </span>
                            <span className="dir-count">
                              {d.closedTrades} {tr('笔', 'trades')}
                            </span>
                          </div>
                          <div className={`dir-pnl ${d.netPnl >= 0 ? 'text-up' : 'text-down'}`}>
                            {formatUSDT(d.netPnl, true)} USDT
                          </div>
                          <div className="dir-metrics">
                            <span>
                              {tr('胜率', 'WR')} <b>{d.winRatePct.toFixed(1)}%</b>
                            </span>
                            <span>
                              PF <b>{fmtRatio(d.profitFactor)}</b>
                            </span>
                            <span>
                              {tr('盈亏比', 'R:R')} <b>{fmtRatio(d.payoffRatio)}</b>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* Holding Duration Attribution */}
                <section className="analytics-panel">
                  <div className="analytics-panel-head">
                    <h3>{tr('持仓时长归因', 'Holding Duration Attribution')}</h3>
                    <span className="analytics-panel-sub">
                      {tr('模拟盘内真实持仓时间', 'Simulated time in trade')}
                    </span>
                  </div>
                  <div className="analytics-hold-list">
                    {data.holdingBuckets.map((b) => {
                      const widthPct = b.closedTrades > 0 ? Math.max(6, (Math.abs(b.netPnl) / maxHoldAbsPnl) * 100) : 0;
                      return (
                        <div key={b.id} className="analytics-hold-row">
                          <div className="hold-meta">
                            <span className="hold-label">
                              {lang === 'en' ? HOLD_LABELS[b.id].en : HOLD_LABELS[b.id].zh}
                            </span>
                            <span className="hold-stats">
                              {b.closedTrades} {tr('笔', 'tr')} ·{' '}
                              {b.closedTrades > 0 ? `${b.winRatePct.toFixed(0)}% WR` : '—'}
                            </span>
                            <span
                              className={`hold-pnl ${
                                b.closedTrades === 0
                                  ? 'kpi-muted'
                                  : b.netPnl >= 0
                                    ? 'text-up'
                                    : 'text-down'
                              }`}
                            >
                              {b.closedTrades > 0 ? formatUSDT(b.netPnl, true) : '0.00'}
                            </span>
                          </div>
                          <div className="hold-bar-track">
                            <div
                              className={`hold-bar-fill ${b.netPnl >= 0 ? 'is-up' : 'is-down'}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* Per-Asset Performance Breakdown */}
              <section className="analytics-panel">
                <div className="analytics-panel-head">
                  <h3>{tr('分标的战绩拆分', 'Performance by Market')}</h3>
                  <span className="analytics-panel-sub">
                    {tr('点击任意品种行可快速筛选', 'Click a market row to filter')}
                  </span>
                </div>
                <div className="analytics-table-wrap">
                  <table className="analytics-table">
                    <thead>
                      <tr>
                        <th>{tr('标的', 'Market')}</th>
                        <th>{tr('场次', 'Sessions')}</th>
                        <th>{tr('平仓笔数', 'Closed')}</th>
                        <th>{tr('交易胜率', 'Win Rate')}</th>
                        <th>{tr('盈利因子', 'Profit Factor')}</th>
                        <th>{tr('场均收益率', 'Avg Return')}</th>
                        <th style={{ textAlign: 'right' }}>{tr('累计净盈亏 (USDT)', 'Net PnL (USDT)')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.bySymbol.map((row) => (
                        <tr
                          key={row.symbol}
                          className={symbolFilter === row.symbol ? 'is-selected' : ''}
                          onClick={() =>
                            setSymbolFilter((prev) => (prev === row.symbol ? 'ALL' : row.symbol))
                          }
                          style={{ cursor: 'pointer' }}
                        >
                          <td>
                            <span className="arch-sym-badge">{row.symbol}</span>
                            <span className="sym-sub-name">
                              {lang === 'en'
                                ? ASSET_SPECS[row.symbol].nameEn
                                : ASSET_SPECS[row.symbol].nameZh}
                            </span>
                          </td>
                          <td className="mono-cell">
                            {row.sessionCount}{' '}
                            <small className="kpi-muted">
                              ({row.profitableSessions} {tr('胜', 'W')})
                            </small>
                          </td>
                          <td className="mono-cell">{row.closedTrades}</td>
                          <td className="mono-cell">{row.winRatePct.toFixed(1)}%</td>
                          <td className="mono-cell">{fmtRatio(row.profitFactor)}</td>
                          <td
                            className={`mono-cell ${row.avgReturnPct >= 0 ? 'text-up' : 'text-down'}`}
                          >
                            {formatPct(row.avgReturnPct)}
                          </td>
                          <td
                            className={`mono-cell ${row.netPnl >= 0 ? 'text-up' : 'text-down'}`}
                            style={{ textAlign: 'right', fontWeight: 700 }}
                          >
                            {formatUSDT(row.netPnl, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
