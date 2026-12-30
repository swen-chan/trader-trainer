import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  Check,
  Copy,
  Crosshair,
  Download,
  Edit3,
  FileText,
  Home,
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  Swords,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { computeSessionAnalytics } from '../engine/analytics';
import {
  getOrCreateDefaultUsername,
  submitLeaderboardScore,
} from '../data/leaderboardService';
import {
  DAILY_MAX_ATTEMPTS,
  getDailyAttemptSnapshot,
  getTodayDailyKey,
} from '../data/dailyChallenge';
import { TraderHandlePill } from './TraderHandlePill';
import { formatAssetPrice, getAssetSpec } from '../data/assets';
import { AFFILIATE_PARTNERS, getAffiliateUrl } from '../data/affiliates';
import { getScenarioById } from '../data/scenarios';
import { trackEvent } from '../data/telemetryService';
import { ReplaySession } from '../types/trading';
import {
  formatPct,
  formatUSDT,
  formatUTC,
  tradeActionLabel,
} from '../utils/format';
import {
  buildShareCopy,
  copyImageBlobToClipboard,
  downloadShareBlob,
  generateShareCardBlob,
} from '../utils/shareCard';
import {
  buildStatementFilename,
  buildTradeStatementCsv,
  downloadTextFile,
} from '../utils/tradeExport';
import { localizeSessionName } from '../utils/sessionName';
import { buildReplayTape } from '../utils/replayTape';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../i18n/I18nContext';

interface SettlementModalProps {
  session: ReplaySession;
  savedSessions?: ReplaySession[];
  markPrice: number;
  onCloseModal: () => void;
  onBackToLauncher: () => void;
  onReplaySame?: () => void;
  onWatchOwnReplay?: () => void;
  onNextQuickPlay?: () => void;
  onRenameSession: (newName: string) => void;
  onSaveReviewNote?: (note: string) => void;
  onOpenLeaderboard: (tab?: 'GLOBAL' | 'DAILY') => void;
  onJumpToTrade: (time: number) => void;
}

type SettlementViewMode = 'CARD' | 'REVIEW';

