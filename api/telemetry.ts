import { NeonQueryFunction, neon } from '@neondatabase/serverless';

export type TelemetryEnv = 'prod' | 'preview';
export type TelemetryActorType = 'HUMAN' | 'AI';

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
  | 'affiliate_click'
  | 'mcp_tool_call'
  | 'mcp_backtest_run';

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
  actorType: TelemetryActorType;
  aiClient: string | null;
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
  'mcp_tool_call',
  'mcp_backtest_run',
]);

const BROWSER_ALLOWED_EVENTS = new Set<string>([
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

const MCP_TOOL_CATEGORY: Record<string, 'COACH' | 'BLIND' | 'BACKTEST'> = {
  list_my_sessions: 'COACH',
  get_session_detail: 'COACH',
  get_portfolio_analytics: 'COACH',
  list_scenarios: 'BLIND',
  start_replay_session: 'BLIND',
  get_market_state: 'BLIND',
  step_replay: 'BLIND',
  place_order: 'BLIND',
  manage_position: 'BLIND',
  settle_session: 'BLIND',
  run_strategy_backtest: 'BACKTEST',
};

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

export function resetTelemetryMemoryStoreForTests(): void {
  memoryEvents.length = 0;
}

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
  if (!BROWSER_ALLOWED_EVENTS.has(eventType)) return null;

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
    actorType: 'HUMAN',
    aiClient: null,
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

function resolveEnvFromOrigin(origin?: string): TelemetryEnv {
  if (!origin) return 'prod';
  try {
    const host = new URL(origin).hostname.toLowerCase();
    if (host === 'tradertrainer.app' || host.endsWith('.tradertrainer.app')) {
      return 'prod';
    }
  } catch {
    // ignore
  }
  return 'preview';
}

/**
 * Server-side fire-and-forget telemetry recorder used by `api/mcp.ts`.
 * Strictly tags every MCP event with `actorType: 'AI'` so human UV/dwell/retention are never polluted.
 */
export async function recordServerTelemetry(input: {
  reqOrigin?: string;
  userId: string;
  eventType: TelemetryEventType;
  symbol?: string;
  mode?: 'RANDOM' | 'SCENARIO';
  scenarioId?: string;
  timeframe?: string;
  feedSource?: string;
  durationMs?: number;
  sessionId?: string;
  metaFlag?: string;
  aiClient?: string;
}): Promise<void> {
  try {
    if (!ALLOWED_EVENTS.has(input.eventType)) return;
    const nowMs = Date.now();
    const dayUtc = toUtcDay(nowMs);
    const env = resolveEnvFromOrigin(input.reqOrigin);
    const sym = input.symbol && ALLOWED_SYMBOLS.has(input.symbol) ? input.symbol : null;
    const feed = input.feedSource && ALLOWED_FEED_SOURCES.has(input.feedSource) ? input.feedSource : null;
    const dur =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.min(120_000, Math.round(input.durationMs)))
        : null;

    const ev: StoredEvent = {
      createdAt: nowMs,
      dayUtc,
      env,
      actorType: 'AI',
      aiClient: cleanShortStr(input.aiClient, 48),
      visitorId: cleanShortStr(input.userId, 64) || 'mcp_anon',
      visitId: cleanShortStr(input.sessionId, 64) || `mcp_${dayUtc}`,
      eventType: input.eventType,
      lang: null,
      device: null,
      referrerHost: null,
      symbol: sym,
      mode: input.mode ?? null,
      scenarioId: cleanShortStr(input.scenarioId, 64),
      timeframe: cleanShortStr(input.timeframe, 8),
      feedSource: feed,
      durationMs: dur,
      sessionId: cleanShortStr(input.sessionId, 64),
      metaFlag: cleanShortStr(input.metaFlag, 32),
    };
    await storeEvents([ev]);
  } catch {
    // Telemetry must never interrupt MCP tool execution
  }
}

async function ensureTelemetryTable(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgTableReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS telemetry_events (
      id BIGSERIAL PRIMARY KEY,
      created_at BIGINT NOT NULL,
      day_utc TEXT NOT NULL,
      env TEXT NOT NULL DEFAULT 'prod',
      actor_type TEXT NOT NULL DEFAULT 'HUMAN',
      ai_client TEXT,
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
    ALTER TABLE telemetry_events ADD COLUMN IF NOT EXISTS actor_type TEXT NOT NULL DEFAULT 'HUMAN'
  `;
  await sql`
    ALTER TABLE telemetry_events ADD COLUMN IF NOT EXISTS ai_client TEXT
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_tel_env_day ON telemetry_events (env, day_utc)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_tel_env_actor_day ON telemetry_events (env, actor_type, day_utc)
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
          created_at, day_utc, env, actor_type, ai_client, visitor_id, visit_id, event_type,
          lang, device, referrer_host, symbol, mode, scenario_id,
          timeframe, feed_source, duration_ms, session_id, meta_flag
        ) VALUES (
          ${ev.createdAt}, ${ev.dayUtc}, ${ev.env}, ${ev.actorType}, ${ev.aiClient}, ${ev.visitorId}, ${ev.visitId}, ${ev.eventType},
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

interface CloudAndAiDbSnapshot {
  cloudUsersTotal: number;
  cloudUsersNewWindow: number;
  activeOAuthConnections: number;
  oauthClients: { clientName: string; count: number }[];
  activeApiKeys: number;
  aiLeaderboardModels: { model: string; entries: number }[];
}

function emptyDbSnapshot(): CloudAndAiDbSnapshot {
  return {
    cloudUsersTotal: 0,
    cloudUsersNewWindow: 0,
    activeOAuthConnections: 0,
    oauthClients: [],
    activeApiKeys: 0,
    aiLeaderboardModels: [],
  };
}

async function fetchCloudAndAiDbSnapshot(
  sql: NeonQueryFunction<false, false>,
  windowStartMs: number,
  nowMs: number
): Promise<CloudAndAiDbSnapshot> {
  const snap = emptyDbSnapshot();

  try {
    const uRows = (await sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE created_at >= ${windowStartMs})::int AS new_window
      FROM users
    `) as Record<string, unknown>[];
    if (uRows[0]) {
      snap.cloudUsersTotal = Number(uRows[0].total ?? 0);
      snap.cloudUsersNewWindow = Number(uRows[0].new_window ?? 0);
    }
  } catch {
    // users table may not be initialized yet
  }

  try {
    const oauthRows = (await sql`
      SELECT client_name, COUNT(*)::int AS cnt
      FROM mcp_oauth_tokens
      WHERE revoked = FALSE AND refresh_expires_at > ${nowMs}
      GROUP BY client_name
      ORDER BY cnt DESC
      LIMIT 10
    `) as Record<string, unknown>[];
    let totalOAuth = 0;
    for (const r of oauthRows) {
      const cnt = Number(r.cnt ?? 0);
      totalOAuth += cnt;
      snap.oauthClients.push({ clientName: String(r.client_name || 'AI Client'), count: cnt });
    }
    snap.activeOAuthConnections = totalOAuth;
  } catch {
    // mcp_oauth_tokens table may not be initialized yet
  }

  try {
    const keyRows = (await sql`
      SELECT COUNT(*)::int AS cnt FROM api_keys
    `) as Record<string, unknown>[];
    if (keyRows[0]) {
      snap.activeApiKeys = Number(keyRows[0].cnt ?? 0);
    }
  } catch {
    // api_keys table may not be initialized yet
  }

  try {
    const modelRows = (await sql`
      SELECT COALESCE(NULLIF(TRIM(ai_model), ''), 'AI Agent') AS model, COUNT(*)::int AS cnt
      FROM leaderboard_entries
      WHERE trader_type = 'AI'
      GROUP BY model
      ORDER BY cnt DESC
      LIMIT 10
    `) as Record<string, unknown>[];
    for (const r of modelRows) {
      snap.aiLeaderboardModels.push({
        model: String(r.model || 'AI Agent'),
        entries: Number(r.cnt ?? 0),
      });
    }
  } catch {
    // leaderboard_entries table may not have trader_type yet
  }

  return snap;
}

function aggregateDashboard(
  allEvents: StoredEvent[],
  daysWindow: number,
  todayUtc: string,
  env: TelemetryEnv,
  storage: 'postgres' | 'memory',
  dbSnap: CloudAndAiDbSnapshot = emptyDbSnapshot()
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

  // Visitor first-seen day & active days (for matured D1 / D7 retention — strictly HUMAN)
  const visitorDays = new Map<string, Set<string>>();
  const visitorFirstDay = new Map<string, string>();

  // Per-day buckets for trend chart (Human + AI parallel tracks)
  const dailyMap = new Map<
    string,
    {
      uv: Set<string>;
      pv: number;
      sessions: number;
      settled: number;
      visitDwellMs: Map<string, number>;
      aiSessions: number;
      aiSettled: number;
      aiBacktests: number;
      mcpCalls: number;
    }
  >();
  for (const d of dayList) {
    dailyMap.set(d, {
      uv: new Set(),
      pv: 0,
      sessions: 0,
      settled: 0,
      visitDwellMs: new Map(),
      aiSessions: 0,
      aiSettled: 0,
      aiBacktests: 0,
      mcpCalls: 0,
    });
  }

  // Per-visit active dwell accumulator inside window (Human only)
  const windowVisitDwellMs = new Map<string, number>();

  // Funnel deduplication sets inside window — Human
  const newSessionIds = new Set<string>();
  const firstTradeSessionIds = new Set<string>();
  const settledSessionIds = new Set<string>();
  const leaderboardSessionIds = new Set<string>();
  const todaySessionIds = new Set<string>();
  const dailyChallengeStartIds = new Set<string>();
  const dailyChallengeSettledIds = new Set<string>();
  const dailyChallengeSubmitIds = new Set<string>();

  // Funnel & usage trackers inside window — AI (MCP)
  const aiActiveUsers = new Set<string>();
  const aiNewSessionIds = new Set<string>();
  const aiFirstTradeSessionIds = new Set<string>();
  const aiSettledSessionIds = new Set<string>();
  const aiLeaderboardSessionIds = new Set<string>();
  let mcpToolCalls = 0;
  let mcpLatencySum = 0;
  let mcpLatencyCount = 0;
  let aiBacktestRuns = 0;
  const mcpToolCounts = new Map<string, number>();
  const mcpCategorySplit = { coach: 0, blind: 0, backtest: 0 };
  const aiStrategyCounts = new Map<string, number>();
  const aiClientCounts = new Map<string, number>();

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
      aiSessions: number;
      aiFirstTradeIds: Set<string>;
      aiSettledIds: Set<string>;
      aiBacktests: number;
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
      aiSessions: 0,
      aiFirstTradeIds: new Set(),
      aiSettledIds: new Set(),
      aiBacktests: 0,
    });
  }

  const referrerMap = new Map<string, { visits: Set<string>; uv: Set<string> }>();
  const langVisitors = { zh: new Set<string>(), en: new Set<string>() };
  const deviceVisitors = { desktop: new Set<string>(), mobile: new Set<string>() };
  const modeCounts = { random: 0, scenario: 0 };
  const scenarioCounts = new Map<string, number>();
  const aiScenarioCounts = new Map<string, number>();

  for (const ev of allEvents) {
    // === TRACK 1: AI (MCP) EVENTS — strictly isolated from human UV / Dwell / Retention ===
    if (ev.actorType === 'AI') {
      if (ev.dayUtc < windowStartDay || ev.dayUtc > todayUtc) {
        continue;
      }
      const dayBucket = dailyMap.get(ev.dayUtc);
      aiActiveUsers.add(ev.visitorId);

      if (ev.eventType === 'mcp_tool_call') {
        mcpToolCalls++;
        if (dayBucket) dayBucket.mcpCalls++;
        const toolName = ev.metaFlag || 'unknown';
        mcpToolCounts.set(toolName, (mcpToolCounts.get(toolName) ?? 0) + 1);
        const cat = MCP_TOOL_CATEGORY[toolName];
        if (cat === 'COACH') mcpCategorySplit.coach++;
        else if (cat === 'BACKTEST') mcpCategorySplit.backtest++;
        else mcpCategorySplit.blind++;
        if (typeof ev.durationMs === 'number') {
          mcpLatencySum += ev.durationMs;
          mcpLatencyCount++;
        }
        const clientLabel = ev.aiClient || 'API Key';
        aiClientCounts.set(clientLabel, (aiClientCounts.get(clientLabel) ?? 0) + 1);
      } else if (ev.eventType === 'mcp_backtest_run') {
        aiBacktestRuns++;
        if (dayBucket) dayBucket.aiBacktests++;
        if (ev.symbol && symbolStats.has(ev.symbol)) {
          symbolStats.get(ev.symbol)!.aiBacktests++;
        }
        const strat = ev.metaFlag || 'unknown';
        aiStrategyCounts.set(strat, (aiStrategyCounts.get(strat) ?? 0) + 1);
      } else if (ev.eventType === 'session_start') {
        const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
        if (!aiNewSessionIds.has(sKey)) {
          aiNewSessionIds.add(sKey);
          if (dayBucket) dayBucket.aiSessions++;
          if (ev.scenarioId) {
            aiScenarioCounts.set(ev.scenarioId, (aiScenarioCounts.get(ev.scenarioId) ?? 0) + 1);
          }
          if (ev.symbol && symbolStats.has(ev.symbol)) {
            symbolStats.get(ev.symbol)!.aiSessions++;
          }
        }
      } else if (ev.eventType === 'first_trade') {
        const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
        aiFirstTradeSessionIds.add(sKey);
        if (ev.symbol && symbolStats.has(ev.symbol)) {
          symbolStats.get(ev.symbol)!.aiFirstTradeIds.add(sKey);
        }
      } else if (ev.eventType === 'session_settled') {
        const sKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
        if (!aiSettledSessionIds.has(sKey)) {
          aiSettledSessionIds.add(sKey);
          if (dayBucket) dayBucket.aiSettled++;
          if (ev.symbol && symbolStats.has(ev.symbol)) {
            symbolStats.get(ev.symbol)!.aiSettledIds.add(sKey);
          }
        }
      } else if (ev.eventType === 'leaderboard_submit') {
        aiLeaderboardSessionIds.add(ev.sessionId || `${ev.visitId}:${ev.createdAt}`);
      }
      continue;
    }

    // === TRACK 2: HUMAN WEB EVENTS ===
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
      if (ev.eventType === 'session_start') {
        todaySessionIds.add(ev.sessionId || `${ev.visitId}:${ev.createdAt}`);
      }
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
        if (ev.metaFlag && ev.metaFlag.startsWith('DAILY')) {
          dailyChallengeStartIds.add(sKey);
        }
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
        if (ev.metaFlag && ev.metaFlag.startsWith('DAILY')) {
          dailyChallengeSettledIds.add(sKey);
        }
        if (dayBucket) dayBucket.settled++;
        if (ev.symbol && symbolStats.has(ev.symbol)) {
          symbolStats.get(ev.symbol)!.settledIds.add(sKey);
        }
      }
    } else if (ev.eventType === 'leaderboard_submit') {
      const lbKey = ev.sessionId || `${ev.visitId}:${ev.createdAt}`;
      leaderboardSessionIds.add(lbKey);
      if (ev.metaFlag && ev.metaFlag.startsWith('DAILY')) {
        dailyChallengeSubmitIds.add(lbKey);
      }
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
      aiSessions: b.aiSessions,
      aiSettled: b.aiSettled,
      aiBacktests: b.aiBacktests,
      mcpCalls: b.mcpCalls,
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
      aiSessions: st.aiSessions,
      aiFirstTrades: st.aiFirstTradeIds.size,
      aiSettled: st.aiSettledIds.size,
      aiBacktests: st.aiBacktests,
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

  const aiTopScenarios = Array.from(aiScenarioCounts.entries())
    .map(([scenarioId, sessions]) => ({ scenarioId, sessions }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 8);

  const combinedScenarioMap = new Map<string, number>();
  for (const [k, v] of scenarioCounts.entries()) {
    combinedScenarioMap.set(k, (combinedScenarioMap.get(k) ?? 0) + v);
  }
  for (const [k, v] of aiScenarioCounts.entries()) {
    combinedScenarioMap.set(k, (combinedScenarioMap.get(k) ?? 0) + v);
  }
  const combinedTopScenarios = Array.from(combinedScenarioMap.entries())
    .map(([scenarioId, sessions]) => ({ scenarioId, sessions }))
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 8);

  const mcpToolBreakdown = Array.from(mcpToolCounts.entries())
    .map(([tool, calls]) => ({
      tool,
      calls,
      category: MCP_TOOL_CATEGORY[tool] ?? ('BLIND' as const),
    }))
    .sort((a, b) => b.calls - a.calls);

  const aiTopStrategies = Array.from(aiStrategyCounts.entries())
    .map(([strategy, runs]) => ({ strategy, runs }))
    .sort((a, b) => b.runs - a.runs)
    .slice(0, 6);

  const aiClientUsage = Array.from(aiClientCounts.entries())
    .map(([client, calls]) => ({ client, calls }))
    .sort((a, b) => b.calls - a.calls)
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
      todaySessions: todaySessionIds.size || todaySessions,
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
      dailyChallengeStarts: dailyChallengeStartIds.size,
      dailyChallengeSettled: dailyChallengeSettledIds.size,
      dailyChallengeSubmits: dailyChallengeSubmitIds.size,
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
    aiTopScenarios,
    combinedTopScenarios,
    mcpAndCloud: {
      cloudUsersTotal: dbSnap.cloudUsersTotal,
      cloudUsersNewWindow: dbSnap.cloudUsersNewWindow,
      activeOAuthConnections: dbSnap.activeOAuthConnections,
      oauthClients: dbSnap.oauthClients,
      activeApiKeys: dbSnap.activeApiKeys,
      activeMcpUsers: aiActiveUsers.size,
      mcpToolCalls,
      mcpAvgLatencyMs: mcpLatencyCount > 0 ? Math.round(mcpLatencySum / mcpLatencyCount) : 0,
      mcpToolBreakdown,
      mcpCategorySplit,
      aiNewSessions: aiNewSessionIds.size,
      aiFirstTradeSessions: aiFirstTradeSessionIds.size,
      aiSettledSessions: aiSettledSessionIds.size,
      aiLeaderboardSubmits: aiLeaderboardSessionIds.size,
      aiBacktestRuns,
      aiTopStrategies,
      aiClientUsage,
      aiLeaderboardModels: dbSnap.aiLeaderboardModels,
    },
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
      const windowStartMs = nowMs - daysWindow * 24 * 60 * 60 * 1000;
      const [rows, dbSnap] = await Promise.all([
        sql`
          SELECT
            created_at, day_utc, env, actor_type, ai_client, visitor_id, visit_id, event_type,
            lang, device, referrer_host, symbol, mode, scenario_id,
            timeframe, feed_source, duration_ms, session_id, meta_flag
          FROM telemetry_events
          WHERE env = ${envParam}
            AND day_utc >= ${minDayUtc}
          ORDER BY created_at ASC
        ` as Promise<Record<string, unknown>[]>,
        fetchCloudAndAiDbSnapshot(sql, windowStartMs, nowMs),
      ]);

      const events: StoredEvent[] = rows.map((r) => ({
        createdAt: Number(r.created_at),
        dayUtc: String(r.day_utc),
        env: r.env === 'preview' ? 'preview' : 'prod',
        actorType: String(r.actor_type || 'HUMAN').toUpperCase() === 'AI' ? 'AI' : 'HUMAN',
        aiClient: r.ai_client ? String(r.ai_client) : null,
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

      return jsonResp(aggregateDashboard(events, daysWindow, todayUtc, envParam, 'postgres', dbSnap));
    }

    const filtered = memoryEvents.filter((e) => e.env === envParam && e.dayUtc >= minDayUtc);
    return jsonResp(aggregateDashboard(filtered, daysWindow, todayUtc, envParam, 'memory'));
  } catch (err) {
    console.error('Telemetry query error:', err);
    return jsonResp({ error: 'Failed to query telemetry' }, 500);
  }
}
