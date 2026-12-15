import React, { useEffect, useMemo, useState } from 'react';
import { Award, Check, Crosshair, Download, Edit3, Image as ImageIcon, RotateCcw, Trophy, Upload, X } from 'lucide-react';
import { computeSessionAnalytics } from '../engine/analytics';
import {
  loadSavedUsername,
  submitLeaderboardScore,
} from '../data/leaderboardService';
import { getAssetSpec } from '../data/assets';
import { ReplaySession } from '../types/trading';
import {
  formatPct,
  formatPrice,
  formatUSDT,
  formatUTC,
  tradeActionLabel,
} from '../utils/format';
import { downloadShareBlob, generateShareCardBlob } from '../utils/shareCard';
import { useI18n } from '../i18n/I18nContext';
import { ShareResultButton } from './ShareResultButton';

interface SettlementModalProps {
  session: ReplaySession;
  markPrice: number;
  onCloseModal: () => void;
  onBackToLauncher: () => void;
  onRenameSession: (newName: string) => void;
  onOpenLeaderboard: () => void;
  onJumpToTrade: (time: number) => void;
}

export const SettlementModal: React.FC<SettlementModalProps> = ({
  session,
  markPrice,
  onCloseModal,
  onBackToLauncher,
  onRenameSession,
  onOpenLeaderboard,
  onJumpToTrade,
}) => {
  const { lang, tr } = useI18n();
  const [nameInput, setNameInput] = useState<string>(session.name);
  const [justSaved, setJustSaved] = useState<boolean>(false);

  // Leaderboard submission state
  const [username, setUsername] = useState<string>(() => loadSavedUsername());
  const [submittingLb, setSubmittingLb] = useState<boolean>(false);
  const [lbError, setLbError] = useState<string | null>(null);
  const [lbResult, setLbResult] = useState<{ rank: number; totalCount: number } | null>(null);
  const [generatingCard, setGeneratingCard] = useState<boolean>(false);
  const [cardPreview, setCardPreview] = useState<{ blob: Blob; url: string; filename: string } | null>(null);
  const [savedCardOk, setSavedCardOk] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (cardPreview) URL.revokeObjectURL(cardPreview.url);
    };
  }, [cardPreview]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    onRenameSession(nameInput.trim());
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  };
  const stats = useMemo(
    () => computeSessionAnalytics(session, markPrice),
    [session, markPrice]
  );

  const handleOpenCardPreview = async () => {
    if (generatingCard) return;
    setGeneratingCard(true);
    setSavedCardOk(false);
    try {
      const blob = await generateShareCardBlob({
        session,
        stats,
        sessionTitle: nameInput.trim() || session.name,
        username: username.trim() || undefined,
        rank: lbResult?.rank,
        totalRanked: lbResult?.totalCount,
        lang,
      });
      const pctTag = `${stats.returnPct >= 0 ? 'plus' : 'minus'}${Math.abs(stats.returnPct).toFixed(1)}pct`;
      const symSlug = getAssetSpec(session.symbol).symbol.toLowerCase();
      const filename = `trader-trainer-${symSlug}-${pctTag}.png`;
      const url = URL.createObjectURL(blob);
      setCardPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return { blob, url, filename };
      });
    } finally {
      setGeneratingCard(false);
    }
  };

  const handleCloseCardPreview = () => {
    setCardPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    setSavedCardOk(false);
  };

  const handleDownloadPreviewCard = () => {
    if (!cardPreview) return;
    downloadShareBlob(cardPreview.blob, cardPreview.filename);
    setSavedCardOk(true);
    setTimeout(() => setSavedCardOk(false), 2000);
  };

  const durationDays = Math.max(
    1,
    Math.round((session.endTime - session.startTime) / 86400)
  );

  const handleSubmitLeaderboard = async (e: React.FormEvent) => {
    e.preventDefault();
    setLbError(null);
    setSubmittingLb(true);
    const res = await submitLeaderboardScore({
      id: session.id,
      username,
      symbol: getAssetSpec(session.symbol).symbol,
      mode: session.scenarioId ? 'SCENARIO' : 'RANDOM',
      scenarioId: session.scenarioId,
      sessionLabel: nameInput.trim() || session.name,
      durationDays,
      returnPct: stats.returnPct,
      netPnl: stats.netPnl,
      maxDrawdownPct: stats.maxDrawdownPct,
      winRatePct: stats.winRatePct,
      payoffRatio: Number.isFinite(stats.payoffRatio) ? stats.payoffRatio : 0,
      closedTradeCount: stats.closedTradeCount,
      totalExecutions: stats.totalExecutions,
    });
    setSubmittingLb(false);
    if (!res.ok) {
      setLbError(res.error || tr('提交失败，请稍后重试', 'Submission failed, please retry'));
      return;
    }
    setLbResult({ rank: res.rank ?? 1, totalCount: res.totalCount ?? 1 });
  };

  // Build clean SVG path for equity curve
  const chartGeom = useMemo(() => {
    const pts = session.equityHistory;
    const width = 680;
    const height = 160;
    const padX = 16;
    const padY = 18;
    if (pts.length < 2) {
      return { width, height, path: '', baselineY: height / 2, minEq: session.initialCapital, maxEq: session.initialCapital };
    }
    let minEq = session.initialCapital;
    let maxEq = session.initialCapital;
    for (const p of pts) {
      if (p.equity < minEq) minEq = p.equity;
      if (p.equity > maxEq) maxEq = p.equity;
    }
    const span = Math.max(10, maxEq - minEq);
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (width - padX * 2);
    const toY = (eq: number) => height - padY - ((eq - minEq) / span) * (height - padY * 2);

    const path = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)} ${toY(p.equity).toFixed(1)}`)
      .join(' ');
    const baselineY = toY(session.initialCapital);
    return { width, height, path, baselineY, minEq, maxEq };
  }, [session.equityHistory, session.initialCapital]);

  return (
    <div className="modal-backdrop" onClick={onCloseModal}>
      <div className="settlement-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settlement-header">
          <div className="settlement-title">
            <Award size={20} />
            <div>
              <h2>{tr('本局训练复盘结算报告', 'Session Settlement Report')}</h2>
              <span>
                {session.name} · {tr('结算时钟', 'Settled')} {formatUTC(session.currentClock)}
              </span>
            </div>
          </div>
          <div className="settlement-header-actions">
            <button
              type="button"
              className="save-card-btn"
              onClick={handleOpenCardPreview}
              disabled={generatingCard}
              title={tr('生成本局高清战绩图', 'Generate battle card PNG')}
            >
              <ImageIcon size={13} />
              <span>
                {generatingCard
                  ? tr('生成中...', 'Generating...')
                  : tr('生成战绩图', 'Generate Card')}
              </span>
            </button>
            <ShareResultButton
              session={session}
              stats={stats}
              sessionTitle={nameInput.trim() || session.name}
              username={username.trim() || undefined}
              rank={lbResult?.rank}
              totalRanked={lbResult?.totalCount}
              variant="modal"
              title={tr('分享战绩', 'Share')}
            />
            <button
              className="icon-close-btn"
              onClick={onCloseModal}
              title={tr('关闭弹窗继续回看图表', 'Close modal')}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Post-Session Custom Archive Naming */}
        <form className="settlement-rename-bar" onSubmit={handleSaveName}>
          <label>
            <Edit3 size={13} /> {tr('复盘存档命名：', 'Archive Name:')}
          </label>
          <input
            type="text"
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              setJustSaved(false);
            }}
            placeholder={tr(
              '为本次复盘起个名字（如：突破追高复盘 / 顺势纪律局）',
              'Name this session (e.g. Breakout Discipline / Range Fade)'
            )}
          />
          <button type="submit" className={justSaved ? 'saved' : ''}>
            {justSaved ? (
              <>
                <Check size={13} /> {tr('已保存', 'Saved')}
              </>
            ) : (
              tr('保存名称', 'Save Name')
            )}
          </button>
        </form>

        {/* Submit to Online Leaderboard Card */}
        <div className="lb-submit-card">
          <div className="lb-submit-left">
            <Trophy size={17} />
            <div>
              <strong>{tr('提交本局战绩至全网排行榜', 'Submit Score to Global Leaderboard')}</strong>
              <small>
                {stats.totalExecutions === 0
                  ? tr(
                      '本局尚无成交记录，至少成交 1 笔后可参与排名',
                      'No trades executed — execute at least 1 trade to rank'
                    )
                  : tr(
                      '自定义你的交易员昵称，与全网玩家比拼收益率与低回撤稳健度',
                      'Enter a custom trader handle to compete on return & Calmar ratio'
                    )}
              </small>
            </div>
          </div>

          <form className="lb-submit-form" onSubmit={handleSubmitLeaderboard}>
            <input
              type="text"
              maxLength={20}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                setLbError(null);
              }}
              placeholder={tr('输入自定义用户名 (2~20字)', 'Trader handle (2–20 chars)')}
              disabled={stats.totalExecutions === 0 || submittingLb}
            />
            <button
              type="submit"
              className="lb-submit-btn"
              disabled={stats.totalExecutions === 0 || submittingLb}
            >
              <Upload size={13} />{' '}
              {submittingLb
                ? tr('提交中...', 'Submitting...')
                : lbResult
                  ? tr('更新上榜', 'Update')
                  : tr('提交上榜', 'Submit')}
            </button>
            <button
              type="button"
              className="lb-view-btn"
              onClick={onOpenLeaderboard}
            >
              {tr('查看榜单', 'Leaderboard')}
            </button>
          </form>

          {lbError && <div className="lb-inline-error">{lbError}</div>}
          {lbResult && (
            <div className="lb-inline-success">
              {tr(
                `已上榜 · 当前全网收益排名 #${lbResult.rank}（共 ${lbResult.totalCount} 条成绩）`,
                `Ranked #${lbResult.rank} globally out of ${lbResult.totalCount} entries`
              )}
            </div>
          )}
        </div>

        {/* Core KPI Grid */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <small>{tr('最终账户净值', 'Final Equity')}</small>
            <strong>{formatUSDT(stats.finalEquity)} USDT</strong>
            <span className={stats.netPnl >= 0 ? 'text-up' : 'text-down'}>
              {tr('净盈亏', 'Net PnL')} {formatUSDT(stats.netPnl, true)} USDT
            </span>
          </div>

          <div className="kpi-card">
            <small>{tr('总收益率', 'Total Return')}</small>
            <strong className={stats.returnPct >= 0 ? 'text-up' : 'text-down'}>
              {formatPct(stats.returnPct)}
            </strong>
            <span>
              {tr('初始本金', 'Initial')} {formatUSDT(session.initialCapital)}
            </span>
          </div>

          <div className="kpi-card">
            <small>{tr('最大净值回撤', 'Max Drawdown')}</small>
            <strong className="text-down">-{stats.maxDrawdownPct.toFixed(2)}%</strong>
            <span>{tr('风控稳定性核心指标', 'Risk discipline metric')}</span>
          </div>

          <div className="kpi-card">
            <small>{tr('平仓胜率', 'Win Rate')}</small>
            <strong>{stats.winRatePct.toFixed(1)}%</strong>
            <span>
              {tr(
                `${stats.winCount} 胜 / ${stats.lossCount} 负 (共 ${stats.closedTradeCount} 笔平仓)`,
                `${stats.winCount}W / ${stats.lossCount}L (${stats.closedTradeCount} closed)`
              )}
            </span>
          </div>

          <div className="kpi-card">
            <small>{tr('平均盈亏比 (Payoff)', 'Payoff Ratio')}</small>
            <strong>
              {Number.isFinite(stats.payoffRatio) ? `${stats.payoffRatio.toFixed(2)} : 1` : '∞'}
            </strong>
            <span>
              {tr('均盈', 'Avg W')} {formatUSDT(stats.avgWin)} / {tr('均亏', 'Avg L')}{' '}
              {formatUSDT(stats.avgLoss)}
            </span>
          </div>

          <div className="kpi-card">
            <small>{tr('累计手续费磨损', 'Total Fees')}</small>
            <strong>{formatUSDT(stats.totalFees)} USDT</strong>
            <span>
              {tr(
                `共执行 ${stats.totalExecutions} 次开平仓成交`,
                `${stats.totalExecutions} total executions`
              )}
            </span>
          </div>
        </div>

        {/* Equity Curve */}
        <div className="equity-curve-box">
          <div className="curve-header">
            <span>{tr('资金净值曲线 (Equity Curve)', 'Equity Curve (USDT)')}</span>
            <span>
              {tr('区间极值：', 'Range: ')}
              {formatUSDT(chartGeom.minEq)} ~ {formatUSDT(chartGeom.maxEq)} USDT
            </span>
          </div>
          {chartGeom.path ? (
            <svg
              viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
              className="equity-svg"
            >
              <line
                x1={16}
                y1={chartGeom.baselineY}
                x2={chartGeom.width - 16}
                y2={chartGeom.baselineY}
                stroke="#474d57"
                strokeDasharray="4 4"
                strokeWidth={1}
              />
              <path
                d={chartGeom.path}
                fill="none"
                stroke={stats.netPnl >= 0 ? '#00d084' : '#f04452'}
                strokeWidth={2.2}
              />
            </svg>
          ) : (
            <div className="curve-empty">
              {tr('本局回放时长较短，净值点尚不足以绘制曲线', 'Not enough equity points to plot curve')}
            </div>
          )}
        </div>

        {/* Trade Log with Click-to-Jump on Chart */}
        <div className="settlement-trades-section">
          <div className="curve-header">
            <span>
              {tr(
                '全部成交明细（点击「定位K线」可回到图表查看当时的进出场位置）',
                'Execution Log (click Locate to jump directly to the candle on chart)'
              )}
            </span>
          </div>
          <div className="settlement-trades-scroll">
            {session.trades.length === 0 ? (
              <div className="table-empty">
                {tr('本局未产生任何交易', 'No trades executed in this session')}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('时间', 'Time')}</th>
                    <th>{tr('动作', 'Action')}</th>
                    <th>{tr('成交价', 'Price')}</th>
                    <th>{tr('数量', 'Size')}</th>
                    <th>{tr('手续费', 'Fee')}</th>
                    <th>{tr('已实现净盈亏', 'Realized PnL')}</th>
                    <th>{tr('定位', 'Chart')}</th>
                  </tr>
                </thead>
                <tbody>
                  {session.trades.map((t) => (
                    <tr key={t.id}>
                      <td>{formatUTC(t.time)}</td>
                      <td>
                        <span
                          className={`side-pill ${
                            t.side === 'LONG' ? 'pill-long' : 'pill-short'
                          }`}
                        >
                          {tradeActionLabel(t.action, t.side, lang)}
                        </span>
                      </td>
                      <td>{formatPrice(t.price)}</td>
                      <td>{t.size} BTC</td>
                      <td>{formatUSDT(t.fee)}</td>
                      <td
                        className={
                          t.realizedPnl > 0 ? 'text-up' : t.realizedPnl < 0 ? 'text-down' : ''
                        }
                      >
                        {formatUSDT(t.realizedPnl, true)} USDT
                      </td>
                      <td>
                        <button
                          className="table-inline-btn"
                          onClick={() => {
                            onCloseModal();
                            onJumpToTrade(t.time);
                          }}
                        >
                          <Crosshair size={12} /> {tr('定位K线', 'Locate')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="settlement-footer">
          <button className="secondary-btn" onClick={onCloseModal}>
            {tr('回到图表查看买卖点标记', 'Back to Chart Review')}
          </button>
          <button className="primary-btn" onClick={onBackToLauncher}>
            <RotateCcw size={15} /> {tr('返回首页开启新一局训练', 'New Session')}
          </button>
        </div>
      </div>

      {/* Battle Card Preview Modal: View generated PNG -> Save Locally OR Share */}
      {cardPreview && (
        <div
          className="card-preview-backdrop"
          onClick={(e) => {
            e.stopPropagation();
            handleCloseCardPreview();
          }}
        >
          <div className="card-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="card-preview-header">
              <strong>{tr('战绩图预览', 'Battle Card Preview')}</strong>
              <button
                type="button"
                className="icon-close-btn"
                onClick={handleCloseCardPreview}
                title={tr('关闭预览', 'Close preview')}
              >
                <X size={17} />
              </button>
            </div>

            <div className="card-preview-frame">
              <img
                src={cardPreview.url}
                alt={tr('Trader Trainer 战绩卡', 'Trader Trainer Battle Card')}
                className="card-preview-img"
              />
            </div>

            <div className="card-preview-actions">
              <button
                type="button"
                className={`primary-btn ${savedCardOk ? 'card-saved-ok' : ''}`}
                onClick={handleDownloadPreviewCard}
              >
                {savedCardOk ? <Check size={14} /> : <Download size={14} />}
                <span>
                  {savedCardOk
                    ? tr('已保存到本地', 'Saved')
                    : tr('保存到本地', 'Save Image')}
                </span>
              </button>

              <ShareResultButton
                session={session}
                stats={stats}
                sessionTitle={nameInput.trim() || session.name}
                username={username.trim() || undefined}
                rank={lbResult?.rank}
                totalRanked={lbResult?.totalCount}
                variant="button"
                label={tr('分享', 'Share')}
                title={tr('分享到社交平台', 'Share to social platforms')}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
