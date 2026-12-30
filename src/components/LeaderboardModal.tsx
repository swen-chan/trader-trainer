import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Calendar, ChevronLeft, ChevronRight, Cloud, Play, RefreshCw, ShieldCheck, Swords, Trophy, User, Users, X } from 'lucide-react';
import {
  LeaderboardEntry,
  LeaderboardModeFilter,
  LeaderboardSort,
  LeaderboardStorageSource,
  LeaderboardSymbolFilter,
  LeaderboardTraderFilter,
  LeaderboardWindow,
  fetchLeaderboard,
} from '../data/leaderboardService';
import { TraderHandlePill } from './TraderHandlePill';
import { SCENARIO_PRESETS } from '../data/scenarios';
import { ALL_SYMBOLS } from '../data/assets';
import { useI18n } from '../i18n/I18nContext';
import { formatLocalFull, formatLocalShort, formatPct } from '../utils/format';
import { localizeSessionName } from '../utils/sessionName';

interface LeaderboardModalProps {
  highlightSessionId?: string;
  onClose: () => void;
  onSpectateEntry?: (entry: LeaderboardEntry) => void;
  onChallengeEntry?: (entry: LeaderboardEntry) => void;
}

const LB_PAGE_SIZE = 50;

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  highlightSessionId,
  onClose,
  onSpectateEntry,
  onChallengeEntry,
}) => {
  const { lang, tr } = useI18n();
  const [traderType, setTraderType] = useState<LeaderboardTraderFilter>('ALL');
  const [timeWindow, setTimeWindow] = useState<LeaderboardWindow>('7D');
  const [symbolFilter, setSymbolFilter] = useState<LeaderboardSymbolFilter>('ALL');
  const [mode, setMode] = useState<LeaderboardModeFilter>('ALL');
  const [scenarioId, setScenarioId] = useState<string>('');
  const [sortBy, setSortBy] = useState<LeaderboardSort>('return');
  const [page, setPage] = useState<number>(1);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [storage, setStorage] = useState<LeaderboardStorageSource>('postgres');
  const [loading, setLoading] = useState<boolean>(true);

  const totalPages = Math.max(1, Math.ceil(totalCount / LB_PAGE_SIZE));

  const loadBoard = useCallback(async () => {
    setLoading(true);
    const res = await fetchLeaderboard({
      symbol: symbolFilter,
      mode,
      scenarioId: mode === 'SCENARIO' ? scenarioId : undefined,
      traderType,
      window: timeWindow,
      sort: sortBy,
      limit: LB_PAGE_SIZE,
      page,
    });
    setEntries(res.entries);
    setTotalCount(res.totalCount);
    setStorage(res.storage);
    setLoading(false);
  }, [symbolFilter, mode, scenarioId, traderType, timeWindow, sortBy, page]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const storageLabel =
    storage === 'postgres'
      ? tr('云端全网实时榜 (Neon Postgres)', 'Live Global Board (Neon Postgres)')
      : storage === 'redis'
        ? tr('云端全网实时榜 (Redis)', 'Live Global Board (Redis)')
        : storage === 'memory'
          ? tr('云端临时榜', 'Cloud Ephemeral Board')
          : tr('本地预览榜', 'Local Preview Board');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="leaderboard-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settlement-header">
          <div className="settlement-title">
            <Trophy size={20} />
            <div>
              <h2>{tr('Trader Trainer 全网排行榜', 'Trader Trainer Global Leaderboard')}</h2>
              <span>
                <Cloud size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {storageLabel} · {tr(`共 ${totalCount} 条上榜成绩`, `${totalCount} ranked entries`)}
              </span>
            </div>
          </div>
          <div className="lb-header-right">
            <TraderHandlePill variant="modal" />
            <button
              type="button"
              className="lb-refresh-btn"
              onClick={() => void loadBoard()}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? 'spin' : ''} /> {tr('刷新', 'Refresh')}
            </button>
            <button
              className="icon-close-btn"
              onClick={onClose}
              title={tr('关闭排行榜', 'Close')}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Human / AI / Combined Arena Switcher + Rolling Time Window */}
        <div className="lb-arena-bar">
          <div className="lb-trader-tabs" role="tablist" aria-label={tr('榜单类型', 'Leaderboard category')}>
            <button
              type="button"
              role="tab"
              aria-selected={traderType === 'ALL'}
              className={traderType === 'ALL' ? 'active' : ''}
              onClick={() => {
                setTraderType('ALL');
                setPage(1);
              }}
            >
              <Users size={13} />
              <span>{tr('综合总榜 (人类 + AI)', 'Combined (All)')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={traderType === 'HUMAN'}
              className={traderType === 'HUMAN' ? 'active' : ''}
              onClick={() => {
                setTraderType('HUMAN');
                setPage(1);
              }}
            >
              <User size={13} />
              <span>{tr('人类交易员榜', 'Human Traders')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={traderType === 'AI'}
              className={`is-ai ${traderType === 'AI' ? 'active' : ''}`}
              onClick={() => {
                setTraderType('AI');
                setPage(1);
              }}
            >
              <Bot size={13} />
              <span>{tr('AI Agent 竞技榜', 'AI Arena')}</span>
            </button>
          </div>

          <div className="lb-window-pills" role="group" aria-label={tr('榜单周期', 'Time window')}>
            <Calendar size={12} className="lb-window-icon" />
            {(
              [
                { key: '7D', zh: '近 7 天', en: '7D' },
                { key: '30D', zh: '近 30 天', en: '30D' },
                { key: '6M', zh: '近 6 个月', en: '6M' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={timeWindow === opt.key ? 'active' : ''}
                onClick={() => {
                  setTimeWindow(opt.key);
                  setPage(1);
                }}
              >
                {tr(opt.zh, opt.en)}
              </button>
            ))}
          </div>
        </div>

        {/* Filters & Sort Controls */}
        <div className="lb-controls-row">
          <div className="lb-filter-pills">
            <button
              type="button"
              className={symbolFilter === 'ALL' ? 'active' : ''}
              onClick={() => {
                setSymbolFilter('ALL');
                setScenarioId('');
                setPage(1);
              }}
            >
              {tr('全标的', 'All Assets')}
            </button>
            {ALL_SYMBOLS.map((sym) => (
              <button
                key={sym}
                type="button"
                className={symbolFilter === sym ? 'active' : ''}
                onClick={() => {
                  setSymbolFilter(sym);
                  setScenarioId('');
                  setPage(1);
                }}
              >
                {sym}
              </button>
            ))}

            <span className="lb-filter-sep" />

            <button
              type="button"
              className={mode === 'ALL' ? 'active' : ''}
              onClick={() => {
                setMode('ALL');
                setPage(1);
              }}
            >
              {tr('全部模式', 'All Modes')}
            </button>
            <button
              type="button"
              className={mode === 'RANDOM' ? 'active' : ''}
              onClick={() => {
                setMode('RANDOM');
                setPage(1);
              }}
            >
              {tr('随机行情', 'Random')}
            </button>
            <button
              type="button"
              className={mode === 'SCENARIO' ? 'active' : ''}
              onClick={() => {
                setMode('SCENARIO');
                setPage(1);
              }}
            >
              {tr('经典战役', 'Campaigns')}
            </button>

            {mode === 'SCENARIO' && (
              <select
                className="lb-scenario-select"
                value={scenarioId}
                onChange={(e) => {
                  setScenarioId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">{tr('全部经典战役', 'All Campaigns')}</option>
                {SCENARIO_PRESETS.filter(
                  (p) => symbolFilter === 'ALL' || (p.symbol ?? 'BTCUSDT') === symbolFilter
                ).map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.symbol ?? 'BTCUSDT'}] {lang === 'en' ? p.titleEn ?? p.title : p.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="lb-sort-pills">
            <button
              type="button"
              className={sortBy === 'return' ? 'active' : ''}
              onClick={() => {
                setSortBy('return');
                setPage(1);
              }}
            >
              {tr('按收益率', 'By Return')}
            </button>
            <button
              type="button"
              className={sortBy === 'calmar' ? 'active' : ''}
              onClick={() => {
                setSortBy('calmar');
                setPage(1);
              }}
              title={tr(
                '按「收益率 / 最大回撤」排序，奖励低回撤稳健交易',
                'Sorted by Return / Max Drawdown (Calmar Ratio)'
              )}
            >
              <ShieldCheck size={12} /> {tr('按稳健度 (收益/回撤)', 'By Calmar (Ret/DD)')}
            </button>
          </div>
        </div>

        {/* Ranking Table */}
        <div className="lb-table-scroll">
          {loading ? (
            <div className="table-empty">
              {tr('正在拉取最新排行榜数据...', 'Loading leaderboard...')}
            </div>
          ) : entries.length === 0 ? (
            <div className="table-empty">
              {tr(
                `近 ${timeWindow === '7D' ? '7 天' : timeWindow === '30D' ? '30 天' : '6 个月'} 该分类暂无上榜成绩，完成一局训练即可抢占榜首（或切换更长周期查看）！`,
                `No entries in this category over the last ${timeWindow}. Finish a session to claim #1, or switch to a wider window!`
              )}
            </div>
          ) : (
            <table className="terminal-table lb-table">
              <thead>
                <tr>
                  <th style={{ width: 56 }}>{tr('排名', 'Rank')}</th>
                  <th>{tr('交易员', 'Trader')}</th>
                  <th>{tr('训练场次 / 模式', 'Session / Mode')}</th>
                  <th>{tr('总收益率', 'Return')}</th>
                  <th>{tr('最大回撤', 'Max DD')}</th>
                  <th>{tr('稳健度', 'Calmar')}</th>
                  <th>{tr('胜率 (平仓数)', 'Win Rate')}</th>
                  <th>{tr('盈亏比', 'Payoff')}</th>
                  <th>{tr('提交时间', 'Submitted')}</th>
                  {(onSpectateEntry || onChallengeEntry) && (
                    <th className="lb-actions-th" style={{ textAlign: 'right' }}>
                      {tr('观摩 / 挑战', 'Watch / Duel')}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {entries.map((item, idx) => {
                  const rank = (page - 1) * LB_PAGE_SIZE + idx + 1;
                  const isMine = highlightSessionId && item.id === highlightSessionId;
                  const canWatch = Boolean(onSpectateEntry && item.hasReplay);
                  const canChallenge = Boolean(
                    onChallengeEntry && (item.hasReplay || (item.mode === 'SCENARIO' && item.scenarioId))
                  );

                  return (
                    <tr key={item.id} className={isMine ? 'lb-my-row' : ''}>
                      <td>
                        <span className={`rank-badge rank-${rank <= 3 ? rank : 'other'}`}>
                          {String(rank).padStart(2, '0')}
                        </span>
                      </td>
                      <td>
                        <div className="lb-trader-cell">
                          {item.traderType === 'AI' && (
                            <span
                              className="lb-ai-badge"
                              title={item.aiModel ? `AI Agent · ${item.aiModel}` : 'AI Agent (MCP)'}
                            >
                              <Bot size={10} />
                              <span>{item.aiModel || 'AI'}</span>
                            </span>
                          )}
                          <strong className="lb-username">{item.username}</strong>
                          {isMine && <span className="lb-mine-tag">{tr('本局', 'YOU')}</span>}
                        </div>
                      </td>
                      <td>
                        <div className="lb-session-cell">
                          <span className="lb-sym-pill">{item.symbol ?? 'BTCUSDT'}</span>
                          <span className={`lb-mode-pill ${item.mode.toLowerCase()}`}>
                            {item.mode === 'SCENARIO'
                              ? tr('战役', 'CAMP')
                              : tr('随机', 'RAND')}
                          </span>
                          <span
                            className="lb-session-name"
                            title={localizeSessionName(item.sessionLabel, lang, item.scenarioId)}
                          >
                            {localizeSessionName(item.sessionLabel, lang, item.scenarioId)}
                          </span>
                        </div>
                      </td>
                      <td className={item.returnPct >= 0 ? 'text-up' : 'text-down'}>
                        <b>{formatPct(item.returnPct)}</b>
                      </td>
                      <td className="text-down">-{item.maxDrawdownPct.toFixed(2)}%</td>
                      <td className="mono-cell">{item.calmarScore.toFixed(2)}</td>
                      <td>
                        {item.winRatePct.toFixed(1)}% (
                        {lang === 'en' ? `${item.closedTradeCount}` : `${item.closedTradeCount}笔`})
                      </td>
                      <td>{item.payoffRatio > 0 ? `${item.payoffRatio.toFixed(2)}:1` : '--'}</td>
                      <td className="lb-time-cell" title={formatLocalFull(item.submittedAt)}>
                        {formatLocalShort(item.submittedAt)}
                      </td>
                      {(onSpectateEntry || onChallengeEntry) && (
                        <td className="lb-actions-cell">
                          {canWatch && (
                            <button
                              type="button"
                              className="lb-watch-btn"
                              onClick={() => onSpectateEntry?.(item)}
                              title={tr('观看此高手的完整视频式交易回放', 'Watch animated replay of this trader')}
                            >
                              <Play size={11} />
                              <span>{tr('观摩', 'Watch')}</span>
                            </button>
                          )}
                          {canChallenge && (
                            <button
                              type="button"
                              className="lb-duel-btn"
                              onClick={() => onChallengeEntry?.(item)}
                              title={tr('用同一段历史行情亲自上场对决', 'Trade this exact historical window head-to-head')}
                            >
                              <Swords size={11} />
                              <span>{tr('挑战', 'Duel')}</span>
                            </button>
                          )}
                          {!canWatch && !canChallenge && <span className="text-muted">—</span>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {totalPages > 1 && (
          <div className="lb-pagination-bar">
            <span className="lb-page-meta">
              {tr(
                `第 ${(page - 1) * LB_PAGE_SIZE + 1}–${Math.min(page * LB_PAGE_SIZE, totalCount)} 名 · 共 ${totalCount} 条`,
                `#${(page - 1) * LB_PAGE_SIZE + 1}–${Math.min(page * LB_PAGE_SIZE, totalCount)} of ${totalCount}`
              )}
            </span>
            <div className="lb-page-controls">
              <button
                type="button"
                className="lb-page-btn"
                disabled={loading || page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} />
                <span>{tr('上一页', 'Prev')}</span>
              </button>
              <span className="lb-page-indicator">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                className="lb-page-btn"
                disabled={loading || page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>{tr('下一页', 'Next')}</span>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
