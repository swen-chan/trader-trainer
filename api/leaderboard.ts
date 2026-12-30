import { NeonQueryFunction, neon } from '@neondatabase/serverless';
import {
  SERVER_DAILY_MAX_ATTEMPTS,
  getServerDailyChallengeForDate,
} from './_lib/mcpMarketData.js';

// Vercel Serverless Function (Web Standard Request/Response)
// Priority 1: Neon Serverless Postgres (DATABASE_URL / POSTGRES_URL / STORAGE_DATABASE_URL / STORAGE_POSTGRES_URL)
// Priority 2: Upstash / Vercel KV Redis REST API (KV_REST_API_URL / UPSTASH_REDIS_REST_URL)
// Priority 3: Ephemeral in-memory fallback when running locally or before DB linking

export type LeaderboardSymbol = 'BTCUSDT' | 'XAUUSD' | 'US100' | 'US500' | 'CN50';
export type LeaderboardTraderType = 'HUMAN' | 'AI';

export interface LeaderboardEntry {
  id: string; // sessionId (deduplicates resubmissions of the same run)
  username: string;
  traderType?: LeaderboardTraderType;
  aiModel?: string;
  symbol: LeaderboardSymbol;
  mode: 'RANDOM' | 'SCENARIO';
  scenarioId?: string;
  sessionLabel: string;
  durationDays: number;
  returnPct: number;
  netPnl: number;
  maxDrawdownPct: number;
  winRatePct: number;
  payoffRatio: number;
  closedTradeCount: number;
  totalExecutions: number;
  calmarScore: number; // returnPct / max(1, maxDrawdownPct)
  submittedAt: number;
  dailyDate?: string;
  hasReplay?: boolean;
}

export interface StoredReplayTape {
  v: 1;
  startTime: number;
  endTime: number;
  settledAt: number;
  dataSource: 'BINANCE' | 'DUKASCOPY' | 'SYNTHETIC_FALLBACK';
  initialCapital: number;
  positionMode: 'HEDGE' | 'ONE_WAY';
  marginMode: 'ISOLATED' | 'CROSS';
  defaultTimeframe: string;
  trades: {
    t: number;
    a: string;
    s: 'LONG' | 'SHORT';
    ps?: 'LONG' | 'SHORT';
    p: number;
    q: number;
    f: number;
    rp: number;
    gp: number;
    ba: number;
  }[];
  drawings: {
    ty: string;
    pts: { t: number; p: number }[];
    c: string;
    er?: boolean;
    lb?: string;
  }[];
  equity: { t: number; e: number }[];
}

type BackendStorageKind = 'postgres' | 'redis' | 'memory';

function getEnv(key: string): string {
  const env =
    (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env ?? {};
  return env[key] || '';
}

function getPostgresUrl(): string {
  return (
    getEnv('DATABASE_URL') ||
    getEnv('POSTGRES_URL') ||
    getEnv('STORAGE_DATABASE_URL') ||
    getEnv('STORAGE_POSTGRES_URL') ||
    ''
  );
}

function getRedisCreds(): { url: string; token: string } | null {
  const url = getEnv('KV_REST_API_URL') || getEnv('UPSTASH_REDIS_REST_URL');
  const token = getEnv('KV_REST_API_TOKEN') || getEnv('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? { url, token } : null;
}

const HASH_KEY = 'trader_trainer:leaderboard:entries:v1';
const MAX_STORED_ENTRIES = 2000;
const memoryStore = new Map<string, LeaderboardEntry>();
const memoryReplayStore = new Map<string, StoredReplayTape>();
const memoryRateLimits = new Map<string, { count: number; resetAt: number }>();

let pgTableReady = false;

export function resetLeaderboardMemoryStoreForTests(): void {
  memoryStore.clear();
  memoryReplayStore.clear();
  memoryRateLimits.clear();
}

async function ensurePgTable(sql: NeonQueryFunction<false, false>): Promise<void> {
  if (pgTableReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS leaderboard_entries (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      symbol TEXT NOT NULL DEFAULT 'BTCUSDT',
      mode TEXT NOT NULL,
      scenario_id TEXT,
      session_label TEXT NOT NULL,
      duration_days INTEGER NOT NULL,
      return_pct DOUBLE PRECISION NOT NULL,
      net_pnl DOUBLE PRECISION NOT NULL,
      max_drawdown_pct DOUBLE PRECISION NOT NULL,
      win_rate_pct DOUBLE PRECISION NOT NULL,
      payoff_ratio DOUBLE PRECISION NOT NULL,
      closed_trade_count INTEGER NOT NULL,
      total_executions INTEGER NOT NULL,
      calmar_score DOUBLE PRECISION NOT NULL,
      submitted_at BIGINT NOT NULL
    )
  `;
  await sql`
    ALTER TABLE leaderboard_entries ADD COLUMN IF NOT EXISTS symbol TEXT NOT NULL DEFAULT 'BTCUSDT'
  `;
  await sql`
    ALTER TABLE leaderboard_entries ADD COLUMN IF NOT EXISTS replay_tape JSONB
  `;
  await sql`
    ALTER TABLE leaderboard_entries ADD COLUMN IF NOT EXISTS trader_type TEXT NOT NULL DEFAULT 'HUMAN'
  `;
  await sql`
    ALTER TABLE leaderboard_entries ADD COLUMN IF NOT EXISTS ai_model TEXT
  `;
  await sql`
    ALTER TABLE leaderboard_entries ADD COLUMN IF NOT EXISTS daily_date TEXT
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_symbol ON leaderboard_entries (symbol)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_trader_type ON leaderboard_entries (trader_type)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_return_pct ON leaderboard_entries (return_pct DESC)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_calmar_score ON leaderboard_entries (calmar_score DESC)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_submitted_at ON leaderboard_entries (submitted_at DESC)
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_lb_daily_date ON leaderboard_entries (daily_date)
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS leaderboard_rate_limits (
      ip TEXT PRIMARY KEY,
      window_start BIGINT NOT NULL,
      count INTEGER NOT NULL
    )
  `;
  pgTableReady = true;
}

function normalizeLbSymbol(raw: unknown): LeaderboardSymbol {
  if (
    raw === 'XAUUSD' ||
    raw === 'US100' ||
    raw === 'US500' ||
    raw === 'CN50' ||
    raw === 'BTCUSDT'
  )
    return raw;
  return 'BTCUSDT';
}

function normalizeTraderType(raw: unknown): LeaderboardTraderType {
  return String(raw || '').toUpperCase() === 'AI' ? 'AI' : 'HUMAN';
}

function mapPgRow(r: Record<string, unknown>): LeaderboardEntry {
  return {
    id: String(r.id),
    username: String(r.username),
    traderType: normalizeTraderType(r.trader_type),
    aiModel: r.ai_model ? String(r.ai_model) : undefined,
    symbol: normalizeLbSymbol(r.symbol),
    mode: r.mode === 'SCENARIO' ? 'SCENARIO' : 'RANDOM',
    scenarioId: r.scenario_id ? String(r.scenario_id) : undefined,
    sessionLabel: String(r.session_label),
    durationDays: Number(r.duration_days),
    returnPct: Number(r.return_pct),
    netPnl: Number(r.net_pnl),
    maxDrawdownPct: Number(r.max_drawdown_pct),
    winRatePct: Number(r.win_rate_pct),
    payoffRatio: Number(r.payoff_ratio),
    closedTradeCount: Number(r.closed_trade_count),
    totalExecutions: Number(r.total_executions),
    calmarScore: Number(r.calmar_score),
    submittedAt: Number(r.submitted_at),
    dailyDate: r.daily_date ? String(r.daily_date) : undefined,
    hasReplay: Boolean(r.has_replay),
  };
}

async function redisCommand<T = unknown>(
  creds: { url: string; token: string },
  args: (string | number)[]
): Promise<T> {
  const resp = await fetch(creds.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!resp.ok) {
    throw new Error(`Redis REST HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as { result: T; error?: string };
  if (data.error) {
    throw new Error(`Redis error: ${data.error}`);
  }
  return data.result;
}

function sortEntries(entries: LeaderboardEntry[], sortBy: string): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (sortBy === 'calmar') {
      if (b.calmarScore !== a.calmarScore) return b.calmarScore - a.calmarScore;
      return b.returnPct - a.returnPct;
    }
    if (b.returnPct !== a.returnPct) return b.returnPct - a.returnPct;
    return a.maxDrawdownPct - b.maxDrawdownPct;
  });
}