export const SettlementModal: React.FC<SettlementModalProps> = ({
  session,
  savedSessions = [],
  markPrice,
  onCloseModal,
  onBackToLauncher,
  onReplaySame,
  onWatchOwnReplay,
  onNextQuickPlay,
  onRenameSession,
  onSaveReviewNote,
  onOpenLeaderboard,
  onJumpToTrade,
}) => {
  const { lang, tr } = useI18n();
  const { user } = useAuth();
  const localizedDefaultName = useMemo(
    () => localizeSessionName(session.name, lang, session.scenarioId),
    [session.name, lang, session.scenarioId]
  );

  // Default to immediate Battle Card dopamine stage; deep review/notes are 1 click away
  const [viewMode, setViewMode] = useState<SettlementViewMode>('CARD');
  const [nameInput, setNameInput] = useState<string>(localizedDefaultName);
  const [justSaved, setJustSaved] = useState<boolean>(false);
  const [noteInput, setNoteInput] = useState<string>(session.reviewNote ?? '');
  const [noteSaved, setNoteSaved] = useState<boolean>(false);

  // Unified trader identity: cloud account displayName takes priority over guest handle
  const [guestUsername, setGuestUsername] = useState<string>(() => getOrCreateDefaultUsername());
  useEffect(() => {
    const onHandleSync = (e: Event) => {
      const next = (e as CustomEvent<string>).detail;
      if (typeof next === 'string' && next.trim().length >= 2) {
        setGuestUsername(next.trim().slice(0, 20));
      }
    };
    window.addEventListener('tt:trader-handle-changed', onHandleSync);
    return () => window.removeEventListener('tt:trader-handle-changed', onHandleSync);
  }, []);
  const username = user?.displayName || guestUsername;
  const [lbResult, setLbResult] = useState<{
    rank: number;
    totalCount: number;
    dailyRank?: number;
    dailyTotalCount?: number;
  } | null>(null);
  const dailySnapshot = useMemo(
    () =>
      session.dailyChallengeDate
        ? getDailyAttemptSnapshot(getTodayDailyKey(), savedSessions)
        : null,
    [session.dailyChallengeDate, savedSessions]
  );
  const lastSubmittedKeyRef = useRef<string | null>(null);

  // Auto-generated Battle Card state
  const [generatingCard, setGeneratingCard] = useState<boolean>(true);
  const [cardAsset, setCardAsset] = useState<{ blob: Blob; url: string; filename: string } | null>(
    null
  );
  const [copyStatus, setCopyStatus] = useState<'IDLE' | 'COPIED' | 'DOWNLOADED'>('IDLE');
  const [xShareHint, setXShareHint] = useState<boolean>(false);
  const [savedCardOk, setSavedCardOk] = useState<boolean>(false);
  const [exportedCsvOk, setExportedCsvOk] = useState<boolean>(false);

  const assetSpec = getAssetSpec(session.symbol);
  const revealedScenario = useMemo(
    () => getScenarioById(session.scenarioId),
    [session.scenarioId]
  );
  const stats = useMemo(
    () => computeSessionAnalytics(session, markPrice),
    [session, markPrice]
  );

  const effectiveTitle = nameInput.trim() || localizedDefaultName;
  const effectiveUsername = username.trim() || undefined;

  const shareRank =
    session.dailyChallengeDate && lbResult?.dailyRank ? lbResult.dailyRank : lbResult?.rank;
  const shareTotalRanked =
    session.dailyChallengeDate && lbResult?.dailyTotalCount
      ? lbResult.dailyTotalCount
      : lbResult?.totalCount;

  // Auto-render crisp 1200x675 PNG battle card immediately on mount & when title/rank changes
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    setGeneratingCard(true);

    void generateShareCardBlob({
      session,
      stats,
      sessionTitle: effectiveTitle,
      username: effectiveUsername,
      rank: shareRank,
      totalRanked: shareTotalRanked,
      lang,
    })
      .then((blob) => {
        if (cancelled) return;
        const pctTag = `${stats.returnPct >= 0 ? 'plus' : 'minus'}${Math.abs(stats.returnPct).toFixed(1)}pct`;
        const symSlug = getAssetSpec(session.symbol).symbol.toLowerCase();
        const filename = `trader-trainer-${symSlug}-${pctTag}.png`;
        createdUrl = URL.createObjectURL(blob);
        setCardAsset((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { blob, url: createdUrl!, filename };
        });
      })
      .catch(() => {
        // ignore canvas fallback errors
      })
      .finally(() => {
        if (!cancelled) setGeneratingCard(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    session,
    stats,
    effectiveTitle,
    effectiveUsername,
    shareRank,
    shareTotalRanked,
    lang,
  ]);

  useEffect(() => {
    return () => {
      setCardAsset((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });
    };
  }, []);

  const shareCopy = useMemo(
    () =>
      buildShareCopy({
        session,
        stats,
        sessionTitle: effectiveTitle,
        username: effectiveUsername,
        rank: shareRank,
        totalRanked: shareTotalRanked,
        lang,
      }),
    [session, stats, effectiveTitle, effectiveUsername, shareRank, shareTotalRanked, lang]
  );

  const handleCopyCardImage = async () => {
    if (!cardAsset) return;
    trackEvent({
      eventType: 'share_click',
      symbol: session.symbol,
      sessionId: session.id,
      metaFlag: 'copy_image',
    });
    const copied = await copyImageBlobToClipboard(cardAsset.blob);
    if (copied) {
      setCopyStatus('COPIED');
    } else {
      downloadShareBlob(cardAsset.blob, cardAsset.filename);
      setCopyStatus('DOWNLOADED');
    }
    window.setTimeout(() => setCopyStatus('IDLE'), 2200);
  };

  const handleDownloadCard = () => {
    if (!cardAsset) return;
    trackEvent({
      eventType: 'share_click',
      symbol: session.symbol,
      sessionId: session.id,
      metaFlag: 'download_card',
    });
    downloadShareBlob(cardAsset.blob, cardAsset.filename);
    setSavedCardOk(true);
    window.setTimeout(() => setSavedCardOk(false), 2000);
  };

  const xShareUrl = useMemo(
    () => `https://x.com/intent/post?text=${encodeURIComponent(shareCopy)}`,
    [shareCopy]
  );

  const handleShareToXClick = () => {
    trackEvent({
      eventType: 'share_click',
      symbol: session.symbol,
      sessionId: session.id,
      metaFlag: 'twitter',
    });
    setXShareHint(true);
    window.setTimeout(() => setXShareHint(false), 5500);
    if (cardAsset) {
      void copyImageBlobToClipboard(cardAsset.blob);
    }
  };

  const durationDays = Math.max(
    1,
    Math.round((session.endTime - session.startTime) / 86400)
  );

  // Automatically upload settled session with >=1 trade to the global leaderboard
  // Re-syncs automatically if the user signs in on the settlement card to claim their cloud displayName
  useEffect(() => {
    if (stats.totalExecutions < 1) return;
    const submitKey = `${session.id}::${username}`;
    if (lastSubmittedKeyRef.current === submitKey) return;
    const isInitialSubmit = !lastSubmittedKeyRef.current?.startsWith(`${session.id}::`);
    lastSubmittedKeyRef.current = submitKey;
    let cancelled = false;

    void submitLeaderboardScore({
      id: session.id,
      username,
      symbol: getAssetSpec(session.symbol).symbol,
      mode: session.scenarioId ? 'SCENARIO' : 'RANDOM',
      scenarioId: session.scenarioId,
      dailyDate: session.dailyChallengeDate,
      sessionLabel: localizedDefaultName,
      durationDays,
      returnPct: stats.returnPct,
      netPnl: stats.netPnl,
      maxDrawdownPct: stats.maxDrawdownPct,
      winRatePct: stats.winRatePct,
      payoffRatio: Number.isFinite(stats.payoffRatio) ? stats.payoffRatio : 0,
      closedTradeCount: stats.closedTradeCount,
      totalExecutions: stats.totalExecutions,
      replayTape: isInitialSubmit ? buildReplayTape(session) : undefined,
    }).then((res) => {
      if (cancelled || !res.ok) return;
      setLbResult({
        rank: res.rank ?? 1,
        totalCount: res.totalCount ?? 1,
        dailyRank: res.dailyRank,
        dailyTotalCount: res.dailyTotalCount,
      });
      if (isInitialSubmit) {
        trackEvent({
          eventType: 'leaderboard_submit',
          symbol: session.symbol,
          sessionId: session.id,
          metaFlag: session.dailyChallengeDate ? `DAILY:${session.dailyChallengeDate}` : 'auto',
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [
    session,
    session.id,
    session.symbol,
    session.scenarioId,
    username,
    localizedDefaultName,
    durationDays,
    stats,
  ]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    onRenameSession(trimmed);
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);

    // Keep leaderboard label synced silently if user renames this archive
    if (stats.totalExecutions >= 1) {
      void submitLeaderboardScore({
        id: session.id,
        username,
        symbol: getAssetSpec(session.symbol).symbol,
        mode: session.scenarioId ? 'SCENARIO' : 'RANDOM',
        scenarioId: session.scenarioId,
        dailyDate: session.dailyChallengeDate,
        sessionLabel: trimmed,
        durationDays,
        returnPct: stats.returnPct,
        netPnl: stats.netPnl,
        maxDrawdownPct: stats.maxDrawdownPct,
        winRatePct: stats.winRatePct,
        payoffRatio: Number.isFinite(stats.payoffRatio) ? stats.payoffRatio : 0,
        closedTradeCount: stats.closedTradeCount,
        totalExecutions: stats.totalExecutions,
      }).then((res) => {
        if (res.ok) {
          setLbResult({
            rank: res.rank ?? 1,
            totalCount: res.totalCount ?? 1,
            dailyRank: res.dailyRank,
            dailyTotalCount: res.dailyTotalCount,
          });
        }
      });
    }
  };

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveReviewNote?.(noteInput.trim());
    setNoteSaved(true);
    setTimeout(() => setNoteSaved(false), 2000);
  };

  const handleExportCsv = () => {
    const csv = buildTradeStatementCsv({
      session,
      stats,
      sessionTitle: effectiveTitle,
      lang,
    });
    const filename = buildStatementFilename(session, stats);
    downloadTextFile(csv, filename, 'text/csv;charset=utf-8;');
    trackEvent({
      eventType: 'statement_export',
      symbol: session.symbol,
      sessionId: session.id,
      metaFlag: 'settlement',
    });
    setExportedCsvOk(true);
    window.setTimeout(() => setExportedCsvOk(false), 1800);
  };

  // Build clean SVG path for equity curve in deep review view
  const chartGeom = useMemo(() => {
    const pts = session.equityHistory;
    const width = 680;
    const height = 160;
    const padX = 16;
    const padY = 18;
    if (pts.length < 2) {
      return {
        width,
        height,
        path: '',
        baselineY: height / 2,
        minEq: session.initialCapital,
        maxEq: session.initialCapital,
      };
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

  const isPositive = stats.returnPct >= 0;

  /* ==================== STAGE 1: BATTLE CARD HERO MODAL ==================== */
  if (viewMode === 'CARD') {
    return (
      <div className="modal-backdrop" onClick={onCloseModal}>
        <div
          className={`settlement-card-stage ${isPositive ? 'is-profit' : 'is-loss'}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="settlement-card-topbar">
            <div className="settlement-card-eyebrow">
              <span className={`card-status-dot ${isPositive ? 'up' : 'down'}`} />
              <span>
                {session.dailyChallengeDate
                  ? tr(
                      `每日挑战 ${session.dailyChallengeDate} · 第 ${session.dailyAttemptNumber ?? 1}/${DAILY_MAX_ATTEMPTS} 次`,
                      `DAILY CHALLENGE ${session.dailyChallengeDate} · ATTEMPT ${session.dailyAttemptNumber ?? 1}/${DAILY_MAX_ATTEMPTS}`
                    )
                  : session.isBlindReveal
                    ? tr('实战已结算 · 历史剧本揭晓', 'SETTLED · HISTORICAL SCENARIO REVEALED')
                    : tr('本局训练已结算 · 战绩卡', 'SESSION SETTLED · BATTLE CARD')}
              </span>
              {lbResult && (
                <button
                  type="button"
                  className="card-rank-chip"
                  onClick={() => onOpenLeaderboard(session.dailyChallengeDate ? 'DAILY' : 'GLOBAL')}
                  title={
                    session.dailyChallengeDate
                      ? tr('已自动上榜 · 点击查看今日挑战榜', 'Auto-ranked · Click to view Daily Board')
                      : tr('已自动上榜 · 点击查看全网排行榜', 'Auto-ranked · Click to view leaderboard')
                  }
                >
                  {session.dailyChallengeDate && lbResult.dailyRank && lbResult.dailyTotalCount ? (
                    <>
                      <Zap size={10} />
                      <span>
                        {tr('今日榜', 'DAILY')} #{lbResult.dailyRank} / {lbResult.dailyTotalCount}
                      </span>
                    </>
                  ) : (
                    <>
                      <Trophy size={10} />
                      <span>
                        RANK #{lbResult.rank} / {lbResult.totalCount}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>
            <div className="settlement-card-topbar-right">
              <TraderHandlePill value={username} variant="modal" />
              <button
                type="button"
                className="icon-close-btn"
                onClick={onCloseModal}
                title={tr('关闭弹窗回看图表', 'Close & review chart')}
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Head-to-Head Challenge Result Banner */}
          {session.challengeTarget && (
            <div
              className={`settlement-challenge-banner ${
                stats.returnPct > session.challengeTarget.returnPct ? 'is-win' : 'is-behind'
              }`}
            >
              <span className="challenge-pill">
                <Swords size={12} />
                {stats.returnPct > session.challengeTarget.returnPct
                  ? tr('挑战胜出', 'VICTORY')
                  : tr('同款对决', 'DUEL RESULT')}
              </span>
              <strong>
                {stats.returnPct > session.challengeTarget.returnPct
                  ? tr(
                      `你以 ${formatPct(stats.returnPct)} 击败了 @${session.challengeTarget.username}（${formatPct(session.challengeTarget.returnPct)}）`,
                      `You beat @${session.challengeTarget.username} (${formatPct(session.challengeTarget.returnPct)}) with ${formatPct(stats.returnPct)}!`
                    )
                  : tr(
                      `你 ${formatPct(stats.returnPct)} vs @${session.challengeTarget.username} ${formatPct(session.challengeTarget.returnPct)} — 点下方「重刷本局」再战`,
                      `You ${formatPct(stats.returnPct)} vs @${session.challengeTarget.username} ${formatPct(session.challengeTarget.returnPct)} — hit Replay Same for a rematch`
                    )}
              </strong>
            </div>
          )}

          {/* Mystery Reveal Banner for Quick Play sessions */}
          {session.isBlindReveal && revealedScenario && (
            <div className="settlement-reveal-banner">
              <div className="reveal-banner-top">
                <span className="reveal-pill">
                  <Sparkles size={12} />
                  {tr('谜底揭晓', 'REVEALED')}
                </span>
                <strong className="reveal-headline">
                  {tr(
                    `你刚刚盲打的是：${assetSpec.symbol} · ${revealedScenario.title}`,
                    `You just traded: ${assetSpec.symbol} · ${revealedScenario.titleEn ?? revealedScenario.title}`
                  )}
                </strong>
                <span className="reveal-dates">
                  {revealedScenario.startDate} → {revealedScenario.endDate}
                </span>
              </div>
              <p className="reveal-summary">
                {lang === 'en'
                  ? revealedScenario.summaryEn ?? revealedScenario.summary
                  : revealedScenario.summary}
              </p>
              {session.indexedPriceEnabled &&
                session.indexedPriceAnchor &&
                session.indexedPriceAnchor > 0 &&
                markPrice > 0 && (
                  <p className="reveal-price-line">
                    {tr(
                      `等比价格揭晓：100.00 → ${((markPrice / session.indexedPriceAnchor) * 100).toFixed(2)}（真实价格 ${formatAssetPrice(session.indexedPriceAnchor, session.symbol)} → ${formatAssetPrice(markPrice, session.symbol)} ${assetSpec.quoteUnit}）`,
                      `Indexed Price Revealed: 100.00 → ${((markPrice / session.indexedPriceAnchor) * 100).toFixed(2)} (Real ${formatAssetPrice(session.indexedPriceAnchor, session.symbol)} → ${formatAssetPrice(markPrice, session.symbol)} ${assetSpec.quoteUnit})`
                    )}
                  </p>
                )}
            </div>
          )}

          {!revealedScenario &&
            session.indexedPriceEnabled &&
            session.indexedPriceAnchor &&
            session.indexedPriceAnchor > 0 &&
            markPrice > 0 && (
              <div className="settlement-reveal-banner is-price-only">
                <div className="reveal-top">
                  <span className="reveal-pill">
                    <Sparkles size={12} />
                    {tr('等比价格揭晓', 'PRICE REVEALED')}
                  </span>
                  <strong className="reveal-headline">
                    {tr(
                      `${assetSpec.symbol}：100.00 → ${((markPrice / session.indexedPriceAnchor) * 100).toFixed(2)}（真实区间 ${formatAssetPrice(session.indexedPriceAnchor, session.symbol)} → ${formatAssetPrice(markPrice, session.symbol)} ${assetSpec.quoteUnit}）`,
                      `${assetSpec.symbol}: 100.00 → ${((markPrice / session.indexedPriceAnchor) * 100).toFixed(2)} (Real ${formatAssetPrice(session.indexedPriceAnchor, session.symbol)} → ${formatAssetPrice(markPrice, session.symbol)} ${assetSpec.quoteUnit})`
                    )}
                  </strong>
                </div>
              </div>
            )}

          {/* Centerpiece High-Res Battle Card */}
          <div className="settlement-card-canvas-wrap">
            {cardAsset ? (
              <img
                src={cardAsset.url}
                alt={tr('Trader Trainer 战绩卡', 'Trader Trainer Battle Card')}
                className="settlement-card-img"
              />
            ) : (
              <div className="settlement-card-skeleton">
                <span>
                  {generatingCard
                    ? tr('正在渲染战绩卡...', 'Rendering battle card...')
                    : tr('战绩卡生成失败', 'Failed to render card')}
                </span>
              </div>
            )}
          </div>

          {xShareHint && (
            <div className="settlement-share-toast">
              <Check size={13} />
              <span>
                {tr(
                  '已打开发推窗口并附带动态战绩卡链接 — 直接发布即可自动展示高清战绩大图并导流官网（同时已复制图片，也可按 ⌘V 手动贴图）',
                  'X compose opened with your live Battle Card link — hit Post to auto-display the card (PNG also copied if you prefer pasting)'
                )}
              </span>
            </div>
          )}

          {/* Primary Actions: Copy Image, Share on X, Play Again */}
          <div className="settlement-primary-actions">
            <div className="settlement-share-group">
              <button
                type="button"
                className={`settlement-cta-copy ${copyStatus !== 'IDLE' ? 'is-ok' : ''}`}
                onClick={handleCopyCardImage}
                disabled={!cardAsset}
              >
                {copyStatus !== 'IDLE' ? <Check size={15} /> : <Copy size={15} />}
                <span>
                  {copyStatus === 'COPIED'
                    ? tr('已复制图片', 'Image Copied')
                    : copyStatus === 'DOWNLOADED'
                      ? tr('已保存 PNG', 'Saved PNG')
                      : tr('复制战绩图', 'Copy Image')}
                </span>
              </button>

              <a
                href={xShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="settlement-cta-x"
                onClick={handleShareToXClick}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                </svg>
                <span>{tr('分享到 X', 'Share on X')}</span>
              </a>

              <button
                type="button"
                className={`settlement-icon-dl ${savedCardOk ? 'is-ok' : ''}`}
                onClick={handleDownloadCard}
                disabled={!cardAsset}
                title={tr('下载战绩图 PNG 到本地', 'Download battle card PNG')}
              >
                {savedCardOk ? <Check size={15} /> : <Download size={15} />}
              </button>
            </div>

            {session.dailyChallengeDate ? (
              dailySnapshot && dailySnapshot.attemptsRemaining > 0 && onReplaySame ? (
                <button
                  type="button"
                  className="settlement-cta-again"
                  onClick={onReplaySame}
                >
                  <Zap size={15} />
                  <span>
                    {tr(
                      `再战今日挑战（剩 ${dailySnapshot.attemptsRemaining}/${DAILY_MAX_ATTEMPTS} 次）`,
                      `Retry Daily (${dailySnapshot.attemptsRemaining}/${DAILY_MAX_ATTEMPTS} left)`
                    )}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  className="settlement-cta-again"
                  onClick={() => onOpenLeaderboard('DAILY')}
                >
                  <Trophy size={15} />
                  <span>
                    {tr('查看今日挑战榜', 'View Daily Board')}
                  </span>
                </button>
              )
            ) : (
              <button
                type="button"
                className="settlement-cta-again"
                onClick={onNextQuickPlay ?? onBackToLauncher}
              >
                <RotateCcw size={15} />
                <span>
                  {onNextQuickPlay
                    ? tr('再来一局', 'Next Round')
                    : tr('开启新一局', 'New Session')}
                </span>
              </button>
            )}
          </div>

          {/* Secondary Actions: De-emphasized deep review / replay same / notes / CSV / chart */}
          <div className="settlement-secondary-bar">
            <button
              type="button"
              className="settlement-subtle-btn is-review"
              onClick={() => setViewMode('REVIEW')}
            >
              <FileText size={13} />
              <span>
                {tr('复盘笔记与成交明细', 'Notes & Trade Details')}
              </span>
              {noteInput.trim().length > 0 && <span className="subtle-dot" />}
            </button>

            <div className="settlement-secondary-right">
              {onWatchOwnReplay && session.trades.length > 0 && (
                <button
                  type="button"
                  className="settlement-subtle-btn is-replay"
                  onClick={onWatchOwnReplay}
                  title={tr('像看视频一样回放你本局的完整操作过程', 'Watch an animated video replay of your own run')}
                >
                  <Play size={13} />
                  <span>{tr('录像回放', 'Watch Replay')}</span>
                </button>
              )}
              {onReplaySame && !session.dailyChallengeDate && (
                <button
                  type="button"
                  className="settlement-subtle-btn"
                  onClick={onReplaySame}
                  title={tr('从头再刷一次同一段历史行情', 'Drill this exact historical window again')}
                >
                  <Repeat size={13} />
                  <span>{tr('重刷本局', 'Replay Same')}</span>
                </button>
              )}
              {session.trades.length > 0 && (
                <button
                  type="button"
                  className={`settlement-subtle-btn ${exportedCsvOk ? 'is-ok' : ''}`}
                  onClick={handleExportCsv}
                >
                  {exportedCsvOk ? <Check size={13} /> : <Download size={13} />}
                  <span>
                    {exportedCsvOk
                      ? tr('已导出交割单', 'Exported')
                      : tr('导出交割单', 'Export CSV')}
                  </span>
                </button>
              )}
              <button
                type="button"
                className="settlement-subtle-btn"
                onClick={onCloseModal}
              >
                <span>{tr('回看图表', 'Review Chart')}</span>
              </button>
              <button
                type="button"
                className="settlement-subtle-btn"
                onClick={onBackToLauncher}
                title={tr('返回首页切换标的或自选战役', 'Return home to switch symbol or pick a campaign')}
              >
                <Home size={13} />
                <span>{tr('首页', 'Home')}</span>
              </button>
            </div>
          </div>

          {/* Subtle Transparent Live-Trading Partner Strip */}
          <div className="settlement-partner-strip">
            <span className="partner-strip-label">
              {tr('实盘演练', 'Live Trading')}
            </span>
            <div className="partner-strip-links">
              {AFFILIATE_PARTNERS.map((partner) => (
                <a
                  key={partner.id}
                  href={getAffiliateUrl(partner, lang)}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  className={`partner-link-pill partner-${partner.id}`}
                  title={`${partner.name} · Ref ${partner.code}`}
                  onClick={() => {
                    trackEvent({
                      eventType: 'affiliate_click',
                      symbol: session.symbol,
                      sessionId: session.id,
                      metaFlag: partner.id,
                    });
                  }}
                >
                  {partner.id === 'binance' ? (
                    <svg className="partner-brand-mark" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 2.5 6.85 7.65l1.95 1.95L12 6.4l3.2 3.2 1.95-1.95L12 2.5Zm-7.55 7.55L2.5 12l1.95 1.95L6.4 12l-1.95-1.95ZM12 9.25 9.25 12 12 14.75 14.75 12 12 9.25Zm7.55.8L17.6 12l1.95 1.95L21.5 12l-1.95-1.95ZM8.8 14.4 6.85 16.35 12 21.5l5.15-5.15-1.95-1.95L12 17.6l-3.2-3.2Z" />
                    </svg>
                  ) : (
                    <svg className="partner-brand-mark" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="2" y="2" width="6.2" height="6.2" rx="1" />
                      <rect x="15.8" y="2" width="6.2" height="6.2" rx="1" />
                      <rect x="8.9" y="8.9" width="6.2" height="6.2" rx="1" />
                      <rect x="2" y="15.8" width="6.2" height="6.2" rx="1" />
                      <rect x="15.8" y="15.8" width="6.2" height="6.2" rx="1" />
                    </svg>
                  )}
                  <span>{lang === 'en' ? partner.ctaEn : partner.ctaZh}</span>
                  <ArrowUpRight size={12} />
                </a>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ==================== STAGE 2: DEEP REVIEW, NOTES & LEADERBOARD ==================== */
  return (
    <div className="modal-backdrop" onClick={onCloseModal}>
      <div className="settlement-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settlement-header">
          <div className="settlement-title">
            <button
              type="button"
              className="settlement-back-card-btn"
              onClick={() => setViewMode('CARD')}
              title={tr('返回战绩卡视图', 'Back to Battle Card')}
            >
              <ArrowLeft size={14} />
              <span>{tr('战绩卡', 'Card')}</span>
            </button>
            <Award size={19} />
            <div>
              <h2>{tr('深度复盘笔记与成交明细', 'Deep Review, Notes & Executions')}</h2>
              <span>
                {effectiveTitle} · {tr('结算时钟', 'Settled')} {formatUTC(session.currentClock)}
              </span>
            </div>
          </div>
          <div className="settlement-header-actions">
            <button
              className="icon-close-btn"
              onClick={onCloseModal}
              title={tr('关闭弹窗继续回看图表', 'Close modal')}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Post-Session Review Note (Journal) */}
        <form className="settlement-note-box" onSubmit={handleSaveNote}>
          <div className="settlement-note-header">
            <label htmlFor="settlement-review-note">
              <FileText size={13} />
              <span>{tr('本局复盘笔记（自动存入本地存档）', 'Session Review Note (Saved locally)')}</span>
            </label>
            <button type="submit" className={noteSaved ? 'saved' : ''}>
              {noteSaved ? (
                <>
                  <Check size={12} /> {tr('已保存笔记', 'Saved')}
                </>
              ) : (
                tr('保存笔记', 'Save Note')
              )}
            </button>
          </div>
          <textarea
            id="settlement-review-note"
            rows={3}
            value={noteInput}
            onChange={(e) => {
              setNoteInput(e.target.value);
              setNoteSaved(false);
            }}
            placeholder={tr(
              '记录这局最值得记住的一笔操作：哪里执行了纪律？哪里冲动追单或扛单了？',
              'Log your key takeaway: where did you stick to your plan, and where did emotion slip in?'
            )}
          />
        </form>

        {/* Post-Session Custom Archive Naming (Optional) */}
        <form className="settlement-rename-bar" onSubmit={handleSaveName}>
          <label>
            <Edit3 size={13} /> {tr('存档名称（可选）：', 'Archive Name (Optional):')}
          </label>
          <input
            type="text"
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              setJustSaved(false);
            }}
            placeholder={tr(
              '不修改则默认保留本局事件名与时间线',
              'Leave unchanged to keep default session name & timeline'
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
          {lbResult && (
            <button
              type="button"
              className="lb-view-btn"
              onClick={() => onOpenLeaderboard(session.dailyChallengeDate ? 'DAILY' : 'GLOBAL')}
            >
              <Trophy size={12} style={{ marginRight: 4, verticalAlign: -2 }} />
              {session.dailyChallengeDate && lbResult.dailyRank
                ? tr(`今日榜 #${lbResult.dailyRank}`, `Daily #${lbResult.dailyRank}`)
                : tr(`榜单 #${lbResult.rank}`, `Rank #${lbResult.rank}`)}
            </button>
          )}
        </form>

        {/* Core KPI Grid */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <small>{tr('最终账户净值', 'Final Equity')}</small>
            <strong>
              {formatUSDT(stats.finalEquity)} {assetSpec.quoteUnit}
            </strong>
            <span className={stats.netPnl >= 0 ? 'text-up' : 'text-down'}>
              {tr('净盈亏', 'Net PnL')} {formatUSDT(stats.netPnl, true)} {assetSpec.quoteUnit}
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
            <strong>
              {formatUSDT(stats.totalFees)} {assetSpec.quoteUnit}
            </strong>
            <span>
              {(() => {
                const totalSlip = session.trades.reduce(
                  (acc, t) => acc + (t.slippageCost ?? 0),
                  0
                );
                if (totalSlip >= 0.01) {
                  return tr(
                    `${stats.totalExecutions} 笔成交 · 滑点磨损 -${formatUSDT(totalSlip)}`,
                    `${stats.totalExecutions} fills · Slippage -${formatUSDT(totalSlip)}`
                  );
                }
                return tr(
                  `共执行 ${stats.totalExecutions} 次开平仓成交`,
                  `${stats.totalExecutions} total executions`
                );
              })()}
            </span>
          </div>
        </div>

        {/* Equity Curve */}
        <div className="equity-curve-box">
          <div className="curve-header">
            <span>
              {tr(
                `资金净值曲线 (Equity Curve · ${assetSpec.quoteUnit})`,
                `Equity Curve (${assetSpec.quoteUnit})`
              )}
            </span>
            <span>
              {tr('区间极值：', 'Range: ')}
              {formatUSDT(chartGeom.minEq)} ~ {formatUSDT(chartGeom.maxEq)} {assetSpec.quoteUnit}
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

        {/* Trade Log with Click-to-Jump on Chart & Statement Export */}
        <div className="settlement-trades-section">
          <div className="curve-header settlement-trades-header">
            <span>
              {tr(
                '全部成交明细（点击「定位K线」可回到图表查看当时的进出场位置）',
                'Execution Log (click Locate to jump directly to the candle on chart)'
              )}
            </span>
            {session.trades.length > 0 && (
              <div className="statement-export-actions">
                <button
                  type="button"
                  className={`statement-export-btn ${exportedCsvOk ? 'is-ok' : ''}`}
                  onClick={handleExportCsv}
                  title={tr(
                    '导出交割单（Excel / Numbers 可直接打开）',
                    'Export statement (opens directly in Excel / Numbers)'
                  )}
                >
                  {exportedCsvOk ? <Check size={12} /> : <Download size={12} />}
                  <span>
                    {exportedCsvOk
                      ? tr('已导出交割单', 'Exported')
                      : tr('导出交割单', 'Export Statement')}
                  </span>
                </button>
              </div>
            )}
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
                      <td>{formatAssetPrice(t.price, session.symbol)}</td>
                      <td>
                        {t.size} {assetSpec.baseUnit}
                      </td>
                      <td>{formatUSDT(t.fee)}</td>
                      <td
                        className={
                          t.realizedPnl > 0 ? 'text-up' : t.realizedPnl < 0 ? 'text-down' : ''
                        }
                      >
                        {formatUSDT(t.realizedPnl, true)} {assetSpec.quoteUnit}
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
          <button className="secondary-btn" onClick={() => setViewMode('CARD')}>
            <ArrowLeft size={14} style={{ marginRight: 5, verticalAlign: -2 }} />
            {tr('返回战绩卡', 'Back to Battle Card')}
          </button>
          <button className="secondary-btn" onClick={onCloseModal}>
            {tr('回到图表查看买卖点', 'Review Chart')}
          </button>
          <button className="primary-btn" onClick={onBackToLauncher}>
            <RotateCcw size={15} /> {tr('再来一局', 'New Session')}
          </button>
        </div>
      </div>
    </div>
  );
};
