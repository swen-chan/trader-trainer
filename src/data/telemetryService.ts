import { DatasetSource, MarketSymbol } from '../types/trading';

export type TelemetryEnv = 'prod' | 'preview';

export type TelemetryEventType =
  | 'page_view'
  | 'page_dwell'
  | 'session_start'
  | 'session_resume'
  | 'market_loaded'
  | 'first_trade'
  | 'session_settled'
  | 'leaderboard_submit'
  | 'statement_export'
  | 'share_click'
  | 'affiliate_click';

export interface TelemetryEventPayload {
  eventType: TelemetryEventType;
  symbol?: MarketSymbol;
  mode?: 'RANDOM' | 'SCENARIO';
  scenarioId?: string;
  timeframe?: string;
  feedSource?: DatasetSource | 'STATIC_CDN';
  durationMs?: number;
  sessionId?: string;
  metaFlag?: string;
}

export interface AdminTelemetryResponse {
  env: TelemetryEnv;
  days: number;
  todayUtc: string;
  storage: 'postgres' | 'memory';
  generatedAt: number;
  summary: {
    todayUv: number;
    todayPv: number;
    todaySessions: number;
    todayAvgDwellSec: number;
    dau: number;
    wau: number;
    mau: number;
    windowUv: number;
    windowPv: number;
    windowVisits: number;
    avgDwellSec: number;
    medianDwellSec: number;
    newSessions: number;
    resumedSessions: number;
    firstTradeSessions: number;
    settledSessions: number;
    leaderboardSubmits: number;
    dailyChallengeStarts?: number;
    dailyChallengeSettled?: number;
    dailyChallengeSubmits?: number;
    statementExports: number;
    shareClicks: number;
    affiliateClicks?: number;
    affiliateByPartner?: Record<string, number>;
    d1RetentionPct: number | null;
    d1CohortSize: number;
    d7RetentionPct: number | null;
    d7CohortSize: number;
  };
  dailySeries: {
    day: string;
    uv: number;
    pv: number;
    sessions: number;
    settled: number;
    avgDwellSec: number;
    aiSessions?: number;
    aiSettled?: number;
    aiBacktests?: number;
    mcpCalls?: number;
  }[];
  symbols: {
    symbol: string;
    sessions: number;
    firstTrades: number;
    settled: number;
    realLoads: number;
    fallbackLoads: number;
    realLoadPct: number | null;
    avgLoadMs: number;
    aiSessions?: number;
    aiFirstTrades?: number;
    aiSettled?: number;
    aiBacktests?: number;
  }[];
  referrers: {
    host: string;
    visits: number;
    uv: number;
  }[];
  languages: {
    zh: number;
    en: number;
  };
  devices: {
    desktop: number;
    mobile: number;
  };
  modes: {
    random: number;
    scenario: number;
  };
  topScenarios: {
    scenarioId: string;
    sessions: number;
  }[];
  aiTopScenarios?: {
    scenarioId: string;
    sessions: number;
  }[];
  combinedTopScenarios?: {
    scenarioId: string;
    sessions: number;
  }[];
  mcpAndCloud?: {
    cloudUsersTotal: number;
    cloudUsersNewWindow: number;
    activeOAuthConnections: number;
    oauthClients: { clientName: string; count: number }[];
    activeApiKeys: number;
    activeMcpUsers: number;
    mcpToolCalls: number;
    mcpAvgLatencyMs: number;
    mcpToolBreakdown: { tool: string; calls: number; category: 'COACH' | 'BLIND' | 'BACKTEST' }[];
    mcpCategorySplit: { coach: number; blind: number; backtest: number };
    aiNewSessions: number;
    aiFirstTradeSessions: number;
    aiSettledSessions: number;
    aiLeaderboardSubmits: number;
    aiBacktestRuns: number;
    aiTopStrategies: { strategy: string; runs: number }[];
    aiClientUsage: { client: string; calls: number }[];
    aiLeaderboardModels: { model: string; entries: number }[];
  };
}

const VISITOR_ID_KEY = 'tt_anon_vid_v1';
const ADMIN_KEY_STORAGE = 'tt_admin_stats_key_v1';

export function classifyEnvironment(hostname: string): TelemetryEnv {
  const h = (hostname || '').toLowerCase();
  if (h === 'tradertrainer.app' || h.endsWith('.tradertrainer.app')) {
    return 'prod';
  }
  return 'preview';
}

export function normalizeReferrerHost(referrer: string, currentHost: string): string {
  if (!referrer) return 'direct';
  try {
    const parsed = new URL(referrer);
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const cur = (currentHost || '').toLowerCase().replace(/^www\./, '');
    if (!host || host === cur) return 'direct';
    if (host === 't.co' || host === 'twitter.com' || host === 'mobile.twitter.com') {
      host = 'x.com';
    }
    return host.slice(0, 80);
  } catch {
    return 'direct';
  }
}