function resolveMinSubmittedAt(rawWindow: string): number | null {
  const w = String(rawWindow || '').trim().toUpperCase();
  const dayMs = 24 * 60 * 60 * 1000;
  if (w === '7D') return Date.now() - 7 * dayMs;
  if (w === '30D') return Date.now() - 30 * dayMs;
  if (w === '6M' || w === '180D') return Date.now() - 180 * dayMs;
  return null;
}

function normalizeDailyDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  return trimmed;
}

function isRecentDailyDate(dateKey: string): boolean {
  const ts = Date.parse(`${dateKey}T00:00:00Z`);
  if (!Number.isFinite(ts)) return false;
  const diffDays = (Date.now() - ts) / 86400000;
  // Allow yesterday through tomorrow UTC to accommodate sessions straddling UTC midnight
  return diffDays >= -1.1 && diffDays <= 2.5;
}

function deduplicateBestDaily(entries: LeaderboardEntry[], sortBy: string): LeaderboardEntry[] {
  const bestByTrader = new Map<string, LeaderboardEntry>();
  const sorted = sortEntries(entries, sortBy);
  for (const e of sorted) {
    const key = `${e.username.toLowerCase()}::${normalizeTraderType(e.traderType)}`;
    if (!bestByTrader.has(key)) {
      bestByTrader.set(key, e);
    }
  }
  return Array.from(bestByTrader.values());
}

