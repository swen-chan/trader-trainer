import { NeonQueryFunction, neon } from '@neondatabase/serverless';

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

export interface TelemetryEventInput {
  visitorId: string;
  visitId: string;
  eventType: TelemetryEventType;
  env?: TelemetryEnv;
  lang?: 'zh' | 'en';
  device?: 'desktop' | 'mobile';
  referrerHost?: string;
  symbol?: string;
  mode?: 'RANDOM' | 'SCENARIO';
  scenarioId?: string;
  timeframe?: string;
  feedSource?: string;
  durationMs?: number;
  sessionId?: string;
  metaFlag?: string;
}

interface StoredEvent {
  createdAt: number;
  dayUtc: string;
  env: TelemetryEnv;
  visitorId: string;
  visitId: string;
  eventType: TelemetryEventType;
  lang: string | null;
  device: string | null;
  referrerHost: string | null;
  symbol: string | null;
  mode: string | null;
  scenarioId: string | null;
  timeframe: string | null;
  feedSource: string | null;
  durationMs: number | null;
  sessionId: string | null;
  metaFlag: string | null;
}

const ALLOWED_EVENTS = new Set<string>([
  'page_view',
  'page_dwell',
  'session_start',
  'session_resume',
  'market_loaded',
  'first_trade',
  'session_settled',
  'leaderboard_submit',
  'statement_export',
  'share_click',
  'affiliate_click',
]);

const ALLOWED_SYMBOLS = new Set<string>(['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50']);
const ALLOWED_FEED_SOURCES = new Set<string>([
  'BINANCE',
  'DUKASCOPY',
  'STATIC_CDN',
  'SYNTHETIC_FALLBACK',
]);

// Ephemeral in-memory fallback when running locally without DATABASE_URL
const memoryEvents: StoredEvent[] = [];
const MAX_MEMORY_EVENTS = 10000;

let pgTableReady = false;

