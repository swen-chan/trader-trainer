import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Bot, Calendar, ChevronLeft, ChevronRight, Cloud, Lock, Play, RefreshCw, ShieldCheck, Swords, Trophy, User, Users, X, Zap } from 'lucide-react';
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
import {
  DAILY_MAX_ATTEMPTS,
  getDailyAttemptSnapshot,
  getDailyChallengeForDate,
  getTodayDailyKey,
} from '../data/dailyChallenge';
import { TraderHandlePill } from './TraderHandlePill';
import { SCENARIO_PRESETS } from '../data/scenarios';
import { ALL_SYMBOLS } from '../data/assets';
import { useI18n } from '../i18n/I18nContext';
import { ReplaySession } from '../types/trading';
import { formatLocalFull, formatLocalShort, formatPct } from '../utils/format';
import { localizeSessionName } from '../utils/sessionName';

interface LeaderboardModalProps {
  initialTab?: 'GLOBAL' | 'DAILY';
  savedSessions?: ReplaySession[];
  highlightSessionId?: string;
  onStartDailyChallenge?: () => void;
  onClose: () => void;
  onSpectateEntry?: (entry: LeaderboardEntry) => void;
  onChallengeEntry?: (entry: LeaderboardEntry) => void;
}

const LB_PAGE_SIZE = 50;

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  initialTab = 'GLOBAL',
  savedSessions = [],
  highlightSessionId,
  onStartDailyChallenge,
  onClose,
  onSpectateEntry,
  onChallengeEntry,
}) => {
  const { lang, tr } = useI18n();
  const [boardScope, setBoardScope] = useState<'GLOBAL' | 'DAILY'>(initialTab);
  const [traderType, setTraderType] = useState<LeaderboardTraderFilter>('ALL');
  const [timeWindow, setTimeWindow] = useState<LeaderboardWindow>('7D');
  const [symbolFilter, setSymbolFilter] = useState<LeaderboardSymbolFilter>('ALL');
  const [mode, setMode] = useState<LeaderboardModeFilter>('ALL');
  const [scenarioId, setScenarioId] = useState<string>('');
  const [sortBy, setSortBy] = useState<LeaderboardSort>('return');
  const [page, setPage] = useState<number>(1);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [dailyAttemptsCount, setDailyAttemptsCount] = useState<number>(0);
  const [storage, setStorage] = useState<LeaderboardStorageSource>('postgres');
  const [loading, setLoading] = useState<boolean>(true);

  const todayKey = getTodayDailyKey();
  const dailyInfo = useMemo(() => getDailyChallengeForDate(todayKey), [todayKey]);
  const dailySnapshot = useMemo(
    () => getDailyAttemptSnapshot(todayKey, savedSessions),
    [todayKey, savedSessions]
  );
  const ownSessionIds = useMemo(
    () => new Set(savedSessions.map((s) => s.id)),
    [savedSessions]
  );
  const allDailyAttemptsExhausted =
    dailySnapshot.attemptsRemaining <= 0 && !dailySnapshot.activeSession;

  const totalPages = Math.max(1, Math.ceil(totalCount / LB_PAGE_SIZE));

  const loadBoard = useCallback(async () => {
    setLoading(true);
    const res =
      boardScope === 'DAILY'
        ? await fetchLeaderboard({
            mode: 'ALL',
            traderType,
            dailyDate: todayKey,
            sort: sortBy,
            limit: LB_PAGE_SIZE,
            page,
          })
        : await fetchLeaderboard({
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
    if (res.dailyAttemptsCount !== undefined) {
      setDailyAttemptsCount(res.dailyAttemptsCount);
    }
    setStorage(res.storage);
    setLoading(false);
  }, [boardScope, todayKey, symbolFilter, mode, scenarioId, traderType, timeWindow, sortBy, page]);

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
            <button
              type="button"
              className={`is-daily ${boardScope === 'DAILY' ? 'active' : ''}`}
              onClick={() => {
                setBoardScope('DAILY');
                setPage(1);
              }}
            >
              <Zap size={11} />
              <span>{tr('今日挑战', 'Daily')}</span>
            </button>
            <span className="lb-window-sep" aria-hidden="true" />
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
                className={boardScope === 'GLOBAL' && timeWindow === opt.key ? 'active' : ''}
                onClick={() => {
                  setBoardScope('GLOBAL');
                  setTimeWindow(opt.key);
                  setPage(1);
                }}
              >
                {tr(opt.zh, opt.en)}
              </button>
            ))}
          </div>
        </div>

        {/* Daily Challenge Dedicated Context Strip */}
        {boardScope === 'DAILY' && (
          <div className="lb-daily-banner">
            <div className="lb-daily-banner-info">
              <div className="lb-daily-banner-top">
                <span className="lb-daily-tag">
                  <Zap size={11} />
                  {tr(
                    `今日挑战 #${dailyInfo.issueNumber} · ${dailyInfo.dateKey}`,
                    `DAILY #${dailyInfo.issueNumber} · ${dailyInfo.dateKey}`
                  )}
                </span>
                <span className="lb-daily-asset">
                  {dailyInfo.symbol} · {tr(`${dailyInfo.durationDays}D 盲测`, `${dailyInfo.durationDays}D BLIND`)}
                </span>
                <span className="lb-daily-count">
                  {tr(
                    `今日已完赛 ${dailyAttemptsCount} 场 · ${totalCount} 位上榜`,
                    `${dailyAttemptsCount} runs completed · ${totalCount} ranked`
                  )}
                </span>
              </div>
              <div className="lb-daily-banner-sub">
                {tr(
                  `统一规则（双向 · 滑点 · 等比 100）· 每人每日限 ${DAILY_MAX_ATTEMPTS} 次，榜单自动保留当日最佳成绩`,
                  `Locked fair rules (Hedge · Slippage · Base 100) · Max ${DAILY_MAX_ATTEMPTS} attempts/day · Best run ranked`
                )}
              </div>
            </div>
            {onStartDailyChallenge && (
              <button
                type="button"
                className={`lb-daily-play-btn ${
                  dailySnapshot.attemptsRemaining <= 0 && !dailySnapshot.activeSession ? 'is-done' : ''
                }`}
                disabled={dailySnapshot.attemptsRemaining <= 0 && !dailySnapshot.activeSession}
                onClick={onStartDailyChallenge}
              >
                <span>
                  {dailySnapshot.activeSession
                    ? tr('继续今日挑战', 'Resume Daily')
                    : dailySnapshot.attemptsRemaining <= 0
                      ? tr(`今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 已完赛`, `${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} Used`)
                      : dailySnapshot.attemptsUsed > 0
                        ? tr(
                            `再战第 ${dailySnapshot.attemptsUsed + 1}/${DAILY_MAX_ATTEMPTS} 次`,
                            `Retry ${dailySnapshot.attemptsUsed + 1}/${DAILY_MAX_ATTEMPTS}`
                          )
                        : tr('立即参战', 'Play Today')}
                </span>
                {(dailySnapshot.activeSession || dailySnapshot.attemptsRemaining > 0) && (
                  <ArrowRight size={12} />
                )}
              </button>
            )}
          </div>
        )}

        {/* Filters & Sort Controls */}
        <div className="lb-controls-row">
          {boardScope === 'GLOBAL' ? (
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
          ) : (
            <div className="lb-daily-spoiler-note">
              {allDailyAttemptsExhausted
                ? tr(
                    `你已用完今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次机会，已解锁全部高手录像观摩。`,
                    `All ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} daily attempts finished — all replays unlocked.`
                  )
                : dailySnapshot.hasCompletedToday
                  ? tr(
                      `公平护栏：用完今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次机会后解锁他人回放（本人的已完成记录可随时回放）。`,
                      `Fair-play lock: others’ replays unlock after all ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} attempts (your own runs stay watchable).`
                    )
                  : tr(
                      `防剧透保护：完成第 1 次挑战揭晓事件名，用完今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次机会后解锁他人回放观摩。`,
                      `Anti-spoiler: finish Attempt 1 to reveal event title; finish all ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} attempts to watch others’ replays.`
                    )}
            </div>
          )}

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
              {boardScope === 'DAILY'
                ? tr(
                    `今日挑战（${dailyInfo.dateKey} · ${dailyInfo.symbol}）虚位以待，立即开打抢占今日榜首！`,
                    `Today’s Daily Challenge (${dailyInfo.dateKey} · ${dailyInfo.symbol}) has no entries yet — jump in to claim #1!`
                  )
                : tr(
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
                  const isMine = Boolean(
                    (highlightSessionId && item.id === highlightSessionId) ||
                      ownSessionIds.has(item.id)
                  );
                  const isTodaysDailyEntry =
                    boardScope === 'DAILY' || item.dailyDate === todayKey;
                  const hideDailyTitle =
                    isTodaysDailyEntry && !dailySnapshot.hasCompletedToday;
                  const lockOthersDailyReplay =
                    isTodaysDailyEntry && !isMine && !allDailyAttemptsExhausted;
                  const canWatch = Boolean(
                    onSpectateEntry && item.hasReplay && !lockOthersDailyReplay
                  );
                  const canChallenge = Boolean(
                    onChallengeEntry &&
                      !hideDailyTitle &&
                      boardScope !== 'DAILY' &&
                      !isTodaysDailyEntry &&
                      (item.hasReplay || (item.mode === 'SCENARIO' && item.scenarioId))
                  );
                  const displaySessionLabel = hideDailyTitle
                    ? tr(
                        `今日盲测挑战 · ${item.symbol ?? dailyInfo.symbol}`,
                        `Today’s Blind Challenge · ${item.symbol ?? dailyInfo.symbol}`
                      )
                    : localizeSessionName(item.sessionLabel, lang, item.scenarioId);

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
                          <span
                            className={`lb-mode-pill ${
                              item.dailyDate ? 'daily' : item.mode.toLowerCase()
                            }`}
                          >
                            {item.dailyDate
                              ? tr('每日', 'DAILY')
                              : item.mode === 'SCENARIO'
                                ? tr('战役', 'CAMP')
                                : tr('随机', 'RAND')}
                          </span>
                          <span className="lb-session-name" title={displaySessionLabel}>
                            {displaySessionLabel}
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
                              title={
                                isMine
                                  ? tr('回放你本局的完整视频式交易录像', 'Watch animated replay of your own run')
                                  : tr('观看此高手的完整视频式交易回放', 'Watch animated replay of this trader')
                              }
                            >
                              <Play size={11} />
                              <span>{isMine ? tr('我的回放', 'My Replay') : tr('观摩', 'Watch')}</span>
                            </button>
                          )}
                          {lockOthersDailyReplay && item.hasReplay && (
                            <span
                              className="lb-replay-locked-pill"
                              title={tr(
                                `用完今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次每日挑战机会后解锁观摩他人回放`,
                                `Finish all ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} daily attempts to unlock others’ replays`
                              )}
                            >
                              <Lock size={10} />
                              <span>
                                {tr(`${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 解锁`, `${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} to watch`)}
                              </span>
                            </span>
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
                          {!canWatch && !canChallenge && !(lockOthersDailyReplay && item.hasReplay) && (
                            <span className="text-muted">—</span>
                          )}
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