async function queryEntries(params: {
  symbol: string;
  mode: string;
  scenarioId: string;
  traderType: string;
  window: string;
  dailyDate: string;
  sortBy: string;
  limit: number;
  offset: number;
}): Promise<{
  entries: LeaderboardEntry[];
  totalCount: number;
  dailyAttemptsCount?: number;
  storage: BackendStorageKind;
}> {
  const symFilter =
    params.symbol === 'BTCUSDT' ||
    params.symbol === 'XAUUSD' ||
    params.symbol === 'US100' ||
    params.symbol === 'US500' ||
    params.symbol === 'CN50'
      ? params.symbol
      : null;
  const traderTypeFilter =
    params.traderType === 'HUMAN' || params.traderType === 'AI' ? params.traderType : null;
  const dailyDateFilter = normalizeDailyDate(params.dailyDate);
  const minSubmittedAt = dailyDateFilter ? null : resolveMinSubmittedAt(params.window);

  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    const sql = neon(pgUrl);
    await ensurePgTable(sql);

    if (dailyDateFilter) {
      const attemptRows = (await sql`
        SELECT COUNT(*)::int AS attempts
        FROM leaderboard_entries
        WHERE daily_date = ${dailyDateFilter}
      `) as Record<string, unknown>[];
      const dailyAttemptsCount = Number(attemptRows[0]?.attempts ?? 0);

      const uniqueRows = (await sql`
        SELECT COUNT(*)::int AS cnt
        FROM (
          SELECT DISTINCT LOWER(username) AS u, trader_type
          FROM leaderboard_entries
          WHERE daily_date = ${dailyDateFilter}
            AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
        ) sub
      `) as Record<string, unknown>[];

      const rows = (
        params.sortBy === 'calmar'
          ? await sql`
              WITH best_daily AS (
                SELECT DISTINCT ON (LOWER(username), trader_type)
                  id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
                  return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
                  closed_trade_count, total_executions, calmar_score, submitted_at, daily_date,
                  (replay_tape IS NOT NULL) AS has_replay
                FROM leaderboard_entries
                WHERE daily_date = ${dailyDateFilter}
                  AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
                ORDER BY LOWER(username), trader_type, calmar_score DESC, return_pct DESC
              )
              SELECT * FROM best_daily
              ORDER BY calmar_score DESC, return_pct DESC
              LIMIT ${params.limit}
              OFFSET ${params.offset}
            `
          : await sql`
              WITH best_daily AS (
                SELECT DISTINCT ON (LOWER(username), trader_type)
                  id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
                  return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
                  closed_trade_count, total_executions, calmar_score, submitted_at, daily_date,
                  (replay_tape IS NOT NULL) AS has_replay
                FROM leaderboard_entries
                WHERE daily_date = ${dailyDateFilter}
                  AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
                ORDER BY LOWER(username), trader_type, return_pct DESC, max_drawdown_pct ASC
              )
              SELECT * FROM best_daily
              ORDER BY return_pct DESC, max_drawdown_pct ASC
              LIMIT ${params.limit}
              OFFSET ${params.offset}
            `
      ) as Record<string, unknown>[];

      return {
        entries: rows.map(mapPgRow),
        totalCount: Number(uniqueRows[0]?.cnt ?? rows.length),
        dailyAttemptsCount,
        storage: 'postgres',
      };
    }

    const modeFilter =
      params.mode === 'RANDOM' || params.mode === 'SCENARIO' ? params.mode : null;
    const scFilter = modeFilter === 'SCENARIO' && params.scenarioId ? params.scenarioId : null;

    const countRows = (await sql`
      SELECT COUNT(*)::int AS cnt
      FROM leaderboard_entries
      WHERE (${symFilter}::text IS NULL OR symbol = ${symFilter})
        AND (${modeFilter}::text IS NULL OR mode = ${modeFilter})
        AND (${scFilter}::text IS NULL OR scenario_id = ${scFilter})
        AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
        AND (${minSubmittedAt}::bigint IS NULL OR submitted_at >= ${minSubmittedAt})
    `) as Record<string, unknown>[];

    const rows = (
      params.sortBy === 'calmar'
        ? await sql`
            SELECT
              id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
              return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
              closed_trade_count, total_executions, calmar_score, submitted_at, daily_date,
              (replay_tape IS NOT NULL) AS has_replay
            FROM leaderboard_entries
            WHERE (${symFilter}::text IS NULL OR symbol = ${symFilter})
              AND (${modeFilter}::text IS NULL OR mode = ${modeFilter})
              AND (${scFilter}::text IS NULL OR scenario_id = ${scFilter})
              AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
              AND (${minSubmittedAt}::bigint IS NULL OR submitted_at >= ${minSubmittedAt})
            ORDER BY calmar_score DESC, return_pct DESC
            LIMIT ${params.limit}
            OFFSET ${params.offset}
          `
        : await sql`
            SELECT
              id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
              return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
              closed_trade_count, total_executions, calmar_score, submitted_at, daily_date,
              (replay_tape IS NOT NULL) AS has_replay
            FROM leaderboard_entries
            WHERE (${symFilter}::text IS NULL OR symbol = ${symFilter})
              AND (${modeFilter}::text IS NULL OR mode = ${modeFilter})
              AND (${scFilter}::text IS NULL OR scenario_id = ${scFilter})
              AND (${traderTypeFilter}::text IS NULL OR trader_type = ${traderTypeFilter})
              AND (${minSubmittedAt}::bigint IS NULL OR submitted_at >= ${minSubmittedAt})
            ORDER BY return_pct DESC, max_drawdown_pct ASC
            LIMIT ${params.limit}
            OFFSET ${params.offset}
          `
    ) as Record<string, unknown>[];

    return {
      entries: rows.map(mapPgRow),
      totalCount: Number(countRows[0]?.cnt ?? rows.length),
      storage: 'postgres',
    };
  }

  const redis = getRedisCreds();
  let all: LeaderboardEntry[] = [];
  let storage: BackendStorageKind = 'memory';

  if (redis) {
    storage = 'redis';
    const rawList = await redisCommand<string[]>(redis, ['HVALS', HASH_KEY]);
    if (Array.isArray(rawList)) {
      for (const raw of rawList) {
        try {
          const parsed = JSON.parse(raw) as Partial<LeaderboardEntry>;
          all.push({
            ...(parsed as LeaderboardEntry),
            traderType: normalizeTraderType(parsed.traderType),
            symbol: normalizeLbSymbol(parsed.symbol),
          });
        } catch {
          // skip malformed
        }
      }
    }
  } else {
    all = Array.from(memoryStore.values());
  }

  if (dailyDateFilter) {
    const dailyAll = all.filter((e) => e.dailyDate === dailyDateFilter);
    const dailyAttemptsCount = dailyAll.length;
    const byTraderType = traderTypeFilter
      ? dailyAll.filter((e) => normalizeTraderType(e.traderType) === traderTypeFilter)
      : dailyAll;
    const best = deduplicateBestDaily(byTraderType, params.sortBy);
    return {
      entries: best.slice(params.offset, params.offset + params.limit),
      totalCount: best.length,
      dailyAttemptsCount,
      storage,
    };
  }

  let filtered = all;
  if (symFilter) {
    filtered = filtered.filter((e) => normalizeLbSymbol(e.symbol) === symFilter);
  }
  if (traderTypeFilter) {
    filtered = filtered.filter((e) => normalizeTraderType(e.traderType) === traderTypeFilter);
  }
  if (minSubmittedAt !== null) {
    filtered = filtered.filter((e) => Number(e.submittedAt || 0) >= minSubmittedAt);
  }
  if (params.mode === 'RANDOM') {
    filtered = filtered.filter((e) => e.mode === 'RANDOM');
  } else if (params.mode === 'SCENARIO') {
    filtered = filtered.filter((e) => e.mode === 'SCENARIO');
    if (params.scenarioId) {
      filtered = filtered.filter((e) => e.scenarioId === params.scenarioId);
    }
  }

  return {
    entries: sortEntries(filtered, params.sortBy).slice(params.offset, params.offset + params.limit),
    totalCount: filtered.length,
    storage,
  };
}

