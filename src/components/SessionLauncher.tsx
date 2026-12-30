import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  Cloud,
  Download,
  LogIn,
  LogOut,
  Menu,
  Pencil,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CHRISTMAS_EDITION } from '../config/seasonalTheme';
import { ALL_SYMBOLS, ASSET_SPECS, getAssetSpec } from '../data/assets';
import { loadMarketDataset } from '../data/binanceService';
import { fetchLeaderboard, loadSavedUsername } from '../data/leaderboardService';
import {
  DAILY_CHALLENGE_RULES,
  DAILY_MAX_ATTEMPTS,
  formatDailyCountdown,
  getDailyAttemptSnapshot,
  getDailyChallengeForDate,
  getMsUntilNextDailyReset,
  getTodayDailyKey,
} from '../data/dailyChallenge';
import { trackEvent } from '../data/telemetryService';
import {
  formatRelativeDayClock,
  getScenariosForSymbol,
  loadQuickPlayHistory,
  pickQuickPlayScenario,
  recordQuickPlayHistory,
} from '../data/scenarios';
import { computeArchiveAnalytics } from '../engine/analytics';
import { useI18n } from '../i18n/I18nContext';
import {
  MarketSymbol,
  PositionMode,
  ReplaySession,
  ScenarioPreset,
  Timeframe,
} from '../types/trading';
import { formatPct, formatUSDT, formatUTC } from '../utils/format';
import { localizeSessionName } from '../utils/sessionName';
import { BrandLogo } from './BrandLogo';
import { navigateAppPath } from './LegalLayout';
import { ExportStatementButton } from './ExportStatementButton';
import { ShareResultButton } from './ShareResultButton';
import { SnowOverlay } from './SnowOverlay';
import {
  buildMultiSessionCsv,
  buildStatementFilename,
  buildTradeStatementCsv,
  downloadTextFile,
} from '../utils/tradeExport';

interface SessionLauncherProps {
  savedSessions: ReplaySession[];
  isLoading: boolean;
  loadingPct: number;
  loadingMsg: string;
  onStartNewSession: (config: {
    symbol: MarketSymbol;
    name: string;
    scenarioId?: string;
    isBlindReveal?: boolean;
    dailyChallengeDate?: string;
    dailyAttemptNumber?: number;
    skipCalendarPrompt?: boolean;
    startDate: string;
    endDate: string;
    initialCapital: number;
    pinnedTimeframes: Timeframe[];
    calendarEnabled: boolean;
    positionMode: PositionMode;
    volatilitySlippageEnabled?: boolean;
    indexedPriceEnabled?: boolean;
  }) => void;
  onResumeSession: (session: ReplaySession) => void;
  onWatchArchiveReplay?: (session: ReplaySession) => void;
  onDeleteSession: (id: string) => void;
  onOpenLeaderboard: (initialTab?: 'GLOBAL' | 'DAILY') => void;
  onOpenAnalytics: () => void;
  onOpenMcp: () => void;
}

type LaunchMode = 'RANDOM' | 'SCENARIO';
type YearChoice = 'ALL' | '2019' | '2020' | '2021' | '2022' | '2023' | '2024' | '2025' | '2026';

const YEAR_OPTIONS: { value: YearChoice; label: string; subZh: string; subEn: string }[] = [
  { value: 'ALL', label: 'ALL', subZh: '全部随机', subEn: 'Any Year' },
  { value: '2019', label: '2019', subZh: '筑底', subEn: 'Bottom' },
  { value: '2020', label: '2020', subZh: '减半', subEn: 'Halving' },
  { value: '2021', label: '2021', subZh: '牛市', subEn: 'Bull Run' },
  { value: '2022', label: '2022', subZh: '加息', subEn: 'Bear / Hikes' },
  { value: '2023', label: '2023', subZh: '修复', subEn: 'Recovery' },
  { value: '2024', label: '2024', subZh: 'ETF', subEn: 'Spot ETF' },
  { value: '2025', label: '2025', subZh: '机构', subEn: 'Institutional' },
  { value: '2026', label: '2026', subZh: '最新', subEn: 'Latest' },
];

const DURATION_OPTIONS = [
  { days: 3, code: '3D', labelZh: '3 天 · 短线节奏', labelEn: '3 Days · Scalping' },
  { days: 7, code: '7D', labelZh: '7 天 · 标准一周', labelEn: '7 Days · Standard Week' },
  { days: 14, code: '14D', labelZh: '14 天 · 波段推演', labelEn: '14 Days · Swing Replay' },
  { days: 30, code: '30D', labelZh: '30 天 · 月度周期', labelEn: '30 Days · Full Month' },
];

const DEFAULT_CAPITAL = 10000;
const DEFAULT_PINNED_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