export function formatDwellDuration(seconds: number, lang: 'zh' | 'en'): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) {
    return lang === 'zh' ? `${s}秒` : `${s}s`;
  }
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) {
    if (remSec === 0) return lang === 'zh' ? `${mins}分` : `${mins}m`;
    return lang === 'zh' ? `${mins}分${remSec}秒` : `${mins}m ${remSec}s`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (remMins === 0) return lang === 'zh' ? `${hours}小时` : `${hours}h`;
  return lang === 'zh' ? `${hours}小时${remMins}分` : `${hours}h ${remMins}m`;
}

function randomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateVisitorId(): string {
  if (typeof window === 'undefined') return 'v_ssr';
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const created = randomId('v');
    localStorage.setItem(VISITOR_ID_KEY, created);
    return created;
  } catch {
    return randomId('v');
  }
}

let initialized = false;
let visitorId = '';
let visitId = '';
let cachedReferrer = 'direct';
let activeStartMs: number | null = null;
const sentFirstTradeSessions = new Set<string>();
const sentSettledSessions = new Set<string>();

function isAdminPath(): boolean {
  if (typeof window === 'undefined') return false;
  const p = window.location.pathname.toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}

function getDeviceKind(): 'desktop' | 'mobile' {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth <= 900 ? 'mobile' : 'desktop';
}

function getCurrentLang(): 'zh' | 'en' {
  if (typeof document !== 'undefined' && document.documentElement.lang === 'en') {
    return 'en';
  }
  return 'zh';
}

function sendTelemetry(payload: TelemetryEventPayload, useBeacon = false): void {
  if (typeof window === 'undefined' || isAdminPath()) return;
  if (!visitorId) visitorId = getOrCreateVisitorId();
  if (!visitId) visitId = randomId('t');

  const body = JSON.stringify({
    visitorId,
    visitId,
    env: classifyEnvironment(window.location.hostname),
    lang: getCurrentLang(),
    device: getDeviceKind(),
    referrerHost: cachedReferrer,
    ...payload,
  });

  try {
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
      const ok = navigator.sendBeacon('/api/telemetry', blob);
      if (ok) return;
    }
    void fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      // telemetry must never disrupt trading
    });
  } catch {
    // ignore
  }
}

function flushActiveDwell(useBeacon: boolean): void {
  if (activeStartMs === null) return;
  const now = Date.now();
  const elapsed = now - activeStartMs;
  activeStartMs = document.visibilityState === 'visible' ? now : null;
  if (elapsed >= 2000) {
    sendTelemetry({ eventType: 'page_dwell', durationMs: elapsed }, useBeacon);
  }
}

/**
 * Starts anonymous page_view + active foreground dwell tracking once per tab visit.
 * Automatically skips /admin and never blocks or throws.
 */
export function initTelemetry(): () => void {
  if (typeof window === 'undefined' || isAdminPath() || initialized) {
    return () => {};
  }
  initialized = true;
  visitorId = getOrCreateVisitorId();
  visitId = randomId('t');
  cachedReferrer = normalizeReferrerHost(document.referrer || '', window.location.hostname);
  activeStartMs = document.visibilityState === 'visible' ? Date.now() : null;

  sendTelemetry({ eventType: 'page_view' }, false);

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      flushActiveDwell(true);
    } else {
      activeStartMs = Date.now();
    }
  };

  const onPageHide = () => {
    flushActiveDwell(true);
  };

  // Flush active foreground dwell every 60s so long sessions are captured even on abrupt tab close
  const heartbeat = window.setInterval(() => {
    if (document.visibilityState === 'visible') {
      flushActiveDwell(false);
    }
  }, 60_000);

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);

  return () => {
    window.clearInterval(heartbeat);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
  };
}

export function trackEvent(payload: TelemetryEventPayload): void {
  if (payload.eventType === 'first_trade' && payload.sessionId) {
    if (sentFirstTradeSessions.has(payload.sessionId)) return;
    sentFirstTradeSessions.add(payload.sessionId);
  }
  if (payload.eventType === 'session_settled' && payload.sessionId) {
    if (sentSettledSessions.has(payload.sessionId)) return;
    sentSettledSessions.add(payload.sessionId);
  }
  sendTelemetry(payload, false);
}

export function loadSavedAdminKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(ADMIN_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveAdminKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (key) localStorage.setItem(ADMIN_KEY_STORAGE, key);
    else localStorage.removeItem(ADMIN_KEY_STORAGE);
  } catch {
    // ignore
  }
}

export async function fetchAdminTelemetry(params: {
  adminKey: string;
  days: number;
  env: TelemetryEnv;
}): Promise<{ data?: AdminTelemetryResponse; error?: string; status: number }> {
  try {
    const qs = new URLSearchParams({
      days: String(params.days),
      env: params.env,
    });
    const resp = await fetch(`/api/telemetry?${qs.toString()}`, {
      method: 'GET',
      headers: {
        'x-admin-key': params.adminKey,
      },
    });
    const json = (await resp.json().catch(() => ({}))) as { error?: string } & Partial<AdminTelemetryResponse>;
    if (!resp.ok) {
      return { status: resp.status, error: json.error || `HTTP ${resp.status}` };
    }
    return { status: resp.status, data: json as AdminTelemetryResponse };
  } catch (err) {
    return {
      status: 0,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