async function queryReplayTape(
  entryId: string
): Promise<{ entry: LeaderboardEntry; replayTape: StoredReplayTape } | null> {
  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    const sql = neon(pgUrl);
    await ensurePgTable(sql);
    const rows = (await sql`
      SELECT
        id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
        return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
        closed_trade_count, total_executions, calmar_score, submitted_at, daily_date,
        (replay_tape IS NOT NULL) AS has_replay,
        replay_tape
      FROM leaderboard_entries
      WHERE id = ${entryId}
      LIMIT 1
    `) as Record<string, unknown>[];
    if (rows.length === 0 || !rows[0].replay_tape) return null;
    const rawTape = rows[0].replay_tape;
    const tape =
      typeof rawTape === 'string'
        ? (JSON.parse(rawTape) as StoredReplayTape)
        : (rawTape as StoredReplayTape);
    return { entry: mapPgRow(rows[0]), replayTape: tape };
  }

  const memEntry = memoryStore.get(entryId);
  const memTape = memoryReplayStore.get(entryId);
  if (memEntry && memTape) {
    return { entry: memEntry, replayTape: memTape };
  }
  return null;
}

async function countDistinctDailyAttempts(
  username: string,
  traderType: LeaderboardTraderType,
  dailyDate: string,
  excludeSessionId: string
): Promise<number> {
  const lowerName = username.toLowerCase();
  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    const sql = neon(pgUrl);
    await ensurePgTable(sql);
    const rows = (await sql`
      SELECT COUNT(*)::int AS cnt
      FROM leaderboard_entries
      WHERE daily_date = ${dailyDate}
        AND LOWER(username) = ${lowerName}
        AND trader_type = ${traderType}
        AND id <> ${excludeSessionId}
    `) as Record<string, unknown>[];
    return Number(rows[0]?.cnt ?? 0);
  }

  const redis = getRedisCreds();
  if (redis) {
    const rawList = await redisCommand<string[]>(redis, ['HVALS', HASH_KEY]);
    let cnt = 0;
    if (Array.isArray(rawList)) {
      for (const raw of rawList) {
        try {
          const e = JSON.parse(raw) as LeaderboardEntry;
          if (
            e.dailyDate === dailyDate &&
            e.id !== excludeSessionId &&
            e.username.toLowerCase() === lowerName &&
            normalizeTraderType(e.traderType) === traderType
          ) {
            cnt += 1;
          }
        } catch {
          // ignore
        }
      }
    }
    return cnt;
  }

  let cnt = 0;
  for (const e of memoryStore.values()) {
    if (
      e.dailyDate === dailyDate &&
      e.id !== excludeSessionId &&
      e.username.toLowerCase() === lowerName &&
      normalizeTraderType(e.traderType) === traderType
    ) {
      cnt += 1;
    }
  }
  return cnt;
}

export async function upsertLeaderboardEntryFromServer(
  entry: LeaderboardEntry,
  replayTape?: StoredReplayTape | null
): Promise<{
  rank: number;
  totalCount: number;
  dailyRank?: number;
  dailyTotalCount?: number;
  storage: BackendStorageKind;
}> {
  return upsertEntry(entry, replayTape);
}

