import { CHRISTMAS_EDITION } from '../config/seasonalTheme';
import { getAssetSpec } from '../data/assets';
import { getScenarioById } from '../data/scenarios';
import { SessionAnalytics } from '../engine/analytics';
import { detectLangFromHost } from '../i18n/I18nContext';
import { ReplaySession } from '../types/trading';
import { formatPct, formatUSDT, formatUTC } from './format';

export const PRODUCT_NAME = 'Trader Trainer';
export const PRODUCT_URL = 'https://tradertrainer.app';

export function getProductShareUrl(lang: 'zh' | 'en' = 'zh'): string {
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    const host = window.location.hostname.toLowerCase();
    if (
      host !== 'localhost' &&
      host !== '127.0.0.1' &&
      !host.endsWith('.vercel.app')
    ) {
      const hostLang = detectLangFromHost(host);
      if (hostLang === lang) {
        return window.location.origin;
      }
      return `${window.location.origin}/${lang}`;
    }
  }
  return `${PRODUCT_URL}/${lang}`;
}

function getDisplayShareHost(lang: 'zh' | 'en' = 'zh'): string {
  return getProductShareUrl(lang).replace(/^https?:\/\//, '');
}

export interface ShareCardInput {
  session: ReplaySession;
  stats: SessionAnalytics;
  sessionTitle: string;
  username?: string;
  rank?: number;
  totalRanked?: number;
  lang?: 'zh' | 'en';
}

function getShareOrigin(): string {
  if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
    const host = window.location.hostname.toLowerCase();
    if (
      host !== 'localhost' &&
      host !== '127.0.0.1' &&
      !host.endsWith('.vercel.app')
    ) {
      return window.location.origin;
    }
  }
  return PRODUCT_URL;
}

function encodeNormalizedEquity(session: ReplaySession): { eq: string; bn: string } {
  const pts = session.equityHistory;
  if (pts.length < 2) return { eq: '', bn: '50' };

  let minEq = session.initialCapital;
  let maxEq = session.initialCapital;
  for (const p of pts) {
    if (p.equity < minEq) minEq = p.equity;
    if (p.equity > maxEq) maxEq = p.equity;
  }
  const span = Math.max(10, maxEq - minEq);
  const targetLen = 24;
  const sampled: number[] = [];
  for (let i = 0; i < targetLen; i++) {
    const idx = Math.round((i / (targetLen - 1)) * (pts.length - 1));
    const norm = Math.round(((pts[idx].equity - minEq) / span) * 100);
    sampled.push(Math.max(0, Math.min(100, norm)));
  }
  const baseNorm = Math.max(0, Math.min(100, Math.round(((session.initialCapital - minEq) / span) * 100)));
  return { eq: sampled.join(','), bn: String(baseNorm) };
}

export function buildDynamicShareUrl(input: ShareCardInput): string {
  const { session, stats, sessionTitle, username, rank, totalRanked, lang = 'zh' } = input;
  const spec = getAssetSpec(session.symbol);
  const durationDays = Math.max(1, Math.round((session.endTime - session.startTime) / 86400));
  const payoffText = Number.isFinite(stats.payoffRatio)
    ? `${stats.payoffRatio.toFixed(2)}:1`
    : 'INF';
  const preset = getScenarioById(session.scenarioId);
  const enFallbackTitle = preset?.titleEn || `${spec.symbol} ${durationDays}D Replay`;
  const { eq, bn } = encodeNormalizedEquity(session);

  const qs = new URLSearchParams({
    sym: spec.symbol,
    ret: stats.returnPct.toFixed(2),
    pnl: stats.netPnl.toFixed(2),
    init: String(Math.round(session.initialCapital)),
    dd: stats.maxDrawdownPct.toFixed(2),
    wr: stats.winRatePct.toFixed(1),
    pf: payoffText,
    tr: String(stats.totalExecutions),
    d: String(durationDays),
    m: session.dailyChallengeDate ? 'D' : session.isBlindReveal ? 'B' : session.scenarioId ? 'C' : 'R',
    l: lang,
    t: sessionTitle.slice(0, 60),
    te: enFallbackTitle.slice(0, 60),
  });
  if (rank && totalRanked) {
    qs.set('rk', String(rank));
    qs.set('tot', String(totalRanked));
  }
  if (username && username.trim()) {
    qs.set('u', username.trim().slice(0, 20));
  }
  if (eq) {
    qs.set('eq', eq);
    qs.set('bn', bn);
  }
  return `${getShareOrigin()}/share?${qs.toString()}`;
}

