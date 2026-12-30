import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Calendar,
  CheckSquare,
  Columns,
  FastForward,
  Flag,
  Info,
  Layers,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Settings2,
  SkipForward,
  SlidersHorizontal,
  Square,
  Swords,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { AnalyticsDashboardModal } from './components/AnalyticsDashboardModal';
import { BottomAccountPanel } from './components/BottomAccountPanel';
import { BrandLogo } from './components/BrandLogo';
import {
  ChartPane,
  DrawingToolMode,
  RRPrefillParams,
  TradeTrajectoryMode,
} from './components/ChartPane';
import { DrawingToolbar } from './components/DrawingToolbar';
import { DailyChallengeBriefingModal } from './components/DailyChallengeBriefingModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { McpConnectModal } from './components/McpConnectModal';
import { MacroInspectorModal } from './components/MacroInspectorModal';
import { MobileMacroNewsBanners } from './components/MobileMacroNewsBanners';
import { NewsTickerBar } from './components/NewsTickerBar';
import { OrderPanel, OrderPrefillRequest } from './components/OrderPanel';
import { SessionLauncher } from './components/SessionLauncher';
import { SettlementModal } from './components/SettlementModal';
import { SpectatorControlBar } from './components/SpectatorControlBar';
import { SpectatorSidePanel } from './components/SpectatorSidePanel';
import { MarketDataset, loadMarketDataset } from './data/binanceService';
import {
  LeaderboardEntry,
  fetchLeaderboardReplay,
  getOrCreateDefaultUsername,
} from './data/leaderboardService';
import { computeArchiveAnalytics } from './engine/analytics';
import { initTelemetry, trackEvent } from './data/telemetryService';
import { floorAssetQty, formatAssetPrice, getAssetSpec, normalizeSymbol } from './data/assets';
import {
  COLOR_PALETTES,
  ColorPaletteId,
  TradingUiPrefs,
  applyPaletteToDocument,
  loadTradingUiPrefs,
  saveTradingUiPrefs,
} from './utils/tradingPrefs';
import { SoundCueKind, playSoundCue } from './utils/soundFx';
import {
  formatDisplayPrice,
  formatDisplayQty,
  getDisplayBaseUnit,
  getPriceScaleFactor,
  isIndexedScale,
  resolveSessionStartAnchor,
  scaleCandles,
  scaleDrawings,
  scaleOpenOrders,
  scalePosition,
  scalePositions,
  scaleTrades,
  toDisplayPrice,
  toRealPrice,
  unscaleDrawings,
} from './utils/priceScale';
import {
  formatRelativeDayClock,
  getScenarioById,
  loadQuickPlayHistory,
  pickQuickPlayScenario,
  recordQuickPlayHistory,
} from './data/scenarios';
import {
  DAILY_CHALLENGE_RULES,
  DAILY_MAX_ATTEMPTS,
  getDailyAttemptSnapshot,
  getDailyChallengeForDate,
  getTodayDailyKey,
  recordDailyAttemptCompletion,
  recordDailyAttemptStart,
} from './data/dailyChallenge';
import {
  buildSpectatorSession,
  computeSpectatorLeadInClock,
  computeSpectatorSnapshot,
  getAllTapeTrades,
  getSpectatorMarkPrice,
} from './engine/spectatorReplayer';
import { ReplayTape, buildReplayTape, verifyReplayTapeAgainstCandles } from './utils/replayTape';
import { buildTradeTrajectories } from './engine/tradeTrajectories';
import { MagnetMode, resolveEffectiveMagnetMode } from './utils/chartInteraction';
import {
  SPEED_SLIDER_MAX,
  SPEED_STOPS,
  computePlaybackSchedule,
  formatPlaybackSpeed,
  sliderPosToSpeed,
  speedToSliderPos,
} from './utils/playbackSpeed';
import { MacroModalViewId } from './components/MacroMonitorWidget';
import {
  COLOR_SWATCHES,
  DEFAULT_INDICATOR_CONFIG,
  isLegacyV1MaList,
  loadIndicatorPrefs,
  saveIndicatorPrefs,
} from './data/indicatorPrefs';
import { getMacroEventsForRange } from './data/macroCalendar';
import { deleteSession, listSessions, saveSession } from './data/storage';
import { getBucketTime, getCurrentMarkPrice, lowerBoundTime } from './engine/aggregator';
import {
  UpdateLimitOrderParams,
  WEEKEND_GAP_SECONDS,
  adjustPositionLeverage,
  cancelLimitOrder,
  closeAllPositions,
  computeAccountEquity,
  computeTotalUnrealizedPnl,
  computeVolatilityExecutionCost,
  findUpcomingWeekendClose,
  getActivePositions,
  getPositionBySide,
  isFridayPreWeekendWindow,
  placeConditionalOrder,
  placeLimitOrder,
  placeMarketOrder,
  processMinuteBar,
  reversePosition,
  setSessionMarginMode,
  updateLimitOrder,
  updateLimitOrderPrice,
  updatePositionTpSl,
} from './engine/matchingEngine';
import {
  ALL_TIMEFRAMES,
  DrawingItem,
  IndicatorConfig,
  MarginMode,
  MarketSymbol,
  OrderSide,
  PlaybackSpeed,
  PositionMode,
  ReplaySession,
  TIMEFRAME_LABELS,
  TIMEFRAME_SECONDS,
  Timeframe,
  TradeRecord,
} from './types/trading';
import { formatPct, formatPrice, formatUSDT, formatUTC, tradeActionLabel } from './utils/format';
import { useI18n } from './i18n/I18nContext';
import { useAuth } from './context/AuthContext';
import {
  deleteCloudArchive,
  fetchCloudArchives,
  pushCloudArchive,
  pushCloudArchivesBatch,
} from './data/authService';

interface ToastNotice {
  id: string;
  text: string;
  tone: 'info' | 'warn' | 'success';
}

function isTextInputElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return type !== 'range' && type !== 'button' && type !== 'submit' && type !== 'reset';
  }
  return false;
}