async function upsertEntry(
  entry: LeaderboardEntry,
  replayTape?: StoredReplayTape | null
): Promise<{
  rank: number;
  totalCount: number;
  dailyRank?: number;
  dailyTotalCount?: number;
  storage: BackendStorageKind;
}> {
  const normalizedTraderType = normalizeTraderType(entry.traderType);
  const cleanAiModel =
    normalizedTraderType === 'AI' && entry.aiModel
      ? entry.aiModel.replace(/[<>&"'`]/g, '').trim().slice(0, 32)
      : null;
  const cleanDailyDate = normalizeDailyDate(entry.dailyDate);
  const fullEntry: LeaderboardEntry = {
    ...entry,
    traderType: normalizedTraderType,
    aiModel: cleanAiModel ?? undefined,
    dailyDate: cleanDailyDate ?? undefined,
  };

  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    const sql = neon(pgUrl);
    await ensurePgTable(sql);
    const tapeJson = replayTape ? JSON.stringify(replayTape) : null;

    await sql`
      INSERT INTO leaderboard_entries (
        id, username, trader_type, ai_model, symbol, mode, scenario_id, session_label, duration_days,
        return_pct, net_pnl, max_drawdown_pct, win_rate_pct, payoff_ratio,
        closed_trade_count, total_executions, calmar_score, submitted_at, daily_date, replay_tape
      ) VALUES (
        ${fullEntry.id}, ${fullEntry.username}, ${normalizedTraderType}, ${cleanAiModel}, ${fullEntry.symbol}, ${fullEntry.mode}, ${fullEntry.scenarioId ?? null},
        ${fullEntry.sessionLabel}, ${fullEntry.durationDays}, ${fullEntry.returnPct}, ${fullEntry.netPnl},
        ${fullEntry.maxDrawdownPct}, ${fullEntry.winRatePct}, ${fullEntry.payoffRatio},
        ${fullEntry.closedTradeCount}, ${fullEntry.totalExecutions}, ${fullEntry.calmarScore},
        ${fullEntry.submittedAt}, ${cleanDailyDate}, ${tapeJson}::jsonb
      )
      ON CONFLICT (id) DO UPDATE SET
        username = EXCLUDED.username,
        trader_type = EXCLUDED.trader_type,
        ai_model = COALESCE(EXCLUDED.ai_model, leaderboard_entries.ai_model),
        symbol = EXCLUDED.symbol,
        session_label = EXCLUDED.session_label,
        return_pct = EXCLUDED.return_pct,
        net_pnl = EXCLUDED.net_pnl,
        max_drawdown_pct = EXCLUDED.max_drawdown_pct,
        win_rate_pct = EXCLUDED.win_rate_pct,
        payoff_ratio = EXCLUDED.payoff_ratio,
        closed_trade_count = EXCLUDED.closed_trade_count,
        total_executions = EXCLUDED.total_executions,
        calmar_score = EXCLUDED.calmar_score,
        submitted_at = EXCLUDED.submitted_at,
        daily_date = COALESCE(EXCLUDED.daily_date, leaderboard_entries.daily_date),
        replay_tape = COALESCE(EXCLUDED.replay_tape, leaderboard_entries.replay_tape)
    `;

    const rankRows = (await sql`
      SELECT
        (SELECT COUNT(*)::int FROM leaderboard_entries WHERE trader_type = ${normalizedTraderType} AND return_pct > ${fullEntry.returnPct}) + 1 AS rank,
        (SELECT COUNT(*)::int FROM leaderboard_entries WHERE trader_type = ${normalizedTraderType}) AS total
    `) as Record<string, unknown>[];

    let dailyRank: number | undefined;
    let dailyTotalCount: number | undefined;
    if (cleanDailyDate) {
      const dailyRankRows = (await sql`
        WITH best_daily AS (
          SELECT DISTINCT ON (LOWER(username), trader_type)
            LOWER(username) AS uname, trader_type, return_pct
          FROM leaderboard_entries
          WHERE daily_date = ${cleanDailyDate}
          ORDER BY LOWER(username), trader_type, return_pct DESC, max_drawdown_pct ASC
        ),
        me AS (
          SELECT return_pct FROM best_daily
          WHERE uname = LOWER(${fullEntry.username}) AND trader_type = ${normalizedTraderType}
          LIMIT 1
        )
        SELECT
          (SELECT COUNT(*)::int FROM best_daily WHERE return_pct > COALESCE((SELECT return_pct FROM me), ${fullEntry.returnPct})) + 1 AS d_rank,
          (SELECT COUNT(*)::int FROM best_daily) AS d_total
      `) as Record<string, unknown>[];
      dailyRank = Number(dailyRankRows[0]?.d_rank ?? 1);
      dailyTotalCount = Number(dailyRankRows[0]?.d_total ?? 1);
    }

    // Prevent unbounded free-tier table growth if spammed: prune lowest-return tail above cap
    const totalCount = Number(rankRows[0]?.total ?? 1);
    if (totalCount > MAX_STORED_ENTRIES + 50) {
      await sql`
        DELETE FROM leaderboard_entries
        WHERE id IN (
          SELECT id FROM leaderboard_entries
          ORDER BY return_pct DESC, max_drawdown_pct ASC
          OFFSET ${MAX_STORED_ENTRIES}
        )
      `;
    }

    return {
      rank: Number(rankRows[0]?.rank ?? 1),
      totalCount: Math.min(totalCount, MAX_STORED_ENTRIES),
      dailyRank,
      dailyTotalCount,
      storage: 'postgres',
    };
  }

  const redis = getRedisCreds();
  if (redis) {
    await redisCommand(redis, ['HSET', HASH_KEY, fullEntry.id, JSON.stringify(fullEntry)]);
    const count = await redisCommand<number>(redis, ['HLEN', HASH_KEY]);
    const rawList = await redisCommand<string[]>(redis, ['HVALS', HASH_KEY]);
    const all: LeaderboardEntry[] = [];
    if (Array.isArray(rawList)) {
      for (const raw of rawList) {
        try {
          all.push(JSON.parse(raw) as LeaderboardEntry);
        } catch {
          // ignore
        }
      }
    }
    const sorted = sortEntries(all, 'return');
    if (count > MAX_STORED_ENTRIES) {
      const toRemove = sorted.slice(MAX_STORED_ENTRIES).map((e) => e.id);
      if (toRemove.length > 0) {
        await redisCommand(redis, ['HDEL', HASH_KEY, ...toRemove]);
      }
    }
    const rank = sorted.findIndex((e) => e.id === fullEntry.id) + 1;
    let dailyRank: number | undefined;
    let dailyTotalCount: number | undefined;
    if (cleanDailyDate) {
      const best = deduplicateBestDaily(
        all.filter((e) => e.dailyDate === cleanDailyDate),
        'return'
      );
      const myKey = `${fullEntry.username.toLowerCase()}::${normalizedTraderType}`;
      const idx = best.findIndex(
        (e) => `${e.username.toLowerCase()}::${normalizeTraderType(e.traderType)}` === myKey
      );
      dailyRank = idx >= 0 ? idx + 1 : best.length;
      dailyTotalCount = best.length;
    }
    return {
      rank: rank > 0 ? rank : sorted.length,
      totalCount: sorted.length,
      dailyRank,
      dailyTotalCount,
      storage: 'redis',
    };
  }

  memoryStore.set(fullEntry.id, {
    ...fullEntry,
    hasReplay: Boolean(replayTape || memoryReplayStore.has(fullEntry.id)),
  });
  if (replayTape) {
    memoryReplayStore.set(fullEntry.id, replayTape);
  }
  const allMem = Array.from(memoryStore.values());
  const sameBucket = allMem.filter(
    (e) => normalizeTraderType(e.traderType) === normalizedTraderType
  );
  const sorted = sortEntries(sameBucket, 'return');
  const rank = sorted.findIndex((e) => e.id === fullEntry.id) + 1;
  let dailyRank: number | undefined;
  let dailyTotalCount: number | undefined;
  if (cleanDailyDate) {
    const best = deduplicateBestDaily(
      allMem.filter((e) => e.dailyDate === cleanDailyDate),
      'return'
    );
    const myKey = `${fullEntry.username.toLowerCase()}::${normalizedTraderType}`;
    const idx = best.findIndex(
      (e) => `${e.username.toLowerCase()}::${normalizeTraderType(e.traderType)}` === myKey
    );
    dailyRank = idx >= 0 ? idx + 1 : best.length;
    dailyTotalCount = best.length;
  }
  return {
    rank: rank > 0 ? rank : sorted.length,
    totalCount: sorted.length,
    dailyRank,
    dailyTotalCount,
    storage: 'memory',
  };
}

async function checkRateLimit(ip: string): Promise<boolean> {
  const pgUrl = getPostgresUrl();
  if (pgUrl) {
    try {
      const sql = neon(pgUrl);
      await ensurePgTable(sql);
      const now = Date.now();
      const rows = (await sql`
        INSERT INTO leaderboard_rate_limits (ip, window_start, count)
        VALUES (${ip}, ${now}, 1)
        ON CONFLICT (ip) DO UPDATE SET
          count = CASE
            WHEN ${now} - leaderboard_rate_limits.window_start > 60000 THEN 1
            ELSE leaderboard_rate_limits.count + 1
          END,
          window_start = CASE
            WHEN ${now} - leaderboard_rate_limits.window_start > 60000 THEN ${now}
            ELSE leaderboard_rate_limits.window_start
          END
        RETURNING count
      `) as Record<string, unknown>[];
      return Number(rows[0]?.count ?? 1) <= 2;
    } catch {
      // Fallback to memory rate limit if DB hiccups
    }
  }

  const redis = getRedisCreds();
  if (redis) {
    const key = `trader_trainer:rl:${ip}`;
    const count = await redisCommand<number>(redis, ['INCR', key]);
    if (count === 1) {
      await redisCommand(redis, ['EXPIRE', key, 60]);
    }
    return count <= 2;
  }
  const now = Date.now();
  const existing = memoryRateLimits.get(ip);
  if (!existing || now > existing.resetAt) {
    memoryRateLimits.set(ip, { count: 1, resetAt: now + 60000 });
    return true;
  }
  existing.count += 1;
  return existing.count <= 2;
}

function isSameOriginPost(request: Request): boolean {
  const reqUrl = new URL(request.url);
  const reqHost = reqUrl.host.toLowerCase();
  const isLocal =
    reqUrl.hostname === 'localhost' ||
    reqUrl.hostname === '127.0.0.1';

  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');

  const matchesHost = (raw: string): boolean => {
    try {
      return new URL(raw).host.toLowerCase() === reqHost;
    } catch {
      return false;
    }
  };

  if (origin) return matchesHost(origin);
  if (referer) return matchesHost(referer);
  // In production, block headerless cross-site POSTs (allow local unit tests)
  return isLocal;
}

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
}