function formatDateYMD(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function pickRandomWindow(
  yearChoice: YearChoice,
  durationDays: number,
  is24x7: boolean
): { start: string; end: string } {
  const latestCapMs = Date.UTC(2026, 11, 10);
  const minMs =
    yearChoice === 'ALL'
      ? Date.UTC(2019, 0, 1)
      : Date.UTC(Number(yearChoice), 0, 1);
  const rawMaxMs =
    yearChoice === 'ALL'
      ? latestCapMs
      : Math.min(latestCapMs, Date.UTC(Number(yearChoice), 11, 31));

  const maxStartMs = Math.max(minMs, rawMaxMs - (durationDays - 1) * 86400 * 1000);
  const spanDays = Math.max(1, Math.floor((maxStartMs - minMs) / 86400000));
  let offsetDays = Math.floor(Math.random() * (spanDays + 1));

  // For Mon–Fri markets (Gold / Nasdaq), nudge Saturday/Sunday starts onto Monday
  if (!is24x7) {
    let candidate = minMs + offsetDays * 86400 * 1000;
    const dow = new Date(candidate).getUTCDay();
    if (dow === 6) candidate = Math.min(maxStartMs, candidate + 2 * 86400 * 1000);
    else if (dow === 0) candidate = Math.min(maxStartMs, candidate + 1 * 86400 * 1000);
    offsetDays = Math.max(0, Math.floor((candidate - minMs) / 86400000));
  }

  const startMs = minMs + offsetDays * 86400 * 1000;
  const endMs = startMs + (durationDays - 1) * 86400 * 1000;
  return {
    start: formatDateYMD(startMs),
    end: formatDateYMD(endMs),
  };
}

export const SessionLauncher: React.FC<SessionLauncherProps> = ({
  savedSessions,
  isLoading,
  loadingPct,
  loadingMsg,
  onStartNewSession,
  onResumeSession,
  onWatchArchiveReplay,
  onDeleteSession,
  onOpenLeaderboard,
  onOpenAnalytics,
  onOpenMcp,
}) => {
  const { lang, setLang, tr } = useI18n();
  const {
    user,
    loading: authLoading,
    syncStatus,
    openAuthModal,
    updateDisplayName,
    logout,
  } = useAuth();
  const [userMenuOpen, setUserMenuOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [editingName, setEditingName] = useState<boolean>(false);
  const [draftName, setDraftName] = useState<string>('');
  const [nameSaving, setNameSaving] = useState<boolean>(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<MarketSymbol>('BTCUSDT');
  const [showCustomPanel, setShowCustomPanel] = useState<boolean>(false);
  const [launchMode, setLaunchMode] = useState<LaunchMode>('SCENARIO');
  const [selectedYear, setSelectedYear] = useState<YearChoice>('ALL');
  const [durationDays, setDurationDays] = useState<number>(7);
  const [oneWayDiscipline, setOneWayDiscipline] = useState<boolean>(false);
  const [volatilitySlippage, setVolatilitySlippage] = useState<boolean>(false);
  const [indexedPrice, setIndexedPrice] = useState<boolean>(false);
  const [exportedAllOk, setExportedAllOk] = useState<boolean>(false);
  const symbolScenarios = useMemo(
    () => getScenariosForSymbol(selectedSymbol),
    [selectedSymbol]
  );
  const [selectedPreset, setSelectedPreset] = useState<ScenarioPreset>(
    () => getScenariosForSymbol('BTCUSDT')[5] ?? getScenariosForSymbol('BTCUSDT')[0]
  );
  const [queuedQuickScenario, setQueuedQuickScenario] = useState<ScenarioPreset>(() =>
    pickQuickPlayScenario('BTCUSDT', loadQuickPlayHistory('BTCUSDT'))
  );
  const prefetchedKeyRef = useRef<Set<string>>(new Set());
  const [savedUsername, setSavedUsername] = useState<string>(() => loadSavedUsername());

  // Daily Challenge live UTC clock, rotation info, attempt state & global completion count
  const [todayKey, setTodayKey] = useState<string>(() => getTodayDailyKey());
  const [dailyCountdown, setDailyCountdown] = useState<string>(() =>
    formatDailyCountdown(getMsUntilNextDailyReset())
  );
  const [dailyGlobalStats, setDailyGlobalStats] = useState<{
    attemptsCount: number;
    tradersCount: number;
  } | null>(null);

  const dailyInfo = useMemo(() => getDailyChallengeForDate(todayKey), [todayKey]);
  const dailySnapshot = useMemo(
    () => getDailyAttemptSnapshot(dailyInfo.dateKey, savedSessions),
    [dailyInfo.dateKey, savedSessions]
  );

  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const nextKey = getTodayDailyKey(now);
      setTodayKey((prev) => (prev === nextKey ? prev : nextKey));
      setDailyCountdown(formatDailyCountdown(getMsUntilNextDailyReset(now)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchLeaderboard({
      mode: 'ALL',
      sort: 'return',
      dailyDate: dailyInfo.dateKey,
      limit: 1,
    })
      .then((res) => {
        if (cancelled) return;
        setDailyGlobalStats({
          attemptsCount: res.dailyAttemptsCount ?? res.totalCount,
          tradersCount: res.totalCount,
        });
      })
      .catch(() => {
        // ignore offline fallback
      });
    return () => {
      cancelled = true;
    };
  }, [dailyInfo.dateKey, savedSessions.length]);

  // Gently pre-warm today's Daily Challenge dataset in background idle time
  useEffect(() => {
    if (isLoading) return;
    const key = `daily_${dailyInfo.dateKey}_${dailyInfo.preset.id}`;
    if (prefetchedKeyRef.current.has(key)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      prefetchedKeyRef.current.add(key);
      const startSec = Math.floor(Date.parse(`${dailyInfo.preset.startDate}T00:00:00Z`) / 1000);
      const endSec = Math.floor(Date.parse(`${dailyInfo.preset.endDate}T23:59:00Z`) / 1000) + 60;
      void loadMarketDataset(startSec, endSec, undefined, dailyInfo.symbol).catch(() => {
        prefetchedKeyRef.current.delete(key);
      });
    }, 2400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dailyInfo, isLoading]);

  const handleStartDailyChallenge = () => {
    if (isLoading) return;
    if (dailySnapshot.activeSession) {
      onResumeSession(dailySnapshot.activeSession);
      return;
    }
    if (dailySnapshot.attemptsRemaining <= 0) {
      onOpenLeaderboard('DAILY');
      return;
    }
    const attemptNo = dailySnapshot.attemptsUsed + 1;
    onStartNewSession({
      symbol: dailyInfo.symbol,
      name:
        lang === 'en'
          ? dailyInfo.preset.titleEn ?? dailyInfo.preset.title
          : dailyInfo.preset.title,
      scenarioId: dailyInfo.preset.id,
      isBlindReveal: DAILY_CHALLENGE_RULES.isBlindReveal,
      dailyChallengeDate: dailyInfo.dateKey,
      dailyAttemptNumber: attemptNo,
      skipCalendarPrompt: true,
      startDate: dailyInfo.preset.startDate,
      endDate: dailyInfo.preset.endDate,
      initialCapital: DAILY_CHALLENGE_RULES.initialCapital,
      pinnedTimeframes: DEFAULT_PINNED_TIMEFRAMES,
      calendarEnabled: DAILY_CHALLENGE_RULES.calendarEnabled,
      positionMode: DAILY_CHALLENGE_RULES.positionMode,
      volatilitySlippageEnabled: DAILY_CHALLENGE_RULES.volatilitySlippageEnabled,
      indexedPriceEnabled: DAILY_CHALLENGE_RULES.indexedPriceEnabled,
    });
  };

  useEffect(() => {
    if (user?.displayName) {
      setSavedUsername(user.displayName);
    } else {
      setSavedUsername(loadSavedUsername());
    }
  }, [user?.displayName]);

  useEffect(() => {
    const onHandleSync = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (typeof next === 'string' && next.trim().length >= 2) {
        setSavedUsername(next.trim());
      }
    };
    window.addEventListener('tt:trader-handle-changed', onHandleSync);
    return () => window.removeEventListener('tt:trader-handle-changed', onHandleSync);
  }, []);

  useEffect(() => {
    if (!userMenuOpen && !mobileMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (userMenuOpen && userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
        setEditingName(false);
        setNameError(null);
      }
      if (mobileMenuOpen && mobileMenuRef.current && !mobileMenuRef.current.contains(e.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [userMenuOpen, mobileMenuOpen]);

  const handleSaveCloudName = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (trimmed.length < 2) {
      setNameError(tr('昵称至少 2 个字符', 'At least 2 characters'));
      return;
    }
    setNameSaving(true);
    setNameError(null);
    const err = await updateDisplayName(trimmed);
    setNameSaving(false);
    if (err) {
      setNameError(err);
      return;
    }
    setSavedUsername(trimmed);
    setEditingName(false);
  };
  const activeSpec = ASSET_SPECS[selectedSymbol];
  const quickPlaySpanRange = useMemo(() => {
    let minDays = Infinity;
    let maxDays = 0;
    for (const preset of symbolScenarios) {
      const startMs = Date.parse(`${preset.startDate}T00:00:00Z`);
      const endMs = Date.parse(`${preset.endDate}T00:00:00Z`);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
      const days = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
      if (days < minDays) minDays = days;
      if (days > maxDays) maxDays = days;
    }
    if (!Number.isFinite(minDays) || maxDays <= 0) {
      return { minDays: 7, maxDays: 7 };
    }
    return { minDays, maxDays };
  }, [symbolScenarios]);

  const handleSelectSymbol = (sym: MarketSymbol) => {
    setSelectedSymbol(sym);
    const list = getScenariosForSymbol(sym);
    if (list.length > 0) {
      setSelectedPreset(sym === 'BTCUSDT' ? list[5] ?? list[0] : list[0]);
    }
    setQueuedQuickScenario(pickQuickPlayScenario(sym, loadQuickPlayHistory(sym)));
  };

  // Gently pre-warm the queued Quick Play scenario into IndexedDB during home idle time
  useEffect(() => {
    if (isLoading || !queuedQuickScenario) return;
    const key = `${selectedSymbol}_${queuedQuickScenario.id}`;
    if (prefetchedKeyRef.current.has(key)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      prefetchedKeyRef.current.add(key);
      const startSec = Math.floor(Date.parse(`${queuedQuickScenario.startDate}T00:00:00Z`) / 1000);
      const endSec = Math.floor(Date.parse(`${queuedQuickScenario.endDate}T23:59:00Z`) / 1000) + 60;
      void loadMarketDataset(startSec, endSec, undefined, selectedSymbol).catch(() => {
        prefetchedKeyRef.current.delete(key);
      });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedSymbol, queuedQuickScenario, isLoading]);

  const handleQuickPlay = () => {
    if (isLoading) return;
    const preset =
      queuedQuickScenario && (queuedQuickScenario.symbol ?? 'BTCUSDT') === selectedSymbol
        ? queuedQuickScenario
        : pickQuickPlayScenario(selectedSymbol, loadQuickPlayHistory(selectedSymbol));
    recordQuickPlayHistory(selectedSymbol, preset.id);
    onStartNewSession({
      symbol: selectedSymbol,
      name: lang === 'en' ? preset.titleEn ?? preset.title : preset.title,
      scenarioId: preset.id,
      isBlindReveal: true,
      skipCalendarPrompt: true,
      startDate: preset.startDate,
      endDate: preset.endDate,
      initialCapital: DEFAULT_CAPITAL,
      pinnedTimeframes: DEFAULT_PINNED_TIMEFRAMES,
      calendarEnabled: false,
      positionMode: oneWayDiscipline ? 'ONE_WAY' : 'HEDGE',
      volatilitySlippageEnabled: volatilitySlippage,
      indexedPriceEnabled: indexedPrice,
    });
  };

  const handleEnter = (e: React.FormEvent) => {
    e.preventDefault();
    if (launchMode === 'RANDOM') {
      const picked = pickRandomWindow(selectedYear, durationDays, activeSpec.is24x7);
      const yearLabel =
        lang === 'en'
          ? selectedYear === 'ALL'
            ? 'Random'
            : `${selectedYear} Random`
          : selectedYear === 'ALL'
            ? '全历史随机'
            : `${selectedYear}年随机`;
      const spanSuffix = lang === 'en' ? `${durationDays}D` : `${durationDays}天`;
      onStartNewSession({
        symbol: selectedSymbol,
        name: `${activeSpec.shortLabel} · ${yearLabel} · ${picked.start} (${spanSuffix})`,
        startDate: picked.start,
        endDate: picked.end,
        initialCapital: DEFAULT_CAPITAL,
        pinnedTimeframes: DEFAULT_PINNED_TIMEFRAMES,
        calendarEnabled: false,
        positionMode: oneWayDiscipline ? 'ONE_WAY' : 'HEDGE',
        volatilitySlippageEnabled: volatilitySlippage,
        indexedPriceEnabled: indexedPrice,
      });
    } else {
      const preset =
        symbolScenarios.find((s) => s.id === selectedPreset.id) ?? symbolScenarios[0];
      onStartNewSession({
        symbol: selectedSymbol,
        name: lang === 'en' ? preset.titleEn ?? preset.title : preset.title,
        scenarioId: preset.id,
        startDate: preset.startDate,
        endDate: preset.endDate,
        initialCapital: DEFAULT_CAPITAL,
        pinnedTimeframes: DEFAULT_PINNED_TIMEFRAMES,
        calendarEnabled: false,
        positionMode: oneWayDiscipline ? 'ONE_WAY' : 'HEDGE',
        volatilitySlippageEnabled: volatilitySlippage,
        indexedPriceEnabled: indexedPrice,
      });
    }
  };

  return (
    <div className={`swiss-launcher${CHRISTMAS_EDITION ? ' xmas-edition' : ''}`}>
      {CHRISTMAS_EDITION && <SnowOverlay />}
      {/* Minimal Architectural Header */}
      <header className="swiss-header">
        <div className="swiss-header-inner">
          <BrandLogo size={26} />
          <div className="swiss-header-actions">
            <a
              href="https://t.me/+XWix2AWuj2E3YzE1"
              target="_blank"
              rel="noopener noreferrer"
              className="swiss-tg-btn swiss-desktop-only"
              title={tr('加入 Telegram 交易员交流群', 'Join Telegram Community')}
              aria-label={tr('加入 Telegram 交易员交流群', 'Join Telegram Community')}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M21.944 4.21a1.2 1.2 0 0 0-1.26-.21L2.78 11.15a1.2 1.2 0 0 0 .08 2.26l4.46 1.46 1.72 5.41a1.1 1.1 0 0 0 1.84.45l2.58-2.55 4.49 3.31a1.25 1.25 0 0 0 1.97-.74l2.43-15.27a1.2 1.2 0 0 0-.406-1.27ZM9.74 14.37l-.38 3.63-1.15-3.61 9.57-6.37-8.04 6.35Z" />
              </svg>
            </a>
            <div className="swiss-lang-switch swiss-desktop-only" role="group" aria-label="Language">
              <button
                type="button"
                className={lang === 'zh' ? 'active' : ''}
                onClick={() => setLang('zh')}
              >
                中文
              </button>
              <button
                type="button"
                className={lang === 'en' ? 'active' : ''}
                onClick={() => setLang('en')}
              >
                EN
              </button>
            </div>
            <button
              type="button"
              className="swiss-nav-btn swiss-desktop-only"
              onClick={onOpenMcp}
              title={tr('接入 AI Agent (MCP) 进行盲测、复盘教练与量化回测', 'Connect AI agents via MCP for blind trading, coaching & backtesting')}
            >
              <Bot size={13} />
              <span>MCP</span>
            </button>
            <button
              type="button"
              className="swiss-nav-btn swiss-desktop-only"
              onClick={onOpenAnalytics}
              title={tr('查看个人全历史收益曲线与策略归因面板', 'Open personal performance & edge analytics')}
            >
              <BarChart3 size={13} />
              <span>{tr('数据面板', 'Analytics')}</span>
            </button>
            <button
              type="button"
              className="swiss-nav-btn swiss-desktop-only"
              onClick={() => onOpenLeaderboard('GLOBAL')}
            >
              <span>{tr('全网排行榜', 'Leaderboard')}</span>
              <ArrowUpRight size={14} />
            </button>
            {user ? (
              <div className="swiss-user-menu-wrap" ref={userMenuRef}>
                <button
                  type="button"
                  className={`swiss-user-pill ${userMenuOpen ? 'open' : ''}`}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setUserMenuOpen((prev) => !prev);
                    setEditingName(false);
                    setNameError(null);
                  }}
                  title={user.email}
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt=""
                      className="swiss-user-avatar"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="swiss-user-avatar-fallback">
                      {(user.displayName || user.email || 'T').slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="swiss-user-name">{user.displayName}</span>
                  <span
                    className={`swiss-sync-dot is-${syncStatus}`}
                    title={
                      syncStatus === 'syncing'
                        ? tr('正在云端同步...', 'Syncing...')
                        : syncStatus === 'synced'
                          ? tr('云端已同步', 'Cloud synced')
                          : syncStatus === 'error'
                            ? tr('云端同步异常', 'Sync issue')
                            : tr('已登录', 'Signed in')
                    }
                  />
                  <ChevronDown size={12} />
                </button>
                {userMenuOpen && (
                  <div className="swiss-user-dropdown">
                    <div className="swiss-user-dd-head">
                      <div className="swiss-user-dd-row">
                        <strong className="swiss-user-dd-title">{user.displayName}</strong>
                        <span
                          className={`swiss-plan-tag ${user.tier === 'PRO' ? 'is-pro' : ''}`}
                        >
                          {user.tier === 'PRO' ? 'PRO' : 'FREE'}
                        </span>
                      </div>
                      <span className="swiss-user-dd-email">{user.email}</span>
                      <span className="swiss-user-dd-sync">
                        <Cloud size={11} />
                        {syncStatus === 'syncing'
                          ? tr('正在同步云端存档...', 'Syncing cloud archives...')
                          : syncStatus === 'synced'
                            ? tr('云端存档已实时同步', 'Cloud archives synced')
                            : syncStatus === 'error'
                              ? tr('云端同步暂不可用，已保底本地', 'Cloud sync paused (saved locally)')
                              : tr('已连接云端账户', 'Cloud account connected')}
                      </span>
                    </div>

                    {editingName ? (
                      <form className="swiss-user-name-form" onSubmit={handleSaveCloudName}>
                        <input
                          type="text"
                          value={draftName}
                          maxLength={20}
                          onChange={(e) => {
                            setDraftName(e.target.value);
                            setNameError(null);
                          }}
                          placeholder={tr('输入交易员昵称', 'Trader display name')}
                          autoFocus
                        />
                        <div className="swiss-user-name-actions">
                          <button type="submit" disabled={nameSaving}>
                            {nameSaving ? tr('保存中...', 'Saving...') : tr('保存', 'Save')}
                          </button>
                          <button
                            type="button"
                            className="is-cancel"
                            onClick={() => {
                              setEditingName(false);
                              setNameError(null);
                            }}
                          >
                            {tr('取消', 'Cancel')}
                          </button>
                        </div>
                        {nameError && <div className="swiss-user-name-err">{nameError}</div>}
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="swiss-user-dd-item"
                        onClick={() => {
                          setDraftName(user.displayName);
                          setEditingName(true);
                          setNameError(null);
                        }}
                      >
                        <Pencil size={13} />
                        <span>{tr('修改交易员昵称', 'Edit Display Name')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="swiss-user-dd-item"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onOpenAnalytics();
                      }}
                    >
                      <BarChart3 size={13} />
                      <span>{tr('个人交易数据面板', 'Trader Analytics')}</span>
                    </button>

                    <button
                      type="button"
                      className="swiss-user-dd-item"
                      onClick={() => {
                        setUserMenuOpen(false);
                        onOpenMcp();
                      }}
                    >
                      <Bot size={13} />
                      <span>{tr('MCP / AI 密钥接入', 'MCP & AI Keys')}</span>
                    </button>

                    <a
                      href="/pricing"
                      className="swiss-user-dd-item"
                      onClick={(e) => {
                        setUserMenuOpen(false);
                        navigateAppPath('/pricing', e);
                      }}
                    >
                      <Sparkles size={13} />
                      <span>
                        {user.tier === 'PRO'
                          ? tr('查看 Pro 会员方案', 'Manage Pro Plan')
                          : tr('了解 Pro 会员权益', 'Upgrade to Pro')}
                      </span>
                    </a>

                    <button
                      type="button"
                      className="swiss-user-dd-item is-danger"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void logout();
                      }}
                    >
                      <LogOut size={13} />
                      <span>{tr('退出登录', 'Sign Out')}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className="swiss-auth-btn"
                onClick={openAuthModal}
                disabled={authLoading}
                title={tr('登录以开启跨设备云端同步', 'Sign in for cloud archive sync')}
              >
                <LogIn size={13} />
                <span>{tr('登录', 'Sign In')}</span>
              </button>
            )}

            {/* Mobile Aggregated Menu Button & Dropdown */}
            <div className="swiss-mobile-menu-wrap" ref={mobileMenuRef}>
              <button
                type="button"
                className={`swiss-mobile-menu-btn ${mobileMenuOpen ? 'open' : ''}`}
                onClick={() => {
                  setUserMenuOpen(false);
                  setMobileMenuOpen((prev) => !prev);
                }}
                aria-label={tr('展开导航菜单', 'Open navigation menu')}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
              </button>
              {mobileMenuOpen && (
                <div className="swiss-mobile-dropdown">
                  <button
                    type="button"
                    className="swiss-user-dd-item"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenAnalytics();
                    }}
                  >
                    <BarChart3 size={14} />
                    <span>{tr('个人数据面板', 'Analytics Dashboard')}</span>
                  </button>
                  <button
                    type="button"
                    className="swiss-user-dd-item"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenMcp();
                    }}
                  >
                    <Bot size={14} />
                    <span>{tr('MCP / AI 量化接入', 'MCP & AI Connect')}</span>
                  </button>
                  <button
                    type="button"
                    className="swiss-user-dd-item"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenLeaderboard();
                    }}
                  >
                    <ArrowUpRight size={14} />
                    <span>{tr('全网排行榜', 'Global Leaderboard')}</span>
                  </button>
                  <a
                    href="/pricing"
                    className="swiss-user-dd-item"
                    onClick={(e) => {
                      setMobileMenuOpen(false);
                      navigateAppPath('/pricing', e);
                    }}
                  >
                    <Sparkles size={14} />
                    <span>{tr('Pro 会员与定价', 'Pricing & Pro Plan')}</span>
                  </a>
                  <div className="swiss-mobile-dd-footer">
                    <div className="swiss-lang-switch" role="group" aria-label="Language">
                      <button
                        type="button"
                        className={lang === 'zh' ? 'active' : ''}
                        onClick={() => setLang('zh')}
                      >
                        中文
                      </button>
                      <button
                        type="button"
                        className={lang === 'en' ? 'active' : ''}
                        onClick={() => setLang('en')}
                      >
                        EN
                      </button>
                    </div>
                    <a
                      href="https://t.me/+XWix2AWuj2E3YzE1"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="swiss-mobile-tg-link"
                      onClick={() => setMobileMenuOpen(false)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M21.944 4.21a1.2 1.2 0 0 0-1.26-.21L2.78 11.15a1.2 1.2 0 0 0 .08 2.26l4.46 1.46 1.72 5.41a1.1 1.1 0 0 0 1.84.45l2.58-2.55 4.49 3.31a1.25 1.25 0 0 0 1.97-.74l2.43-15.27a1.2 1.2 0 0 0-.406-1.27ZM9.74 14.37l-.38 3.63-1.15-3.61 9.57-6.37-8.04 6.35Z" />
                      </svg>
                      <span>{tr('Telegram 群', 'Telegram')}</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="swiss-main">
        {/* Editorial Hero */}
        <section className="swiss-hero">
          <div className="swiss-eyebrow">
            <span className="signal-square" />
            MARKET REPLAY WORKBENCH / 2019 — 2026
          </div>
          <h1>
            {tr(
              '穿越回真实历史行情，百炼成钢。',
              'Step back into real historical markets. Forge steel discipline.'
            )}
          </h1>
          <p>
            {tr(
              '基于 1 分钟级真实历史明细动态合成多周期走势。零未来函数，默认配置 10,000 USDT 模拟账户，随时进入实盘推演。',
              'Zero-lookahead multi-timeframe replay synthesized from 1-minute historical bars. Pre-loaded with 10,000 USDT paper capital — jump straight into live execution.'
            )}
          </p>
        </section>

        {/* Standalone Daily Challenge Strip (Architectural 8px Seam Above Instrument Deck) */}
        <section className="swiss-daily-strip" data-snow-ledge="deck">
          <div className="daily-strip-main">
            <div className="daily-strip-headline">
              <span className="daily-strip-badge">
                <Zap size={11} />
                {tr(`每日挑战 #${dailyInfo.issueNumber}`, `DAILY #${dailyInfo.issueNumber}`)}
              </span>
              <span className="daily-strip-date">{dailyInfo.dateKey}</span>
              <span className="daily-strip-slash" aria-hidden="true">/</span>
              <span className="daily-strip-spec">
                <strong>{dailyInfo.symbol}</strong> · {tr(`${dailyInfo.durationDays}D 盲测 · 免费`, `${dailyInfo.durationDays}D BLIND · FREE`)}
              </span>
            </div>
            <div className="daily-strip-meta">
              {dailyGlobalStats && dailyGlobalStats.attemptsCount > 0 && (
                <>
                  <span className="daily-strip-stat">
                    {tr(
                      `今日已完赛 ${dailyGlobalStats.attemptsCount} 场`,
                      `${dailyGlobalStats.attemptsCount} runs completed today`
                    )}
                  </span>
                  <span className="meta-dot" />
                </>
              )}
              <span className="daily-strip-countdown">
                {tr(`距刷新 ${dailyCountdown}`, `Resets in ${dailyCountdown}`)}
              </span>
              <span className="meta-dot" />
              {dailySnapshot.activeSession ? (
                <span className="daily-strip-status is-active">
                  {tr(
                    `进行中 · 第 ${dailySnapshot.activeSession.dailyAttemptNumber ?? dailySnapshot.attemptsUsed}/${DAILY_MAX_ATTEMPTS} 次`,
                    `In progress · Attempt ${dailySnapshot.activeSession.dailyAttemptNumber ?? dailySnapshot.attemptsUsed}/${DAILY_MAX_ATTEMPTS}`
                  )}
                </span>
              ) : dailySnapshot.hasCompletedToday && dailySnapshot.bestReturnPct !== null ? (
                <span
                  className={`daily-strip-status ${dailySnapshot.bestReturnPct >= 0 ? 'is-pos' : 'is-neg'}`}
                >
                  {tr(
                    `今日最佳 ${formatPct(dailySnapshot.bestReturnPct)} · 剩 ${dailySnapshot.attemptsRemaining}/${DAILY_MAX_ATTEMPTS} 次`,
                    `Best ${formatPct(dailySnapshot.bestReturnPct)} · ${dailySnapshot.attemptsRemaining}/${DAILY_MAX_ATTEMPTS} left`
                  )}
                </span>
              ) : (
                <span className="daily-strip-status">
                  {tr(
                    `每人每日限 ${DAILY_MAX_ATTEMPTS} 次 · 滑点 + 等比统一规则`,
                    `${DAILY_MAX_ATTEMPTS} attempts/day · Slippage + Base 100 fair rules`
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="daily-strip-actions">
            <button
              type="button"
              className="daily-strip-board-btn"
              onClick={() => onOpenLeaderboard('DAILY')}
            >
              <span>{tr('今日榜', 'Daily Board')}</span>
              <ArrowUpRight size={12} />
            </button>
            <button
              type="button"
              className={`daily-strip-cta ${dailySnapshot.attemptsRemaining <= 0 && !dailySnapshot.activeSession ? 'is-done' : ''}`}
              onClick={handleStartDailyChallenge}
              disabled={isLoading}
            >
              <span>
                {dailySnapshot.activeSession
                  ? tr('继续今日挑战', 'Resume Daily')
                  : dailySnapshot.attemptsRemaining <= 0
                    ? tr('今日 3/3 已完赛', '3/3 Completed')
                    : dailySnapshot.attemptsUsed > 0
                      ? tr(
                          `再战第 ${dailySnapshot.attemptsUsed + 1}/${DAILY_MAX_ATTEMPTS} 次`,
                          `Retry ${dailySnapshot.attemptsUsed + 1}/${DAILY_MAX_ATTEMPTS}`
                        )
                      : tr('开始今日挑战', 'Play Daily')}
              </span>
              <ArrowRight size={13} />
            </button>
          </div>
        </section>

        {/* Precision Instrument Deck (Hairline Border, Zero Nested Card Clutter) */}
        <section className="swiss-deck">
          {/* Multi-Asset Selector Bar */}
          <div
            className="swiss-asset-bar"
            role="radiogroup"
            aria-label={tr('选择训练标的', 'Select trading instrument')}
          >
            {ALL_SYMBOLS.map((sym) => {
              const spec = ASSET_SPECS[sym];
              const isAct = selectedSymbol === sym;
              return (
                <button
                  key={sym}
                  type="button"
                  role="radio"
                  aria-checked={isAct}
                  className={`swiss-asset-cell ${isAct ? 'active' : ''}`}
                  onClick={() => handleSelectSymbol(sym)}
                >
                  <div className="asset-cell-top">
                    <strong className="asset-cell-sym">{spec.symbol}</strong>
                    <span className="asset-cell-badge">
                      {lang === 'en' ? spec.badgeEn : spec.badgeZh}
                    </span>
                  </div>
                  <div className="asset-cell-sub">
                    <span>{lang === 'en' ? spec.nameEn : spec.nameZh}</span>
                    <span className="asset-cell-hours">
                      {lang === 'en' ? spec.hoursHintEn : spec.hoursHintZh}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Quick Play Hero Strip (Default 1-Click High-Volatility Entry) */}
          <div className="swiss-quickplay-stage">
            <div className="quickplay-copy">
              <div className="quickplay-eyebrow">
                <Sparkles size={13} />
                <span>
                  {tr(
                    `精选高波动行情池 · ${symbolScenarios.length} 场经典实盘`,
                    `CURATED HIGH-VOLATILITY POOL · ${symbolScenarios.length} EVENTS`
                  )}
                </span>
                {oneWayDiscipline && (
                  <span className="quickplay-mode-pill">
                    {tr('单向持仓', 'ONE-WAY')}
                  </span>
                )}
                {volatilitySlippage && (
                  <span className="quickplay-mode-pill is-slippage">
                    {tr('波动滑点', 'SLIPPAGE')}
                  </span>
                )}
                {indexedPrice && (
                  <span className="quickplay-mode-pill is-indexed">
                    {tr('等比 100', 'BASE 100')}
                  </span>
                )}
              </div>
              <h2>
                <span>
                  {tr(
                    `快速开局 · ${activeSpec.symbol} 实战`,
                    `Quick Play · ${activeSpec.symbol}`
                  )}
                </span>
                <span className="quickplay-span-chip">
                  {quickPlaySpanRange.minDays === quickPlaySpanRange.maxDays
                    ? tr(
                        `本局 ${quickPlaySpanRange.minDays} 天`,
                        `${quickPlaySpanRange.minDays}D SPAN`
                      )
                    : tr(
                        `本局 ${quickPlaySpanRange.minDays}–${quickPlaySpanRange.maxDays} 天`,
                        `${quickPlaySpanRange.minDays}–${quickPlaySpanRange.maxDays}D SPAN`
                      )}
                </span>
              </h2>
              <p>
                {tr(
                  '随机抽取一段真实高波动历史大行情，盘中隐藏具体日期与事件名。结算揭晓历史剧本，随时可重刷练习。',
                  'Draws a real high-volatility historical window with dates & event title hidden until settlement. Reveal the scenario at the end and replay anytime.'
                )}
              </p>
              <div className="quickplay-specs">
                <span>10,000 {activeSpec.quoteUnit}</span>
                <span className="meta-dot" />
                <span>{lang === 'en' ? activeSpec.feedEn : activeSpec.feedZh}</span>
                <span className="meta-dot" />
                <span>
                  {activeSpec.is24x7
                    ? tr('盘内自由切换 1m–1w 与画线', 'Live 1m–1w timeframes & charting')
                    : tr('含真实周末休市与周一跳空撮合', 'Includes weekend close & Monday gaps')}
                </span>
              </div>
            </div>

            <div className="quickplay-action-col">
              {isLoading ? (
                <div className="swiss-loading-inline">
                  <div className="swiss-loading-meta">
                    <span>{loadingMsg}</span>
                    <span>{loadingPct}%</span>
                  </div>
                  <div className="swiss-loading-track">
                    <div className="swiss-loading-fill" style={{ width: `${loadingPct}%` }} />
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="swiss-quickplay-cta"
                  onClick={handleQuickPlay}
                >
                  <span>{tr('立即快速开局', 'Start Quick Play')}</span>
                  <ArrowRight size={16} />
                </button>
              )}
            </div>
          </div>

          {/* Always-Visible Trading Rules Strip (Applies to Quick Play & Custom Runs) */}
          <div className="swiss-rules-strip">
            <label className={`swiss-discipline-toggle ${oneWayDiscipline ? 'active' : ''}`}>
              <input
                type="checkbox"
                checked={oneWayDiscipline}
                onChange={(e) => setOneWayDiscipline(e.target.checked)}
              />
              <span className="disc-switch-track" aria-hidden="true">
                <span className="disc-switch-thumb" />
              </span>
              <span className="disc-copy">
                <strong>{tr('单向持仓纪律', 'One-Way Discipline')}</strong>
                <small>
                  {oneWayDiscipline
                    ? tr(
                        '已开启 · 禁止多空对锁，仅持单向仓位',
                        'ON · No hedging lock — one direction at a time'
                      )
                    : tr(
                        '默认关闭（双向）· 允许同时持有一多一空',
                        'Default OFF (Hedge) · Hold Long & Short simultaneously'
                      )}
                </small>
              </span>
            </label>

            <label className={`swiss-discipline-toggle ${volatilitySlippage ? 'active' : ''}`}>
              <input
                type="checkbox"
                checked={volatilitySlippage}
                onChange={(e) => setVolatilitySlippage(e.target.checked)}
              />
              <span className="disc-switch-track" aria-hidden="true">
                <span className="disc-switch-thumb" />
              </span>
              <span className="disc-copy">
                <strong>{tr('动态点差与波动滑点', 'Volatility Spread & Slippage')}</strong>
                <small>
                  {volatilitySlippage
                    ? tr(
                        '已开启 · 波动放大滑点 + 限价单穿价成交（盘中可切）',
                        'ON · Volatility slip + half-spread limit fills (toggle live)'
                      )
                    : tr(
                        '默认关闭（零滑点）· 开启可练抗扫止损与限价穿价',
                        'Default OFF (zero slip) · Stress-test stops & limit fills'
                      )}
                </small>
              </span>
            </label>

            <label className={`swiss-discipline-toggle ${indexedPrice ? 'active' : ''}`}>
              <input
                type="checkbox"
                checked={indexedPrice}
                onChange={(e) => setIndexedPrice(e.target.checked)}
              />
              <span className="disc-switch-track" aria-hidden="true">
                <span className="disc-switch-thumb" />
              </span>
              <span className="disc-copy">
                <strong>{tr('等比价格', 'Indexed Price (Base 100)')}</strong>
                <small>
                  {indexedPrice
                    ? tr(
                        '已开启 · 开局价统一归 100，结算揭晓真实价（盘中可切）',
                        'ON · Start normalized to 100.00; reveals at settlement'
                      )
                    : tr(
                        '默认关闭（真实价）· 开启屏蔽历史价位记忆，纯练走势',
                        'Default OFF (real prices) · Mask historical levels for blind drills'
                      )}
                </small>
              </span>
            </label>
          </div>

          {/* Collapsible Custom / Historic Campaigns Drawer */}
          <button
            type="button"
            className={`swiss-custom-expander ${showCustomPanel ? 'open' : ''}`}
            onClick={() => setShowCustomPanel((v) => !v)}
            aria-expanded={showCustomPanel}
          >
            <span className="expander-left">
              <SlidersHorizontal size={13} />
              <span>
                {tr(
                  '自定义行情与年份跨度',
                  'Custom Market & Span'
                )}
              </span>
            </span>
            <ChevronDown size={15} className="expander-chevron" />
          </button>

          {showCustomPanel && (
            <>
              <div className="swiss-mode-bar">
                <button
                  type="button"
                  className={`swiss-mode-tab ${launchMode === 'SCENARIO' ? 'active' : ''}`}
                  onClick={() => setLaunchMode('SCENARIO')}
                >
                  <span className="tab-index">01</span>
                  <span>
                    {tr(
                      `指定经典战役 (${symbolScenarios.length})`,
                      `Historic Campaigns (${symbolScenarios.length})`
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  className={`swiss-mode-tab ${launchMode === 'RANDOM' ? 'active' : ''}`}
                  onClick={() => setLaunchMode('RANDOM')}
                >
                  <span className="tab-index">02</span>
                  <span>{tr('自定义随机区间', 'Custom Random Window')}</span>
                </button>
              </div>

              <form onSubmit={handleEnter} className="swiss-deck-body">
            {launchMode === 'RANDOM' ? (
              <div className="swiss-controls-stack">
                {/* Year Ruler */}
                <div className="swiss-ruler-group">
                  <div className="swiss-ruler-header">
                    <span className="ruler-label">
                      {tr('YEAR RANGE / 年份区间', 'YEAR RANGE')}
                    </span>
                    <span className="ruler-current">
                      {selectedYear === 'ALL' ? '2019 — 2026 RANDOM' : `${selectedYear} FULL YEAR`}
                    </span>
                  </div>
                  <div className="swiss-year-ruler">
                    {YEAR_OPTIONS.map((y) => (
                      <button
                        type="button"
                        key={y.value}
                        className={`swiss-ruler-cell ${selectedYear === y.value ? 'active' : ''}`}
                        onClick={() => setSelectedYear(y.value)}
                      >
                        <span className="cell-main">{y.label}</span>
                        <span className="cell-sub">{lang === 'en' ? y.subEn : y.subZh}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Duration Ruler */}
                <div className="swiss-ruler-group">
                  <div className="swiss-ruler-header">
                    <span className="ruler-label">
                      {tr('SESSION SPAN / 训练跨度', 'SESSION SPAN')}
                    </span>
                    <span className="ruler-current">{durationDays} DAYS</span>
                  </div>
                  <div className="swiss-duration-ruler">
                    {DURATION_OPTIONS.map((opt) => (
                      <button
                        type="button"
                        key={opt.days}
                        className={`swiss-ruler-cell dur ${durationDays === opt.days ? 'active' : ''}`}
                        onClick={() => setDurationDays(opt.days)}
                      >
                        <span className="cell-main">{opt.code}</span>
                        <span className="cell-sub">
                          {lang === 'en' ? opt.labelEn : opt.labelZh}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="swiss-ruler-group">
                <div className="swiss-ruler-header">
                  <span className="ruler-label">
                    {selectedSymbol === 'XAUUSD'
                      ? tr('XAUUSD · 现货黄金经典战役', 'GOLD CAMPAIGNS · XAUUSD')
                      : selectedSymbol === 'US100'
                        ? tr('US100 · 纳斯达克 100 经典战役', 'NASDAQ 100 CAMPAIGNS · US100')
                        : selectedSymbol === 'US500'
                          ? tr('US500 · 标普 500 (SPY) 经典战役', 'S&P 500 CAMPAIGNS · US500 (SPY)')
                          : selectedSymbol === 'CN50'
                            ? tr('CN50 · 富时中国 A50 经典战役', 'CHINA A50 CAMPAIGNS · CN50')
                            : tr('BTCUSDT · 比特币经典战役', 'BTC CAMPAIGNS · BTCUSDT')}
                  </span>
                  <span className="ruler-current">
                    {symbolScenarios.length} {tr('场战役', 'CAMPAIGNS')}
                  </span>
                </div>
                <div className="swiss-scenario-grid">
                  {symbolScenarios.map((p, idx) => (
                    <button
                      type="button"
                      key={p.id}
                      className={`swiss-scenario-cell ${selectedPreset.id === p.id ? 'active' : ''}`}
                      onClick={() => setSelectedPreset(p)}
                    >
                      <div className="sc-top">
                        <span className="sc-num">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="sc-date">
                          {p.startDate} → {p.endDate}
                        </span>
                        <span className="sc-tag">
                          {lang === 'en' ? p.tagEn ?? p.tag : p.tag}
                        </span>
                      </div>
                      <strong className="sc-title">
                        {lang === 'en' ? p.titleEn ?? p.title : p.title}
                      </strong>
                      <p className="sc-summary">
                        {lang === 'en' ? p.summaryEn ?? p.summary : p.summary}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Deck Action Footer */}
            <div className="swiss-deck-footer">
              <div className="deck-footer-specs">
                <span>10,000 {activeSpec.quoteUnit}</span>
                <span className="meta-dot" />
                <span>{lang === 'en' ? activeSpec.feedEn : activeSpec.feedZh}</span>
                <span className="meta-dot" />
                <span>
                  {activeSpec.is24x7
                    ? tr('盘内自由切换周期与均线', 'Switch timeframes & custom EMAs live')
                    : tr('含真实周末休市与周一跳空撮合', 'Includes weekend close & Monday open gaps')}
                </span>
              </div>

              {isLoading ? (
                <div className="swiss-loading-inline">
                  <div className="swiss-loading-meta">
                    <span>{loadingMsg}</span>
                    <span>{loadingPct}%</span>
                  </div>
                  <div className="swiss-loading-track">
                    <div className="swiss-loading-fill" style={{ width: `${loadingPct}%` }} />
                  </div>
                </div>
              ) : (
                <button type="submit" className="swiss-primary-cta">
                  <span>
                    {tr('加载历史数据并进入模拟盘', 'Load Historical Data & Trade')}
                  </span>
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
              </form>
            </>
          )}
        </section>

        {/* Bottom Local Archives — Clean Editorial Table */}
        <section className="swiss-archives">
          {(() => {
            const settledWithTrades = savedSessions.filter(
              (s) => s.status === 'COMPLETED' && s.trades.length > 0
            );
            const handleExportAllSettled = () => {
              if (settledWithTrades.length === 0) return;
              if (settledWithTrades.length === 1) {
                const only = settledWithTrades[0];
                const onlyStats = computeArchiveAnalytics(only);
                const onlyTitle = localizeSessionName(only.name, lang, only.scenarioId);
                const csv = buildTradeStatementCsv({
                  session: only,
                  stats: onlyStats,
                  sessionTitle: onlyTitle,
                  lang,
                });
                downloadTextFile(
                  csv,
                  buildStatementFilename(only, onlyStats),
                  'text/csv;charset=utf-8;'
                );
              } else {
                const payloads = settledWithTrades.map((s) => ({
                  session: s,
                  stats: computeArchiveAnalytics(s),
                  sessionTitle: localizeSessionName(s.name, lang, s.scenarioId),
                  lang,
                }));
                const csv = buildMultiSessionCsv(payloads, lang);
                const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                downloadTextFile(
                  csv,
                  `trader-trainer-settled-statements-${today}.csv`,
                  'text/csv;charset=utf-8;'
                );
              }
              trackEvent({
                eventType: 'statement_export',
                metaFlag: settledWithTrades.length === 1 ? 'archive_single' : 'archive_all',
              });
              setExportedAllOk(true);
              window.setTimeout(() => setExportedAllOk(false), 1800);
            };

            return (
              <div className="swiss-archives-header">
                <span className="ruler-label">
                  {user
                    ? tr('CLOUD & LOCAL ARCHIVES / 云端与本地存档', 'CLOUD & LOCAL ARCHIVES')
                    : tr('LOCAL ARCHIVES / 本地训练存档', 'LOCAL ARCHIVES')}
                </span>
                <div className="swiss-archives-header-right">
                  {user ? (
                    <span className={`arch-sync-pill is-${syncStatus}`}>
                      <Cloud size={11} />
                      <span>
                        {syncStatus === 'syncing'
                          ? tr('同步中...', 'Syncing...')
                          : syncStatus === 'error'
                            ? tr('仅本地保存', 'Local only')
                            : tr('云端已同步', 'Cloud Synced')}
                      </span>
                    </span>
                  ) : (
                    savedSessions.length > 0 && (
                      <button
                        type="button"
                        className="arch-sync-cta"
                        onClick={openAuthModal}
                      >
                        <Cloud size={11} />
                        <span>{tr('登录同步至云端', 'Sign in to sync')}</span>
                      </button>
                    )
                  )}
                  <span className="ruler-current">{savedSessions.length} RECORDS</span>
                  {savedSessions.length > 0 && (
                    <button
                      type="button"
                      className="arch-analytics-btn"
                      onClick={onOpenAnalytics}
                      title={tr('打开个人交易数据与策略归因面板', 'Open Trader Analytics dashboard')}
                    >
                      <BarChart3 size={12} />
                      <span>{tr('数据面板', 'Analytics')}</span>
                    </button>
                  )}
                  {settledWithTrades.length > 0 && (
                    <button
                      type="button"
                      className={`statement-export-btn ${exportedAllOk ? 'is-ok' : ''}`}
                      onClick={handleExportAllSettled}
                      title={tr(
                        `导出全部 ${settledWithTrades.length} 局已结算交割单 (CSV)`,
                        `Export all ${settledWithTrades.length} settled session statements (CSV)`
                      )}
                    >
                      {exportedAllOk ? <Check size={12} /> : <Download size={12} />}
                      <span>
                        {exportedAllOk
                          ? tr('已导出交割单', 'Exported')
                          : tr('导出交割单', 'Export CSV')}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {savedSessions.length === 0 ? (
            <div className="swiss-archives-empty">
              {tr(
                '暂无本地记录。进入模拟盘后进度会自动保存在当前浏览器中，复盘结算时可自定义命名或提交至全网排行榜。',
                'No local sessions yet. Progress auto-saves in your browser — rename or submit your score to the global leaderboard upon settlement.'
              )}
            </div>
          ) : (
            <div className="swiss-archives-table-wrap">
              <table className="swiss-archives-table">
                <thead>
                  <tr>
                    <th>{tr('存档名称', 'Session')}</th>
                    <th>{tr('状态', 'Status')}</th>
                    <th>{tr('当前时钟', 'Clock')}</th>
                    <th>{tr('进度', 'Progress')}</th>
                    <th>{tr('净值 (USDT)', 'Equity (USDT)')}</th>
                    <th>{tr('收益率', 'Return')}</th>
                    <th>{tr('成交', 'Trades')}</th>
                    <th style={{ textAlign: 'right' }}>{tr('操作', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {savedSessions.map((s) => {
                    const totalSpan = Math.max(1, s.endTime - s.startTime);
                    const progressPct = Math.min(
                      100,
                      Math.max(0, ((s.currentClock - s.startTime) / totalSpan) * 100)
                    );
                    const archiveStats = computeArchiveAnalytics(s);
                    const lastEq = archiveStats.finalEquity;
                    const retPct = archiveStats.returnPct;
                    const sSpec = getAssetSpec(s.symbol);
                    const isUnrevealed = Boolean(s.isBlindReveal && s.status !== 'COMPLETED');
                    const displaySessionName = isUnrevealed
                      ? tr('高波动实战局 · 结算后揭晓', 'High-Volatility Drill · Unrevealed')
                      : localizeSessionName(s.name, lang, s.scenarioId);
                    const displayClock = isUnrevealed
                      ? formatRelativeDayClock(s.currentClock, s.startTime)
                      : formatUTC(s.currentClock);

                    return (
                      <tr key={s.id}>
                        <td className="arch-name">
                          <span className="arch-sym-badge">{sSpec.symbol}</span>
                          <span>{displaySessionName}</span>
                        </td>
                        <td>
                          <span
                            className={`arch-status ${
                              s.status === 'COMPLETED' ? 'done' : 'live'
                            }`}
                          >
                            {s.status === 'COMPLETED'
                              ? tr('已结算', 'Settled')
                              : tr('进行中', 'Active')}
                          </span>
                        </td>
                        <td className="mono-cell">{displayClock}</td>
                        <td className="mono-cell">{progressPct.toFixed(0)}%</td>
                        <td className="mono-cell">{formatUSDT(lastEq)}</td>
                        <td
                          className={`mono-cell ${retPct >= 0 ? 'text-up' : 'text-down'}`}
                        >
                          {formatPct(retPct)}
                        </td>
                        <td className="mono-cell">{s.trades.length}</td>
                        <td className="arch-actions">
                          {s.status === 'COMPLETED' && s.trades.length > 0 && onWatchArchiveReplay && (
                            <button
                              type="button"
                              className="arch-replay-btn"
                              disabled={isLoading}
                              onClick={() => onWatchArchiveReplay(s)}
                              title={tr('以视频方式回放本局交易过程', 'Watch video replay of this session')}
                            >
                              <Play size={11} />
                              <span>{tr('回放', 'Watch')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="arch-open-btn"
                            disabled={isLoading}
                            onClick={() => onResumeSession(s)}
                          >
                            {s.status === 'COMPLETED'
                              ? tr('复盘', 'Review')
                              : tr('继续', 'Resume')}
                          </button>
                          {!isUnrevealed && (
                            <ShareResultButton
                              session={s}
                              stats={archiveStats}
                              sessionTitle={displaySessionName}
                              username={user?.displayName || savedUsername || undefined}
                              variant="table"
                              title={tr('分享此存档战绩', 'Share session result')}
                            />
                          )}
                          {s.status === 'COMPLETED' && s.trades.length > 0 && (
                            <ExportStatementButton
                              session={s}
                              stats={archiveStats}
                              sessionTitle={displaySessionName}
                              title={tr('导出此存档交割单', 'Export session statement')}
                            />
                          )}
                          <button
                            type="button"
                            className="arch-del-btn"
                            title={tr('删除存档', 'Delete archive')}
                            onClick={() => onDeleteSession(s.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Minimalist Swiss Precision Creator Footer */}
      <footer className="swiss-footer">
        <div className="swiss-footer-inner">
          <span className="swiss-footer-credit">
            by Swen · Trader Trainer v{__APP_VERSION__}
          </span>
          <div className="swiss-footer-links">
            <a
              href="/pricing"
              onClick={(e) => navigateAppPath('/pricing', e)}
              title={tr('查看 Free / Pro 定价方案', 'View Free & Pro pricing plans')}
            >
              <span>{tr('定价', 'Pricing')}</span>
            </a>
            <button
              type="button"
              className="swiss-footer-btn-link"
              onClick={onOpenMcp}
              title={tr('云端 MCP 协议与 AI 量化接入', 'Cloud MCP Server & AI Connect')}
            >
              <span>MCP / AI</span>
            </button>
            <a
              href="/terms"
              onClick={(e) => navigateAppPath('/terms', e)}
              title={tr('服务条款与退款政策', 'Terms of Service & Refund Policy')}
            >
              <span>{tr('服务条款', 'Terms')}</span>
            </a>
            <a
              href="/privacy"
              onClick={(e) => navigateAppPath('/privacy', e)}
              title={tr('隐私政策', 'Privacy Policy')}
            >
              <span>{tr('隐私政策', 'Privacy')}</span>
            </a>
            <span className="swiss-footer-divider" aria-hidden="true">|</span>
            <a
              href="https://x.com/SwenChan"
              target="_blank"
              rel="noopener noreferrer"
              title="X (@SwenChan)"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              <span>@SwenChan</span>
            </a>
            <a
              href="mailto:hi@tradertrainer.app"
              title={tr('官方邮箱：hi@tradertrainer.app', 'Email: hi@tradertrainer.app')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="20" height="16" x="2" y="4" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
              <span>hi@tradertrainer.app</span>
            </a>
            <a
              href="https://github.com/swen-chan/trader-trainer"
              target="_blank"
              rel="noopener noreferrer"
              title="GitHub Repository"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1.16-.02-2.1-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.97 10.97 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
              <span>GitHub</span>
            </a>
            <a
              href="https://t.me/+XWix2AWuj2E3YzE1"
              target="_blank"
              rel="noopener noreferrer"
              title={tr('加入 Telegram 交易员交流群', 'Join Telegram Community Group')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M21.944 4.21a1.2 1.2 0 0 0-1.26-.21L2.78 11.15a1.2 1.2 0 0 0 .08 2.26l4.46 1.46 1.72 5.41a1.1 1.1 0 0 0 1.84.45l2.58-2.55 4.49 3.31a1.25 1.25 0 0 0 1.97-.74l2.43-15.27a1.2 1.2 0 0 0-.406-1.27ZM9.74 14.37l-.38 3.63-1.15-3.61 9.57-6.37-8.04 6.35Z" />
              </svg>
              <span>{tr('Telegram 交流群 →', 'TG Group →')}</span>
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