export function buildShareCopy(input: ShareCardInput): string {
  const { session, stats, sessionTitle, rank, totalRanked, lang = 'zh' } = input;
  const payoffText = Number.isFinite(stats.payoffRatio)
    ? `${stats.payoffRatio.toFixed(2)}:1`
    : '∞';

  const spec = getAssetSpec(session.symbol);
  const cardShareUrl = buildDynamicShareUrl(input);

  // Avoid repeating symbol prefix if sessionTitle already begins with it (e.g. "CN50 · ...")
  const cleanTitle = sessionTitle.trim();
  const titleWithSymbol = cleanTitle.toUpperCase().startsWith(spec.symbol)
    ? cleanTitle
    : `${spec.symbol} · ${cleanTitle}`;

  if (lang === 'en') {
    const headline = session.dailyChallengeDate
      ? `⚡ Daily Challenge (${session.dailyChallengeDate}) on ${PRODUCT_NAME}`
      : session.isBlindReveal
        ? `🎯 Historical Reveal on ${PRODUCT_NAME}`
        : `🎯 Market Replay on ${PRODUCT_NAME}`;
    const baseHashtag =
      spec.symbol === 'XAUUSD'
        ? '#TraderTrainer #XAUUSD #Gold'
        : spec.symbol === 'US100'
          ? '#TraderTrainer #US100 #Nasdaq'
          : spec.symbol === 'US500'
            ? '#TraderTrainer #US500 #SPX'
            : spec.symbol === 'CN50'
              ? '#TraderTrainer #CN50 #ChinaA50'
              : '#TraderTrainer #BTC #CryptoTrading';
    const hashtag = session.dailyChallengeDate
      ? `${baseHashtag} #DailyChallenge`
      : baseHashtag;
    const lines = [
      headline,
      titleWithSymbol,
      '',
      `📊 Return: ${formatPct(stats.returnPct)} (${formatUSDT(stats.netPnl, true)} ${spec.quoteUnit})`,
      `🛡️ Max DD: -${stats.maxDrawdownPct.toFixed(2)}% · Win Rate ${stats.winRatePct.toFixed(1)}% · Payoff ${payoffText}`,
    ];
    if (rank && totalRanked) {
      lines.push(
        session.dailyChallengeDate
          ? `⚡ Daily Rank: #${rank} / ${totalRanked}`
          : `🏆 Global Rank: #${rank} / ${totalRanked}`
      );
    }
    lines.push('', hashtag, cardShareUrl);
    return lines.join('\n');
  }

  const headlineZh = session.dailyChallengeDate
    ? `⚡ ${PRODUCT_NAME} 每日挑战（${session.dailyChallengeDate}）`
    : session.isBlindReveal
      ? `🎯 ${PRODUCT_NAME} 历史剧本揭晓`
      : `🎯 刚在 ${PRODUCT_NAME} 完成一局历史实战`;
  const baseHashtagZh =
    spec.symbol === 'XAUUSD'
      ? '#TraderTrainer #XAUUSD #现货黄金'
      : spec.symbol === 'US100'
        ? '#TraderTrainer #US100 #纳斯达克'
        : spec.symbol === 'US500'
          ? '#TraderTrainer #US500 #标普500'
          : spec.symbol === 'CN50'
            ? '#TraderTrainer #CN50 #A50 #A股'
            : '#TraderTrainer #BTC #CryptoTrading';
  const hashtagZh = session.dailyChallengeDate
    ? `${baseHashtagZh} #每日挑战`
    : baseHashtagZh;

  const lines = [
    headlineZh,
    titleWithSymbol,
    '',
    `📊 收益率：${formatPct(stats.returnPct)}（${formatUSDT(stats.netPnl, true)} ${spec.quoteUnit}）`,
    `🛡️ 最大回撤：-${stats.maxDrawdownPct.toFixed(2)}% · 胜率 ${stats.winRatePct.toFixed(1)}% · 盈亏比 ${payoffText}`,
  ];
  if (rank && totalRanked) {
    lines.push(
      session.dailyChallengeDate
        ? `⚡ 今日挑战榜：#${rank} / ${totalRanked}`
        : `🏆 全网排名：#${rank} / ${totalRanked}`
    );
  }
  lines.push('', hashtagZh, cardShareUrl);

  return lines.join('\n');
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawBrandMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const scale = size / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Replay 270-degree open arc: M 11 32 A 21 21 0 1 0 32 11
  ctx.beginPath();
  ctx.arc(32, 32, 21, Math.PI, -Math.PI / 2, true);
  ctx.strokeStyle = '#F2F4F7';
  ctx.lineWidth = 3.8;
  ctx.lineCap = 'square';
  ctx.stroke();

  // Sharp precision arrowhead
  ctx.beginPath();
  ctx.moveTo(38.2, 5.2);
  ctx.lineTo(30.8, 11);
  ctx.lineTo(38.2, 16.8);
  ctx.strokeStyle = '#F2F4F7';
  ctx.lineWidth = 3.8;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';
  ctx.stroke();

  // Left candlestick (bone white)
  ctx.beginPath();
  ctx.moveTo(25.5, 22.5);
  ctx.lineTo(25.5, 43.5);
  ctx.strokeStyle = '#F2F4F7';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = '#F2F4F7';
  ctx.fillRect(22, 27.5, 7, 11.5);

  // Right candlestick (emerald green)
  ctx.beginPath();
  ctx.moveTo(37.5, 19.5);
  ctx.lineTo(37.5, 40.5);
  ctx.strokeStyle = '#00D084';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = '#00D084';
  ctx.fillRect(34, 23.5, 7, 12.5);

  if (CHRISTMAS_EDITION) {
    // Minimalist geometric Santa hat perched on top-left rim
    ctx.beginPath();
    ctx.moveTo(8, 22);
    ctx.lineTo(15, -2);
    ctx.lineTo(30, 14);
    ctx.closePath();
    ctx.fillStyle = '#E5484D';
    ctx.fill();

    ctx.save();
    ctx.translate(18, 21);
    ctx.rotate((-17 * Math.PI) / 180);
    drawRoundedRect(ctx, -12, -2.6, 25, 5.2, 2.6);
    ctx.fillStyle = '#F2F4F7';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(14.5, -2.5, 3.8, 0, Math.PI * 2);
    ctx.fillStyle = '#F2F4F7';
    ctx.fill();
  }

  ctx.restore();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '…';
}