function sanitizeReplayTape(raw: unknown): StoredReplayTape | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const startTime = Number(obj.startTime);
  const endTime = Number(obj.endTime);
  const settledAt = Number(obj.settledAt);
  const initialCapital = Number(obj.initialCapital);
  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    !Number.isFinite(settledAt) ||
    !Number.isFinite(initialCapital) ||
    startTime <= 0 ||
    endTime <= startTime ||
    initialCapital <= 0
  ) {
    return null;
  }

  const allowedActions = new Set([
    'OPEN',
    'ADD',
    'PARTIAL_CLOSE',
    'CLOSE',
    'REVERSE',
    'TP',
    'SL',
    'LIQUIDATION',
  ]);
  const allowedDrawTypes = new Set([
    'hline',
    'trendline',
    'rr_long',
    'rr_short',
    'rect',
    'fib',
    'note',
  ]);
  const allowedTfs = new Set(['1m', '5m', '15m', '1h', '4h', '1d', '1w']);

  const rawTrades = Array.isArray(obj.trades) ? obj.trades.slice(0, 300) : [];
  const trades: StoredReplayTape['trades'] = [];
  for (const item of rawTrades) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const action = typeof t.a === 'string' && allowedActions.has(t.a) ? t.a : null;
    const side = t.s === 'LONG' || t.s === 'SHORT' ? t.s : null;
    const ts = Number(t.t);
    const price = Number(t.p);
    const qty = Number(t.q);
    if (!action || !side || !Number.isFinite(ts) || !Number.isFinite(price) || !Number.isFinite(qty)) {
      continue;
    }
    const ps = t.ps === 'LONG' || t.ps === 'SHORT' ? t.ps : undefined;
    trades.push({
      t: Math.round(ts),
      a: action,
      s: side,
      ...(ps ? { ps } : {}),
      p: Number(price.toFixed(4)),
      q: Number(qty.toFixed(6)),
      f: Number((Number.isFinite(Number(t.f)) ? Number(t.f) : 0).toFixed(4)),
      rp: Number((Number.isFinite(Number(t.rp)) ? Number(t.rp) : 0).toFixed(2)),
      gp: Number((Number.isFinite(Number(t.gp)) ? Number(t.gp) : 0).toFixed(2)),
      ba: Number((Number.isFinite(Number(t.ba)) ? Number(t.ba) : initialCapital).toFixed(2)),
    });
  }
  if (trades.length === 0) return null;

  const rawDrawings = Array.isArray(obj.drawings) ? obj.drawings.slice(0, 40) : [];
  const drawings: StoredReplayTape['drawings'] = [];
  for (const item of rawDrawings) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    if (typeof d.ty !== 'string' || !allowedDrawTypes.has(d.ty) || !Array.isArray(d.pts)) continue;
    const pts: { t: number; p: number }[] = [];
    for (const pt of d.pts.slice(0, 4)) {
      if (!pt || typeof pt !== 'object') continue;
      const pObj = pt as Record<string, unknown>;
      const ptT = Number(pObj.t);
      const ptP = Number(pObj.p);
      if (Number.isFinite(ptT) && Number.isFinite(ptP)) {
        pts.push({ t: Math.round(ptT), p: Number(ptP.toFixed(4)) });
      }
    }
    if (pts.length === 0) continue;
    drawings.push({
      ty: d.ty,
      pts,
      c: typeof d.c === 'string' ? d.c.slice(0, 24) : '#38bdf8',
      ...(d.er === true ? { er: true } : {}),
      ...(typeof d.lb === 'string' && d.lb.trim()
        ? { lb: d.lb.replace(/[<>&]/g, '').trim().slice(0, 48) }
        : {}),
    });
  }

  const rawEquity = Array.isArray(obj.equity) ? obj.equity.slice(0, 120) : [];
  const equity: StoredReplayTape['equity'] = [];
  for (const item of rawEquity) {
    if (!item || typeof item !== 'object') continue;
    const eq = item as Record<string, unknown>;
    const eqT = Number(eq.t);
    const eqV = Number(eq.e);
    if (Number.isFinite(eqT) && Number.isFinite(eqV)) {
      equity.push({ t: Math.round(eqT), e: Number(eqV.toFixed(2)) });
    }
  }

  const dataSource =
    obj.dataSource === 'BINANCE' || obj.dataSource === 'DUKASCOPY'
      ? obj.dataSource
      : 'SYNTHETIC_FALLBACK';

  const sanitized: StoredReplayTape = {
    v: 1,
    startTime: Math.round(startTime),
    endTime: Math.round(endTime),
    settledAt: Math.round(settledAt),
    dataSource,
    initialCapital: Number(initialCapital.toFixed(2)),
    positionMode: obj.positionMode === 'ONE_WAY' ? 'ONE_WAY' : 'HEDGE',
    marginMode: obj.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
    defaultTimeframe:
      typeof obj.defaultTimeframe === 'string' && allowedTfs.has(obj.defaultTimeframe)
        ? obj.defaultTimeframe
        : '15m',
    trades,
    drawings,
    equity,
  };

  if (JSON.stringify(sanitized).length > 48000) {
    return null;
  }
  return sanitized;
}