export const App: React.FC = () => {
  const { lang, setLang, tr } = useI18n();
  const { user, authBannerMsg, clearAuthBanner, setSyncStatus } = useAuth();
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id ?? null;
  const [savedSessions, setSavedSessions] = useState<ReplaySession[]>([]);
  const [activeSession, setActiveSession] = useState<ReplaySession | null>(null);
  const [dataset, setDataset] = useState<MarketDataset | null>(null);
  const [spectatorState, setSpectatorState] = useState<{
    entry: LeaderboardEntry;
    tape: ReplayTape;
    allTrades: TradeRecord[];
    dataset: MarketDataset;
    clock: number;
    isPlaying: boolean;
    smartSpeed: boolean;
    manualSpeedMps: number;
    timeframe: Timeframe;
    showDrawings: boolean;
    isSelfReplay?: boolean;
  } | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingPct, setLoadingPct] = useState<number>(0);
  const [loadingMsg, setLoadingMsg] = useState<string>('');
  const loadingTargetPctRef = useRef<number>(0);
  const loadingFloatPctRef = useRef<number>(0);

  const beginLoadingProgress = useCallback((initialPct: number, msg: string) => {
    const start = Math.max(2, Math.min(95, initialPct));
    loadingTargetPctRef.current = start;
    loadingFloatPctRef.current = start;
    setLoadingPct(Math.round(start));
    setLoadingMsg(msg);
    setIsLoading(true);
  }, []);

  const reportLoadingProgress = useCallback((pct: number, msg?: string) => {
    const clamped = Math.max(0, Math.min(100, pct));
    if (msg) setLoadingMsg(msg);
    if (clamped >= 100) {
      loadingTargetPctRef.current = 100;
      loadingFloatPctRef.current = 100;
      setLoadingPct(100);
      return;
    }
    if (clamped > loadingTargetPctRef.current) {
      loadingTargetPctRef.current = clamped;
    }
  }, []);

  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setInterval(() => {
      const target = loadingTargetPctRef.current;
      let cur = loadingFloatPctRef.current;
      if (target >= 100) {
        cur = 100;
      } else if (cur < target) {
        // Ease toward real milestone so jumps (e.g. 25% -> 70%) glide smoothly
        const delta = target - cur;
        cur = Math.min(target, cur + Math.max(0.8, delta * 0.28));
      } else if (cur < 93) {
        // Gentle asymptotic trickle during network I/O so progress never looks frozen
        const remaining = 93 - cur;
        cur = Math.min(93, cur + Math.max(0.25, remaining * 0.032));
      }
      loadingFloatPctRef.current = cur;
      const rounded = Math.round(cur);
      setLoadingPct((prev) => (prev === rounded ? prev : rounded));
    }, 80);
    return () => window.clearInterval(timer);
  }, [isLoading]);

  // 3~5s opening warmup fly-through clock (null when finished)
  const [warmupClock, setWarmupClock] = useState<number | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(15);
  const [drawingTool, setDrawingTool] = useState<DrawingToolMode>('CURSOR');
  const [magnetMode, setMagnetMode] = useState<MagnetMode>('OFF');
  const [magnetModifierHeld, setMagnetModifierHeld] = useState<boolean>(false);
  const [trajectoryMode, setTrajectoryMode] = useState<TradeTrajectoryMode>('ALL');
  const effectiveMagnetMode = resolveEffectiveMagnetMode(magnetMode, magnetModifierHeld);
  const [openPopover, setOpenPopover] = useState<'TF' | 'IND' | 'AUTOPAUSE' | 'PREFS' | null>(null);
  const [uiPrefs, setUiPrefs] = useState<TradingUiPrefs>(() => loadTradingUiPrefs());
  const uiPrefsRef = useRef<TradingUiPrefs>(uiPrefs);
  uiPrefsRef.current = uiPrefs;
  const [profitBurst, setProfitBurst] = useState<{
    id: number;
    pnl: number;
    quoteUnit: string;
  } | null>(null);
  const profitBurstTimerRef = useRef<number | null>(null);

  useEffect(() => {
    applyPaletteToDocument(uiPrefs.palette);
  }, [uiPrefs.palette]);

  const updateUiPrefs = useCallback((patch: Partial<TradingUiPrefs>) => {
    setUiPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveTradingUiPrefs(next);
      if (patch.palette) {
        applyPaletteToDocument(patch.palette);
      }
      return next;
    });
  }, []);

  const fireSound = useCallback((kind: SoundCueKind) => {
    const prefs = uiPrefsRef.current;
    playSoundCue(kind, prefs.soundEnabled, prefs.soundVolume);
  }, []);

  const triggerProfitBurst = useCallback((realizedPnl: number, quoteUnit: string) => {
    if (!uiPrefsRef.current.profitEffectEnabled || !(realizedPnl >= 1)) return;
    if (profitBurstTimerRef.current !== null) {
      window.clearTimeout(profitBurstTimerRef.current);
    }
    setProfitBurst({ id: Date.now(), pnl: realizedPnl, quoteUnit });
    profitBurstTimerRef.current = window.setTimeout(() => {
      setProfitBurst(null);
      profitBurstTimerRef.current = null;
    }, 1500);
  }, []);
  const [prefillOrder, setPrefillOrder] = useState<OrderPrefillRequest | null>(null);
  const [weekendPause, setWeekendPause] = useState<{
    closeTime: number;
    closePrice: number;
    nextOpenTime: number;
    gapHours: number;
  } | null>(null);
  const [fridayAlarm, setFridayAlarm] = useState<{
    currentTime: number;
    closeTime: number;
    nextOpenTime: number;
    hoursRemaining: number;
    gapHours: number;
  } | null>(null);
  const warnedWeekendClosesRef = useRef<Set<number>>(new Set());
  const [showSettlement, setShowSettlement] = useState<boolean>(false);
  const [showDailyBriefing, setShowDailyBriefing] = useState<boolean>(false);
  const [showCalendarPrompt, setShowCalendarPrompt] = useState<boolean>(false);
  const [showStartGuide, setShowStartGuide] = useState<boolean>(false);
  const [dontShowGuideAgain, setDontShowGuideAgain] = useState<boolean>(false);
  const [showLeaderboard, setShowLeaderboard] = useState<boolean>(false);
  const [leaderboardInitialTab, setLeaderboardInitialTab] = useState<'GLOBAL' | 'DAILY'>('GLOBAL');
  const openLeaderboardModal = useCallback((tab: 'GLOBAL' | 'DAILY' = 'GLOBAL') => {
    setLeaderboardInitialTab(tab);
    setShowLeaderboard(true);
  }, []);
  const [showAnalytics, setShowAnalytics] = useState<boolean>(false);
  const [showMcpModal, setShowMcpModal] = useState<boolean>(false);
  const [inspectedMacroAsset, setInspectedMacroAsset] = useState<MacroModalViewId | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ time: number; seq: number } | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Initialize anonymous page_view & active dwell telemetry once per tab visit
  useEffect(() => {
    return initTelemetry();
  }, []);

  // Track first executed trade per session (deduplicated inside telemetryService)
  useEffect(() => {
    if (!activeSession || activeSession.status !== 'ACTIVE' || activeSession.trades.length === 0) {
      return;
    }
    trackEvent({
      eventType: 'first_trade',
      symbol: activeSession.symbol,
      sessionId: activeSession.id,
    });
  }, [activeSession?.id, activeSession?.status, activeSession?.trades.length]);
  const pendingStartGuideRef = useRef<boolean>(false);
  const defaultRightWidth =
    typeof window !== 'undefined' && window.innerWidth < 1360 ? 356 : 380;
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('trader_trainer_sidebar_width_v2'));
      if (Number.isFinite(saved) && saved >= 270 && saved <= 620) return saved;
    } catch {
      // ignore
    }
    return defaultRightWidth;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const [bottomPanelHeight, setBottomPanelHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('trader_trainer_bottom_height_v1'));
      if (Number.isFinite(saved) && saved >= 96 && saved <= 520) return saved;
    } catch {
      // ignore
    }
    return 205;
  });
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('trader_trainer_bottom_collapsed_v1') === '1';
    } catch {
      return false;
    }
  });
  const [isResizingBottom, setIsResizingBottom] = useState<boolean>(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)').matches : false
  );
  const [mobileSheet, setMobileSheet] = useState<'NONE' | 'TRADE' | 'ACCOUNT'>('NONE');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 900px)');
    const onChange = (e: MediaQueryListEvent) => {
      setIsMobile(e.matches);
      if (!e.matches) setMobileSheet('NONE');
    };
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const sessionRef = useRef<ReplaySession | null>(null);
  sessionRef.current = activeSession;

  const pushToast = useCallback((text: string, tone: ToastNotice['tone'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshSavedList = useCallback(async () => {
    const list = await listSessions();
    setSavedSessions(list);
  }, []);

  useEffect(() => {
    void refreshSavedList();
  }, [refreshSavedList]);

  // Surface OAuth redirect banners as non-intrusive toasts
  useEffect(() => {
    if (!authBannerMsg) return;
    pushToast(authBannerMsg.text, authBannerMsg.tone);
    clearAuthBanner();
  }, [authBannerMsg, clearAuthBanner, pushToast]);

  // Bidirectional Local IndexedDB <-> Neon Postgres cloud archive sync upon sign-in
  const lastSyncedUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = user?.id ?? null;
    if (!uid) {
      lastSyncedUserIdRef.current = null;
      return;
    }
    if (lastSyncedUserIdRef.current === uid) return;
    lastSyncedUserIdRef.current = uid;

    let cancelled = false;
    (async () => {
      setSyncStatus('syncing');
      const cloudList = await fetchCloudArchives();
      if (cancelled) return;
      if (cloudList === null) {
        setSyncStatus('error');
        return;
      }

      const localList = await listSessions();
      if (cancelled) return;

      const localMap = new Map<string, ReplaySession>();
      for (const s of localList) localMap.set(s.id, s);

      const cloudMap = new Map<string, ReplaySession>();
      for (const s of cloudList) cloudMap.set(s.id, s);

      let pulledCount = 0;
      for (const cloudSession of cloudList) {
        const local = localMap.get(cloudSession.id);
        if (!local || (cloudSession.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
          await saveSession(cloudSession);
          pulledCount += 1;
        }
      }

      const toPush: ReplaySession[] = [];
      for (const localSession of localList) {
        const cloud = cloudMap.get(localSession.id);
        if (!cloud || (localSession.updatedAt ?? 0) > (cloud.updatedAt ?? 0)) {
          toPush.push(localSession);
        }
      }

      let pushedOk = true;
      for (let i = 0; i < toPush.length; i += 50) {
        const slice = toPush.slice(i, i + 50);
        const syncedCount = await pushCloudArchivesBatch(slice);
        if (syncedCount === 0 && slice.length > 0) {
          pushedOk = false;
          break;
        }
      }

      if (cancelled) return;
      await refreshSavedList();
      setSyncStatus(pushedOk ? 'synced' : 'error');

      if (pulledCount > 0 || toPush.length > 0) {
        pushToast(
          tr(
            `云端存档同步完成（拉取 ${pulledCount} 条 · 上传 ${toPush.length} 条）`,
            `Cloud sync complete (${pulledCount} pulled · ${toPush.length} uploaded)`
          ),
          'success'
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, refreshSavedList, setSyncStatus, pushToast, tr]);

  // Drag-resize handler for the left/right workspace splitter
  useEffect(() => {
    if (!isResizingSidebar) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (e: MouseEvent) => {
      const maxAllowed = Math.min(620, Math.floor(window.innerWidth * 0.52));
      const nextWidth = Math.max(270, Math.min(maxAllowed, window.innerWidth - e.clientX));
      setRightPanelWidth(nextWidth);
    };

    const onUp = () => {
      setIsResizingSidebar(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isResizingSidebar]);

  useEffect(() => {
    try {
      localStorage.setItem('trader_trainer_sidebar_width_v2', String(rightPanelWidth));
    } catch {
      // ignore
    }
  }, [rightPanelWidth]);

  // Drag-resize handler for bottom Positions/Orders/Calendar panel
  useEffect(() => {
    if (!isResizingBottom) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';

    const onMove = (e: MouseEvent) => {
      const maxAllowed = Math.min(540, Math.floor(window.innerHeight * 0.56));
      const rawH = window.innerHeight - e.clientY;
      if (rawH < 72) {
        setBottomPanelCollapsed(true);
      } else {
        setBottomPanelCollapsed(false);
        setBottomPanelHeight(Math.max(96, Math.min(maxAllowed, Math.round(rawH))));
      }
    };

    const onUp = () => {
      setIsResizingBottom(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isResizingBottom]);

  useEffect(() => {
    try {
      localStorage.setItem('trader_trainer_bottom_height_v1', String(bottomPanelHeight));
      localStorage.setItem('trader_trainer_bottom_collapsed_v1', bottomPanelCollapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [bottomPanelHeight, bottomPanelCollapsed]);

  // Auto-persist active session changes to IndexedDB
  useEffect(() => {
    if (!activeSession) return;
    const timer = setTimeout(() => {
      void saveSession(activeSession);
    }, 350);
    return () => clearTimeout(timer);
  }, [activeSession]);

  // Trigger onboarding guide once BOTH calendar prompt is dismissed AND warmup fly-through finishes
  useEffect(() => {
    if (
      activeSession &&
      pendingStartGuideRef.current &&
      !showCalendarPrompt &&
      warmupClock === null
    ) {
      pendingStartGuideRef.current = false;
      let suppressed = false;
      try {
        suppressed = localStorage.getItem('trader_trainer_hide_start_guide') === '1';
      } catch {
        // ignore
      }
      if (!suppressed) {
        setShowStartGuide(true);
      }
    }
  }, [activeSession, showCalendarPrompt, warmupClock]);

  const updateIndicators = useCallback((nextInd: IndicatorConfig) => {
    saveIndicatorPrefs(nextInd);
    setActiveSession((prev) => (prev ? { ...prev, indicators: nextInd } : prev));
  }, []);

  const macroEvents = useMemo(() => {
    if (!activeSession) return [];
    return getMacroEventsForRange(activeSession.startTime, activeSession.endTime, lang);
  }, [activeSession?.startTime, activeSession?.endTime, lang]);

  const effectiveClock = warmupClock ?? activeSession?.currentClock ?? 0;

  const markPrice = useMemo(() => {
    if (!dataset || !activeSession) return 0;
    return getCurrentMarkPrice(dataset.minuteBars, dataset.preWarm['5m'], effectiveClock);
  }, [dataset, activeSession, effectiveClock]);

  const currentMinuteBar = useMemo(() => {
    if (!dataset || dataset.minuteBars.length === 0) return null;
    const idx = lowerBoundTime(dataset.minuteBars, effectiveClock);
    if (idx > 0) return dataset.minuteBars[idx - 1];
    return dataset.minuteBars[0] ?? null;
  }, [dataset, effectiveClock]);

  const liveVolQuote = useMemo(() => {
    if (!activeSession) return null;
    return computeVolatilityExecutionCost(activeSession.symbol, currentMinuteBar, macroEvents);
  }, [activeSession?.symbol, currentMinuteBar, macroEvents]);

  const effectivePriceAnchor = useMemo(() => {
    if (!activeSession) return undefined;
    if (activeSession.indexedPriceAnchor && activeSession.indexedPriceAnchor > 0) {
      return activeSession.indexedPriceAnchor;
    }
    if (!dataset) return undefined;
    return resolveSessionStartAnchor(dataset.minuteBars, activeSession.startTime);
  }, [activeSession, dataset]);

  const displayPriceScale = useMemo(
    () => getPriceScaleFactor(activeSession, effectivePriceAnchor),
    [activeSession, effectivePriceAnchor]
  );
  const isIndexedPrice = isIndexedScale(displayPriceScale);

  const scaledMinuteBars = useMemo(
    () => (dataset ? scaleCandles(dataset.minuteBars, displayPriceScale) : []),
    [dataset, displayPriceScale]
  );
  const scaledLeftPreWarm = useMemo(
    () =>
      dataset && activeSession
        ? scaleCandles(dataset.preWarm[activeSession.leftTimeframe], displayPriceScale)
        : [],
    [dataset, activeSession?.leftTimeframe, displayPriceScale]
  );
  const scaledRightPreWarm = useMemo(
    () =>
      dataset && activeSession
        ? scaleCandles(dataset.preWarm[activeSession.rightTimeframe], displayPriceScale)
        : [],
    [dataset, activeSession?.rightTimeframe, displayPriceScale]
  );
  const scaledActivePosition = useMemo(
    () => (activeSession ? scalePosition(activeSession.position, displayPriceScale) : null),
    [activeSession?.position, displayPriceScale]
  );
  const scaledActivePositions = useMemo(
    () =>
      activeSession
        ? scalePositions(getActivePositions(activeSession), displayPriceScale)
        : [],
    [activeSession, displayPriceScale]
  );
  const scaledOpenOrders = useMemo(
    () => (activeSession ? scaleOpenOrders(activeSession.openOrders, displayPriceScale) : []),
    [activeSession?.openOrders, displayPriceScale]
  );
  const scaledTrades = useMemo(
    () => (activeSession ? scaleTrades(activeSession.trades, displayPriceScale) : []),
    [activeSession?.trades, displayPriceScale]
  );
  const scaledDrawings = useMemo(
    () => (activeSession ? scaleDrawings(activeSession.drawings, displayPriceScale) : []),
    [activeSession?.drawings, displayPriceScale]
  );

  // Opening 3.5-second rapid fly-through animation for newly created sessions
  useEffect(() => {
    if (warmupClock === null || !activeSession || !dataset) return;
    const fromClock = dataset.flythroughStartClock;
    const toClock = activeSession.startTime;
    if (toClock <= fromClock) {
      setWarmupClock(null);
      return;
    }

    const durationMs = 3600;
    const startTs = performance.now();
    let rafId = 0;

    const frame = (now: number) => {
      const elapsed = now - startTs;
      const ratio = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - ratio, 3);
      const nextClock = Math.floor((fromClock + (toClock - fromClock) * eased) / 60) * 60;
      if (ratio >= 1) {
        setWarmupClock(null);
        pushToast(
          tr(
            '前序走势热身完毕，已停在模拟起点（按空格键开始回放）',
            'Warmup complete — paused at session start (press Space to play)'
          ),
          'success'
        );
      } else {
        setWarmupClock(nextClock);
        rafId = requestAnimationFrame(frame);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [warmupClock !== null, activeSession?.id, dataset, pushToast]);

  const handleStartNewSession = async (cfg: {
    symbol: MarketSymbol;
    name: string;
    scenarioId?: string;
    isBlindReveal?: boolean;
    dailyChallengeDate?: string;
    dailyAttemptNumber?: number;
    skipCalendarPrompt?: boolean;
    challengeTarget?: ReplaySession['challengeTarget'];
    startDate: string;
    endDate: string;
    initialCapital: number;
    pinnedTimeframes: Timeframe[];
    calendarEnabled: boolean;
    positionMode?: PositionMode;
    volatilitySlippageEnabled?: boolean;
    indexedPriceEnabled?: boolean;
  }) => {
    setSpectatorState(null);
    const isDaily = Boolean(cfg.dailyChallengeDate);
    if (isDaily && cfg.dailyChallengeDate) {
      const snap = getDailyAttemptSnapshot(cfg.dailyChallengeDate, savedSessions);
      if (snap.attemptsRemaining <= 0) {
        pushToast(
          tr(
            `今日挑战已达上限（${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次），明日 00:00 UTC 刷新`,
            `Daily Challenge limit reached (${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS}). Resets at 00:00 UTC.`
          ),
          'warn'
        );
        openLeaderboardModal('DAILY');
        return;
      }
    }
    const startSec = Math.floor(Date.parse(`${cfg.startDate}T00:00:00Z`) / 1000);
    const endSec = Math.floor(Date.parse(`${cfg.endDate}T23:59:00Z`) / 1000) + 60;
    const sym = normalizeSymbol(cfg.symbol);

    beginLoadingProgress(5, tr('正在初始化历史回放区间...', 'Initializing historical replay window...'));

    const loadStartMs = performance.now();
    const ds = await loadMarketDataset(
      startSec,
      endSec,
      (pct, msg) => {
        reportLoadingProgress(pct, msg);
      },
      sym
    );
    const loadDurationMs = Math.round(performance.now() - loadStartMs);
    trackEvent({
      eventType: 'market_loaded',
      symbol: sym,
      feedSource: ds.fromStaticCdn ? 'STATIC_CDN' : ds.source,
      durationMs: loadDurationMs,
    });

    // For non-24/7 assets (Gold / Nasdaq), snap starting clock to the first available bar >= startSec
    const firstActiveBarIdx = lowerBoundTime(ds.minuteBars, startSec);
    const effectiveStartSec =
      !getAssetSpec(sym).is24x7 && firstActiveBarIdx < ds.minuteBars.length
        ? ds.minuteBars[firstActiveBarIdx].time
        : startSec;
    const anchorPrice = resolveSessionStartAnchor(ds.minuteBars, effectiveStartSec);

    const leftTf: Timeframe = cfg.pinnedTimeframes.includes('15m')
      ? '15m'
      : cfg.pinnedTimeframes[0];
    const rightTf: Timeframe = cfg.pinnedTimeframes.includes('4h')
      ? '4h'
      : cfg.pinnedTimeframes[cfg.pinnedTimeframes.length - 1];

    const preferredIndicators = loadIndicatorPrefs();

    const newSession: ReplaySession = {
      id: `ses_${Date.now().toString(36)}`,
      name: cfg.name,
      scenarioId: cfg.scenarioId,
      isBlindReveal: isDaily ? DAILY_CHALLENGE_RULES.isBlindReveal : cfg.isBlindReveal,
      dailyChallengeDate: cfg.dailyChallengeDate,
      dailyAttemptNumber: isDaily ? cfg.dailyAttemptNumber ?? 1 : undefined,
      symbol: sym,
      dataSource: ds.source,
      startTime: effectiveStartSec,
      endTime: endSec,
      currentClock: effectiveStartSec,
      status: 'ACTIVE',
      initialCapital: isDaily ? DAILY_CHALLENGE_RULES.initialCapital : cfg.initialCapital,
      walletBalance: isDaily ? DAILY_CHALLENGE_RULES.initialCapital : cfg.initialCapital,
      marginMode: 'ISOLATED',
      positionMode: isDaily ? DAILY_CHALLENGE_RULES.positionMode : cfg.positionMode ?? 'HEDGE',
      position: null,
      positions: { LONG: null, SHORT: null },
      openOrders: [],
      trades: [],
      equityHistory: [
        {
          time: startSec,
          equity: isDaily ? DAILY_CHALLENGE_RULES.initialCapital : cfg.initialCapital,
          balance: isDaily ? DAILY_CHALLENGE_RULES.initialCapital : cfg.initialCapital,
          drawdownPct: 0,
        },
      ],
      peakEquity: isDaily ? DAILY_CHALLENGE_RULES.initialCapital : cfg.initialCapital,
      maxDrawdownPct: 0,
      drawings: [],
      pinnedTimeframes: cfg.pinnedTimeframes,
      layoutMode: 'SINGLE',
      leftTimeframe: leftTf,
      rightTimeframe: rightTf,
      indicators: preferredIndicators,
      autoPause: {
        onOrderFill: true,
        onTpSl: true,
        onPriceAlert: true,
        onMacroEvent: true,
      },
      volatilitySlippageEnabled: isDaily
        ? DAILY_CHALLENGE_RULES.volatilitySlippageEnabled
        : Boolean(cfg.volatilitySlippageEnabled),
      indexedPriceEnabled: isDaily
        ? DAILY_CHALLENGE_RULES.indexedPriceEnabled
        : Boolean(cfg.indexedPriceEnabled),
      indexedPriceAnchor: anchorPrice,
      calendarEnabled: isDaily ? DAILY_CHALLENGE_RULES.calendarEnabled : cfg.calendarEnabled,
      notifiedMacroIds: [],
      challengeTarget: cfg.challengeTarget,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    if (isDaily && cfg.dailyChallengeDate) {
      recordDailyAttemptStart(cfg.dailyChallengeDate, newSession.id);
    }

    await saveSession(newSession);
    if (userIdRef.current) {
      void pushCloudArchive(newSession);
    }
    await refreshSavedList();

    trackEvent({
      eventType: 'session_start',
      symbol: sym,
      mode: cfg.scenarioId ? 'SCENARIO' : 'RANDOM',
      scenarioId: cfg.scenarioId,
      sessionId: newSession.id,
      metaFlag: newSession.dailyChallengeDate
        ? `DAILY:${newSession.dailyChallengeDate}`
        : newSession.positionMode,
    });

    setDataset(ds);
    setActiveSession(newSession);
    setIsPlaying(false);
    setWeekendPause(null);
    setFridayAlarm(null);
    warnedWeekendClosesRef.current = new Set();
    setShowSettlement(false);
    setShowDailyBriefing(isDaily);
    setIsLoading(false);
    setWarmupClock(ds.flythroughStartClock);
    pendingStartGuideRef.current = !isDaily;
    setShowCalendarPrompt(!isDaily && !cfg.skipCalendarPrompt);
  };

  const handleReplaySameSession = async () => {
    if (!activeSession) return;
    if (activeSession.dailyChallengeDate) {
      const todayKey = getTodayDailyKey();
      const targetDate = activeSession.dailyChallengeDate;
      if (targetDate !== todayKey) {
        pushToast(
          tr(
            '该局为往期每日挑战，已为你切换至今日最新挑战',
            'That run was from a previous day — launching today’s Daily Challenge'
          ),
          'info'
        );
      }
      const info = getDailyChallengeForDate(todayKey);
      const snap = getDailyAttemptSnapshot(todayKey, savedSessions);
      if (snap.attemptsRemaining <= 0) {
        pushToast(
          tr(
            `今日挑战 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次机会已用完，明日 00:00 UTC 刷新`,
            `All ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} Daily Challenge attempts used today. Resets at 00:00 UTC.`
          ),
          'warn'
        );
        setShowSettlement(false);
        openLeaderboardModal('DAILY');
        return;
      }
      await handleStartNewSession({
        symbol: info.symbol,
        name: lang === 'en' ? info.preset.titleEn ?? info.preset.title : info.preset.title,
        scenarioId: info.preset.id,
        isBlindReveal: DAILY_CHALLENGE_RULES.isBlindReveal,
        dailyChallengeDate: todayKey,
        dailyAttemptNumber: snap.attemptsUsed + 1,
        skipCalendarPrompt: true,
        startDate: info.preset.startDate,
        endDate: info.preset.endDate,
        initialCapital: DAILY_CHALLENGE_RULES.initialCapital,
        pinnedTimeframes: activeSession.pinnedTimeframes,
        calendarEnabled: DAILY_CHALLENGE_RULES.calendarEnabled,
        positionMode: DAILY_CHALLENGE_RULES.positionMode,
        volatilitySlippageEnabled: DAILY_CHALLENGE_RULES.volatilitySlippageEnabled,
        indexedPriceEnabled: DAILY_CHALLENGE_RULES.indexedPriceEnabled,
      });
      return;
    }
    const sym = normalizeSymbol(activeSession.symbol);
    const startYmd = new Date(activeSession.startTime * 1000).toISOString().slice(0, 10);
    const endYmd = new Date(Math.max(activeSession.startTime, activeSession.endTime - 60) * 1000)
      .toISOString()
      .slice(0, 10);
    await handleStartNewSession({
      symbol: sym,
      name: activeSession.name,
      scenarioId: activeSession.scenarioId,
      isBlindReveal: false,
      skipCalendarPrompt: true,
      startDate: startYmd,
      endDate: endYmd,
      initialCapital: activeSession.initialCapital,
      pinnedTimeframes: activeSession.pinnedTimeframes,
      calendarEnabled: activeSession.calendarEnabled,
      positionMode: activeSession.positionMode ?? 'HEDGE',
      volatilitySlippageEnabled: Boolean(activeSession.volatilitySlippageEnabled),
      indexedPriceEnabled: Boolean(activeSession.indexedPriceEnabled),
    });
  };

  const handleNextQuickPlay = async () => {
    if (!activeSession) return;
    const sym = normalizeSymbol(activeSession.symbol);
    const played = loadQuickPlayHistory(sym);
    const mergedHistory = activeSession.scenarioId
      ? [...played.filter((id) => id !== activeSession.scenarioId), activeSession.scenarioId]
      : played;
    const nextPreset = pickQuickPlayScenario(sym, mergedHistory);
    recordQuickPlayHistory(sym, nextPreset.id);
    await handleStartNewSession({
      symbol: sym,
      name: lang === 'en' ? nextPreset.titleEn ?? nextPreset.title : nextPreset.title,
      scenarioId: nextPreset.id,
      isBlindReveal: true,
      skipCalendarPrompt: true,
      startDate: nextPreset.startDate,
      endDate: nextPreset.endDate,
      initialCapital: activeSession.initialCapital,
      pinnedTimeframes: activeSession.pinnedTimeframes,
      calendarEnabled: false,
      positionMode: activeSession.positionMode ?? 'HEDGE',
      volatilitySlippageEnabled: Boolean(activeSession.volatilitySlippageEnabled),
      indexedPriceEnabled: Boolean(activeSession.indexedPriceEnabled),
    });
  };

  const handleResumeSession = async (saved: ReplaySession) => {
    const sym = normalizeSymbol(saved.symbol);
    beginLoadingProgress(10, tr('正在恢复历史行情缓存...', 'Restoring cached market data...'));
    let ds = await loadMarketDataset(
      saved.startTime,
      saved.endTime,
      (pct, msg) => {
        reportLoadingProgress(pct, msg);
      },
      sym,
      { forceSynthetic: saved.dataSource === 'SYNTHETIC_FALLBACK' }
    );

    // For legacy archives saved before dataSource locking, check whether recorded trades match
    // the loaded feed; if wildly off while the deterministic fallback matches, keep the archive
    // aligned to its original K-lines on resume.
    if (!saved.dataSource && saved.trades.length > 0 && ds.source !== 'SYNTHETIC_FALLBACK') {
      const sampleTrade = saved.trades[0];
      const loadedMark = getCurrentMarkPrice(ds.minuteBars, ds.preWarm['5m'], sampleTrade.time);
      const realDiffPct =
        loadedMark > 0 ? Math.abs(sampleTrade.price - loadedMark) / loadedMark : 0;
      if (realDiffPct > 0.03) {
        const synDs = await loadMarketDataset(saved.startTime, saved.endTime, undefined, sym, {
          forceSynthetic: true,
        });
        const synMark = getCurrentMarkPrice(synDs.minuteBars, synDs.preWarm['5m'], sampleTrade.time);
        const synDiffPct = synMark > 0 ? Math.abs(sampleTrade.price - synMark) / synMark : 1;
        if (synDiffPct < 0.015) {
          ds = synDs;
        }
      }
    }

    // Seamlessly upgrade untouched v1 default EMA20/60/120 and add 1m timeframe to legacy archives
    const upgradedPinned: Timeframe[] =
      !saved.tf1mDismissed && !saved.pinnedTimeframes.includes('1m')
        ? (['1m', ...saved.pinnedTimeframes] as Timeframe[])
        : saved.pinnedTimeframes;

    const upgraded: ReplaySession = {
      ...(isLegacyV1MaList(saved.indicators.maList)
        ? { ...saved, indicators: loadIndicatorPrefs() }
        : saved),
      symbol: sym,
      dataSource: saved.dataSource ?? ds.source,
      pinnedTimeframes: upgradedPinned,
      indexedPriceAnchor:
        saved.indexedPriceAnchor ?? resolveSessionStartAnchor(ds.minuteBars, saved.startTime),
      ...(saved.dailyChallengeDate
        ? {
            isBlindReveal: DAILY_CHALLENGE_RULES.isBlindReveal,
            positionMode: DAILY_CHALLENGE_RULES.positionMode,
            volatilitySlippageEnabled: DAILY_CHALLENGE_RULES.volatilitySlippageEnabled,
            indexedPriceEnabled: DAILY_CHALLENGE_RULES.indexedPriceEnabled,
            calendarEnabled: DAILY_CHALLENGE_RULES.calendarEnabled,
          }
        : {}),
    };

    setDataset(ds);
    setActiveSession(upgraded);
    trackEvent({
      eventType: 'session_resume',
      symbol: sym,
      sessionId: upgraded.id,
    });
    setWarmupClock(null);
    setIsPlaying(false);
    setWeekendPause(null);
    setFridayAlarm(null);
    warnedWeekendClosesRef.current = new Set();
    setShowSettlement(upgraded.status === 'COMPLETED');
    setIsLoading(false);
  };

  const handleDeleteSession = async (id: string) => {
    await deleteSession(id);
    if (userIdRef.current) {
      void deleteCloudArchive(id);
    }
    await refreshSavedList();
  };

  // Core step executor: steps N 1m bars sequentially through matching engine
  const advanceMinutes = useCallback(
    (minuteCount: number) => {
      const cur = sessionRef.current;
      if (!cur || !dataset || cur.status === 'COMPLETED') {
        setIsPlaying(false);
        return;
      }

      const spec = getAssetSpec(cur.symbol);
      const next = structuredClone(cur);
      let shouldPauseNow = false;
      let hitWeekendPause: {
        closeTime: number;
        closePrice: number;
        nextOpenTime: number;
        gapHours: number;
      } | null = null;
      let hitFridayAlarm: {
        currentTime: number;
        closeTime: number;
        nextOpenTime: number;
        hoursRemaining: number;
        gapHours: number;
      } | null = null;

      for (let step = 0; step < minuteCount; step++) {
        if (next.currentClock >= next.endTime || next.status === 'COMPLETED') {
          next.status = 'COMPLETED';
          shouldPauseNow = true;
          break;
        }
        const barIdx = lowerBoundTime(dataset.minuteBars, next.currentClock);
        if (barIdx >= dataset.minuteBars.length) {
          next.status = 'COMPLETED';
          shouldPauseNow = true;
          break;
        }
        const bar = dataset.minuteBars[barIdx];
        const triggers = processMinuteBar(next, bar, macroEvents);
        for (const trig of triggers) {
          const tone =
            trig.type === 'LIQUIDATED' || trig.type === 'SL_HIT'
              ? 'warn'
              : trig.type === 'TP_HIT' || trig.type === 'ORDER_FILLED'
                ? 'success'
                : 'info';
          pushToast(trig.message, tone);
          if (trig.type === 'TP_HIT' || (trig.realizedPnl !== undefined && trig.realizedPnl > 0)) {
            fireSound('PROFIT_CLOSE');
            if (trig.realizedPnl && trig.realizedPnl > 0) {
              triggerProfitBurst(trig.realizedPnl, spec.quoteUnit);
            }
          } else if (trig.type === 'SL_HIT' || trig.type === 'LIQUIDATED') {
            fireSound('LOSS_CLOSE');
          } else if (trig.type === 'ORDER_FILLED') {
            fireSound('ORDER_FILLED');
          } else if (trig.type === 'ALERT_CROSSED') {
            fireSound('ALERT_WARN');
          }
          if (trig.shouldPause) {
            shouldPauseNow = true;
          }
        }

        // Non-24/7 market hours handling (Gold XAUUSD & Nasdaq US100):
        // 1) 1-hour pre-weekend warning toast
        // 2) Blocking Weekend Close modal at Friday close (no last-second bailout)
        // 3) Silent skip of weekday 1h rollover maintenance
        if (
          !spec.is24x7 &&
          (next.status as ReplaySession['status']) !== 'COMPLETED' &&
          next.currentClock < next.endTime
        ) {
          const upcoming = findUpcomingWeekendClose(dataset.minuteBars, barIdx);
          if (upcoming) {
            if (upcoming.secondsUntilClose === 0 && upcoming.nextOpenBar.time < next.endTime) {
              hitWeekendPause = {
                closeTime: bar.time + 60,
                closePrice: bar.close,
                nextOpenTime: upcoming.nextOpenBar.time,
                gapHours: upcoming.gapHours,
              };
              shouldPauseNow = true;
              break;
            }
            if (
              isFridayPreWeekendWindow(bar.time, upcoming) &&
              upcoming.nextOpenBar.time < next.endTime &&
              !warnedWeekendClosesRef.current.has(upcoming.closeBar.time)
            ) {
              warnedWeekendClosesRef.current.add(upcoming.closeBar.time);
              hitFridayAlarm = {
                currentTime: bar.time,
                closeTime: upcoming.closeBar.time + 60,
                nextOpenTime: upcoming.nextOpenBar.time,
                hoursRemaining: Math.max(1, Math.round(upcoming.secondsUntilClose / 3600)),
                gapHours: upcoming.gapHours,
              };
              shouldPauseNow = true;
              break;
            }
          }

          const nextBar = dataset.minuteBars[barIdx + 1];
          if (
            nextBar &&
            nextBar.time > next.currentClock &&
            nextBar.time - bar.time < WEEKEND_GAP_SECONDS
          ) {
            // Silently jump over daily 1h rollover / minor liquidity pause
            next.currentClock = nextBar.time;
          }
        }

        if (shouldPauseNow || next.currentClock >= next.endTime) {
          if (next.currentClock >= next.endTime) {
            next.status = 'COMPLETED';
          }
          break;
        }
      }

      next.updatedAt = Date.now();
      setActiveSession(next);

      if (hitWeekendPause) {
        setFridayAlarm(null);
        setWeekendPause(hitWeekendPause);
        setIsPlaying(false);
      } else if (hitFridayAlarm) {
        setFridayAlarm(hitFridayAlarm);
        setIsPlaying(false);
      } else if (shouldPauseNow) {
        setIsPlaying(false);
      }
      if (next.status === 'COMPLETED') {
        setIsPlaying(false);
        setWeekendPause(null);
        setFridayAlarm(null);
        if (next.dailyChallengeDate) {
          const finalEq =
            next.equityHistory.length > 0
              ? next.equityHistory[next.equityHistory.length - 1].equity
              : next.walletBalance;
          const finalRet =
            next.initialCapital > 0
              ? ((finalEq - next.initialCapital) / next.initialCapital) * 100
              : 0;
          recordDailyAttemptCompletion(next.dailyChallengeDate, next.id, finalRet);
        }
        void saveSession(next).then(() => refreshSavedList());
        if (userIdRef.current) {
          void pushCloudArchive(next);
        }
        setShowSettlement(true);
        trackEvent({
          eventType: 'session_settled',
          symbol: next.symbol,
          mode: next.scenarioId ? 'SCENARIO' : 'RANDOM',
          sessionId: next.id,
          metaFlag: next.dailyChallengeDate ? `DAILY:${next.dailyChallengeDate}` : undefined,
        });
      }
    },
    [dataset, macroEvents, pushToast, tr]
  );

  // Confirm Weekend Close -> jump cleanly across weekend to Monday open bar & execute any gap fills!
  const handleConfirmWeekendJump = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur || !dataset || !weekendPause) return;

    const next = structuredClone(cur);
    next.currentClock = weekendPause.nextOpenTime;

    const openIdx = lowerBoundTime(dataset.minuteBars, weekendPause.nextOpenTime);
    if (openIdx < dataset.minuteBars.length) {
      const openBar = dataset.minuteBars[openIdx];
      const gapPct =
        weekendPause.closePrice > 0
          ? ((openBar.open - weekendPause.closePrice) / weekendPause.closePrice) * 100
          : 0;
      const triggers = processMinuteBar(next, openBar, macroEvents);
      if (Math.abs(gapPct) >= 0.05) {
        const dirText =
          gapPct >= 0
            ? tr(`高开 +${gapPct.toFixed(2)}%`, `gapped UP +${gapPct.toFixed(2)}%`)
            : tr(`低开 ${gapPct.toFixed(2)}%`, `gapped DOWN ${gapPct.toFixed(2)}%`);
        const nextScale = getPriceScaleFactor(next, effectivePriceAnchor);
        const openText = formatDisplayPrice(openBar.open, next.symbol, nextScale);
        pushToast(
          tr(
            `新一周正式开盘：${getAssetSpec(next.symbol).symbol} ${dirText}（开盘价 ${openText}）`,
            `Market reopened: ${getAssetSpec(next.symbol).symbol} ${dirText} (Open ${openText})`
          ),
          Math.abs(gapPct) >= 0.5 ? 'warn' : 'info'
        );
      }
      for (const trig of triggers) {
        const tone =
          trig.type === 'LIQUIDATED' || trig.type === 'SL_HIT'
            ? 'warn'
            : trig.type === 'TP_HIT' || trig.type === 'ORDER_FILLED'
              ? 'success'
              : 'info';
        pushToast(trig.message, tone);
      }
    }

    next.updatedAt = Date.now();
    setActiveSession(next);
    setWeekendPause(null);
    setIsPlaying(false);
    if (next.status === 'COMPLETED') {
      if (next.dailyChallengeDate) {
        const finalEq =
          next.equityHistory.length > 0
            ? next.equityHistory[next.equityHistory.length - 1].equity
            : next.walletBalance;
        const finalRet =
          next.initialCapital > 0
            ? ((finalEq - next.initialCapital) / next.initialCapital) * 100
            : 0;
        recordDailyAttemptCompletion(next.dailyChallengeDate, next.id, finalRet);
      }
      void saveSession(next).then(() => refreshSavedList());
      if (userIdRef.current) {
        void pushCloudArchive(next);
      }
      setShowSettlement(true);
      trackEvent({
        eventType: 'session_settled',
        symbol: next.symbol,
        mode: next.scenarioId ? 'SCENARIO' : 'RANDOM',
        sessionId: next.id,
        metaFlag: next.dailyChallengeDate ? `DAILY:${next.dailyChallengeDate}` : undefined,
      });
    }
  }, [dataset, weekendPause, macroEvents, pushToast, tr]);

  // Continuous playback interval driven by selected speed (1m/s..60m/s, capped at 20Hz)
  useEffect(() => {
    if (
      !isPlaying ||
      warmupClock !== null ||
      weekendPause !== null ||
      fridayAlarm !== null ||
      showDailyBriefing ||
      !activeSession ||
      activeSession.status === 'COMPLETED'
    ) {
      return;
    }

    const { intervalMs, barsPerTickFloat } = computePlaybackSchedule(speed);
    let carry = 0;

    const timer = setInterval(() => {
      carry += barsPerTickFloat;
      const step = Math.floor(carry + 1e-9);
      if (step >= 1) {
        carry -= step;
        advanceMinutes(step);
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [
    isPlaying,
    speed,
    warmupClock,
    weekendPause,
    fridayAlarm,
    showDailyBriefing,
    activeSession?.status,
    advanceMinutes,
  ]);

  const handleStepNextBar = useCallback(() => {
    const cur = sessionRef.current;
    if (
      !cur ||
      warmupClock !== null ||
      weekendPause !== null ||
      fridayAlarm !== null ||
      showDailyBriefing ||
      cur.status === 'COMPLETED'
    ) {
      return;
    }
    setIsPlaying(false);
    const tf = cur.leftTimeframe;
    const nextBarEnd = getBucketTime(cur.currentClock, tf) + TIMEFRAME_SECONDS[tf];
    const mins = Math.max(1, Math.min(10080, Math.round((nextBarEnd - cur.currentClock) / 60)));
    advanceMinutes(mins);
  }, [warmupClock, weekendPause, fridayAlarm, showDailyBriefing, advanceMinutes]);

  const handleQuickMarketOrder = useCallback(
    (side: OrderSide, notional: number, leverage: number) => {
      const cur = sessionRef.current;
      if (
        !cur ||
        cur.status === 'COMPLETED' ||
        warmupClock !== null ||
        weekendPause !== null ||
        !(markPrice > 0)
      ) {
        return;
      }
      if (!(notional > 0)) {
        pushToast(tr('请先在快捷下单条输入有效的仓位价值', 'Enter a valid quick-order notional'), 'warn');
        return;
      }
      const size = floorAssetQty(notional / markPrice, cur.symbol);
      if (!(size > 0)) {
        pushToast(tr('下单金额过小，请适当调高仓位价值', 'Order notional too small'), 'warn');
        return;
      }
      const res = placeMarketOrder(cur, {
        side,
        positionSide: side,
        markPrice,
        size,
        leverage,
        reduceOnly: false,
        currentBar: currentMinuteBar,
        macroEvents,
      });
      if (res.error) {
        fireSound('ALERT_WARN');
        pushToast(res.error, 'warn');
        return;
      }
      setActiveSession(res.session);
      fireSound('ORDER_FILLED');
      const scale = getPriceScaleFactor(cur, effectivePriceAnchor);
      const fillP = res.fillPrice ?? markPrice;
      const slipZh =
        res.slippageCost && res.slippageCost >= 0.01
          ? `（滑点 -${formatUSDT(res.slippageCost)}）`
          : '';
      const slipEn =
        res.slippageCost && res.slippageCost >= 0.01
          ? ` (slip -${formatUSDT(res.slippageCost)})`
          : '';
      pushToast(
        tr(
          `快捷市价${side === 'LONG' ? '开多' : '开空'} ${formatDisplayQty(size, cur.symbol, scale)} ${getDisplayBaseUnit(cur.symbol, scale)} @ ${formatDisplayPrice(fillP, cur.symbol, scale)}${slipZh}`,
          `Quick ${side === 'LONG' ? 'Long' : 'Short'} ${formatDisplayQty(size, cur.symbol, scale)} ${getDisplayBaseUnit(cur.symbol, scale)} @ ${formatDisplayPrice(fillP, cur.symbol, scale)}${slipEn}`
        ),
        'success'
      );
    },
    [warmupClock, weekendPause, markPrice, currentMinuteBar, macroEvents, effectivePriceAnchor, fireSound, pushToast, tr]
  );

  const handleReversePosition = useCallback(
    (side: OrderSide) => {
      const cur = sessionRef.current;
      if (!cur || cur.status === 'COMPLETED' || !(markPrice > 0)) return;
      const res = reversePosition(cur, side, markPrice, currentMinuteBar, macroEvents);
      setActiveSession(res.session);
      const spec = getAssetSpec(cur.symbol);
      const scale = getPriceScaleFactor(cur, effectivePriceAnchor);
      if (res.closeRealizedPnl && res.closeRealizedPnl > 0) {
        fireSound('PROFIT_CLOSE');
        triggerProfitBurst(res.closeRealizedPnl, spec.quoteUnit);
      } else {
        fireSound(res.error ? 'ALERT_WARN' : 'ORDER_FILLED');
      }
      if (res.error) {
        pushToast(res.error, 'warn');
        return;
      }
      const nextSideZh = side === 'LONG' ? '空仓' : '多仓';
      const nextSideEn = side === 'LONG' ? 'Short' : 'Long';
      const openP = res.openFillPrice ?? markPrice;
      const pnlText =
        res.closeRealizedPnl !== undefined
          ? ` (${formatUSDT(res.closeRealizedPnl, true)} ${spec.quoteUnit})`
          : '';
      pushToast(
        tr(
          `已一键反手开${nextSideZh} ${formatDisplayQty(res.reversedSize ?? 0, cur.symbol, scale)} ${getDisplayBaseUnit(cur.symbol, scale)} @ ${formatDisplayPrice(openP, cur.symbol, scale)}${pnlText}`,
          `Reversed into ${nextSideEn} ${formatDisplayQty(res.reversedSize ?? 0, cur.symbol, scale)} ${getDisplayBaseUnit(cur.symbol, scale)} @ ${formatDisplayPrice(openP, cur.symbol, scale)}${pnlText}`
        ),
        'success'
      );
    },
    [markPrice, currentMinuteBar, macroEvents, effectivePriceAnchor, fireSound, triggerProfitBurst, pushToast, tr]
  );

  const handleCloseAllPositions = useCallback(() => {
    const cur = sessionRef.current;
    if (!cur || cur.status === 'COMPLETED' || !(markPrice > 0)) return;
    const res = closeAllPositions(cur, markPrice, currentMinuteBar, macroEvents);
    if (res.closedCount === 0) return;
    setActiveSession(res.session);
    const spec = getAssetSpec(cur.symbol);
    if (res.totalRealizedPnl > 0) {
      fireSound('PROFIT_CLOSE');
      triggerProfitBurst(res.totalRealizedPnl, spec.quoteUnit);
    } else {
      fireSound('LOSS_CLOSE');
    }
    pushToast(
      tr(
        `已市价一键全平 ${res.closedCount} 个仓位 · 已实现盈亏 ${formatUSDT(res.totalRealizedPnl, true)} ${spec.quoteUnit}`,
        `Closed all ${res.closedCount} position(s) at market · Realized ${formatUSDT(res.totalRealizedPnl, true)} ${spec.quoteUnit}`
      ),
      res.totalRealizedPnl >= 0 ? 'success' : 'info'
    );
  }, [markPrice, currentMinuteBar, macroEvents, fireSound, triggerProfitBurst, pushToast, tr]);

  useEffect(() => {
    if (!activeSession || spectatorState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextInputElement(e.target)) return;
      const modalBlocking =
        showCalendarPrompt ||
        showDailyBriefing ||
        showSettlement ||
        showLeaderboard ||
        inspectedMacroAsset !== null ||
        weekendPause !== null ||
        fridayAlarm !== null ||
        mobileSheet !== 'NONE';

      if (e.code === 'Escape') {
        setDrawingTool('CURSOR');
        setOpenPopover(null);
        if (showDailyBriefing) setShowDailyBriefing(false);
        if (showStartGuide) setShowStartGuide(false);
        if (fridayAlarm) setFridayAlarm(null);
        if (inspectedMacroAsset) setInspectedMacroAsset(null);
        if (showLeaderboard) setShowLeaderboard(false);
        if (showSettlement) setShowSettlement(false);
        if (mobileSheet !== 'NONE') setMobileSheet('NONE');
        return;
      }

      if (modalBlocking) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (showStartGuide) {
          if (dontShowGuideAgain) {
            try {
              localStorage.setItem('trader_trainer_hide_start_guide', '1');
            } catch {
              // ignore
            }
          }
          setShowStartGuide(false);
          if (activeSession.status !== 'COMPLETED') {
            setIsPlaying(true);
          }
          return;
        }
        if (warmupClock !== null) {
          setWarmupClock(null);
          return;
        }
        if (activeSession.status !== 'COMPLETED') {
          setIsPlaying((p) => !p);
        }
      } else if (e.code === 'ArrowRight') {
        if (showStartGuide) return;
        e.preventDefault();
        handleStepNextBar();
      } else if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'KeyB') {
        if (showStartGuide) return;
        e.preventDefault();
        handleQuickMarketOrder('LONG', uiPrefsRef.current.quickTradeNotional, uiPrefsRef.current.quickTradeLeverage);
      } else if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'KeyS') {
        if (showStartGuide) return;
        e.preventDefault();
        handleQuickMarketOrder('SHORT', uiPrefsRef.current.quickTradeNotional, uiPrefsRef.current.quickTradeLeverage);
      } else if (e.shiftKey && e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyP') {
        if (showStartGuide) return;
        e.preventDefault();
        handleCloseAllPositions();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSession,
    spectatorState,
    warmupClock,
    weekendPause,
    fridayAlarm,
    showCalendarPrompt,
    showDailyBriefing,
    showSettlement,
    showLeaderboard,
    inspectedMacroAsset,
    mobileSheet,
    showStartGuide,
    dontShowGuideAgain,
    handleStepNextBar,
    handleQuickMarketOrder,
    handleCloseAllPositions,
  ]);

  // Hold Cmd (macOS) / Ctrl (Win/Linux) to temporarily invert Magnet Mode
  useEffect(() => {
    if (!activeSession || spectatorState) {
      setMagnetModifierHeld(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        setMagnetModifierHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Meta' || e.key === 'Control') {
        setMagnetModifierHeld(false);
      }
    };
    const onBlur = () => setMagnetModifierHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [activeSession, spectatorState]);

  const handleSpectateLeaderboardEntry = async (entry: LeaderboardEntry) => {
    const todayKey = getTodayDailyKey();
    if (entry.dailyDate === todayKey) {
      const isOwn =
        activeSession?.id === entry.id || savedSessions.some((s) => s.id === entry.id);
      const snap = getDailyAttemptSnapshot(todayKey, savedSessions);
      const allDone = snap.attemptsRemaining <= 0 && !snap.activeSession;
      if (!isOwn && !allDone) {
        pushToast(
          tr(
            `公平护栏：请先用完今日 ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} 次挑战机会再观摩他人回放（本人的记录可随时回放）`,
            `Fair-play lock: finish all ${DAILY_MAX_ATTEMPTS}/${DAILY_MAX_ATTEMPTS} daily attempts before watching others’ replays (your own runs can be replayed anytime)`
          ),
          'warn'
        );
        return;
      }
    }
    setShowLeaderboard(false);
    setIsPlaying(false);
    beginLoadingProgress(
      12,
      tr(`正在拉取 @${entry.username} 的实战录像...`, `Loading @${entry.username}'s replay tape...`)
    );

    try {
      const fetched = await fetchLeaderboardReplay(entry.id);
      if (!fetched) {
        pushToast(
          tr('该条榜单记录暂未收录可回放录像', 'No replay tape recorded for this entry'),
          'warn'
        );
        return;
      }

      const tape = fetched.replayTape;
      const sym = normalizeSymbol(entry.symbol);
      const ds = await loadMarketDataset(
        tape.startTime,
        tape.endTime,
        (pct, msg) => {
          reportLoadingProgress(pct, msg);
        },
        sym,
        { forceSynthetic: tape.dataSource === 'SYNTHETIC_FALLBACK' }
      );

      if (
        ds.source !== 'SYNTHETIC_FALLBACK' &&
        !verifyReplayTapeAgainstCandles(tape, ds.minuteBars)
      ) {
        pushToast(
          tr('该录像未通过历史 K 线价格核验，无法观摩', 'Replay failed historical candle price verification'),
          'warn'
        );
        return;
      }

      const allTrades = getAllTapeTrades(tape);
      const startClock = computeSpectatorLeadInClock(tape, allTrades);
      const validTf: Timeframe = ALL_TIMEFRAMES.includes(tape.defaultTimeframe)
        ? tape.defaultTimeframe
        : '15m';

      setSpectatorState({
        entry: fetched.entry,
        tape,
        allTrades,
        dataset: ds,
        clock: startClock,
        isPlaying: true,
        smartSpeed: true,
        manualSpeedMps: 15,
        timeframe: validTf,
        showDrawings: tape.drawings.length > 0,
      });
    } catch {
      pushToast(
        tr('拉取录像数据失败，请稍后重试', 'Failed to load replay tape, please try again'),
        'warn'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleWatchLocalSessionReplay = async (
    targetSession: ReplaySession,
    existingDataset?: MarketDataset | null
  ) => {
    if (!targetSession.trades || targetSession.trades.length === 0) {
      pushToast(
        tr('本局暂无成交记录，无法生成实战录像', 'No executed trades in this session to replay'),
        'warn'
      );
      return;
    }

    setShowSettlement(false);
    setShowLeaderboard(false);
    setIsPlaying(false);

    const tape = buildReplayTape(targetSession);
    const allTrades = getAllTapeTrades(tape);
    const startClock = computeSpectatorLeadInClock(tape, allTrades);
    const validTf: Timeframe = ALL_TIMEFRAMES.includes(tape.defaultTimeframe)
      ? tape.defaultTimeframe
      : '15m';
    const archiveStats = computeArchiveAnalytics(targetSession);
    const sym = normalizeSymbol(targetSession.symbol);
    const durationDays = Math.max(
      1,
      Math.round((targetSession.endTime - targetSession.startTime) / 86400)
    );
    const calmar = Number(
      (archiveStats.returnPct / Math.max(1, archiveStats.maxDrawdownPct)).toFixed(2)
    );
    const localEntry: LeaderboardEntry = {
      id: targetSession.id,
      username: user?.displayName || getOrCreateDefaultUsername(),
      symbol: sym,
      mode: targetSession.scenarioId ? 'SCENARIO' : 'RANDOM',
      scenarioId: targetSession.scenarioId,
      sessionLabel: targetSession.name,
      durationDays,
      returnPct: archiveStats.returnPct,
      netPnl: archiveStats.netPnl,
      maxDrawdownPct: archiveStats.maxDrawdownPct,
      winRatePct: archiveStats.winRatePct,
      payoffRatio: Number.isFinite(archiveStats.payoffRatio) ? archiveStats.payoffRatio : 0,
      closedTradeCount: archiveStats.closedTradeCount,
      totalExecutions: targetSession.trades.length,
      calmarScore: calmar,
      submittedAt: targetSession.updatedAt,
      hasReplay: true,
    };

    if (existingDataset) {
      setSpectatorState({
        entry: localEntry,
        tape,
        allTrades,
        dataset: existingDataset,
        clock: startClock,
        isPlaying: true,
        smartSpeed: true,
        manualSpeedMps: 15,
        timeframe: validTf,
        showDrawings: tape.drawings.length > 0,
        isSelfReplay: true,
      });
      return;
    }

    beginLoadingProgress(12, tr('正在加载你的实战录像行情...', 'Loading market data for your replay...'));
    try {
      const ds = await loadMarketDataset(
        tape.startTime,
        tape.endTime,
        (pct, msg) => {
          reportLoadingProgress(pct, msg);
        },
        sym,
        { forceSynthetic: tape.dataSource === 'SYNTHETIC_FALLBACK' }
      );
      setSpectatorState({
        entry: localEntry,
        tape,
        allTrades,
        dataset: ds,
        clock: startClock,
        isPlaying: true,
        smartSpeed: true,
        manualSpeedMps: 15,
        timeframe: validTf,
        showDrawings: tape.drawings.length > 0,
        isSelfReplay: true,
      });
    } catch {
      pushToast(
        tr('加载录像行情失败，请稍后重试', 'Failed to load replay market data'),
        'warn'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleChallengeLeaderboardEntry = async (entry: LeaderboardEntry) => {
    setShowLeaderboard(false);
    setSpectatorState(null);
    const sym = normalizeSymbol(entry.symbol);
    let startDate = '';
    let endDate = '';
    let scenarioId = entry.scenarioId;

    if (entry.hasReplay) {
      beginLoadingProgress(8, tr('正在匹配同款历史行情区间...', 'Matching exact historical market window...'));
      const fetched = await fetchLeaderboardReplay(entry.id);
      if (fetched) {
        startDate = new Date(fetched.replayTape.startTime * 1000).toISOString().slice(0, 10);
        endDate = new Date(
          Math.max(fetched.replayTape.startTime, fetched.replayTape.endTime - 60) * 1000
        )
          .toISOString()
          .slice(0, 10);
      }
    }

    if (!startDate && scenarioId) {
      const preset = getScenarioById(scenarioId);
      if (preset) {
        startDate = preset.startDate;
        endDate = preset.endDate;
      }
    }

    if (!startDate || !endDate) {
      setIsLoading(false);
      pushToast(tr('该记录缺少历史区间信息，暂无法发起挑战', 'Missing historical range for challenge'), 'warn');
      return;
    }

    await handleStartNewSession({
      symbol: sym,
      name: entry.sessionLabel,
      scenarioId,
      isBlindReveal: false,
      skipCalendarPrompt: true,
      challengeTarget: {
        username: entry.username,
        returnPct: entry.returnPct,
        maxDrawdownPct: entry.maxDrawdownPct,
        sessionLabel: entry.sessionLabel,
      },
      startDate,
      endDate,
      initialCapital: 10000,
      pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
      calendarEnabled: false,
      positionMode: 'HEDGE',
    });
  };

  // Spectator Cinema Mode playback loop (20Hz-capped fractional carry with Smart/Manual Speed)
  const spectatorEffectiveSpeed = useMemo(() => {
    if (!spectatorState) return 15;
    if (!spectatorState.smartSpeed) return spectatorState.manualSpeedMps;
    const mark = getSpectatorMarkPrice(spectatorState.dataset.minuteBars, spectatorState.clock);
    const snap = computeSpectatorSnapshot(
      spectatorState.tape,
      spectatorState.allTrades,
      spectatorState.clock,
      mark
    );
    return snap.smartSpeedMps;
  }, [spectatorState]);

  useEffect(() => {
    if (!spectatorState || !spectatorState.isPlaying) return;
    const { intervalMs, barsPerTickFloat } = computePlaybackSchedule(spectatorEffectiveSpeed);
    let carry = 0;

    const timer = window.setInterval(() => {
      carry += barsPerTickFloat;
      const stepMins = Math.floor(carry + 1e-9);
      if (stepMins < 1) return;
      carry -= stepMins;
      setSpectatorState((prev) => {
        if (!prev || !prev.isPlaying) return prev;
        const nextClock = Math.min(prev.tape.settledAt, prev.clock + stepMins * 60);
        const reachedEnd = nextClock >= prev.tape.settledAt;
        return {
          ...prev,
          clock: nextClock,
          isPlaying: reachedEnd ? false : prev.isPlaying,
        };
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [spectatorState?.isPlaying, spectatorState?.entry.id, spectatorEffectiveSpeed]);

  // Spectator hotkeys: Space to play/pause, Left/Right to jump between trades
  useEffect(() => {
    if (!spectatorState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTextInputElement(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        setSpectatorState((prev) => {
          if (!prev) return prev;
          const atEnd = prev.clock >= prev.tape.settledAt - 60;
          return {
            ...prev,
            clock: atEnd ? computeSpectatorLeadInClock(prev.tape, prev.allTrades) : prev.clock,
            isPlaying: atEnd ? true : !prev.isPlaying,
          };
        });
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        setSpectatorState((prev) => {
          if (!prev) return prev;
          const next = prev.allTrades.find((t) => t.time > prev.clock + 250);
          return next ? { ...prev, clock: Math.max(prev.tape.startTime, next.time - 240) } : prev;
        });
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        setSpectatorState((prev) => {
          if (!prev) return prev;
          const earlier = [...prev.allTrades].reverse().find((t) => t.time < prev.clock - 60);
          return earlier
            ? { ...prev, clock: Math.max(prev.tape.startTime, earlier.time - 240) }
            : prev;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [Boolean(spectatorState)]);

  const handleBackToLauncher = async () => {
    setIsPlaying(false);
    setWarmupClock(null);
    if (activeSession) {
      await saveSession(activeSession);
      if (userIdRef.current) {
        void pushCloudArchive(activeSession);
      }
    }
    await refreshSavedList();
    setActiveSession(null);
    setDataset(null);
    setWeekendPause(null);
    setFridayAlarm(null);
    setShowSettlement(false);
    setShowDailyBriefing(false);
    setShowCalendarPrompt(false);
    setShowStartGuide(false);
    setMobileSheet('NONE');
    pendingStartGuideRef.current = false;
  };

  const handleFinishSession = async () => {
    if (!activeSession) return;
    setIsPlaying(false);
    const next: ReplaySession = {
      ...activeSession,
      status: 'COMPLETED',
      updatedAt: Date.now(),
    };
    if (next.dailyChallengeDate) {
      const finalEq = computeAccountEquity(next, markPrice);
      const finalRet =
        next.initialCapital > 0 ? ((finalEq - next.initialCapital) / next.initialCapital) * 100 : 0;
      recordDailyAttemptCompletion(next.dailyChallengeDate, next.id, finalRet);
    }
    setActiveSession(next);
    await saveSession(next);
    await refreshSavedList();
    if (userIdRef.current) {
      void pushCloudArchive(next);
    }
    setShowSettlement(true);
    trackEvent({
      eventType: 'session_settled',
      symbol: next.symbol,
      mode: next.scenarioId ? 'SCENARIO' : 'RANDOM',
      sessionId: next.id,
      metaFlag: next.dailyChallengeDate ? `DAILY:${next.dailyChallengeDate}` : undefined,
    });
  };

  /* ==================== SPECTATOR CINEMA REPLAY MODE ==================== */
  if (spectatorState) {
    const { entry, tape, allTrades, dataset: spDs, clock: spClock } = spectatorState;
    const spSpec = getAssetSpec(entry.symbol);
    const spMark = getSpectatorMarkPrice(spDs.minuteBars, spClock);
    const spSnap = computeSpectatorSnapshot(tape, allTrades, spClock, spMark);
    const spSession = buildSpectatorSession({
      entry,
      tape,
      snapshot: spSnap,
      timeframe: spectatorState.timeframe,
      showDrawings: spectatorState.showDrawings,
    });
    const spActivePositions = [spSnap.positions.LONG, spSnap.positions.SHORT].filter(
      (p): p is NonNullable<typeof p> => Boolean(p)
    );

    const handleJumpPrev = () => {
      const earlier = [...allTrades].reverse().find((t) => t.time < spClock - 60);
      if (earlier) {
        setSpectatorState((p) =>
          p ? { ...p, clock: Math.max(p.tape.startTime, earlier.time - 240) } : p
        );
      }
    };

    const handleJumpNext = () => {
      const next = allTrades.find((t) => t.time > spClock + 250);
      if (next) {
        setSpectatorState((p) =>
          p ? { ...p, clock: Math.max(p.tape.startTime, next.time - 240) } : p
        );
      }
    };

    return (
      <div className="terminal-shell spectator-mode-shell">
        <div className="terminal-body spectator-studio-body">
          <div className="workspace-left spectator-left-col">
            <header className="terminal-topbar spectator-topbar">
              <div className="topbar-left">
                <button
                  type="button"
                  className="spectator-exit-btn"
                  onClick={() => setSpectatorState(null)}
                  title={tr('退出观摩返回', 'Exit spectator mode')}
                >
                  <ArrowLeft size={14} />
                  <span>{tr('退出观摩', 'Exit')}</span>
                </button>
                <BrandLogo size={20} showWordmark={false} />
                <div className="symbol-clock-box">
                  <div className="symbol-row">
                    <strong>{spSpec.symbol}</strong>
                    <span className="spectator-live-badge">
                      {spectatorState.isSelfReplay
                        ? tr(`我的实战回放 · @${entry.username}`, `MY REPLAY · @${entry.username}`)
                        : entry.traderType === 'AI'
                          ? tr(
                              `AI 实战回放 · 🤖 ${entry.aiModel || 'AI'}`,
                              `AI REPLAY · 🤖 ${entry.aiModel || 'AI'}`
                            )
                          : tr(`正在观摩 @${entry.username}`, `WATCHING @${entry.username}`)}
                    </span>
                  </div>
                  <div className="clock-row">
                    <span>{formatUTC(spClock)}</span>
                    <span className="progress-inline">
                      ({spSnap.visibleTrades.length}/{allTrades.length} {tr('笔成交', 'fills')})
                    </span>
                  </div>
                </div>
              </div>

              {isMobile && (
                <div className="topbar-right">
                  <button
                    type="button"
                    className="spectator-top-duel-btn"
                    onClick={() => void handleChallengeLeaderboardEntry(entry)}
                  >
                    <Swords size={13} />
                    <span>{tr('挑战同款行情', 'Challenge Market')}</span>
                  </button>
                </div>
              )}
            </header>

            <div className="spectator-chart-stage">
              {/* Live Cinematic Action Cue Floating Pill */}
              {spSnap.cue && (
                <div className={`spectator-cue-pill cue-${spSnap.cue.kind.toLowerCase()}`}>
                  <Zap size={13} />
                  <span>
                    {spSnap.cue.kind === 'INCOMING'
                      ? tr(
                          `即将出手 · ${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} @ ${formatAssetPrice(spSnap.cue.trade.price, entry.symbol)}`,
                          `Incoming · ${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} @ ${formatAssetPrice(spSnap.cue.trade.price, entry.symbol)}`
                        )
                      : spSnap.cue.kind === 'FILLED_OPEN'
                        ? tr(
                            `出手执行 · ${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} @ ${formatAssetPrice(spSnap.cue.trade.price, entry.symbol)}`,
                            `Executed · ${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} @ ${formatAssetPrice(spSnap.cue.trade.price, entry.symbol)}`
                          )
                        : tr(
                            `${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} ${formatUSDT(spSnap.cue.trade.realizedPnl, true)} ${spSpec.quoteUnit}`,
                            `${tradeActionLabel(spSnap.cue.trade.action, spSnap.cue.trade.side, lang)} ${formatUSDT(spSnap.cue.trade.realizedPnl, true)} ${spSpec.quoteUnit}`
                          )}
                  </span>
                </div>
              )}

              <ChartPane
                paneId="left"
                symbol={spSpec.symbol}
                timeframe={spectatorState.timeframe}
                pinnedTimeframes={['1m', '5m', '15m', '1h', '4h', '1d']}
                onChangeTimeframe={(tf) =>
                  setSpectatorState((p) => (p ? { ...p, timeframe: tf } : p))
                }
                preWarmBars={spDs.preWarm[spectatorState.timeframe]}
                minuteBars={spDs.minuteBars}
                currentClock={spClock}
                markPrice={spMark}
                indicators={spSession.indicators}
                position={spSession.position}
                positions={spActivePositions}
                openOrders={[]}
                trades={spSnap.visibleTrades}
                drawings={spSession.drawings}
                activeTool="CURSOR"
                magnetMode="OFF"
                onAddDrawing={() => undefined}
                onUpdateDrawing={() => undefined}
                onRemoveDrawing={() => undefined}
                onResetTool={() => undefined}
                macroEvents={[]}
                calendarEnabled={false}
                trajectoryMode="ALL"
              />
            </div>

            <SpectatorControlBar
              tape={tape}
              allTrades={allTrades}
              clock={spClock}
              isPlaying={spectatorState.isPlaying}
              smartSpeed={spectatorState.smartSpeed}
              effectiveSpeedMps={spectatorEffectiveSpeed}
              manualSpeedMps={spectatorState.manualSpeedMps}
              showDrawings={spectatorState.showDrawings}
              hasDrawings={tape.drawings.length > 0}
              onTogglePlay={() =>
                setSpectatorState((p) => (p ? { ...p, isPlaying: !p.isPlaying } : p))
              }
              onScrub={(nextClock) =>
                setSpectatorState((p) => (p ? { ...p, clock: nextClock } : p))
              }
              onJumpPrevTrade={handleJumpPrev}
              onJumpNextTrade={handleJumpNext}
              onToggleSmartSpeed={() =>
                setSpectatorState((p) => (p ? { ...p, smartSpeed: !p.smartSpeed } : p))
              }
              onChangeManualSpeed={(mps) =>
                setSpectatorState((p) => (p ? { ...p, manualSpeedMps: mps } : p))
              }
              onToggleShowDrawings={() =>
                setSpectatorState((p) => (p ? { ...p, showDrawings: !p.showDrawings } : p))
              }
              onJumpOverview={() =>
                setSpectatorState((p) =>
                  p ? { ...p, clock: p.tape.settledAt, isPlaying: false } : p
                )
              }
              onRestartVideo={() =>
                setSpectatorState((p) =>
                  p
                    ? {
                        ...p,
                        clock: computeSpectatorLeadInClock(p.tape, p.allTrades),
                        isPlaying: true,
                      }
                    : p
                )
              }
            />
          </div>

          {!isMobile && (
            <SpectatorSidePanel
              entry={entry}
              tape={tape}
              allTrades={allTrades}
              snapshot={spSnap}
              markPrice={spMark}
              widthPx={rightPanelWidth}
              onJumpToTrade={(tradeTime) =>
                setSpectatorState((p) =>
                  p ? { ...p, clock: Math.max(p.tape.startTime, tradeTime - 240) } : p
                )
              }
              onChallengeSame={() => void handleChallengeLeaderboardEntry(entry)}
            />
          )}
        </div>

        {isLoading && (
          <div className="global-loading-overlay">
            <div className="global-loading-card">
              <div className="global-loading-msg">{loadingMsg || tr('正在加载历史行情...', 'Loading historical market...')}</div>
              <div className="global-loading-track">
                <div
                  className="global-loading-fill"
                  style={{ width: `${Math.max(6, Math.min(100, loadingPct))}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {toasts.length > 0 && (
          <div className="toast-stack">
            {toasts.map((toast) => (
              <div key={toast.id} className={`toast-item ${toast.tone}`}>
                {toast.text}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (!activeSession || !dataset) {
    return (
      <>
        <SessionLauncher
          savedSessions={savedSessions}
          isLoading={isLoading}
          loadingPct={loadingPct}
          loadingMsg={loadingMsg}
          onStartNewSession={handleStartNewSession}
          onResumeSession={handleResumeSession}
          onWatchArchiveReplay={(s) => {
            void handleWatchLocalSessionReplay(s);
          }}
          onDeleteSession={handleDeleteSession}
          onOpenLeaderboard={openLeaderboardModal}
          onOpenAnalytics={() => setShowAnalytics(true)}
          onOpenMcp={() => setShowMcpModal(true)}
        />
        {showAnalytics && (
          <AnalyticsDashboardModal
            sessions={savedSessions}
            onClose={() => setShowAnalytics(false)}
          />
        )}
        {showMcpModal && <McpConnectModal onClose={() => setShowMcpModal(false)} />}
        {showLeaderboard && (
          <LeaderboardModal
            initialTab={leaderboardInitialTab}
            savedSessions={savedSessions}
            onStartDailyChallenge={() => {
              setShowLeaderboard(false);
              const todayKey = getTodayDailyKey();
              const info = getDailyChallengeForDate(todayKey);
              const snap = getDailyAttemptSnapshot(todayKey, savedSessions);
              if (snap.activeSession) {
                void handleResumeSession(snap.activeSession);
                return;
              }
              if (snap.attemptsRemaining <= 0) return;
              void handleStartNewSession({
                symbol: info.symbol,
                name: lang === 'en' ? info.preset.titleEn ?? info.preset.title : info.preset.title,
                scenarioId: info.preset.id,
                isBlindReveal: DAILY_CHALLENGE_RULES.isBlindReveal,
                dailyChallengeDate: todayKey,
                dailyAttemptNumber: snap.attemptsUsed + 1,
                skipCalendarPrompt: true,
                startDate: info.preset.startDate,
                endDate: info.preset.endDate,
                initialCapital: DAILY_CHALLENGE_RULES.initialCapital,
                pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
                calendarEnabled: DAILY_CHALLENGE_RULES.calendarEnabled,
                positionMode: DAILY_CHALLENGE_RULES.positionMode,
                volatilitySlippageEnabled: DAILY_CHALLENGE_RULES.volatilitySlippageEnabled,
                indexedPriceEnabled: DAILY_CHALLENGE_RULES.indexedPriceEnabled,
              });
            }}
            onClose={() => setShowLeaderboard(false)}
            onSpectateEntry={(entry) => {
              void handleSpectateLeaderboardEntry(entry);
            }}
            onChallengeEntry={(entry) => {
              void handleChallengeLeaderboardEntry(entry);
            }}
          />
        )}
        {toasts.length > 0 && (
          <div className="toast-stack">
            {toasts.map((toast) => (
              <div key={toast.id} className={`toast-item ${toast.tone}`}>
                {toast.text}
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  const activeAssetSpec = getAssetSpec(activeSession.symbol);
  const maskBlindDates = Boolean(
    activeSession.isBlindReveal && activeSession.status !== 'COMPLETED'
  );
  const fmtActivePrice = (v: number) =>
    formatDisplayPrice(v, activeSession.symbol, displayPriceScale);
  const fmtActiveQty = (q: number) =>
    formatDisplayQty(q, activeSession.symbol, displayPriceScale);
  const activeQtyUnit = getDisplayBaseUnit(activeSession.symbol, displayPriceScale);
  const chartMarkPrice = toDisplayPrice(markPrice, displayPriceScale);
  const activePositions = getActivePositions(activeSession);
  const equity = computeAccountEquity(activeSession, markPrice);
  const unrealized = computeTotalUnrealizedPnl(activeSession, markPrice);
  const totalReturnPct =
    activeSession.initialCapital > 0
      ? ((equity - activeSession.initialCapital) / activeSession.initialCapital) * 100
      : 0;
  const progressPct = Math.min(
    100,
    Math.max(
      0,
      ((effectiveClock - activeSession.startTime) /
        Math.max(1, activeSession.endTime - activeSession.startTime)) *
        100
    )
  );

  return (
    <div className="terminal-shell" onClick={() => setOpenPopover(null)}>
      {/* Top Control Header */}
      <header className="terminal-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="topbar-left">
          <button
            className="nav-back-btn"
            onClick={handleBackToLauncher}
            title={tr('保存并返回存档首页', 'Save & return home')}
          >
            <ArrowLeft size={14} />
          </button>

          <BrandLogo size={20} showWordmark={false} />

          <div
            className="symbol-clock-box"
            title={
              dataset.source === 'BINANCE'
                ? tr('Binance 1m 实盘源', 'Binance 1m Feed')
                : dataset.source === 'DUKASCOPY'
                  ? tr('Dukascopy 1m 机构源', 'Dukascopy 1m Feed')
                  : tr('本地高拟真源', 'Local Calibrated')
            }
          >
            <div className="symbol-row">
              <strong>{activeAssetSpec.symbol}</strong>
              <span className="perp-tag">
                {lang === 'en' ? activeAssetSpec.badgeEn : activeAssetSpec.badgeZh}
              </span>
              {activeSession.dailyChallengeDate ? (
                <button
                  type="button"
                  className="source-tag daily-topbar-tag"
                  onClick={() => setShowDailyBriefing(true)}
                  title={tr('点击查看每日挑战统一公平规则', 'Click to view Daily Challenge locked fair rules')}
                >
                  <Zap size={10} />
                  <span>
                    {tr(
                      `每日挑战 ${activeSession.dailyAttemptNumber ?? 1}/${DAILY_MAX_ATTEMPTS}`,
                      `DAILY ${activeSession.dailyAttemptNumber ?? 1}/${DAILY_MAX_ATTEMPTS}`
                    )}
                  </span>
                </button>
              ) : maskBlindDates ? (
                <span className="source-tag blind-reveal-tag">
                  {tr('事件待揭晓', 'EVENT HIDDEN')}
                </span>
              ) : (
                <span className="source-tag">
                  {dataset.source === 'BINANCE'
                    ? tr('Binance 1m 实盘源', 'Binance 1m Feed')
                    : dataset.source === 'DUKASCOPY'
                      ? tr('Dukascopy 1m 机构源', 'Dukascopy 1m Feed')
                      : tr('本地高拟真源', 'Local Calibrated')}
                </span>
              )}
            </div>
            <div className="clock-row">
              <span>
                {maskBlindDates
                  ? formatRelativeDayClock(effectiveClock, activeSession.startTime)
                  : formatUTC(effectiveClock)}
              </span>
              <span
                className="utc-info-trigger"
                tabIndex={0}
                aria-label={tr(
                  '历史行情时间采用 UTC（格林威治标准时间）',
                  'Historical market replay uses UTC (Greenwich Mean Time)'
                )}
              >
                <Info size={11} />
                <span className="utc-info-tooltip" role="tooltip">
                  {tr(
                    '历史行情与 K 线统一采用 UTC（格林威治标准时间），与交易所日线 00:00 收线保持一致。',
                    'Historical candles & replay clock use UTC (Greenwich Mean Time), aligned with exchange daily closes.'
                  )}
                </span>
              </span>
              <span className="progress-inline">({progressPct.toFixed(1)}%)</span>
            </div>
          </div>
        </div>

        {/* Center Playback Controls */}
        <div className="playback-bar">
          <button
            className={`play-toggle-btn ${isPlaying ? 'playing' : ''}`}
            disabled={
              warmupClock !== null ||
              weekendPause !== null ||
              activeSession.status === 'COMPLETED'
            }
            onClick={() => setIsPlaying((p) => !p)}
            title={tr('空格键 (Space) 播放 / 暂停', 'Space: Play / Pause')}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
            <span>{isPlaying ? tr('暂停', 'Pause') : tr('播放', 'Play')}</span>
          </button>

          <button
            className="step-btn"
            disabled={
              warmupClock !== null ||
              weekendPause !== null ||
              activeSession.status === 'COMPLETED'
            }
            onClick={(e) => {
              handleStepNextBar();
              e.currentTarget.blur();
            }}
            title={tr(
              `跳至当前周期的下一根 K 线 · ${TIMEFRAME_LABELS[activeSession.leftTimeframe]} (→)`,
              `Step to next ${activeSession.leftTimeframe} candle (→)`
            )}
            aria-label={tr(
              `跳至当前周期的下一根 K 线 (${TIMEFRAME_LABELS[activeSession.leftTimeframe]})`,
              `Step to next ${activeSession.leftTimeframe} candle`
            )}
          >
            <SkipForward size={14} />
          </button>

          <div
            className="speed-selector speed-slider-control"
            title={tr(
              '拖动连续调节回放速度（1s=1m ~ 1s=1h），点击下方刻度可快速切档',
              'Drag to adjust playback speed continuously (1s=1m – 1s=1h), or click a stop below'
            )}
          >
            <div className="speed-readout">
              <FastForward size={12} />
              <span>{formatPlaybackSpeed(speed)}</span>
            </div>
            <div className="speed-track-wrap">
              <div className="speed-track-rail">
                <div
                  className="speed-track-fill"
                  style={{ width: `${(speedToSliderPos(speed) / SPEED_SLIDER_MAX) * 100}%` }}
                />
                {SPEED_STOPS.map((stop, idx) => (
                  <span
                    key={stop}
                    className={`speed-track-dot ${speed >= stop ? 'passed' : ''}`}
                    style={{ left: `${(idx / (SPEED_STOPS.length - 1)) * 100}%` }}
                  />
                ))}
              </div>
              <input
                type="range"
                min={0}
                max={SPEED_SLIDER_MAX}
                step={1}
                value={speedToSliderPos(speed)}
                onChange={(e) => setSpeed(sliderPosToSpeed(Number(e.target.value)))}
                onPointerUp={(e) => e.currentTarget.blur()}
                onMouseUp={(e) => e.currentTarget.blur()}
                onTouchEnd={(e) => e.currentTarget.blur()}
                className="speed-range-input"
                aria-label={tr('回放速度', 'Playback speed')}
              />
              <div className="speed-stops-row">
                {SPEED_STOPS.map((stop, idx) => (
                  <button
                    key={stop}
                    type="button"
                    className={`speed-stop-btn ${
                      idx === 0 ? 'align-start' : idx === SPEED_STOPS.length - 1 ? 'align-end' : 'align-mid'
                    } ${speed === stop ? 'active' : ''}`}
                    style={{ left: `${(idx / (SPEED_STOPS.length - 1)) * 100}%` }}
                    onClick={(e) => {
                      setSpeed(stop);
                      e.currentTarget.blur();
                    }}
                  >
                    {stop === 60 ? '1h' : `${stop}m`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="popover-anchor">
            <button
              className={`tool-btn ${openPopover === 'AUTOPAUSE' ? 'active' : ''}`}
              onClick={() => setOpenPopover(openPopover === 'AUTOPAUSE' ? null : 'AUTOPAUSE')}
            >
              <Bell size={14} /> {tr('自动暂停', 'Auto-Pause')}
            </button>
            {openPopover === 'AUTOPAUSE' && (
              <div className="dropdown-popover">
                <h4>{tr('智能自动暂停触发器', 'Auto-Pause Triggers')}</h4>
                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.autoPause.onOrderFill}
                    onChange={(e) =>
                      setActiveSession({
                        ...activeSession,
                        autoPause: { ...activeSession.autoPause, onOrderFill: e.target.checked },
                      })
                    }
                  />
                  <span>{tr('限价委托成交时暂停', 'Pause on limit order fill')}</span>
                </label>
                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.autoPause.onTpSl}
                    onChange={(e) =>
                      setActiveSession({
                        ...activeSession,
                        autoPause: { ...activeSession.autoPause, onTpSl: e.target.checked },
                      })
                    }
                  />
                  <span>{tr('止盈 / 止损触发时暂停', 'Pause on TP / SL trigger')}</span>
                </label>
                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.autoPause.onPriceAlert}
                    onChange={(e) =>
                      setActiveSession({
                        ...activeSession,
                        autoPause: { ...activeSession.autoPause, onPriceAlert: e.target.checked },
                      })
                    }
                  />
                  <span>{tr('触及图表价格预警线暂停', 'Pause on price alert line')}</span>
                </label>
                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.autoPause.onMacroEvent}
                    onChange={(e) =>
                      setActiveSession({
                        ...activeSession,
                        autoPause: { ...activeSession.autoPause, onMacroEvent: e.target.checked },
                      })
                    }
                  />
                  <span>{tr('高星级宏观事件前15m暂停', 'Pause 15m before high-impact macro')}</span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Chart Layout, Custom EMA/MA Settings, Drawings & Calendar */}
        <div className="chart-tools-bar">
          <button
            className={`tool-btn icon-only-tool ${activeSession.layoutMode === 'SINGLE' ? 'active' : ''}`}
            onClick={() => setActiveSession({ ...activeSession, layoutMode: 'SINGLE' })}
            title={tr('单图模式', 'Single chart')}
          >
            <Square size={13} />
          </button>
          <button
            className={`tool-btn icon-only-tool ${activeSession.layoutMode === 'DUAL' ? 'active' : ''}`}
            onClick={() => setActiveSession({ ...activeSession, layoutMode: 'DUAL' })}
            title={tr('左右双周期同屏', 'Dual split-screen')}
          >
            <Columns size={13} />
          </button>

          <div className="popover-anchor">
            <button
              className={`tool-btn ${openPopover === 'TF' ? 'active' : ''}`}
              onClick={() => setOpenPopover(openPopover === 'TF' ? null : 'TF')}
            >
              <CheckSquare size={13} /> {tr('周期', 'TF')}
            </button>
            {openPopover === 'TF' && (
              <div className="dropdown-popover">
                <h4>{tr('配置常驻 K 线周期', 'Pinned Timeframes')}</h4>
                {ALL_TIMEFRAMES.map((tf) => (
                  <label key={tf} className="pop-check">
                    <input
                      type="checkbox"
                      checked={activeSession.pinnedTimeframes.includes(tf)}
                      onChange={() => {
                        const has = activeSession.pinnedTimeframes.includes(tf);
                        if (has && activeSession.pinnedTimeframes.length <= 1) return;
                        const nextList = has
                          ? activeSession.pinnedTimeframes.filter((t) => t !== tf)
                          : ALL_TIMEFRAMES.filter(
                              (t) => t === tf || activeSession.pinnedTimeframes.includes(t)
                            );
                        setActiveSession({
                          ...activeSession,
                          pinnedTimeframes: nextList,
                          tf1mDismissed: tf === '1m' ? has : activeSession.tf1mDismissed,
                        });
                      }}
                    />
                    <span>
                      {tr(`${TIMEFRAME_LABELS[tf]} (${tf})`, tf.toUpperCase())}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Upgraded Custom EMA(X) / MA(X), MACD & RSI Indicator Settings Popover */}
          <div className="popover-anchor">
            <button
              className={`tool-btn ${openPopover === 'IND' ? 'active' : ''}`}
              onClick={() => setOpenPopover(openPopover === 'IND' ? null : 'IND')}
              title={tr('配置均线、成交量、MACD 与 RSI 副图指标', 'Configure MA/EMA, Volume, MACD & RSI')}
            >
              <Settings2 size={13} /> {tr('指标', 'Indicators')}
            </button>
            {openPopover === 'IND' && (
              <div className="dropdown-popover ind-custom-popover">
                <div className="pop-header-row">
                  <h4>{tr('主图均线与副图指标', 'Overlays & Sub-Pane Indicators')}</h4>
                  <button
                    type="button"
                    className="reset-ma-btn"
                    onClick={() => updateIndicators(structuredClone(DEFAULT_INDICATOR_CONFIG))}
                    title={tr('重置为默认 EMA 7 / 25 / 99', 'Reset to default EMA 7/25/99')}
                  >
                    <RotateCcw size={11} /> {tr('默认 7/25/99', 'Reset 7/25/99')}
                  </button>
                </div>

                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.indicators.showVolume}
                    onChange={(e) =>
                      updateIndicators({
                        ...activeSession.indicators,
                        showVolume: e.target.checked,
                      })
                    }
                  />
                  <span>{tr('显示底部成交量 (Volume)', 'Show Volume')}</span>
                </label>

                <label className="pop-check">
                  <input
                    type="checkbox"
                    checked={activeSession.indicators.showAxisLabels ?? true}
                    onChange={(e) =>
                      updateIndicators({
                        ...activeSession.indicators,
                        showAxisLabels: e.target.checked,
                      })
                    }
                  />
                  <span>{tr('在右侧价格轴显示均线数值标签', 'Show MA labels on price axis')}</span>
                </label>

                {/* Optional Sub-Pane Indicators (OFF by default for clean canvas) */}
                <div className="subpane-ind-section">
                  <div className="subpane-ind-title">
                    {tr('副图指标（可选开启）', 'Sub-Pane Oscillators (Optional)')}
                  </div>

                  <label className="pop-check">
                    <input
                      type="checkbox"
                      checked={Boolean(activeSession.indicators.showMacd)}
                      onChange={(e) =>
                        updateIndicators({
                          ...activeSession.indicators,
                          showMacd: e.target.checked,
                        })
                      }
                    />
                    <span>
                      MACD ({activeSession.indicators.macdFast ?? 12},{' '}
                      {activeSession.indicators.macdSlow ?? 26},{' '}
                      {activeSession.indicators.macdSignal ?? 9})
                    </span>
                  </label>

                  {activeSession.indicators.showMacd && (
                    <div className="subpane-params-row">
                      <label>
                        <span>Fast</span>
                        <input
                          type="number"
                          min={2}
                          max={100}
                          value={activeSession.indicators.macdFast ?? 12}
                          onChange={(e) =>
                            updateIndicators({
                              ...activeSession.indicators,
                              macdFast: Math.max(2, Math.min(100, Number(e.target.value) || 12)),
                            })
                          }
                        />
                      </label>
                      <label>
                        <span>Slow</span>
                        <input
                          type="number"
                          min={3}
                          max={200}
                          value={activeSession.indicators.macdSlow ?? 26}
                          onChange={(e) =>
                            updateIndicators({
                              ...activeSession.indicators,
                              macdSlow: Math.max(3, Math.min(200, Number(e.target.value) || 26)),
                            })
                          }
                        />
                      </label>
                      <label>
                        <span>Signal</span>
                        <input
                          type="number"
                          min={2}
                          max={60}
                          value={activeSession.indicators.macdSignal ?? 9}
                          onChange={(e) =>
                            updateIndicators({
                              ...activeSession.indicators,
                              macdSignal: Math.max(2, Math.min(60, Number(e.target.value) || 9)),
                            })
                          }
                        />
                      </label>
                    </div>
                  )}

                  <label className="pop-check">
                    <input
                      type="checkbox"
                      checked={Boolean(activeSession.indicators.showRsi)}
                      onChange={(e) =>
                        updateIndicators({
                          ...activeSession.indicators,
                          showRsi: e.target.checked,
                        })
                      }
                    />
                    <span>RSI ({activeSession.indicators.rsiPeriod ?? 14})</span>
                  </label>

                  {activeSession.indicators.showRsi && (
                    <div className="subpane-params-row">
                      <label>
                        <span>{tr('周期 Period', 'Period')}</span>
                        <input
                          type="number"
                          min={2}
                          max={100}
                          value={activeSession.indicators.rsiPeriod ?? 14}
                          onChange={(e) =>
                            updateIndicators({
                              ...activeSession.indicators,
                              rsiPeriod: Math.max(2, Math.min(100, Number(e.target.value) || 14)),
                            })
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>

                <div className="ma-editor-list">
                  {activeSession.indicators.maList.map((ma, idx) => (
                    <div key={ma.id} className="pop-ma-custom-row">
                      <input
                        type="checkbox"
                        checked={ma.enabled}
                        onChange={(e) => {
                          const list = [...activeSession.indicators.maList];
                          list[idx] = { ...ma, enabled: e.target.checked };
                          updateIndicators({ ...activeSession.indicators, maList: list });
                        }}
                      />

                      <select
                        value={ma.type}
                        onChange={(e) => {
                          const list = [...activeSession.indicators.maList];
                          list[idx] = { ...ma, type: e.target.value as 'EMA' | 'MA' };
                          updateIndicators({ ...activeSession.indicators, maList: list });
                        }}
                      >
                        <option value="EMA">EMA</option>
                        <option value="MA">MA</option>
                      </select>

                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={ma.period}
                        onChange={(e) => {
                          const p = Math.max(1, Math.min(999, Number(e.target.value) || 7));
                          const list = [...activeSession.indicators.maList];
                          list[idx] = { ...ma, period: p };
                          updateIndicators({ ...activeSession.indicators, maList: list });
                        }}
                        title={tr('自定义均线周期', 'Custom MA period')}
                      />

                      <input
                        type="color"
                        value={ma.color}
                        onChange={(e) => {
                          const list = [...activeSession.indicators.maList];
                          list[idx] = { ...ma, color: e.target.value };
                          updateIndicators({ ...activeSession.indicators, maList: list });
                        }}
                        title={tr('自定义均线颜色', 'Custom MA color')}
                      />

                      <button
                        type="button"
                        className="remove-ma-row-btn"
                        title={tr('删除该均线', 'Remove MA')}
                        onClick={() => {
                          const list = activeSession.indicators.maList.filter(
                            (item) => item.id !== ma.id
                          );
                          updateIndicators({ ...activeSession.indicators, maList: list });
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>

                {activeSession.indicators.maList.length < 6 && (
                  <button
                    type="button"
                    className="add-ma-row-btn"
                    onClick={() => {
                      const nextIdx = activeSession.indicators.maList.length;
                      const nextColor = COLOR_SWATCHES[nextIdx % COLOR_SWATCHES.length];
                      const nextPeriod = [7, 25, 99, 144, 200, 50][nextIdx] ?? 30;
                      const list = [
                        ...activeSession.indicators.maList,
                        {
                          id: `ma_${Date.now().toString(36)}`,
                          type: 'EMA' as const,
                          period: nextPeriod,
                          color: nextColor,
                          enabled: true,
                        },
                      ];
                      updateIndicators({ ...activeSession.indicators, maList: list });
                    }}
                  >
                    <Plus size={13} /> {tr('新增自定义均线', 'Add Custom MA')}
                  </button>
                )}
              </div>
            )}
          </div>

          <span className="toolbar-divider" />

          {!activeSession.dailyChallengeDate && (
            <>
              <button
                className={`tool-btn ${activeSession.calendarEnabled ? 'active-gold' : ''}`}
                onClick={() =>
                  setActiveSession({
                    ...activeSession,
                    calendarEnabled: !activeSession.calendarEnabled,
                  })
                }
                title={tr('开关结构化财经日历模块', 'Toggle Economic Calendar panel')}
              >
                <Calendar size={13} /> {tr('财经日历', 'Calendar')}
              </button>

              <button
                type="button"
                className={`tool-btn slippage-toggle-btn ${
                  activeSession.volatilitySlippageEnabled ? 'active' : ''
                } ${
                  activeSession.volatilitySlippageEnabled &&
                  (liveVolQuote?.isHighVol || liveVolQuote?.isMacroShock)
                    ? 'is-hot'
                    : ''
                }`}
                onClick={(e) => {
                  const nextOn = !activeSession.volatilitySlippageEnabled;
                  setActiveSession({
                    ...activeSession,
                    volatilitySlippageEnabled: nextOn,
                  });
                  pushToast(
                    nextOn
                      ? tr(
                          '已开启「动态点差与波动滑点」— 市价/止损按波动放大滑点，限价单需穿透半个动态点差成交',
                          'Volatility Spread & Slippage ON — market/SL slippage scales with volatility; limit orders require half-spread penetration'
                        )
                      : tr(
                          '已关闭动态滑点 — 恢复理想零滑点撮合（可对比策略差异）',
                          'Volatility Spread & Slippage OFF — zero-slippage ideal fills restored'
                        ),
                    'info'
                  );
                  e.currentTarget.blur();
                }}
                title={
                  activeSession.volatilitySlippageEnabled
                    ? tr(
                        '动态点差与波动滑点已开启（点击随时关闭）· 市价/止损按 1m 振幅与宏观数据放大滑点，限价单需穿透半个动态点差才成交（模拟擦边未成交）',
                        'Volatility Spread & Slippage ON (click to toggle OFF) · Market/SL slippage scales with 1m spikes & macro releases; limit orders require half-spread penetration (models touch-without-fill)'
                      )
                    : tr(
                        '开启「动态点差与波动滑点」· 按 1m 波动率与宏观数据放大点差/滑点，限价单按半个点差穿价成交（盘中随时可开关对比）',
                        'Enable Volatility Spread & Slippage · Scales spread & slippage with 1m volatility & macro shocks, with half-spread limit penetration (toggle anytime)'
                      )
                }
              >
                <Activity size={13} />
                <span>{tr('波动滑点', 'Slippage')}</span>
                {activeSession.volatilitySlippageEnabled && liveVolQuote && (
                  <span className="slip-mult-tag">{liveVolQuote.multiplier.toFixed(1)}x</span>
                )}
              </button>

              <button
                type="button"
                className={`tool-btn indexed-toggle-btn ${isIndexedPrice ? 'active' : ''}`}
                disabled={activeSession.status === 'COMPLETED'}
                onClick={(e) => {
                  const nextOn = !activeSession.indexedPriceEnabled;
                  setActiveSession({
                    ...activeSession,
                    indexedPriceEnabled: nextOn,
                    indexedPriceAnchor: effectivePriceAnchor ?? activeSession.indexedPriceAnchor,
                  });
                  pushToast(
                    nextOn
                      ? tr(
                          '已开启「等比价格」— 开局价统一归 100.0000，屏蔽真实价位记忆（结算自动揭晓）',
                          'Indexed Price ON — start normalized to 100.0000 to mask historical price memory (revealed at settlement)'
                        )
                      : tr(
                          '已关闭等比价格 — 恢复显示真实历史价格',
                          'Indexed Price OFF — real market prices restored'
                        ),
                    'info'
                  );
                  e.currentTarget.blur();
                }}
                title={
                  isIndexedPrice
                    ? tr(
                        '等比价格已开启（点击随时切回真实价）· 开局价统一映射为 100.0000，按比例缩放走势与仓位单位，结算揭晓真实价位',
                        'Indexed Price ON (click to show real prices) · Session start normalized to 100.0000, scaling chart & units proportionally until settlement reveal'
                      )
                    : tr(
                        '开启「等比价格」· 将开局价格统一归为 100.0000，专注裸 K 结构训练，避免靠价位背出历史走势',
                        'Enable Indexed Price · Normalize session start to 100.0000 for pure price-action drills without historical price anchoring'
                      )
                }
              >
                <Scale size={13} />
                <span>{tr('等比 100', 'Base 100')}</span>
              </button>
            </>
          )}

          {/* Terminal Preferences Popover (Color Palette, Chart Quick Trade, Sound FX, Profit Glow, Hotkeys) */}
          <div className="popover-anchor">
            <button
              type="button"
              className={`tool-btn prefs-toggle-btn ${openPopover === 'PREFS' || uiPrefs.showQuickTradeBar ? 'active' : ''}`}
              onClick={() => setOpenPopover((p) => (p === 'PREFS' ? null : 'PREFS'))}
              title={tr('终端偏好：涨跌配色、图上快捷下单条、音效与快捷键', 'Terminal Prefs: Palette, Quick Trade bar, Sound FX & Hotkeys')}
            >
              <SlidersHorizontal size={13} />
              <span>{tr('偏好', 'Prefs')}</span>
            </button>
            {openPopover === 'PREFS' && (
              <div className="dropdown-popover prefs-popover" onClick={(e) => e.stopPropagation()}>
                <h4>{tr('终端交易偏好', 'Terminal Preferences')}</h4>

                <div className="prefs-section">
                  <div className="prefs-label">{tr('涨跌配色方案', 'Market Color Palette')}</div>
                  <div className="palette-choice-row">
                    {(
                      [
                        { id: 'GREEN_UP', zh: '绿涨红跌', en: 'Green / Red' },
                        { id: 'RED_UP', zh: '红涨绿跌', en: 'Red / Green' },
                        { id: 'BLUE_UP', zh: '蓝涨粉跌', en: 'Blue / Rose' },
                      ] as { id: ColorPaletteId; zh: string; en: string }[]
                    ).map((opt) => {
                      const p = COLOR_PALETTES[opt.id];
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`palette-chip-btn ${uiPrefs.palette === opt.id ? 'active' : ''}`}
                          onClick={() => updateUiPrefs({ palette: opt.id })}
                        >
                          <span className="palette-dots">
                            <i style={{ background: p.up }} />
                            <i style={{ background: p.down }} />
                          </span>
                          <span>{tr(opt.zh, opt.en)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {!isMobile && (
                  <label className="prefs-toggle-row">
                    <span>
                      <strong>{tr('K 线图悬浮快捷下单条', 'Chart Floating Quick-Trade Bar')}</strong>
                      <small>
                        {tr('可自由拖动，直接展示实时买一/卖一动态点差', 'Draggable on-chart Buy/Sell with live Ask/Bid spread')}
                      </small>
                    </span>
                    <input
                      type="checkbox"
                      checked={uiPrefs.showQuickTradeBar}
                      onChange={(e) => updateUiPrefs({ showQuickTradeBar: e.target.checked })}
                    />
                  </label>
                )}

                <div className="prefs-sound-block">
                  <label className="prefs-toggle-row">
                    <span className="prefs-sound-title">
                      <strong>
                        {uiPrefs.soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}{' '}
                        {tr('交易操作音效', 'Trading Sound FX')}
                      </strong>
                      <small>{tr('下单、成交、止盈/止损轻量提示音', 'Subtle WebAudio cues on orders, fills & TP/SL')}</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={uiPrefs.soundEnabled}
                      onChange={(e) => {
                        const next = e.target.checked;
                        updateUiPrefs({ soundEnabled: next });
                        if (next) playSoundCue('ORDER_FILLED', true, uiPrefs.soundVolume);
                      }}
                    />
                  </label>
                  {uiPrefs.soundEnabled && (
                    <div className="prefs-volume-row">
                      <span>{tr('音量', 'Volume')}</span>
                      <input
                        type="range"
                        min={5}
                        max={100}
                        step={5}
                        value={Math.round(uiPrefs.soundVolume * 100)}
                        onChange={(e) => updateUiPrefs({ soundVolume: Number(e.target.value) / 100 })}
                        onMouseUp={() => playSoundCue('ORDER_PLACED', true, uiPrefs.soundVolume)}
                      />
                      <b>{Math.round(uiPrefs.soundVolume * 100)}%</b>
                    </div>
                  )}
                </div>

                <label className="prefs-toggle-row">
                  <span>
                    <strong>{tr('盈利平仓微动效', 'Profitable Close Effect')}</strong>
                    <small>{tr('止盈或盈利平仓时图表顶部浮现收益反馈', 'Subtle floating PnL celebration on winning closes')}</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={uiPrefs.profitEffectEnabled}
                    onChange={(e) => updateUiPrefs({ profitEffectEnabled: e.target.checked })}
                  />
                </label>

                <div className="prefs-hotkeys-box">
                  <div className="prefs-label">{tr('常用快捷键', 'Keyboard Shortcuts')}</div>
                  <div className="prefs-hotkey-grid">
                    <span><kbd>Space</kbd> {tr('播放/暂停', 'Play/Pause')}</span>
                    <span><kbd>→</kbd> {tr('步进一根', 'Step Bar')}</span>
                    <span><kbd>⇧B</kbd> {tr('快捷市价多', 'Quick Buy')}</span>
                    <span><kbd>⇧S</kbd> {tr('快捷市价空', 'Quick Sell')}</span>
                    <span><kbd>⇧⌥P</kbd> {tr('一键全平', 'Close All')}</span>
                    <span><kbd>Esc</kbd> {tr('取消工具', 'Reset Tool')}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Account Summary & Settle Button */}
        <div className="topbar-account">
          <div className="acct-stat">
            <small>{tr('账户净值', 'Equity')}</small>
            <strong>{formatUSDT(equity)}</strong>
          </div>
          <div className="acct-stat">
            <small>{tr('浮动盈亏', 'Unrealized')}</small>
            <strong className={unrealized >= 0 ? 'text-up' : 'text-down'}>
              {formatUSDT(unrealized, true)}
            </strong>
          </div>
          <div className="acct-stat">
            <small>{tr('总收益率', 'Return')}</small>
            <strong className={totalReturnPct >= 0 ? 'text-up' : 'text-down'}>
              {formatPct(totalReturnPct)}
            </strong>
          </div>

          <div
            className="terminal-lang-switch"
            role="group"
            aria-label={tr('切换语言', 'Switch language')}
          >
            <button
              type="button"
              className={lang === 'zh' ? 'active' : ''}
              onClick={() => setLang('zh')}
              title="切换中文"
            >
              中
            </button>
            <button
              type="button"
              className={lang === 'en' ? 'active' : ''}
              onClick={() => setLang('en')}
              title="Switch to English"
            >
              EN
            </button>
          </div>

          {activeSession.status === 'COMPLETED' ? (
            <button className="settle-btn done" onClick={() => setShowSettlement(true)}>
              <Activity size={14} /> {tr('查看复盘报告', 'Report')}
            </button>
          ) : (
            <button className="settle-btn" onClick={handleFinishSession}>
              <Flag size={14} /> {tr('结束结算', 'Settle')}
            </button>
          )}
        </div>
      </header>

      {/* Warmup Fly-through Banner */}
      {warmupClock !== null && (
        <div className="warmup-banner">
          <span>
            {maskBlindDates
              ? tr(
                  `PRE-SESSION WARMUP · 正在快速推演开局前历史走势 (${formatRelativeDayClock(warmupClock, activeSession.startTime)})`,
                  `PRE-SESSION WARMUP · Fast-forwarding pre-session context (${formatRelativeDayClock(warmupClock, activeSession.startTime)})`
                )
              : tr(
                  `PRE-SESSION WARMUP · 正在快速推演开局前历史走势 (${formatUTC(warmupClock)})`,
                  `PRE-SESSION WARMUP · Fast-forwarding pre-session context (${formatUTC(warmupClock)})`
                )}
          </span>
          <button onClick={() => setWarmupClock(null)}>{tr('跳过热身', 'Skip')}</button>
        </div>
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div
          className="toast-stack"
          style={isMobile ? undefined : { right: `${rightPanelWidth + 16}px` }}
        >
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item toast-${t.tone}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}

      {/* Mobile-Only Top Banners: hidden during Blind Reveal / Daily Challenge to prevent date/price spoilers */}
      {isMobile && !maskBlindDates && (
        <MobileMacroNewsBanners
          currentClock={effectiveClock}
          symbol={activeSession.symbol}
          onInspectView={(viewId) => setInspectedMacroAsset(viewId)}
        />
      )}

      {/* Main Workspace */}
      <div className="terminal-body">
        <div className="workspace-left">
          {!isMobile && !maskBlindDates && (
            <NewsTickerBar
              currentClock={effectiveClock}
              symbol={activeSession.symbol}
              maskDates={maskBlindDates}
              sessionStartTime={activeSession.startTime}
              onOpenAllNews={() => setInspectedMacroAsset('NEWS')}
            />
          )}
          <div className="charts-stage-with-rail">
            <DrawingToolbar
              activeTool={drawingTool}
              onSelectTool={setDrawingTool}
              drawingCount={activeSession.drawings.length}
              onClearAll={() => setActiveSession({ ...activeSession, drawings: [] })}
              magnetMode={magnetMode}
              effectiveMagnetMode={effectiveMagnetMode}
              onCycleMagnetMode={() =>
                setMagnetMode((m) => (m === 'OFF' ? 'WEAK' : m === 'WEAK' ? 'STRONG' : 'OFF'))
              }
              trajectoryMode={trajectoryMode}
              onToggleTrajectories={() =>
                setTrajectoryMode((m) => (m === 'ALL' ? 'HOVER' : m === 'HOVER' ? 'OFF' : 'ALL'))
              }
              trajectoryCount={buildTradeTrajectories(activeSession.trades, effectiveClock).length}
            />
            <div
              className={`charts-grid ${
                !isMobile && activeSession.layoutMode === 'DUAL' ? 'dual' : 'single'
              }`}
            >
            {profitBurst && (
              <div key={profitBurst.id} className="profit-burst-banner" aria-live="polite">
                <span className="profit-burst-dot" />
                <strong>
                  +{formatUSDT(profitBurst.pnl)} {profitBurst.quoteUnit}
                </strong>
                <span>{tr('盈利落袋', 'PROFIT LOCKED')}</span>
              </div>
            )}
            <ChartPane
              paneId="left"
              symbol={activeAssetSpec.symbol}
              timeframe={activeSession.leftTimeframe}
              pinnedTimeframes={activeSession.pinnedTimeframes}
              onChangeTimeframe={(tf) => setActiveSession({ ...activeSession, leftTimeframe: tf })}
              preWarmBars={scaledLeftPreWarm}
              minuteBars={scaledMinuteBars}
              currentClock={effectiveClock}
              markPrice={chartMarkPrice}
              indicators={activeSession.indicators}
              position={scaledActivePosition}
              positions={scaledActivePositions}
              openOrders={scaledOpenOrders}
              trades={scaledTrades}
              drawings={scaledDrawings}
              activeTool={drawingTool}
              magnetMode={effectiveMagnetMode}
              onAddDrawing={(d: DrawingItem) => {
                const realDrawing = unscaleDrawings([d], displayPriceScale, activeSession.symbol)[0];
                setActiveSession((prev) =>
                  prev ? { ...prev, drawings: [...prev.drawings, realDrawing] } : prev
                );
              }}
              onUpdateDrawing={(updated: DrawingItem) => {
                const realUpdated = unscaleDrawings(
                  [updated],
                  displayPriceScale,
                  activeSession.symbol
                )[0];
                setActiveSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        drawings: prev.drawings.map((d) => (d.id === realUpdated.id ? realUpdated : d)),
                      }
                    : prev
                );
              }}
              onRemoveDrawing={(id: string) =>
                setActiveSession((prev) =>
                  prev ? { ...prev, drawings: prev.drawings.filter((d) => d.id !== id) } : prev
                )
              }
              onResetTool={() => setDrawingTool('CURSOR')}
              onUpdateTpSl={(tp?: number, sl?: number, side?: OrderSide) => {
                const realTp =
                  tp !== undefined ? toRealPrice(tp, displayPriceScale, activeSession.symbol) : undefined;
                const realSl =
                  sl !== undefined ? toRealPrice(sl, displayPriceScale, activeSession.symbol) : undefined;
                const res = updatePositionTpSl(activeSession, markPrice, realTp, realSl, side);
                if (res.error) {
                  pushToast(res.error, 'warn');
                  return res.error;
                }
                setActiveSession(res.session);
                pushToast(tr('持仓止盈/止损已更新', 'Position TP/SL updated'), 'success');
                return undefined;
              }}
              onModifyLimitOrder={(orderId: string, newPrice: number) => {
                const realNewPrice = toRealPrice(newPrice, displayPriceScale, activeSession.symbol);
                const res = updateLimitOrderPrice(activeSession, orderId, realNewPrice, markPrice);
                if (res.error) {
                  pushToast(res.error, 'warn');
                  return res.error;
                }
                setActiveSession(res.session);
                pushToast(
                  tr(
                    `限价委托已改价至 ${fmtActivePrice(realNewPrice)}`,
                    `Limit order moved to ${fmtActivePrice(realNewPrice)}`
                  ),
                  'success'
                );
                return undefined;
              }}
              onCancelOrder={(orderId: string) => {
                setActiveSession(cancelLimitOrder(activeSession, orderId));
                pushToast(tr('限价委托已撤销', 'Limit order cancelled'), 'info');
              }}
              onPrefillOrderFromRR={(params: RRPrefillParams) => {
                const realParams: RRPrefillParams = {
                  side: params.side,
                  entryPrice: toRealPrice(params.entryPrice, displayPriceScale, activeSession.symbol),
                  takeProfit: toRealPrice(params.takeProfit, displayPriceScale, activeSession.symbol),
                  stopLoss: toRealPrice(params.stopLoss, displayPriceScale, activeSession.symbol),
                };
                setPrefillOrder((prev) => ({ seq: (prev?.seq ?? 0) + 1, ...realParams }));
                if (isMobile) setMobileSheet('TRADE');
                pushToast(
                  tr(
                    '已将盈亏比点位填入下单面板（请设置仓位后下单）',
                    'R:R levels loaded into Order Panel — set size & submit'
                  ),
                  'info'
                );
              }}
              onCloseVolume={() =>
                updateIndicators({ ...activeSession.indicators, showVolume: false })
              }
              onCloseMacd={() =>
                updateIndicators({ ...activeSession.indicators, showMacd: false })
              }
              onCloseRsi={() =>
                updateIndicators({ ...activeSession.indicators, showRsi: false })
              }
              macroEvents={macroEvents}
              calendarEnabled={activeSession.calendarEnabled}
              trajectoryMode={trajectoryMode}
              focusRequest={focusRequest}
              maskDates={maskBlindDates}
              sessionStartTime={activeSession.startTime}
              isIndexedPrice={isIndexedPrice}
              colorPalette={uiPrefs.palette}
              quickTrade={
                !isMobile
                  ? {
                      enabled: uiPrefs.showQuickTradeBar,
                      notional: uiPrefs.quickTradeNotional,
                      leverage: uiPrefs.quickTradeLeverage,
                      volQuote: activeSession.volatilitySlippageEnabled ? liveVolQuote : null,
                      disabled:
                        warmupClock !== null ||
                        weekendPause !== null ||
                        activeSession.status === 'COMPLETED',
                      onChangeNotional: (n) => updateUiPrefs({ quickTradeNotional: n }),
                      onChangeLeverage: (l) => updateUiPrefs({ quickTradeLeverage: l }),
                      onQuickMarketOrder: handleQuickMarketOrder,
                      onClose: () => updateUiPrefs({ showQuickTradeBar: false }),
                    }
                  : undefined
              }
            />

            {!isMobile && activeSession.layoutMode === 'DUAL' && (
              <ChartPane
                paneId="right"
                symbol={activeAssetSpec.symbol}
                timeframe={activeSession.rightTimeframe}
                pinnedTimeframes={activeSession.pinnedTimeframes}
                onChangeTimeframe={(tf) =>
                  setActiveSession({ ...activeSession, rightTimeframe: tf })
                }
                preWarmBars={scaledRightPreWarm}
                minuteBars={scaledMinuteBars}
                currentClock={effectiveClock}
                markPrice={chartMarkPrice}
                indicators={activeSession.indicators}
                position={scaledActivePosition}
                positions={scaledActivePositions}
                openOrders={scaledOpenOrders}
                trades={scaledTrades}
                drawings={scaledDrawings}
                activeTool={drawingTool}
                magnetMode={effectiveMagnetMode}
                onAddDrawing={(d: DrawingItem) => {
                  const realDrawing = unscaleDrawings([d], displayPriceScale, activeSession.symbol)[0];
                  setActiveSession((prev) =>
                    prev ? { ...prev, drawings: [...prev.drawings, realDrawing] } : prev
                  );
                }}
                onUpdateDrawing={(updated: DrawingItem) => {
                  const realUpdated = unscaleDrawings(
                    [updated],
                    displayPriceScale,
                    activeSession.symbol
                  )[0];
                  setActiveSession((prev) =>
                    prev
                      ? {
                          ...prev,
                          drawings: prev.drawings.map((d) =>
                            d.id === realUpdated.id ? realUpdated : d
                          ),
                        }
                      : prev
                  );
                }}
                onRemoveDrawing={(id: string) =>
                  setActiveSession((prev) =>
                    prev ? { ...prev, drawings: prev.drawings.filter((d) => d.id !== id) } : prev
                  )
                }
                onResetTool={() => setDrawingTool('CURSOR')}
                onUpdateTpSl={(tp?: number, sl?: number, side?: OrderSide) => {
                  const realTp =
                    tp !== undefined ? toRealPrice(tp, displayPriceScale, activeSession.symbol) : undefined;
                  const realSl =
                    sl !== undefined ? toRealPrice(sl, displayPriceScale, activeSession.symbol) : undefined;
                  const res = updatePositionTpSl(activeSession, markPrice, realTp, realSl, side);
                  if (res.error) {
                    pushToast(res.error, 'warn');
                    return res.error;
                  }
                  setActiveSession(res.session);
                  pushToast(tr('持仓止盈/止损已更新', 'Position TP/SL updated'), 'success');
                  return undefined;
                }}
                onModifyLimitOrder={(orderId: string, newPrice: number) => {
                  const realNewPrice = toRealPrice(newPrice, displayPriceScale, activeSession.symbol);
                  const res = updateLimitOrderPrice(activeSession, orderId, realNewPrice, markPrice);
                  if (res.error) {
                    pushToast(res.error, 'warn');
                    return res.error;
                  }
                  setActiveSession(res.session);
                  pushToast(
                    tr(
                      `限价委托已改价至 ${fmtActivePrice(realNewPrice)}`,
                      `Limit order moved to ${fmtActivePrice(realNewPrice)}`
                    ),
                    'success'
                  );
                  return undefined;
                }}
                onCancelOrder={(orderId: string) => {
                  setActiveSession(cancelLimitOrder(activeSession, orderId));
                  pushToast(tr('限价委托已撤销', 'Limit order cancelled'), 'info');
                }}
                onPrefillOrderFromRR={(params: RRPrefillParams) => {
                  const realParams: RRPrefillParams = {
                    side: params.side,
                    entryPrice: toRealPrice(params.entryPrice, displayPriceScale, activeSession.symbol),
                    takeProfit: toRealPrice(params.takeProfit, displayPriceScale, activeSession.symbol),
                    stopLoss: toRealPrice(params.stopLoss, displayPriceScale, activeSession.symbol),
                  };
                  setPrefillOrder((prev) => ({ seq: (prev?.seq ?? 0) + 1, ...realParams }));
                  pushToast(
                    tr(
                      '已将盈亏比点位填入下单面板（请设置仓位后下单）',
                      'R:R levels loaded into Order Panel — set size & submit'
                    ),
                    'info'
                  );
                }}
                onCloseVolume={() =>
                  updateIndicators({ ...activeSession.indicators, showVolume: false })
                }
                onCloseMacd={() =>
                  updateIndicators({ ...activeSession.indicators, showMacd: false })
                }
                onCloseRsi={() =>
                  updateIndicators({ ...activeSession.indicators, showRsi: false })
                }
                macroEvents={macroEvents}
                calendarEnabled={activeSession.calendarEnabled}
                trajectoryMode={trajectoryMode}
                focusRequest={focusRequest}
                maskDates={maskBlindDates}
                sessionStartTime={activeSession.startTime}
                isIndexedPrice={isIndexedPrice}
                colorPalette={uiPrefs.palette}
              />
            )}
            </div>
          </div>

          {!isMobile && (
            <>
              <div
                className={`bottom-panel-resizer ${isResizingBottom ? 'dragging' : ''}`}
                title={tr(
                  '上下拖动调节底部面板高度（双击恢复默认）',
                  'Drag to resize bottom panel (double-click to reset)'
                )}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setIsResizingBottom(true);
                }}
                onDoubleClick={() => {
                  setBottomPanelCollapsed(false);
                  setBottomPanelHeight(205);
                }}
              >
                <span className="h-resizer-grip" />
              </div>
              <BottomAccountPanel
                session={activeSession}
                markPrice={markPrice}
                priceScale={displayPriceScale}
                macroEvents={macroEvents}
                heightPx={bottomPanelHeight}
                isCollapsed={bottomPanelCollapsed}
                onToggleCollapse={() => setBottomPanelCollapsed((c) => !c)}
                onReversePosition={handleReversePosition}
                onCloseAllPositions={handleCloseAllPositions}
                onClosePositionPct={(pct: number, side: OrderSide) => {
                const targetPos = getPositionBySide(activeSession, side);
                if (!targetPos) return;
                const opp: OrderSide = targetPos.side === 'LONG' ? 'SHORT' : 'LONG';
                const sizeToClose =
                  pct >= 100
                    ? targetPos.size
                    : Number(((targetPos.size * pct) / 100).toFixed(6));
                const res = placeMarketOrder(activeSession, {
                  side: opp,
                  positionSide: targetPos.side,
                  markPrice,
                  size: sizeToClose,
                  leverage: targetPos.leverage,
                  reduceOnly: true,
                  currentBar: currentMinuteBar,
                  macroEvents,
                });
                if (!res.error) {
                  setActiveSession(res.session);
                  const lastTr = res.session.trades[res.session.trades.length - 1];
                  if (lastTr && lastTr.realizedPnl > 0) {
                    fireSound('PROFIT_CLOSE');
                    triggerProfitBurst(lastTr.realizedPnl, activeAssetSpec.quoteUnit);
                  } else {
                    fireSound('LOSS_CLOSE');
                  }
                  const fillP = res.fillPrice ?? markPrice;
                  const slipHintZh =
                    res.slippageCost && res.slippageCost >= 0.01
                      ? ` · 滑点 -${formatUSDT(res.slippageCost)}`
                      : '';
                  const slipHintEn =
                    res.slippageCost && res.slippageCost >= 0.01
                      ? ` · slip -${formatUSDT(res.slippageCost)}`
                      : '';
                  pushToast(
                    tr(
                      `已市价平${targetPos.side === 'LONG' ? '多' : '空'} ${pct}% (${fmtActiveQty(sizeToClose)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintZh})`,
                      `Market closed ${pct}% ${targetPos.side === 'LONG' ? 'Long' : 'Short'} (${fmtActiveQty(sizeToClose)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintEn})`
                    ),
                    'info'
                  );
                }
              }}
              onPlaceLimitClose={(price: number, size: number, side: OrderSide) => {
                const targetPos = getPositionBySide(activeSession, side);
                if (!targetPos) return tr('当前没有持仓', 'No open position');
                const opp: OrderSide = targetPos.side === 'LONG' ? 'SHORT' : 'LONG';
                const res = placeLimitOrder(activeSession, {
                  side: opp,
                  positionSide: targetPos.side,
                  price,
                  markPrice,
                  size,
                  leverage: targetPos.leverage,
                  reduceOnly: true,
                });
                if (res.error) return res.error;
                setActiveSession(res.session);
                pushToast(
                  tr(
                    `已挂限价平仓单: ${targetPos.side === 'LONG' ? '卖出平多' : '买入平空'} ${fmtActiveQty(size)} ${activeQtyUnit} @ ${fmtActivePrice(price)}`,
                    `Limit Close ${targetPos.side === 'LONG' ? 'Long' : 'Short'}: ${fmtActiveQty(size)} ${activeQtyUnit} @ ${fmtActivePrice(price)}`
                  ),
                  'success'
                );
                return undefined;
              }}
              onUpdateTpSl={(
                tp?: number,
                sl?: number,
                side?: OrderSide,
                tpPct?: number,
                slPct?: number
              ) => {
                const res = updatePositionTpSl(
                  activeSession,
                  markPrice,
                  tp,
                  sl,
                  side,
                  tpPct,
                  slPct
                );
                if (res.error) return res.error;
                setActiveSession(res.session);
                pushToast(tr('持仓止盈/止损已更新', 'Position TP/SL updated'), 'success');
                return undefined;
              }}
              onAdjustPositionLeverage={(side: OrderSide, newLeverage: number) => {
                const res = adjustPositionLeverage(activeSession, side, newLeverage, markPrice);
                if (res.error) return res.error;
                setActiveSession(res.session);
                pushToast(
                  tr(
                    `${side === 'LONG' ? '多仓' : '空仓'}杠杆已调整为 ${newLeverage}x，保证金与强平价已同步更新`,
                    `${side === 'LONG' ? 'Long' : 'Short'} leverage updated to ${newLeverage}x (margin & liq. recalculated)`
                  ),
                  'success'
                );
                return undefined;
              }}
              onUpdateLimitOrder={(orderId: string, updates: UpdateLimitOrderParams) => {
                const res = updateLimitOrder(activeSession, orderId, updates, markPrice);
                if (res.error) return res.error;
                setActiveSession(res.session);
                pushToast(tr('限价委托已修改', 'Limit order updated'), 'success');
                return undefined;
              }}
              onCancelOrder={(orderId: string) => {
                setActiveSession(cancelLimitOrder(activeSession, orderId));
                pushToast(tr('限价委托已撤销', 'Limit order cancelled'), 'info');
              }}
              onCancelAllOrders={() => {
                setActiveSession({ ...activeSession, openOrders: [], updatedAt: Date.now() });
                pushToast(tr('已撤销全部未成交委托', 'All open orders cancelled'), 'info');
              }}
              onFocusTradeTime={(time: number) =>
                setFocusRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
              }
              onRemoveDrawing={(id: string) =>
                setActiveSession({
                  ...activeSession,
                  drawings: activeSession.drawings.filter((d) => d.id !== id),
                })
              }
              onToggleAlertArm={(id: string) =>
                setActiveSession({
                  ...activeSession,
                  drawings: activeSession.drawings.map((d) =>
                    d.id === id
                      ? {
                          ...d,
                          isAlert: true,
                          alertTriggered: false,
                          color: '#f59e0b',
                        }
                      : d
                  ),
                })
              }
            />
            </>
          )}
        </div>

        {!isMobile && (
          <div
            className={`sidebar-resizer ${isResizingSidebar ? 'dragging' : ''}`}
            title={tr('左右拖动调节面板宽度（双击恢复默认）', 'Drag to resize sidebar (double-click to reset)')}
            onMouseDown={(e) => {
              e.preventDefault();
              setIsResizingSidebar(true);
            }}
            onDoubleClick={() => setRightPanelWidth(defaultRightWidth)}
          >
            <span className="sidebar-resizer-grip" />
          </div>
        )}

        {!isMobile && (
          <OrderPanel
            session={activeSession}
            markPrice={markPrice}
            currentClock={effectiveClock}
            widthPx={rightPanelWidth}
            disabled={
              warmupClock !== null ||
              weekendPause !== null ||
              activeSession.status === 'COMPLETED'
            }
            volQuote={activeSession.volatilitySlippageEnabled ? liveVolQuote : null}
            priceScale={displayPriceScale}
            maskBlindDates={maskBlindDates}
            prefillOrder={prefillOrder}
            onInspectMacro={(viewId) => setInspectedMacroAsset(viewId)}
            onChangeMarginMode={(mode: MarginMode) => {
              const res = setSessionMarginMode(activeSession, mode);
              if (res.error) return res.error;
              setActiveSession(res.session);
              pushToast(
                tr(
                  `已切换为${mode === 'CROSS' ? '全仓 (Cross)' : '逐仓 (Isolated)'}保证金模式`,
                  `Switched to ${mode === 'CROSS' ? 'Cross' : 'Isolated'} Margin`
                ),
                'info'
              );
              return undefined;
            }}
            onAdjustPositionLeverage={(side: OrderSide, newLeverage: number) => {
              const res = adjustPositionLeverage(activeSession, side, newLeverage, markPrice);
              if (res.error) return res.error;
              setActiveSession(res.session);
              pushToast(
                tr(
                  `${side === 'LONG' ? '多仓' : '空仓'}杠杆已调整为 ${newLeverage}x，保证金与强平价已同步更新`,
                  `${side === 'LONG' ? 'Long' : 'Short'} leverage updated to ${newLeverage}x (margin & liq. recalculated)`
                ),
                'success'
              );
              return undefined;
            }}
            onSubmitMarket={(params) => {
              const res = placeMarketOrder(activeSession, {
                ...params,
                markPrice,
                currentBar: currentMinuteBar,
                macroEvents,
              });
              if (res.error) {
                fireSound('ALERT_WARN');
                return res.error;
              }
              setActiveSession(res.session);
              const lastMktTr = res.session.trades[res.session.trades.length - 1];
              if (params.reduceOnly && lastMktTr && lastMktTr.realizedPnl > 0) {
                fireSound('PROFIT_CLOSE');
                triggerProfitBurst(lastMktTr.realizedPnl, activeAssetSpec.quoteUnit);
              } else if (params.reduceOnly && lastMktTr && lastMktTr.realizedPnl < 0) {
                fireSound('LOSS_CLOSE');
              } else {
                fireSound('ORDER_FILLED');
              }
              const fillP = res.fillPrice ?? markPrice;
              const slipHintZh =
                res.slippageCost && res.slippageCost >= 0.01
                  ? `（滑点 -${formatUSDT(res.slippageCost)}）`
                  : '';
              const slipHintEn =
                res.slippageCost && res.slippageCost >= 0.01
                  ? ` (slip -${formatUSDT(res.slippageCost)})`
                  : '';
              const actionTextZh = params.reduceOnly
                ? params.side === 'SHORT'
                  ? '平多'
                  : '平空'
                : params.side === 'LONG'
                  ? '开多'
                  : '开空';
              const actionTextEn = params.reduceOnly
                ? params.side === 'SHORT'
                  ? 'Close Long'
                  : 'Close Short'
                : params.side === 'LONG'
                  ? 'Open Long'
                  : 'Open Short';
              pushToast(
                tr(
                  `市价${actionTextZh} ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintZh}`,
                  `Market ${actionTextEn} ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintEn}`
                ),
                'success'
              );
              return undefined;
            }}
            onSubmitLimit={(params) => {
              const res = placeLimitOrder(activeSession, {
                ...params,
                markPrice,
                currentBar: currentMinuteBar,
                macroEvents,
              });
              if (res.error) {
                fireSound('ALERT_WARN');
                return res.error;
              }
              setActiveSession(res.session);
              fireSound(res.filledImmediately ? 'ORDER_FILLED' : 'ORDER_PLACED');
              if (res.filledImmediately) {
                const fillP = res.fillPrice ?? markPrice;
                const slipHintZh =
                  res.slippageCost && res.slippageCost >= 0.01
                    ? `（滑点 -${formatUSDT(res.slippageCost)}）`
                    : '';
                const slipHintEn =
                  res.slippageCost && res.slippageCost >= 0.01
                    ? ` (slip -${formatUSDT(res.slippageCost)})`
                    : '';
                pushToast(
                  tr(
                    `限价单穿过盘口，已按市价立即成交: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintZh}`,
                    `Limit crossed spread — filled immediately as Taker: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintEn}`
                  ),
                  'success'
                );
              } else {
                pushToast(
                  tr(
                    `已提交限价委托: ${
                      params.reduceOnly
                        ? params.side === 'SHORT'
                          ? '卖出平多'
                          : '买入平空'
                        : params.side === 'LONG'
                          ? '买多'
                          : '卖空'
                    } ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(params.price)}`,
                    `Limit ${
                      params.reduceOnly
                        ? params.side === 'SHORT'
                          ? 'Close Long'
                          : 'Close Short'
                        : params.side === 'LONG'
                          ? 'Long'
                          : 'Short'
                    } placed: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(params.price)}`
                  ),
                  'info'
                );
              }
              return undefined;
            }}
            onSubmitConditional={(params) => {
              const res = placeConditionalOrder(activeSession, {
                ...params,
                markPrice,
              });
              if (res.error) {
                fireSound('ALERT_WARN');
                return res.error;
              }
              setActiveSession(res.session);
              fireSound('ORDER_PLACED');
              pushToast(
                tr(
                  `已提交条件委托: 触发 ${fmtActivePrice(params.triggerPrice)} → ${
                    params.execType === 'LIMIT' && params.limitPrice
                      ? `限价 ${fmtActivePrice(params.limitPrice)}`
                      : '市价'
                  } ${params.side === 'LONG' ? '买多' : '卖空'} ${fmtActiveQty(params.size)} ${activeQtyUnit}`,
                  `Conditional order placed: Trigger ${fmtActivePrice(params.triggerPrice)} → ${
                    params.execType === 'LIMIT' && params.limitPrice
                      ? `Limit ${fmtActivePrice(params.limitPrice)}`
                      : 'Market'
                  } ${params.side === 'LONG' ? 'Long' : 'Short'} ${fmtActiveQty(params.size)} ${activeQtyUnit}`
                ),
                'info'
              );
              return undefined;
            }}
          />
        )}
      </div>

      {/* Mobile Slim Live Position Bar + Pinned Bottom Trade Dock */}
      {isMobile && (
        <>
          {activePositions.length > 0 && (
            <button
              type="button"
              className="mobile-pos-quickbar"
              onClick={() => setMobileSheet('ACCOUNT')}
            >
              <div className="mpq-left">
                {activePositions.map((p) => (
                  <span
                    key={p.side}
                    className={`side-pill ${p.side === 'LONG' ? 'pill-long' : 'pill-short'}`}
                  >
                    {p.side === 'LONG' ? tr('多', 'L') : tr('空', 'S')} {p.leverage}x
                  </span>
                ))}
                {activePositions.length === 1 && (
                  <span className="mpq-size">
                    {fmtActiveQty(activePositions[0].size)} {activeQtyUnit} · {tr('均价', 'Entry')}{' '}
                    {fmtActivePrice(activePositions[0].entryPrice)}
                  </span>
                )}
              </div>
              <div className="mpq-right">
                <strong className={unrealized >= 0 ? 'text-up' : 'text-down'}>
                  {formatUSDT(unrealized, true)} {activeAssetSpec.quoteUnit}
                </strong>
                <span className="mpq-manage">{tr('管理 →', 'Manage →')}</span>
              </div>
            </button>
          )}

          <div className="mobile-bottom-dock">
            <button
              type="button"
              className={`mobile-dock-acct-btn ${mobileSheet === 'ACCOUNT' ? 'active' : ''}`}
              onClick={() =>
                setMobileSheet((prev) => (prev === 'ACCOUNT' ? 'NONE' : 'ACCOUNT'))
              }
            >
              <Layers size={14} />
              <span>{tr('持仓/记录', 'Positions')}</span>
              {(activePositions.length > 0 || activeSession.openOrders.length > 0) && (
                <em className="mobile-dock-badge">
                  {activePositions.length + activeSession.openOrders.length}
                </em>
              )}
            </button>

            <button
              type="button"
              className="mobile-dock-long-btn"
              disabled={warmupClock !== null || activeSession.status === 'COMPLETED'}
              onClick={() => setMobileSheet('TRADE')}
            >
              {tr('买入 / 做多', 'Buy / Long')}
            </button>

            <button
              type="button"
              className="mobile-dock-short-btn"
              disabled={warmupClock !== null || activeSession.status === 'COMPLETED'}
              onClick={() => setMobileSheet('TRADE')}
            >
              {tr('卖出 / 做空', 'Sell / Short')}
            </button>
          </div>

          {/* Mobile Slide-Up Bottom Sheet (Trade Order Panel OR Account/Positions Drawer) */}
          {mobileSheet !== 'NONE' && (
            <div
              className="mobile-sheet-backdrop"
              onClick={() => setMobileSheet('NONE')}
            >
              <div
                className="mobile-sheet-drawer"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mobile-sheet-header">
                  <div className="mobile-sheet-title">
                    <span className="mobile-sheet-pill" />
                    <strong>
                      {mobileSheet === 'TRADE'
                        ? `${tr('合约下单', 'Order')} · ${activeAssetSpec.symbol} (${fmtActivePrice(markPrice)})`
                        : tr('持仓、委托与交易记录', 'Positions, Orders & History')}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="icon-close-btn"
                    onClick={() => setMobileSheet('NONE')}
                    aria-label={tr('关闭面板', 'Close panel')}
                  >
                    <X size={17} />
                  </button>
                </div>

                <div className="mobile-sheet-body">
                  {mobileSheet === 'TRADE' ? (
                    <OrderPanel
                      session={activeSession}
                      markPrice={markPrice}
                      currentClock={effectiveClock}
                      widthPx={rightPanelWidth}
                      isMobileSheet
                      disabled={
                        warmupClock !== null ||
                        weekendPause !== null ||
                        fridayAlarm !== null ||
                        activeSession.status === 'COMPLETED'
                      }
                      volQuote={activeSession.volatilitySlippageEnabled ? liveVolQuote : null}
                      priceScale={displayPriceScale}
                      maskBlindDates={maskBlindDates}
                      prefillOrder={prefillOrder}
                      onInspectMacro={(viewId) => {
                        setMobileSheet('NONE');
                        setInspectedMacroAsset(viewId);
                      }}
                      onChangeMarginMode={(mode: MarginMode) => {
                        const res = setSessionMarginMode(activeSession, mode);
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(
                          tr(
                            `已切换为${mode === 'CROSS' ? '全仓 (Cross)' : '逐仓 (Isolated)'}保证金模式`,
                            `Switched to ${mode === 'CROSS' ? 'Cross' : 'Isolated'} Margin`
                          ),
                          'info'
                        );
                        return undefined;
                      }}
                      onAdjustPositionLeverage={(side: OrderSide, newLeverage: number) => {
                        const res = adjustPositionLeverage(
                          activeSession,
                          side,
                          newLeverage,
                          markPrice
                        );
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(
                          tr(
                            `${side === 'LONG' ? '多仓' : '空仓'}杠杆已调整为 ${newLeverage}x，保证金与强平价已同步更新`,
                            `${side === 'LONG' ? 'Long' : 'Short'} leverage updated to ${newLeverage}x (margin & liq. recalculated)`
                          ),
                          'success'
                        );
                        return undefined;
                      }}
                      onSubmitMarket={(params) => {
                        const res = placeMarketOrder(activeSession, {
                          ...params,
                          markPrice,
                          currentBar: currentMinuteBar,
                          macroEvents,
                        });
                        if (res.error) {
                          fireSound('ALERT_WARN');
                          return res.error;
                        }
                        setActiveSession(res.session);
                        const lastMobileMkt = res.session.trades[res.session.trades.length - 1];
                        if (params.reduceOnly && lastMobileMkt && lastMobileMkt.realizedPnl > 0) {
                          fireSound('PROFIT_CLOSE');
                          triggerProfitBurst(lastMobileMkt.realizedPnl, activeAssetSpec.quoteUnit);
                        } else if (params.reduceOnly && lastMobileMkt && lastMobileMkt.realizedPnl < 0) {
                          fireSound('LOSS_CLOSE');
                        } else {
                          fireSound('ORDER_FILLED');
                        }
                        setMobileSheet('NONE');
                        const fillP = res.fillPrice ?? markPrice;
                        const slipHintZh =
                          res.slippageCost && res.slippageCost >= 0.01
                            ? `（滑点 -${formatUSDT(res.slippageCost)}）`
                            : '';
                        const slipHintEn =
                          res.slippageCost && res.slippageCost >= 0.01
                            ? ` (slip -${formatUSDT(res.slippageCost)})`
                            : '';
                        const actionTextZh = params.reduceOnly
                          ? params.side === 'SHORT'
                            ? '平多'
                            : '平空'
                          : params.side === 'LONG'
                            ? '开多'
                            : '开空';
                        const actionTextEn = params.reduceOnly
                          ? params.side === 'SHORT'
                            ? 'Close Long'
                            : 'Close Short'
                          : params.side === 'LONG'
                            ? 'Open Long'
                            : 'Open Short';
                        pushToast(
                          tr(
                            `市价${actionTextZh} ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintZh}`,
                            `Market ${actionTextEn} ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintEn}`
                          ),
                          'success'
                        );
                        return undefined;
                      }}
                      onSubmitLimit={(params) => {
                        const res = placeLimitOrder(activeSession, {
                          ...params,
                          markPrice,
                          currentBar: currentMinuteBar,
                          macroEvents,
                        });
                        if (res.error) {
                          fireSound('ALERT_WARN');
                          return res.error;
                        }
                        setActiveSession(res.session);
                        if (res.filledImmediately) {
                          fireSound('ORDER_FILLED');
                        }
                        setMobileSheet('NONE');
                        if (res.filledImmediately) {
                          const fillP = res.fillPrice ?? markPrice;
                          const slipHintZh =
                            res.slippageCost && res.slippageCost >= 0.01
                              ? `（滑点 -${formatUSDT(res.slippageCost)}）`
                              : '';
                          const slipHintEn =
                            res.slippageCost && res.slippageCost >= 0.01
                              ? ` (slip -${formatUSDT(res.slippageCost)})`
                              : '';
                          pushToast(
                            tr(
                              `限价单穿过盘口，已按市价立即成交: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintZh}`,
                              `Limit crossed spread — filled immediately as Taker: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)}${slipHintEn}`
                            ),
                            'success'
                          );
                        } else {
                          pushToast(
                            tr(
                              `已提交限价委托: ${
                                params.reduceOnly
                                  ? params.side === 'SHORT'
                                    ? '卖出平多'
                                    : '买入平空'
                                  : params.side === 'LONG'
                                    ? '买多'
                                    : '卖空'
                              } ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(params.price)}`,
                              `Limit ${
                                params.reduceOnly
                                  ? params.side === 'SHORT'
                                    ? 'Close Long'
                                    : 'Close Short'
                                  : params.side === 'LONG'
                                    ? 'Long'
                                    : 'Short'
                              } placed: ${fmtActiveQty(params.size)} ${activeQtyUnit} @ ${fmtActivePrice(params.price)}`
                            ),
                            'info'
                          );
                        }
                        return undefined;
                      }}
                      onSubmitConditional={(params) => {
                        const res = placeConditionalOrder(activeSession, {
                          ...params,
                          markPrice,
                        });
                        if (res.error) {
                          fireSound('ALERT_WARN');
                          return res.error;
                        }
                        setActiveSession(res.session);
                        setMobileSheet('NONE');
                        fireSound('ORDER_PLACED');
                        pushToast(
                          tr(
                            `已提交条件委托: 触发 ${fmtActivePrice(params.triggerPrice)} → ${
                              params.execType === 'LIMIT' && params.limitPrice
                                ? `限价 ${fmtActivePrice(params.limitPrice)}`
                                : '市价'
                            } ${params.side === 'LONG' ? '买多' : '卖空'} ${fmtActiveQty(params.size)} ${activeQtyUnit}`,
                            `Conditional order placed: Trigger ${fmtActivePrice(params.triggerPrice)} → ${
                              params.execType === 'LIMIT' && params.limitPrice
                                ? `Limit ${fmtActivePrice(params.limitPrice)}`
                                : 'Market'
                            } ${params.side === 'LONG' ? 'Long' : 'Short'} ${fmtActiveQty(params.size)} ${activeQtyUnit}`
                          ),
                          'info'
                        );
                        return undefined;
                      }}
                    />
                  ) : (
                    <BottomAccountPanel
                      session={activeSession}
                      markPrice={markPrice}
                      priceScale={displayPriceScale}
                      macroEvents={macroEvents}
                      onReversePosition={handleReversePosition}
                      onCloseAllPositions={handleCloseAllPositions}
                      onClosePositionPct={(pct: number, side: OrderSide) => {
                        const targetPos = getPositionBySide(activeSession, side);
                        if (!targetPos) return;
                        const opp: OrderSide = targetPos.side === 'LONG' ? 'SHORT' : 'LONG';
                        const sizeToClose =
                          pct >= 100
                            ? targetPos.size
                            : Number(((targetPos.size * pct) / 100).toFixed(6));
                        const res = placeMarketOrder(activeSession, {
                          side: opp,
                          positionSide: targetPos.side,
                          markPrice,
                          size: sizeToClose,
                          leverage: targetPos.leverage,
                          reduceOnly: true,
                          currentBar: currentMinuteBar,
                          macroEvents,
                        });
                        if (!res.error) {
                          setActiveSession(res.session);
                          const fillP = res.fillPrice ?? markPrice;
                          pushToast(
                            tr(
                              `已市价平${targetPos.side === 'LONG' ? '多' : '空'} ${pct}% (${fmtActiveQty(sizeToClose)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)})`,
                              `Market closed ${pct}% ${targetPos.side === 'LONG' ? 'Long' : 'Short'} (${fmtActiveQty(sizeToClose)} ${activeQtyUnit} @ ${fmtActivePrice(fillP)})`
                            ),
                            'info'
                          );
                        }
                      }}
                      onPlaceLimitClose={(price: number, size: number, side: OrderSide) => {
                        const targetPos = getPositionBySide(activeSession, side);
                        if (!targetPos) return tr('当前没有持仓', 'No open position');
                        const opp: OrderSide = targetPos.side === 'LONG' ? 'SHORT' : 'LONG';
                        const res = placeLimitOrder(activeSession, {
                          side: opp,
                          positionSide: targetPos.side,
                          price,
                          markPrice,
                          size,
                          leverage: targetPos.leverage,
                          reduceOnly: true,
                        });
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(
                          tr(
                            `已挂限价平仓单: ${targetPos.side === 'LONG' ? '卖出平多' : '买入平空'} ${fmtActiveQty(size)} ${activeQtyUnit} @ ${fmtActivePrice(price)}`,
                            `Limit Close ${targetPos.side === 'LONG' ? 'Long' : 'Short'}: ${fmtActiveQty(size)} ${activeQtyUnit} @ ${fmtActivePrice(price)}`
                          ),
                          'success'
                        );
                        return undefined;
                      }}
                      onUpdateTpSl={(
                        tp?: number,
                        sl?: number,
                        side?: OrderSide,
                        tpPct?: number,
                        slPct?: number
                      ) => {
                        const res = updatePositionTpSl(
                          activeSession,
                          markPrice,
                          tp,
                          sl,
                          side,
                          tpPct,
                          slPct
                        );
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(tr('持仓止盈/止损已更新', 'Position TP/SL updated'), 'success');
                        return undefined;
                      }}
                      onAdjustPositionLeverage={(side: OrderSide, newLeverage: number) => {
                        const res = adjustPositionLeverage(
                          activeSession,
                          side,
                          newLeverage,
                          markPrice
                        );
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(
                          tr(
                            `${side === 'LONG' ? '多仓' : '空仓'}杠杆已调整为 ${newLeverage}x，保证金与强平价已同步更新`,
                            `${side === 'LONG' ? 'Long' : 'Short'} leverage updated to ${newLeverage}x (margin & liq. recalculated)`
                          ),
                          'success'
                        );
                        return undefined;
                      }}
                      onUpdateLimitOrder={(orderId: string, updates: UpdateLimitOrderParams) => {
                        const res = updateLimitOrder(activeSession, orderId, updates, markPrice);
                        if (res.error) return res.error;
                        setActiveSession(res.session);
                        pushToast(tr('限价委托已修改', 'Limit order updated'), 'success');
                        return undefined;
                      }}
                      onCancelOrder={(orderId: string) => {
                        setActiveSession(cancelLimitOrder(activeSession, orderId));
                        pushToast(tr('限价委托已撤销', 'Limit order cancelled'), 'info');
                      }}
                      onCancelAllOrders={() => {
                        setActiveSession({
                          ...activeSession,
                          openOrders: [],
                          updatedAt: Date.now(),
                        });
                        pushToast(tr('已撤销全部未成交委托', 'All open orders cancelled'), 'info');
                      }}
                      onFocusTradeTime={(time: number) => {
                        setMobileSheet('NONE');
                        setFocusRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }));
                      }}
                      onRemoveDrawing={(id: string) =>
                        setActiveSession({
                          ...activeSession,
                          drawings: activeSession.drawings.filter((d) => d.id !== id),
                        })
                      }
                      onToggleAlertArm={(id: string) =>
                        setActiveSession({
                          ...activeSession,
                          drawings: activeSession.drawings.map((d) =>
                            d.id === id
                              ? {
                                  ...d,
                                  isAlert: true,
                                  alertTriggered: false,
                                  color: '#f59e0b',
                                }
                              : d
                          ),
                        })
                      }
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {inspectedMacroAsset && !maskBlindDates && (
        <MacroInspectorModal
          initialView={inspectedMacroAsset}
          currentClock={effectiveClock}
          symbol={activeSession.symbol}
          onClose={() => setInspectedMacroAsset(null)}
        />
      )}

      {/* Warmup-time Structured Economic Calendar Opt-in Prompt (background K-lines keep sweeping!) */}
      {showCalendarPrompt && (
        <div className="warmup-calendar-overlay">
          <div className="warmup-calendar-card">
            <div className="warmup-cal-header">
              <Calendar size={18} />
              <h3>
                {tr(
                  '是否开启「结构化财经日历」面板？',
                  'Enable Structured Economic Calendar?'
                )}
              </h3>
            </div>
            <p className="warmup-cal-desc">
              {tr(
                '开启后将在底部新增美国 CPI、非农（NFP）与 FOMC 利率决议日程表，未到公布时刻严格隐藏公布值，并支持公布前自动暂停。',
                'Adds US CPI, Non-Farm Payrolls (NFP), and FOMC schedules. Actual values stay strictly masked until release time with optional auto-pause.'
              )}
            </p>
            <div className="warmup-cal-hint">
              {warmupClock !== null
                ? tr(
                    '背景正在为你推演前序走势，选择完毕即可直接进入交易',
                    'Pre-session context is playing in the background — choose to proceed.'
                  )
                : tr(
                    '前序走势已准备就绪，选完即可开始交易（盘中亦可在顶栏随时切换）',
                    'Pre-session context is ready — you can also toggle this anytime in the toolbar.'
                  )}
            </div>
            <div className="warmup-cal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => {
                  setActiveSession((prev) => (prev ? { ...prev, calendarEnabled: false } : prev));
                  setShowCalendarPrompt(false);
                }}
              >
                {tr('暂不开启（纯净看盘）', 'Skip (Clean Chart)')}
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={() => {
                  setActiveSession((prev) => (prev ? { ...prev, calendarEnabled: true } : prev));
                  setShowCalendarPrompt(false);
                  pushToast(
                    tr('已开启底部「结构化财经日历」面板', 'Economic Calendar enabled'),
                    'success'
                  );
                }}
              >
                {tr('开启财经日历', 'Enable Calendar')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-Warmup Playback & Shortcut Onboarding Guide */}
      {showStartGuide && (
        <div
          className="warmup-calendar-overlay"
          onClick={() => {
            if (dontShowGuideAgain) {
              try {
                localStorage.setItem('trader_trainer_hide_start_guide', '1');
              } catch {
                // ignore
              }
            }
            setShowStartGuide(false);
          }}
        >
          <div
            className="warmup-calendar-card start-guide-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="start-guide-eyebrow">
              <span className="signal-square" />
              {tr('READY TO TRADE // 行情已停在起点', 'READY TO TRADE // PAUSED AT START')}
            </div>
            <h3>{tr('开始前快速了解操作方式', 'Quick Controls Before You Start')}</h3>

            <div className="guide-shortcut-list">
              <div className="guide-shortcut-row">
                <div className="guide-kbd-group">
                  <kbd>Space</kbd>
                </div>
                <div>
                  <strong>{tr('开始 / 暂停行情推演', 'Play / Pause Market Replay')}</strong>
                  <small>
                    {tr(
                      '随时按空格键（或点击顶部「播放 / 暂停」）启动或定格盘面，暂停时也可从容下单分析。',
                      'Press Space (or click Play/Pause in the top bar) anytime. You can analyze charts and place orders while paused.'
                    )}
                  </small>
                </div>
              </div>

              <div className="guide-shortcut-row">
                <div className="guide-kbd-group">
                  <kbd>→</kbd>
                </div>
                <div>
                  <strong>{tr('单步步进下一根 K 线 · 自由调速', 'Step Bar-by-Bar & Adjust Speed')}</strong>
                  <small>
                    {tr(
                      '按右方向键（或点「+1 K线」）逐根推进；顶栏可随时切换 1s=5m / 15m / 1h 倍速与单/双图。',
                      'Press Right Arrow (or +1 Bar) to advance one candle. Switch replay speed (1s=5m / 15m / 1h) anytime.'
                    )}
                  </small>
                </div>
              </div>

              <div className="guide-shortcut-row">
                <div className="guide-kbd-group">
                  <kbd>Del</kbd>
                </div>
                <div>
                  <strong>{tr('画线与下单 · 结算可冲击排行榜', 'Draw, Trade & Rank Globally')}</strong>
                  <small>
                    {tr(
                      '右侧面板支持逐仓/全仓市价与限价单；图上支撑线与趋势线可直接拖动微调或按 Delete 删除。',
                      'Trade Isolated/Cross Market & Limit orders with TP/SL. Drag support & trendlines directly or press Delete to remove.'
                    )}
                  </small>
                </div>
              </div>
            </div>

            <div className="start-guide-footer">
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={dontShowGuideAgain}
                  onChange={(e) => setDontShowGuideAgain(e.target.checked)}
                />
                <span>{tr('下次进入不再弹出', 'Don’t show again')}</span>
              </label>

              <div className="warmup-cal-actions">
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    if (dontShowGuideAgain) {
                      try {
                        localStorage.setItem('trader_trainer_hide_start_guide', '1');
                      } catch {
                        // ignore
                      }
                    }
                    setShowStartGuide(false);
                  }}
                >
                  {tr('先观察盘面', 'Inspect Chart First')}
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    if (dontShowGuideAgain) {
                      try {
                        localStorage.setItem('trader_trainer_hide_start_guide', '1');
                      } catch {
                        // ignore
                      }
                    }
                    setShowStartGuide(false);
                    if (activeSession.status !== 'COMPLETED') {
                      setIsPlaying(true);
                    }
                  }}
                >
                  <Play size={13} /> {tr('立即开始行情 (Space)', 'Start Replay (Space)')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Centered Friday Session Alarm Modal (triggers at Friday market open so traders have ample reaction time even at 1s=1h!) */}
      {fridayAlarm && (
        <div className="modal-backdrop">
          <div className="friday-alarm-modal" onClick={(e) => e.stopPropagation()}>
            <div className="friday-alarm-header">
              <div className="friday-alarm-icon-ring">
                <AlertTriangle size={22} />
              </div>
              <div>
                <div className="friday-alarm-eyebrow">
                  {tr('FRIDAY SESSION ALARM / 周五休市预警', 'FRIDAY SESSION ALARM')}
                </div>
                <h3>
                  {tr(
                    `已进入周五交易日 · 约 ${fridayAlarm.hoursRemaining} 小时后周末休市`,
                    `Friday Session Started · Weekend Close in ~${fridayAlarm.hoursRemaining}h`
                  )}
                </h3>
              </div>
            </div>

            <div className="friday-alarm-callout">
              {tr(
                '请注意控制仓位与止损！周末休市期间无法平仓、挂单或改价；若选择持仓过周末，周一开盘跳空越过止损价时将直接按正式开盘价成交。',
                'Manage your exposure before Friday close! Orders and stops are locked over the weekend; if Monday opens gapped past your SL, your stop fills at Monday’s actual open price.'
              )}
            </div>

            <div className="weekend-info-grid">
              <div>
                <span>{tr('预计收盘休市时间', 'Est. Weekend Close')}</span>
                <strong>
                  {maskBlindDates
                    ? formatRelativeDayClock(fridayAlarm.closeTime, activeSession.startTime)
                    : formatUTC(fridayAlarm.closeTime)}
                </strong>
              </div>
              <div>
                <span>{tr('当前持仓状态', 'Current Exposure')}</span>
                {activePositions.length > 0 ? (
                  <strong>
                    {activePositions
                      .map(
                        (p) =>
                          `${p.side === 'LONG' ? tr('多单', 'LONG') : tr('空单', 'SHORT')} ${fmtActiveQty(p.size)} ${activeQtyUnit} (SL ${
                            p.stopLoss ? fmtActivePrice(p.stopLoss) : tr('未设', 'None')
                          })`
                      )
                      .join(' · ')}
                  </strong>
                ) : (
                  <strong>{tr('当前空仓', 'Flat (No Position)')}</strong>
                )}
              </div>
            </div>

            <div className="friday-alarm-actions">
              <button
                type="button"
                className="friday-alarm-pause-btn"
                onClick={() => {
                  setFridayAlarm(null);
                  setIsPlaying(false);
                }}
              >
                {tr('暂停并检查仓位', 'Stay Paused & Manage')}
              </button>
              <button
                type="button"
                className="swiss-primary-cta friday-alarm-resume-btn"
                onClick={() => {
                  setFridayAlarm(null);
                  if (activeSession.status !== 'COMPLETED') {
                    setIsPlaying(true);
                  }
                }}
              >
                <Play size={13} />
                <span>{tr('已知晓，继续播放', 'Acknowledge & Resume')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Blocking Weekend Market Close Modal (NO last-second bailout / close-position button!) */}
      {weekendPause && (
        <div className="modal-backdrop">
          <div className="weekend-close-modal" onClick={(e) => e.stopPropagation()}>
            <div className="weekend-modal-eyebrow">
              <span className="signal-square warn" />
              <span>
                {tr('MARKET CLOSED / 周末休市通知', 'MARKET CLOSED / WEEKEND BREAK')}
              </span>
            </div>
            <h3>
              {tr(
                `${activeAssetSpec.symbol} 本周已正式收盘`,
                `${activeAssetSpec.symbol} Weekly Session Closed`
              )}
            </h3>
            <p className="weekend-modal-desc">
              {tr(
                `市场已进入周末休市（约 ${weekendPause.gapHours} 小时）。休市期间无法挂单、撤单或修改止损；若下周一开盘跳空越过止损价，将按真实开盘价成交。`,
                `The market is now closed for the weekend (~${weekendPause.gapHours}h). Orders and stops cannot be modified while closed; any Monday open gap crossing your SL will fill at the actual opening price.`
              )}
            </p>

            <div className="weekend-info-grid">
              <div>
                <span>{tr('周五收盘时间', 'Friday Close')}</span>
                <strong>
                  {maskBlindDates
                    ? formatRelativeDayClock(weekendPause.closeTime, activeSession.startTime)
                    : formatUTC(weekendPause.closeTime)}
                </strong>
              </div>
              <div>
                <span>{tr('收盘标记价', 'Close Price')}</span>
                <strong>
                  {fmtActivePrice(weekendPause.closePrice)}
                  {isIndexedPrice ? '' : ` ${activeAssetSpec.quoteUnit}`}
                </strong>
              </div>
              <div>
                <span>{tr('下周开盘时间', 'Next Open')}</span>
                <strong>
                  {maskBlindDates
                    ? formatRelativeDayClock(weekendPause.nextOpenTime, activeSession.startTime)
                    : formatUTC(weekendPause.nextOpenTime)}
                </strong>
              </div>
              <div>
                <span>{tr('过周末仓位状态', 'Weekend Exposure')}</span>
                {activePositions.length > 0 ? (
                  <strong>
                    {activePositions
                      .map(
                        (p) =>
                          `${p.side === 'LONG' ? tr('多单', 'LONG') : tr('空单', 'SHORT')} ${fmtActiveQty(p.size)} ${activeQtyUnit} (${p.leverage}x)`
                      )
                      .join(' · ')}
                  </strong>
                ) : (
                  <strong>{tr('空仓无隔夜风险', 'Flat (No Exposure)')}</strong>
                )}
              </div>
            </div>

            {activePositions.length > 0 && (
              <div className="weekend-pos-warning">
                {activePositions
                  .map((p) =>
                    tr(
                      `${p.side === 'LONG' ? '多仓' : '空仓'}均价 ${fmtActivePrice(p.entryPrice)} · 止损 ${
                        p.stopLoss ? fmtActivePrice(p.stopLoss) : '未设置'
                      }`,
                      `${p.side === 'LONG' ? 'Long' : 'Short'} entry ${fmtActivePrice(p.entryPrice)} · SL ${
                        p.stopLoss ? fmtActivePrice(p.stopLoss) : 'None'
                      }`
                    )
                  )
                  .join(' | ')}{' '}
                ·{' '}
                {tr(
                  '确认后将直接跳至周一开盘首根 K 线并按真实开盘价结算跳空风险。',
                  'Confirming jumps directly to Monday’s opening candle and resolves any gap fills at open.'
                )}
              </div>
            )}

            <div className="weekend-modal-actions">
              <button
                type="button"
                className="swiss-primary-cta weekend-confirm-btn"
                onClick={handleConfirmWeekendJump}
              >
                <span>
                  {tr('确认休市，跳至下周一开盘 →', 'Confirm Close & Jump to Monday Open →')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showDailyBriefing && activeSession.dailyChallengeDate && (
        <DailyChallengeBriefingModal
          session={activeSession}
          onStart={() => setShowDailyBriefing(false)}
        />
      )}

      {showSettlement && (
        <SettlementModal
          session={activeSession}
          savedSessions={savedSessions}
          markPrice={markPrice}
          onCloseModal={() => setShowSettlement(false)}
          onBackToLauncher={handleBackToLauncher}
          onReplaySame={() => {
            void handleReplaySameSession();
          }}
          onWatchOwnReplay={() => {
            void handleWatchLocalSessionReplay(activeSession, dataset);
          }}
          onNextQuickPlay={() => {
            void handleNextQuickPlay();
          }}
          onOpenLeaderboard={(tab) =>
            openLeaderboardModal(tab ?? (activeSession.dailyChallengeDate ? 'DAILY' : 'GLOBAL'))
          }
          onRenameSession={(newName: string) => {
            const trimmed = newName.trim();
            if (!trimmed) return;
            setActiveSession((prev) => {
              if (!prev) return prev;
              const updated: ReplaySession = { ...prev, name: trimmed, updatedAt: Date.now() };
              if (userIdRef.current) {
                void pushCloudArchive(updated);
              }
              return updated;
            });
            pushToast(
              tr(`存档名称已更新为「${trimmed}」`, `Archive renamed to "${trimmed}"`),
              'success'
            );
          }}
          onSaveReviewNote={(note: string) => {
            setActiveSession((prev) => {
              if (!prev) return prev;
              const updated: ReplaySession = { ...prev, reviewNote: note, updatedAt: Date.now() };
              if (userIdRef.current) {
                void pushCloudArchive(updated);
              }
              return updated;
            });
            pushToast(
              userIdRef.current
                ? tr('复盘笔记已保存并同步至云端', 'Review note saved & synced to cloud')
                : tr('复盘笔记已保存至本地存档', 'Review note saved to archive'),
              'success'
            );
          }}
          onJumpToTrade={(time: number) =>
            setFocusRequest((prev) => ({ time, seq: (prev?.seq ?? 0) + 1 }))
          }
        />
      )}

      {showLeaderboard && (
        <LeaderboardModal
          initialTab={leaderboardInitialTab}
          savedSessions={savedSessions}
          highlightSessionId={activeSession.id}
          onStartDailyChallenge={() => {
            setShowLeaderboard(false);
            setShowSettlement(false);
            const todayKey = getTodayDailyKey();
            const info = getDailyChallengeForDate(todayKey);
            const snap = getDailyAttemptSnapshot(todayKey, savedSessions);
            if (snap.activeSession) {
              void handleResumeSession(snap.activeSession);
              return;
            }
            if (snap.attemptsRemaining <= 0) return;
            void handleStartNewSession({
              symbol: info.symbol,
              name: lang === 'en' ? info.preset.titleEn ?? info.preset.title : info.preset.title,
              scenarioId: info.preset.id,
              isBlindReveal: DAILY_CHALLENGE_RULES.isBlindReveal,
              dailyChallengeDate: todayKey,
              dailyAttemptNumber: snap.attemptsUsed + 1,
              skipCalendarPrompt: true,
              startDate: info.preset.startDate,
              endDate: info.preset.endDate,
              initialCapital: DAILY_CHALLENGE_RULES.initialCapital,
              pinnedTimeframes: activeSession.pinnedTimeframes,
              calendarEnabled: DAILY_CHALLENGE_RULES.calendarEnabled,
              positionMode: DAILY_CHALLENGE_RULES.positionMode,
              volatilitySlippageEnabled: DAILY_CHALLENGE_RULES.volatilitySlippageEnabled,
              indexedPriceEnabled: DAILY_CHALLENGE_RULES.indexedPriceEnabled,
            });
          }}
          onClose={() => setShowLeaderboard(false)}
          onSpectateEntry={(entry) => {
            void handleSpectateLeaderboardEntry(entry);
          }}
          onChallengeEntry={(entry) => {
            void handleChallengeLeaderboardEntry(entry);
          }}
        />
      )}

      {isLoading && (
        <div className="global-loading-overlay">
          <div className="global-loading-card">
            <div className="global-loading-msg">{loadingMsg || tr('正在加载历史行情...', 'Loading historical market...')}</div>
            <div className="global-loading-track">
              <div
                className="global-loading-fill"
                style={{ width: `${Math.max(6, Math.min(100, loadingPct))}%` }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