export async function generateShareCardBlob(input: ShareCardInput): Promise<Blob> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font loading failures
    }
  }

  const { session, stats, sessionTitle, username, rank, totalRanked, lang = 'zh' } = input;
  const isEn = lang === 'en';
  const W = 1200;
  const H = 675;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法初始化画布上下文');
  }

  const isPositive = stats.returnPct >= 0;
  const accentColor = isPositive ? '#00D084' : '#FF4D5E';
  const fontMono = '"JetBrains Mono", "SFMono-Regular", Menlo, monospace';
  const fontDisplay = '"Space Grotesk", "Inter", -apple-system, sans-serif';
  const fontSans = '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

  // 1. Deep Obsidian Background
  ctx.fillStyle = '#090A0C';
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.lineWidth = 1;
  for (let gx = 48; gx < W; gx += 48) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, H);
    ctx.stroke();
  }
  for (let gy = 48; gy < H; gy += 48) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(W, gy + 0.5);
    ctx.stroke();
  }

  // Subtle top-left radial glow matching PnL polarity
  const rad = ctx.createRadialGradient(240, 220, 10, 240, 220, 420);
  rad.addColorStop(0, isPositive ? 'rgba(0, 208, 132, 0.09)' : 'rgba(255, 77, 94, 0.09)');
  rad.addColorStop(1, 'rgba(9, 10, 12, 0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, W, H);

  // Outer crisp Swiss hairline frame
  ctx.strokeStyle = '#222730';
  ctx.lineWidth = 1;
  ctx.strokeRect(24.5, 24.5, W - 49, H - 49);

  if (CHRISTMAS_EDITION) {
    // Tasteful 2.5px festive hairline accent across top of frame
    const xmasBar = ctx.createLinearGradient(25, 25, W - 25, 25);
    xmasBar.addColorStop(0, '#00D084');
    xmasBar.addColorStop(0.55, '#F59E0B');
    xmasBar.addColorStop(1, '#E5484D');
    ctx.fillStyle = xmasBar;
    ctx.fillRect(25, 25, W - 50, 2.5);

    // Subtle snow-star micro-dots along the top & upper-right margins
    const snowStars = [
      [190, 42, 1.5, 0.22],
      [340, 36, 1.8, 0.25],
      [520, 44, 1.4, 0.18],
      [690, 38, 1.6, 0.22],
      [810, 46, 1.3, 0.18],
      [940, 37, 2.0, 0.28],
      [1055, 42, 1.5, 0.24],
      [1135, 92, 1.8, 0.22],
      [1152, 148, 1.4, 0.18],
      [1112, 198, 1.6, 0.16],
      [42, 128, 1.5, 0.18],
      [38, 210, 1.3, 0.15],
    ] as const;
    for (const [sx, sy, sr, sa] of snowStars) {
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(242, 244, 247, ${sa})`;
      ctx.fill();
    }
  }

  // 2. Top Header Bar
  const headerY = 46;
  drawBrandMark(ctx, 56, headerY - 4, 40);

  ctx.fillStyle = '#F2F4F7';
  ctx.font = `700 21px ${fontDisplay}`;
  ctx.fillText('TRADER TRAINER', 110, headerY + 13);

  const cardSpec = getAssetSpec(session.symbol);
  ctx.fillStyle = '#7F8896';
  ctx.font = `500 11px ${fontMono}`;
  ctx.fillText(
    `${cardSpec.symbol} ${cardSpec.badgeEn} · HISTORICAL REPLAY TERMINAL`,
    110,
    headerY + 31
  );

  // Right header tags
  const durationDays = Math.max(
    1,
    Math.round((session.endTime - session.startTime) / 86400)
  );
  const modeLabel = session.dailyChallengeDate
    ? `DAILY · ${session.dailyChallengeDate}`
    : session.scenarioId
      ? `CAMPAIGN · ${durationDays}D`
      : `RANDOM REPLAY · ${durationDays}D`;

  ctx.font = `600 11.5px ${fontMono}`;
  const modeW = ctx.measureText(modeLabel).width + 24;
  const rightEdge = W - 56;
  drawRoundedRect(ctx, rightEdge - modeW, headerY + 2, modeW, 26, 3);
  ctx.fillStyle = '#12151B';
  ctx.fill();
  ctx.strokeStyle = '#2A303B';
  ctx.stroke();
  ctx.fillStyle = '#D5DCE6';
  ctx.fillText(modeLabel, rightEdge - modeW + 12, headerY + 19);

  if (username && username.trim()) {
    const handleText = `@${username.trim()}`;
    ctx.font = `600 11.5px ${fontMono}`;
    const handleW = ctx.measureText(handleText).width + 22;
    const handleX = rightEdge - modeW - 10 - handleW;
    drawRoundedRect(ctx, handleX, headerY + 2, handleW, 26, 3);
    ctx.fillStyle = '#F2F4F7';
    ctx.fill();
    ctx.fillStyle = '#090A0C';
    ctx.fillText(handleText, handleX + 11, headerY + 19);
  }

  // Header divider line
  ctx.strokeStyle = '#1C2028';
  ctx.beginPath();
  ctx.moveTo(56, 102.5);
  ctx.lineTo(W - 56, 102.5);
  ctx.stroke();

  // 2.5 Prominent Event / Session Hook Banner
  const bannerY = 116;
  const bannerH = 44;
  const bannerW = W - 112;
  drawRoundedRect(ctx, 56, bannerY, bannerW, bannerH, 3);
  ctx.fillStyle = '#0E1117';
  ctx.fill();
  ctx.strokeStyle = '#222834';
  ctx.stroke();

  // Left polarity accent bar
  ctx.fillStyle = accentColor;
  ctx.fillRect(56, bannerY, 3.5, bannerH);

  const hookBadge = session.dailyChallengeDate
    ? isEn
      ? 'DAILY CHALLENGE'
      : '每日挑战'
    : session.isBlindReveal
      ? isEn
        ? 'REVEALED EVENT'
        : '实战揭晓'
      : session.scenarioId
        ? isEn
          ? 'HISTORIC EVENT'
          : '历史战役'
        : isEn
          ? 'REPLAY SESSION'
          : '随机实战';
  ctx.font = `700 11px ${fontMono}`;
  const hookBadgeW = ctx.measureText(hookBadge).width + 16;
  drawRoundedRect(ctx, 72, bannerY + 11, hookBadgeW, 22, 2);
  ctx.fillStyle = session.dailyChallengeDate
    ? 'rgba(245, 158, 11, 0.18)'
    : isPositive
      ? 'rgba(0, 208, 132, 0.14)'
      : 'rgba(255, 77, 94, 0.14)';
  ctx.fill();
  ctx.fillStyle = session.dailyChallengeDate ? '#FBBF24' : accentColor;
  ctx.fillText(hookBadge, 80, bannerY + 26);

  const windowStr = `${formatUTC(session.startTime).slice(0, 10)} → ${formatUTC(session.currentClock).slice(0, 10)} UTC`;
  ctx.font = `500 11.5px ${fontMono}`;
  const windowW = ctx.measureText(windowStr).width;
  ctx.fillStyle = '#7F8896';
  ctx.fillText(windowStr, W - 56 - 16 - windowW, bannerY + 27);

  const titleStartX = 72 + hookBadgeW + 14;
  const titleMaxW = Math.max(200, W - 56 - 16 - windowW - 20 - titleStartX);
  ctx.fillStyle = '#F2F4F7';
  ctx.font = `700 17.5px ${fontSans}`;
  ctx.fillText(truncateText(ctx, sessionTitle, titleMaxW), titleStartX, bannerY + 28);

  // 3. Hero Section (Left: Big Return % & PnL; Right: Equity Curve)
  const heroTop = 180;
  ctx.fillStyle = '#7F8896';
  ctx.font = `600 12px ${fontMono}`;
  ctx.fillText(isEn ? 'TOTAL RETURN' : 'TOTAL RETURN / 收益率', 56, heroTop + 14);

  // Rank pill beside eyebrow if ranked
  if (rank && totalRanked) {
    const rankStr = session.dailyChallengeDate
      ? `DAILY #${rank} / ${totalRanked}`
      : `RANK #${rank} / ${totalRanked}`;
    ctx.font = `700 11.5px ${fontMono}`;
    const rw = ctx.measureText(rankStr).width + 18;
    drawRoundedRect(ctx, 250, heroTop - 2, rw, 22, 2);
    ctx.fillStyle = session.dailyChallengeDate ? '#F59E0B' : '#F2F4F7';
    ctx.fill();
    ctx.strokeStyle = session.dailyChallengeDate ? '#F59E0B' : '#F2F4F7';
    ctx.stroke();
    ctx.fillStyle = '#090A0C';
    ctx.fillText(rankStr, 259, heroTop + 13);
  }

  // Massive Return %
  ctx.fillStyle = accentColor;
  ctx.font = `700 82px ${fontMono}`;
  ctx.fillText(formatPct(stats.returnPct), 52, heroTop + 104);

  // Net PnL & Final Equity
  ctx.fillStyle = '#E5E9F0';
  ctx.font = `600 18px ${fontMono}`;
  ctx.fillText(
    `NET PNL ${formatUSDT(stats.netPnl, true)} ${cardSpec.quoteUnit}`,
    56,
    heroTop + 148
  );

  ctx.fillStyle = '#8A93A2';
  ctx.font = `500 13.5px ${fontMono}`;
  ctx.fillText(
    `FINAL EQUITY ${formatUSDT(stats.finalEquity)} ${cardSpec.quoteUnit}  ·  INIT ${formatUSDT(session.initialCapital)}`,
    56,
    heroTop + 178
  );

  const verdictLine =
    stats.totalExecutions === 0
      ? isEn
        ? 'OBSERVATION RUN · NO EXECUTIONS'
        : '观望演练 · 本局未开仓'
      : stats.returnPct >= 20
        ? isEn
          ? 'HIGH-CONVICTION EXECUTION · OUTPERFORMED VOLATILITY'
          : '高盈亏比爆发 · 成功驾驭极端波动'
        : stats.returnPct >= 0
          ? isEn
            ? 'DISCIPLINED RISK CONTROL · SURVIVED & PROFITED'
            : '风控稳健 · 在真实历史行情中实现正向收益'
          : stats.finalEquity <= session.initialCapital * 0.1
            ? isEn
              ? 'LIQUIDATION STRESS TEST · LESSON LOGGED'
              : '极端波动警示 · 仓位风控复盘样本'
            : isEn
              ? 'DRAWDOWN DRILL · REVIEW & CALIBRATE EDGE'
              : '逆风抗压演练 · 复盘止损与节奏纪律';

  ctx.fillStyle = '#6D7685';
  ctx.font = `500 12.5px ${fontSans}`;
  ctx.fillText(truncateText(ctx, verdictLine, 540), 56, heroTop + 214);

  // Right: Equity Curve Panel
  const chartX = 636;
  const chartY = 178;
  const chartW = W - 56 - chartX;
  const chartH = 246;

  drawRoundedRect(ctx, chartX, chartY, chartW, chartH, 3);
  ctx.fillStyle = '#0E1015';
  ctx.fill();
  ctx.strokeStyle = '#1F242D';
  ctx.stroke();

  ctx.fillStyle = '#7F8896';
  ctx.font = `600 11px ${fontMono}`;
  ctx.fillText('EQUITY CURVE (USDT)', chartX + 18, chartY + 26);

  const pts = session.equityHistory;
  const innerX = chartX + 20;
  const innerY = chartY + 46;
  const innerW = chartW - 40;
  const innerH = chartH - 76;

  let minEq = session.initialCapital;
  let maxEq = session.initialCapital;
  for (const p of pts) {
    if (p.equity < minEq) minEq = p.equity;
    if (p.equity > maxEq) maxEq = p.equity;
  }
  const span = Math.max(10, maxEq - minEq);

  // Right header min/max range
  const rangeStr = `${formatUSDT(minEq)} ~ ${formatUSDT(maxEq)}`;
  ctx.fillStyle = '#6D7685';
  ctx.font = `500 11px ${fontMono}`;
  const rangeW = ctx.measureText(rangeStr).width;
  ctx.fillText(rangeStr, chartX + chartW - 18 - rangeW, chartY + 26);

  const toX = (i: number) =>
    pts.length > 1 ? innerX + (i / (pts.length - 1)) * innerW : innerX;
  const toY = (eq: number) =>
    innerY + innerH - ((eq - minEq) / span) * innerH;

  // Baseline dashed line
  const baseY = toY(session.initialCapital);
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = '#3A414E';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(innerX, baseY);
  ctx.lineTo(innerX + innerW, baseY);
  ctx.stroke();
  ctx.restore();

  if (pts.length >= 2) {
    // Area fill under curve
    const grad = ctx.createLinearGradient(0, innerY, 0, innerY + innerH);
    grad.addColorStop(
      0,
      isPositive ? 'rgba(0, 208, 132, 0.22)' : 'rgba(255, 77, 94, 0.22)'
    );
    grad.addColorStop(1, 'rgba(14, 16, 21, 0)');

    ctx.beginPath();
    pts.forEach((p, idx) => {
      const px = toX(idx);
      const py = toY(p.equity);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.lineTo(toX(pts.length - 1), innerY + innerH);
    ctx.lineTo(toX(0), innerY + innerH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Crisp stroke
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const px = toX(idx);
      const py = toY(p.equity);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Terminal dot
    const lastX = toX(pts.length - 1);
    const lastY = toY(pts[pts.length - 1].equity);
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = accentColor;
    ctx.fill();
  } else {
    ctx.fillStyle = '#5B6372';
    ctx.font = `500 12px ${fontSans}`;
    ctx.fillText(
      isEn ? 'Equity curve plots after trades' : '净值曲线待成交后生成',
      innerX + 12,
      innerY + innerH / 2
    );
  }

  // 4. 4-Column Discipline KPI Strip
  const kpiTop = 446;
  const kpiGap = 14;
  const kpiTotalW = W - 112;
  const kpiW = (kpiTotalW - kpiGap * 3) / 4;
  const kpiH = 116;

  const payoffLabel = Number.isFinite(stats.payoffRatio)
    ? `${stats.payoffRatio.toFixed(2)} : 1`
    : '∞';

  const kpiCards = [
    {
      label: isEn ? 'MAX DRAWDOWN' : 'MAX DRAWDOWN / 最大回撤',
      value: `-${stats.maxDrawdownPct.toFixed(2)}%`,
      sub: isEn ? 'Risk discipline metric' : '风控稳定性核心指标',
      color: '#FF4D5E',
    },
    {
      label: isEn ? 'WIN RATE' : 'WIN RATE / 平仓胜率',
      value: `${stats.winRatePct.toFixed(1)}%`,
      sub: isEn
        ? `${stats.winCount}W / ${stats.lossCount}L (${stats.closedTradeCount} closed)`
        : `${stats.winCount} 胜 / ${stats.lossCount} 负 (${stats.closedTradeCount} 笔)`,
      color: '#F2F4F7',
    },
    {
      label: isEn ? 'PAYOFF RATIO' : 'PAYOFF RATIO / 盈亏比',
      value: payoffLabel,
      sub: isEn
        ? `Avg W ${formatUSDT(stats.avgWin)} / Avg L ${formatUSDT(stats.avgLoss)}`
        : `均盈 ${formatUSDT(stats.avgWin)} / 均亏 ${formatUSDT(stats.avgLoss)}`,
      color: '#F2F4F7',
    },
    {
      label: isEn ? 'EXECUTIONS & FEES' : 'EXECUTIONS / 成交与磨损',
      value: isEn ? `${stats.totalExecutions} trades` : `${stats.totalExecutions} 笔`,
      sub: isEn
        ? `Total Fees ${formatUSDT(stats.totalFees)} USDT`
        : `累计手续费 ${formatUSDT(stats.totalFees)} USDT`,
      color: '#F2F4F7',
    },
  ];

  kpiCards.forEach((card, idx) => {
    const cx = 56 + idx * (kpiW + kpiGap);
    drawRoundedRect(ctx, cx, kpiTop, kpiW, kpiH, 3);
    ctx.fillStyle = '#0E1015';
    ctx.fill();
    ctx.strokeStyle = '#1F242D';
    ctx.stroke();

    ctx.fillStyle = '#7F8896';
    ctx.font = `600 10.5px ${fontMono}`;
    ctx.fillText(card.label, cx + 18, kpiTop + 28);

    ctx.fillStyle = card.color;
    ctx.font = `700 28px ${fontMono}`;
    ctx.fillText(card.value, cx + 18, kpiTop + 68);

    ctx.fillStyle = '#6D7685';
    ctx.font = `500 11.5px ${fontSans}`;
    ctx.fillText(truncateText(ctx, card.sub, kpiW - 36), cx + 18, kpiTop + 96);
  });

  // 5. Footer Band
  ctx.strokeStyle = '#1C2028';
  ctx.beginPath();
  ctx.moveTo(56, 594.5);
  ctx.lineTo(W - 56, 594.5);
  ctx.stroke();

  ctx.fillStyle = '#7F8896';
  ctx.font = `500 12px ${fontMono}`;
  ctx.fillText(
    'DISCIPLINED POSITION MANAGEMENT · HISTORICAL MARKET REPLAY',
    56,
    626
  );

  const urlText = getDisplayShareHost(lang);
  ctx.fillStyle = '#F2F4F7';
  ctx.font = `700 14px ${fontMono}`;
  const urlW = ctx.measureText(urlText).width;
  ctx.fillText(urlText, W - 56 - urlW, 626);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('生成战绩分享图失败'));
    }, 'image/png');
  });
}

export function downloadShareBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function copyImageBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