function verifyReplayTapeIntegrity(
  entry: LeaderboardEntry,
  tape: StoredReplayTape
): string | null {
  if (entry.totalExecutions <= 300 && tape.trades.length !== entry.totalExecutions) {
    return '成交明细数量与统计不一致，核验未通过';
  }

  let prevTime = 0;
  for (const tr of tape.trades) {
    if (tr.p <= 0 || tr.q <= 0 || tr.f < 0) {
      return '成交价格或数量异常，核验未通过';
    }
    if (tr.t < tape.startTime - 120 || tr.t > tape.endTime + 120) {
      return '成交时间超出本局历史区间，核验未通过';
    }
    if (prevTime > 0 && tr.t < prevTime) {
      return '成交时间序列异常，核验未通过';
    }
    prevTime = tr.t;
  }

  // Verify returnPct mathematically matches netPnl / initialCapital
  const expectedReturnPct = (entry.netPnl / tape.initialCapital) * 100;
  if (Math.abs(expectedReturnPct - entry.returnPct) > 0.35) {
    return '收益率与净盈亏不一致，核验未通过';
  }

  // Verify terminal recorded equity aligns with reported final equity
  if (tape.equity.length >= 2) {
    const lastEq = tape.equity[tape.equity.length - 1].e;
    const reportedFinalEq = tape.initialCapital + entry.netPnl;
    const tolerance = Math.max(25, Math.abs(reportedFinalEq) * 0.02);
    if (Math.abs(lastEq - reportedFinalEq) > tolerance) {
      return '净值曲线与结算净值不一致，核验未通过';
    }
  }

  return null;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const replayId = (url.searchParams.get('replayId') || '').trim().slice(0, 64);
    if (replayId) {
      const found = await queryReplayTape(replayId);
      if (!found) {
        return jsonResponse({ ok: false, error: '该条榜单记录暂未收录回放录像' }, 404);
      }
      return jsonResponse({
        ok: true,
        entry: found.entry,
        replayTape: found.replayTape,
      });
    }

    const symbol = (url.searchParams.get('symbol') || 'ALL').toUpperCase();
    const mode = url.searchParams.get('mode') || 'ALL';
    const scenarioId = url.searchParams.get('scenarioId') || '';
    const traderType = (url.searchParams.get('traderType') || 'ALL').toUpperCase();
    const timeWindow = (url.searchParams.get('window') || 'ALL').toUpperCase();
    const dailyDate = (url.searchParams.get('dailyDate') || '').trim();
    const sortBy = url.searchParams.get('sort') || 'return';
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
    const offset = (page - 1) * limit;

    const result = await queryEntries({
      symbol,
      mode,
      scenarioId,
      traderType,
      window: timeWindow,
      dailyDate,
      sortBy,
      limit,
      offset,
    });
    return jsonResponse({
      ok: true,
      storage: result.storage,
      totalCount: result.totalCount,
      ...(result.dailyAttemptsCount !== undefined
        ? { dailyAttemptsCount: result.dailyAttemptsCount }
        : {}),
      page,
      limit,
      entries: result.entries,
    });
  } catch (err) {
    console.error('GET /api/leaderboard failed:', err);
    return jsonResponse({ ok: false, error: '排行榜读取失败，请稍后重试' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isSameOriginPost(request)) {
      return jsonResponse({ ok: false, error: '非法来源请求，请在官方站点提交成绩' }, 403);
    }

    const ip =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      'unknown';

    const allowed = await checkRateLimit(ip);
    if (!allowed) {
      return jsonResponse({ ok: false, error: '提交过于频繁，请 1 分钟后再试' }, 429);
    }

    const body = (await request.json()) as Partial<LeaderboardEntry> & { replayTape?: unknown };
    const username = sanitizeUsername(body.username);
    if (username.length < 2) {
      return jsonResponse({ ok: false, error: '用户名长度需在 2~20 个字符之间' }, 400);
    }

    const id =
      typeof body.id === 'string' && body.id.length >= 4 && body.id.length <= 64 ? body.id : '';
    if (!id) {
      return jsonResponse({ ok: false, error: '无效的训练会话 ID' }, 400);
    }

    const totalExecutions = Number(body.totalExecutions);
    const closedTradeCount = Number(body.closedTradeCount);
    const returnPct = Number(body.returnPct);
    const netPnl = Number(body.netPnl);
    const maxDrawdownPct = Number(body.maxDrawdownPct);
    const winRatePct = Number(body.winRatePct);
    const payoffRatio = Number.isFinite(Number(body.payoffRatio))
      ? Math.min(99.99, Math.max(0, Number(body.payoffRatio)))
      : 0;
    const durationDays = Math.min(35, Math.max(1, Math.round(Number(body.durationDays) || 7)));

    if (!Number.isFinite(totalExecutions) || totalExecutions < 1 || totalExecutions > 50000) {
      return jsonResponse({ ok: false, error: '成交笔数无效（需在 1~50,000 之间）' }, 400);
    }
    if (!Number.isFinite(closedTradeCount) || closedTradeCount < 0 || closedTradeCount > totalExecutions) {
      return jsonResponse({ ok: false, error: '平仓笔数异常' }, 400);
    }
    if (!Number.isFinite(returnPct) || returnPct < -100 || returnPct > 1000000) {
      return jsonResponse({ ok: false, error: '收益率数值超出合理范围' }, 400);
    }
    if (!Number.isFinite(netPnl) || netPnl < -100000 || netPnl > 100000000) {
      return jsonResponse({ ok: false, error: '净盈亏数值超出合理范围' }, 400);
    }
    if (!Number.isFinite(maxDrawdownPct) || maxDrawdownPct < 0 || maxDrawdownPct > 100) {
      return jsonResponse({ ok: false, error: '最大回撤数值无效' }, 400);
    }

    const symbol = normalizeLbSymbol(body.symbol);
    const mode: 'RANDOM' | 'SCENARIO' = body.mode === 'SCENARIO' ? 'SCENARIO' : 'RANDOM';
    const sessionLabel =
      typeof body.sessionLabel === 'string'
        ? body.sessionLabel.replace(/[<>&]/g, '').trim().slice(0, 48)
        : `${symbol} Replay`;
    const scenarioId =
      mode === 'SCENARIO' && typeof body.scenarioId === 'string'
        ? body.scenarioId.slice(0, 40)
        : undefined;
    const rawDailyDate = normalizeDailyDate(body.dailyDate);
    const dailyDate = rawDailyDate && isRecentDailyDate(rawDailyDate) ? rawDailyDate : undefined;

    if (dailyDate) {
      const expectedDaily = getServerDailyChallengeForDate(dailyDate);
      if (symbol !== expectedDaily.symbol || scenarioId !== expectedDaily.id) {
        return jsonResponse(
          { ok: false, error: '每日挑战标的或剧本与当日官方题目不匹配，核验未通过' },
          400
        );
      }
      const priorDailyAttempts = await countDistinctDailyAttempts(username, 'HUMAN', dailyDate, id);
      if (priorDailyAttempts >= SERVER_DAILY_MAX_ATTEMPTS) {
        return jsonResponse(
          { ok: false, error: `今日挑战每日最多提交 ${SERVER_DAILY_MAX_ATTEMPTS} 次成绩` },
          400
        );
      }
    }

    const calmarScore = Number((returnPct / Math.max(1, maxDrawdownPct)).toFixed(2));

    const entry: LeaderboardEntry = {
      id,
      username,
      traderType: 'HUMAN',
      symbol,
      mode,
      scenarioId,
      sessionLabel,
      durationDays,
      returnPct: Number(returnPct.toFixed(2)),
      netPnl: Number((Number.isFinite(netPnl) ? netPnl : 0).toFixed(2)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
      winRatePct: Number(
        (Number.isFinite(winRatePct) ? Math.min(100, Math.max(0, winRatePct)) : 0).toFixed(1)
      ),
      payoffRatio: Number(payoffRatio.toFixed(2)),
      closedTradeCount: Math.max(
        0,
        Math.round(Number.isFinite(closedTradeCount) ? closedTradeCount : 0)
      ),
      totalExecutions: Math.max(1, Math.round(totalExecutions)),
      calmarScore,
      submittedAt: Date.now(),
      dailyDate,
    };

    const hasRawTape = body.replayTape !== undefined && body.replayTape !== null;
    const replayTape = sanitizeReplayTape(body.replayTape);
    if (hasRawTape) {
      if (!replayTape) {
        return jsonResponse({ ok: false, error: '回放录像格式异常，核验未通过' }, 400);
      }
      if (dailyDate) {
        if (replayTape.positionMode !== 'HEDGE' || Math.abs(replayTape.initialCapital - 10000) > 1) {
          return jsonResponse({ ok: false, error: '每日挑战须遵守统一锁定公平规则（10,000 初始资金 + 双向持仓）' }, 400);
        }
      }
      const integrityErr = verifyReplayTapeIntegrity(entry, replayTape);
      if (integrityErr) {
        return jsonResponse({ ok: false, error: integrityErr }, 400);
      }
    }
    const saved = await upsertEntry(entry, replayTape);

    return jsonResponse({
      ok: true,
      storage: saved.storage,
      entry,
      rank: saved.rank,
      totalCount: saved.totalCount,
      ...(saved.dailyRank !== undefined ? { dailyRank: saved.dailyRank } : {}),
      ...(saved.dailyTotalCount !== undefined ? { dailyTotalCount: saved.dailyTotalCount } : {}),
    });
  } catch (err) {
    console.error('POST /api/leaderboard failed:', err);
    return jsonResponse({ ok: false, error: '提交成绩失败，请稍后重试' }, 500);
  }
}