function getEnvVar(key: string): string {
  const env =
    (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env ?? {};
  return env[key] || '';
}

function getPostgresUrl(): string {
  return (
    getEnvVar('DATABASE_URL') ||
    getEnvVar('POSTGRES_URL') ||
    getEnvVar('STORAGE_DATABASE_URL') ||
    getEnvVar('STORAGE_POSTGRES_URL') ||
    ''
  );
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isSameOriginPost(request: Request): boolean {
  try {
    const reqHost = new URL(request.url).host.toLowerCase();
    const origin = request.headers.get('origin');
    const referer = request.headers.get('referer');
    if (origin) {
      return new URL(origin).host.toLowerCase() === reqHost;
    }
    if (referer) {
      return new URL(referer).host.toLowerCase() === reqHost;
    }
    return false;
  } catch {
    return false;
  }
}

function resolveEnvFromRequest(request: Request, declared?: string): TelemetryEnv {
  try {
    const host = new URL(request.url).hostname.toLowerCase();
    if (host === 'tradertrainer.app' || host.endsWith('.tradertrainer.app')) {
      return 'prod';
    }
  } catch {
    // ignore
  }
  return declared === 'prod' ? 'preview' : 'preview';
}

function toUtcDay(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addUtcDays(dayUtc: string, delta: number): string {
  const [y, m, d] = dayUtc.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  return toUtcDay(dt.getTime());
}

function cleanShortStr(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function sanitizeEvent(raw: unknown, nowMs: number, env: TelemetryEnv): StoredEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const eventType = typeof obj.eventType === 'string' ? obj.eventType : '';
  if (!ALLOWED_EVENTS.has(eventType)) return null;

  const visitorId = cleanShortStr(obj.visitorId, 64);
  const visitId = cleanShortStr(obj.visitId, 64);
  if (!visitorId || !visitId) return null;

  const lang = obj.lang === 'en' ? 'en' : obj.lang === 'zh' ? 'zh' : null;
  const device = obj.device === 'mobile' ? 'mobile' : obj.device === 'desktop' ? 'desktop' : null;
  const referrerHost = cleanShortStr(obj.referrerHost, 80);
  const symbolRaw = cleanShortStr(obj.symbol, 16);
  const symbol = symbolRaw && ALLOWED_SYMBOLS.has(symbolRaw) ? symbolRaw : null;
  const mode = obj.mode === 'SCENARIO' ? 'SCENARIO' : obj.mode === 'RANDOM' ? 'RANDOM' : null;
  const scenarioId = cleanShortStr(obj.scenarioId, 64);
  const timeframe = cleanShortStr(obj.timeframe, 8);
  const feedRaw = cleanShortStr(obj.feedSource, 32);
  const feedSource = feedRaw && ALLOWED_FEED_SOURCES.has(feedRaw) ? feedRaw : null;
  const sessionId = cleanShortStr(obj.sessionId, 64);
  const metaFlag = cleanShortStr(obj.metaFlag, 32);

  let durationMs: number | null = null;
  if (typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)) {
    const rounded = Math.round(obj.durationMs);
    if (eventType === 'page_dwell') {
      if (rounded >= 1000 && rounded <= 14_400_000) {
        durationMs = rounded;
      } else {
        return null; // ignore noisy sub-1s or bogus huge dwell spikes
      }
    } else if (eventType === 'market_loaded') {
      if (rounded >= 0 && rounded <= 120_000) {
        durationMs = rounded;
      }
    }
  } else if (eventType === 'page_dwell') {
    return null;
  }

  return {
    createdAt: nowMs,
    dayUtc: toUtcDay(nowMs),
    env,
    visitorId,
    visitId,
    eventType: eventType as TelemetryEventType,
    lang,
    device,
    referrerHost,
    symbol,
    mode,
    scenarioId,
    timeframe,
    feedSource,
    durationMs,
    sessionId,
    metaFlag,
  };
}

async function ensureTelemetryTable(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgTableReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS telemetry_events (
      id BIGSERIAL PRIMARY KEY,
      created_at BIGINT NOT NULL,
      day_utc TEXT NOT NULL,
      env TEXT NOT NULL DEFAULT 'prod',
      visitor_id TEXT NOT NULL,
      visit_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      lang TEXT,
      device TEXT,
      referrer_host TEXT,
      symbol TEXT,
      mode TEXT,
      scenario_id TEXT,
      timeframe TEXT,
      feed_source TEXT,
      duration_ms INTEGER,
      session_id TEXT,
      meta_flag TEXT
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_tel_env_day ON telemetry_events (env, day_utc)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_tel_env_created ON telemetry_events (env, created_at DESC)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_tel_visitor_day ON telemetry_events (env, visitor_id, day_utc)
  `;
  pgTableReady = true;
}

async function storeEvents(events: StoredEvent[]): Promise<'postgres' | 'memory'> {
  if (events.length === 0) return getPostgresUrl() ? 'postgres' : 'memory';
  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    const sql = neon(pgUrl);
    await ensureTelemetryTable(sql);
    for (const ev of events) {
      await sql`
        INSERT INTO telemetry_events (
          created_at, day_utc, env, visitor_id, visit_id, event_type,
          lang, device, referrer_host, symbol, mode, scenario_id,
          timeframe, feed_source, duration_ms, session_id, meta_flag
        ) VALUES (
          ${ev.createdAt}, ${ev.dayUtc}, ${ev.env}, ${ev.visitorId}, ${ev.visitId}, ${ev.eventType},
          ${ev.lang}, ${ev.device}, ${ev.referrerHost}, ${ev.symbol}, ${ev.mode}, ${ev.scenarioId},
          ${ev.timeframe}, ${ev.feedSource}, ${ev.durationMs}, ${ev.sessionId}, ${ev.metaFlag}
        )
      `;
    }
    return 'postgres';
  }

  for (const ev of events) {
    memoryEvents.push(ev);
  }
  if (memoryEvents.length > MAX_MEMORY_EVENTS) {
    memoryEvents.splice(0, memoryEvents.length - MAX_MEMORY_EVENTS);
  }
  return 'memory';
}

function medianOf(sortedNums: number[]): number {
  if (sortedNums.length === 0) return 0;
  const mid = Math.floor(sortedNums.length / 2);
  if (sortedNums.length % 2 === 1) return sortedNums[mid];
  return (sortedNums[mid - 1] + sortedNums[mid]) / 2;
}

function aggregateDashboard(
  allEvents: StoredEvent[],
  daysWindow: number,
  todayUtc: string,
  env: TelemetryEnv,
  storage: 'postgres' | 'memory'
) {
  const windowStartDay = addUtcDays(todayUtc, -(daysWindow - 1));
  const wauStartDay = addUtcDays(todayUtc, -6);
  const mauStartDay = addUtcDays(todayUtc, -29);

  // Build ordered day slots for the chart
  const dayList: string[] = [];
  for (let i = daysWindow - 1; i >= 0; i--) {
    dayList.push(addUtcDays(todayUtc, -i));
  }

  const dauVisitors = new Set<string>();
  const wauVisitors = new Set<string>();
  const mauVisitors = new Set<string>();
  const windowVisitors = new Set<string>();
  const windowVisits = new Set<string>();

  // Visitor first-seen day & active days (for matured D1 / D7 retention)
  const visitorDays = new Map<string, Set<string>>();
  const visitorFirstDay = new Map<string, string>();

  // Per-day buckets for trend chart
  const dailyMap = new Map<
    string,
    {
      uv: Set<string>;
      pv: number;
      sessions: number;
      settled: number;
      visitDwellMs: Map<string, number>;
    }
  >();
  for (const d of dayList) {
    dailyMap.set(d, {
      uv: new Set(),
      pv: 0,
      sessions: 0,
      settled: 0,
      visitDwellMs: new Map(),
    });
  }

  // Per-visit active dwell accumulator inside window
  const windowVisitDwellMs = new Map<string, number>();

  // Funnel deduplication sets inside window
  const newSessionIds = new Set<string>();
  const firstTradeSessionIds = new Set<string>();
  const settledSessionIds = new Set<string>();
  const leaderboardSessionIds = new Set<string>();

  let todayPv = 0;
  let todaySessions = 0;
  let windowPv = 0;
  let resumedSessions = 0;
  let statementExports = 0;
  let shareClicks = 0;
  let affiliateClicks = 0;
  const affiliateByPartner: Record<string, number> = {};

  // Breakdowns inside window
  const symbolStats = new Map<
    string,
    {
      sessions: number;
      firstTradeIds: Set<string>;
      settledIds: Set<string>;
      realLoads: number;
      fallbackLoads: number;
      loadMsSum: number;
      loadCount: number;
    }
  >();
  for (const sym of ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50']) {
    symbolStats.set(sym, {
      sessions: 0,
      firstTradeIds: new Set(),
      settledIds: new Set(),
      realLoads: 0,
      fallbackLoads: 0,
      loadMsSum: 0,
      loadCount: 0,
    });
  }

  const referrerMap = new Map<string, { visits: Set<string>; uv: Set<string> }>();
  const langVisitors = { zh: new Set<string>(), en: new Set<string>() };
  const deviceVisitors = { desktop: new Set<string>(), mobile: new Set<string>() };
  const modeCounts = { random: 0, scenario: 0 };
  const scenarioCounts = new Map<string, number>();

  for (const ev of allEvents) {
    // Retention tracking across all fetched history
    let vDays = visitorDays.get(ev.visitorId);
    if (!vDays) {
      vDays = new Set<string>();
      visitorDays.set(ev.visitorId, vDays);
    }
    vDays.add(ev.dayUtc);
    const prevFirst = visitorFirstDay.get(ev.visitorId);
    if (!prevFirst || ev.dayUtc < prevFirst) {
      visitorFirstDay.set(ev.visitorId, ev.dayUtc);
    }

    if (ev.dayUtc === todayUtc) {
      dauVisitors.add(ev.visitorId);
      if (ev.eventType === 'page_view') todayPv++;
      if (ev.eventType === 'session_start') todaySessions++;
    }
    if (ev.dayUtc >= wauStartDay && ev.dayUtc <= todayUtc) {
      wauVisitors.add(ev.visitorId);
    }
    if (ev.dayUtc >= mauStartDay && ev.dayUtc <= todayUtc) {
      mauVisitors.add(ev.visitorId);
    }

    if (ev.dayUtc < windowStartDay || ev.dayUtc > todayUtc) {
      continue;
    }

    windowVisitors.add(ev.visitorId);
    windowVisits.add(ev.visitId);

    const dayBucket = dailyMap.get(ev.dayUtc);
    if (dayBucket) {
      dayBucket.uv.add(ev.visitorId);
    }

    if (ev.lang === 'zh') langVisitors.zh.add(ev.visitorId);
    else if (ev.lang === 'en') langVisitors.en.add(ev.visitorId);

    if (ev.device === 'desktop') deviceVisitors.desktop.add(ev.visitorId);
    else if (ev.device === 'mobile') deviceVisitors.mobile.add(ev.visitorId);

    if (ev.eventType === 'page_view') {
      windowPv++;
      if (dayBucket) dayBucket.pv++;
      const refKey = ev.referrerHost || 'direct';
      let r = referrerMap.get(refKey);
      if (!r) {
        r = { visits: new Set(), uv: new Set() };
        referrerMap.set(refKey, r);
      }
      r.visits.add(ev.visitId);
      r.uv.add(ev.visitorId);
    } else if (ev.eventType === 'page_dwell' && ev.durationMs) {
      windowVisitDwellMs.set(
        ev.visitId,
        (windowVisitDwellMs.get(ev.visitId) ?? 0) + ev.durationMs
      );
      if (dayBucket) {
        dayBucket.visitDwellMs.set(
          ev.visitId,
          (dayBucket.visitDwellMs.get(ev.visitId) ?? 0) + ev.durationMs
        );
      }
    } else if (ev.eventType === 'session_start') {
      const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
      if (!newSessionIds.has(sKey)) {
        newSessionIds.add(sKey);
        if (dayBucket) dayBucket.sessions++;
        if (ev.mode === 'SCENARIO') {
          modeCounts.scenario++;
          if (ev.scenarioId) {
            scenarioCounts.set(ev.scenarioId, (scenarioCounts.get(ev.scenarioId) ?? 0) + 1);
          }
        } else {
          modeCounts.random++;
        }
        if (ev.symbol && symbolStats.has(ev.symbol)) {
          symbolStats.get(ev.symbol)!.sessions++;
        }
      }
    } else if (ev.eventType === 'session_resume') {
      resumedSessions++;
    } else if (ev.eventType === 'market_loaded') {
      if (ev.symbol && symbolStats.has(ev.symbol)) {
        const st = symbolStats.get(ev.symbol)!;
        if (ev.feedSource === 'SYNTHETIC_FALLBACK') {
          st.fallbackLoads++;
        } else if (
          ev.feedSource === 'BINANCE' ||
          ev.feedSource === 'DUKASCOPY' ||
          ev.feedSource === 'STATIC_CDN'
        ) {
          st.realLoads++;
        }
        if (typeof ev.durationMs === 'number') {
          st.loadMsSum += ev.durationMs;
          st.loadCount++;
        }
      }
    } else if (ev.eventType === 'first_trade') {
      const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
      firstTradeSessionIds.add(sKey);
      if (ev.symbol && symbolStats.has(ev.symbol)) {
        symbolStats.get(ev.symbol)!.firstTradeIds.add(sKey);
      }
    } else if (ev.eventType === 'session_settled') {
      const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
      if (!settledSessionIds.has(sKey)) {
        settledSessionIds.add(sKey);
        if (dayBucket) dayBucket.settled++;
        if (ev.symbol && symbolStats.has(ev.symbol)) {
          symbolStats.get(ev.symbol)!.settledIds.add(sKey);
        }
      }
    } else if (ev.eventType === 'leaderboard_submit') {
      leaderboardSessionIds.add(ev.sessionId || `${ev.visitId}:${ev.createdAt}`);
    } else if (ev.eventType === 'statement_export') {
      statementExports++;
    } else if (ev.eventType === 'share_click') {
      shareClicks++;
    } else if (ev.eventType === 'affiliate_click') {
      affiliateClicks++;
      const pKey = (ev.metaFlag || 'other').toLowerCase();
      affiliateByPartner[pKey] = (affiliateByPartner[pKey] || 0) + 1;
    }
  }

  // Dwell stats across visits with recorded dwell
  const dwellSecs = Array.from(windowVisitDwellMs.values())
    .map((ms) => Math.round(ms / 1000))
    .sort((a, b) => a - b);
  const avgDwellSec =
    dwellSecs.length > 0
      ? Math.round(dwellSecs.reduce((acc, v) => acc + v, 0) / dwellSecs.length)
      : 0;
  const medianDwellSec = Math.round(medianOf(dwellSecs));

  const todayBucket = dailyMap.get(todayUtc);
  const todayDwells = todayBucket ? Array.from(todayBucket.visitDwellMs.values()) : [];
  const todayAvgDwellSec =
    todayDwells.length > 0
      ? Math.round(todayDwells.reduce((a, b) => a + b, 0) / todayDwells.length / 1000)
      : 0;

  // Matured D1 and D7 retention cohorts inside the selected window
  const d1Cutoff = addUtcDays(todayUtc, -1);
  const d7Cutoff = addUtcDays(todayUtc, -7);
  let d1CohortSize = 0;
  let d1Retained = 0;
  let d7CohortSize = 0;
  let d7Retained = 0;

  for (const [vid, firstDay] of visitorFirstDay.entries()) {
    if (firstDay < windowStartDay) continue;
    const activeDays = visitorDays.get(vid)!;
    if (firstDay <= d1Cutoff) {
      d1CohortSize++;
      const nextDay = addUtcDays(firstDay, 1);
      if (activeDays.has(nextDay)) d1Retained++;
    }
    if (firstDay <= d7Cutoff) {
      d7CohortSize++;
      const day7 = addUtcDays(firstDay, 7);
      // Returned on D+7 or within D+6..D+8 window? Use strict D+7 exact day OR returned >= D+7 (classic rolling D7)
      // Strict next-day (D1) and classic D7 (returned on day +7 or later) — show strict D1 & rolling 7d return
      let returned7 = false;
      for (const d of activeDays) {
        if (d >= day7) {
          returned7 = true;
          break;
        }
      }
      if (returned7) d7Retained++;
    }
  }

  const dailySeries = dayList.map((day) => {
    const b = dailyMap.get(day)!;
    const dVals = Array.from(b.visitDwellMs.values());
    const dAvg =
      dVals.length > 0 ? Math.round(dVals.reduce((a, c) => a + c, 0) / dVals.length / 1000) : 0;
    return {
      day,
      uv: b.uv.size,
      pv: b.pv,
      sessions: b.sessions,
      settled: b.settled,
      avgDwellSec: dAvg,
    };
  });

  const symbols = Array.from(symbolStats.entries()).map(([symbol, st]) => {
    const totalLoads = st.realLoads + st.fallbackLoads;
    return {
      symbol,
      sessions: st.sessions,
      firstTrades: st.firstTradeIds.size,
      settled: st.settledIds.size,
      realLoads: st.realLoads,
      fallbackLoads: st.fallbackLoads,
      realLoadPct: totalLoads > 0 ? Number(((st.realLoads / totalLoads) * 100).toFixed(1)) : null,
      avgLoadMs: st.loadCount > 0 ? Math.round(st.loadMsSum / st.loadCount) : 0,
    };
  });

  const referrers = Array.from(referrerMap.entries())
    .map(([host, r]) => ({ host, visits: r.visits.size, uv: r.uv.size }))
    .sort((a, b) => b.uv - a.uv || b.visits - a.visits)
    .slice(0, 10);

  const topScenarios = Array.from(scenarioCounts.entries())
    .map(([scenarioId, sessions]) => ({ scenarioId, sessions }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 8);

  return {
    env,
    days: daysWindow,
    todayUtc,
    storage,
    generatedAt: Date.now(),
    summary: {
      todayUv: dauVisitors.size,
      todayPv,
      todaySessions,
      todayAvgDwellSec,
      dau: dauVisitors.size,
      wau: wauVisitors.size,
      mau: mauVisitors.size,
      windowUv: windowVisitors.size,
      windowPv,
      windowVisits: windowVisits.size,
      avgDwellSec,
      medianDwellSec,
      newSessions: newSessionIds.size,
      resumedSessions,
      firstTradeSessions: firstTradeSessionIds.size,
      settledSessions: settledSessionIds.size,
      leaderboardSubmits: leaderboardSessionIds.size,
      statementExports,
      shareClicks,
      affiliateClicks,
      affiliateByPartner,
      d1RetentionPct: d1CohortSize > 0 ? Number(((d1Retained / d1CohortSize) * 100).toFixed(1)) : null,
      d1CohortSize,
      d7RetentionPct: d7CohortSize > 0 ? Number(((d7Retained / d7CohortSize) * 100).toFixed(1)) : null,
      d7CohortSize,
    },
    dailySeries,
    symbols,
    referrers,
    languages: {
      zh: langVisitors.zh.size,
      en: langVisitors.en.size,
    },
    devices: {
      desktop: deviceVisitors.desktop.size,
      mobile: deviceVisitors.mobile.size,
    },
    modes: modeCounts,
    topScenarios,
  };
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginPost(request)) {
    return jsonResp({ error: 'Forbidden origin' }, 403);
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (!text || text.length > 32_768) {
      return jsonResp({ error: 'Invalid payload size' }, 400);
    }
    body = JSON.parse(text);
  } catch {
    return jsonResp({ error: 'Invalid JSON' }, 400);
  }

  const nowMs = Date.now();
  const rawList: unknown[] =
    body && typeof body === 'object' && Array.isArray((body as { events?: unknown[] }).events)
      ? (body as { events: unknown[] }).events.slice(0, 12)
      : [body];

  const env = resolveEnvFromRequest(
    request,
    body && typeof body === 'object' ? (body as { env?: string }).env : undefined
  );

  const sanitized: StoredEvent[] = [];
  for (const item of rawList) {
    const ev = sanitizeEvent(item, nowMs, env);
    if (ev) sanitized.push(ev);
  }

  if (sanitized.length === 0) {
    return jsonResp({ ok: true, stored: 0 }, 202);
  }

  try {
    const storage = await storeEvents(sanitized);
    return jsonResp({ ok: true, stored: sanitized.length, storage }, 202);
  } catch (err) {
    console.error('Telemetry store error:', err);
    return jsonResp({ error: 'Failed to store telemetry' }, 500);
  }
}

export async function GET(request: Request): Promise<Response> {
  const configuredKey = getEnvVar('ADMIN_STATS_KEY').trim();
  if (!configuredKey) {
    return jsonResp({ error: 'ADMIN_STATS_KEY_NOT_CONFIGURED' }, 503);
  }

  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const providedKey = (request.headers.get('x-admin-key') || bearer || '').trim();

  if (!providedKey || !timingSafeEqualStr(providedKey, configuredKey)) {
    return jsonResp({ error: 'UNAUTHORIZED' }, 401);
  }

  const url = new URL(request.url);
  const rawDays = Number(url.searchParams.get('days') || '7');
  const daysWindow = [7, 14, 30, 90].includes(rawDays) ? rawDays : 7;
  const envParam: TelemetryEnv = url.searchParams.get('env') === 'preview' ? 'preview' : 'prod';

  const nowMs = Date.now();
  const todayUtc = toUtcDay(nowMs);
  // Fetch enough history for MAU (30d) and selected window
  const lookbackDays = Math.max(daysWindow + 7, 35);
  const minDayUtc = addUtcDays(todayUtc, -lookbackDays);

  try {
    const pgUrl = getPostgresUrl();
    if (pgUrl) {
      const sql = neon(pgUrl);
      await ensureTelemetryTable(sql);
      const rows = (await sql`
        SELECT
          created_at, day_utc, env, visitor_id, visit_id, event_type,
          lang, device, referrer_host, symbol, mode, scenario_id,
          timeframe, feed_source, duration_ms, session_id, meta_flag
        FROM telemetry_events
        WHERE env = ${envParam}
          AND day_utc >= ${minDayUtc}
        ORDER BY created_at ASC
      `) as Record<string, unknown>[];

      const events: StoredEvent[] = rows.map((r) => ({
        createdAt: Number(r.created_at),
        dayUtc: String(r.day_utc),
        env: r.env === 'preview' ? 'preview' : 'prod',
        visitorId: String(r.visitor_id),
        visitId: String(r.visit_id),
        eventType: String(r.event_type) as TelemetryEventType,
        lang: r.lang ? String(r.lang) : null,
        device: r.device ? String(r.device) : null,
        referrerHost: r.referrer_host ? String(r.referrer_host) : null,
        symbol: r.symbol ? String(r.symbol) : null,
        mode: r.mode ? String(r.mode) : null,
        scenarioId: r.scenario_id ? String(r.scenario_id) : null,
        timeframe: r.timeframe ? String(r.timeframe) : null,
        feedSource: r.feed_source ? String(r.feed_source) : null,
        durationMs: r.duration_ms !== null && r.duration_ms !== undefined ? Number(r.duration_ms) : null,
        sessionId: r.session_id ? String(r.session_id) : null,
        metaFlag: r.meta_flag ? String(r.meta_flag) : null,
      }));

      return jsonResp(aggregateDashboard(events, daysWindow, todayUtc, envParam, 'postgres'));
    }

    const filtered = memoryEvents.filter((e) => e.env === envParam && e.dayUtc >= minDayUtc);
    return jsonResp(aggregateDashboard(filtered, daysWindow, todayUtc, envParam, 'memory'));
  } catch (err) {
    console.error('Telemetry query error:', err);
    return jsonResp({ error: 'Failed to query telemetry' }, 500);
  }
}
