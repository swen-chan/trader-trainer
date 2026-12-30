import { MarketSymbol, ReplaySession, ScenarioPreset } from '../types/trading';
import { SCENARIO_PRESETS } from './scenarios';

export const DAILY_MAX_ATTEMPTS = 1;

const DAILY_STORAGE_KEY = 'trader_trainer_daily_attempts_v1';

// Epoch anchor so Challenge #1 begins cleanly around launch (2026-12-30 UTC -> #1 on 2026-12-31)
const DAILY_ISSUE_EPOCH_UTC_MS = Date.UTC(2026, 11, 30);

export interface DailyChallengeInfo {
  /** UTC date key in YYYY-MM-DD */
  dateKey: string;
  /** Sequential issue number (#1, #2, ...) */
  issueNumber: number;
  /** Today's selected historical campaign */
  preset: ScenarioPreset;
  /** Market symbol of today's challenge */
  symbol: MarketSymbol;
  /** Replay duration in calendar days */
  durationDays: number;
}

export interface DailyAttemptSnapshot {
  /** Number of distinct attempts started today (capped at DAILY_MAX_ATTEMPTS) */
  attemptsUsed: number;
  /** Remaining attempts today (0..DAILY_MAX_ATTEMPTS) */
  attemptsRemaining: number;
  /** Whether the user has completed at least 1 attempt today (unlocks scenario title on daily board) */
  hasCompletedToday: boolean;
  /** Active unfinished daily session that can be resumed without spending an extra attempt */
  activeSession: ReplaySession | null;
  /** Best completed return percentage today (if any) */
  bestReturnPct: number | null;
  /** Best completed session id today (if any) */
  bestSessionId: string | null;
  /** Total completed attempts by this user today */
  completedCount: number;
}

interface StoredDailyRecord {
  startedIds: string[];
  completed: {
    sessionId: string;
    returnPct: number;
    completedAt: number;
  }[];
}

type StoredDailyMap = Record<string, StoredDailyRecord>;

/** Format any UTC timestamp (ms) into YYYY-MM-DD */
export function getTodayDailyKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Milliseconds remaining until next 00:00:00 UTC daily reset */
export function getMsUntilNextDailyReset(nowMs: number = Date.now()): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(0, nextMidnight - nowMs);
}

/** Format milliseconds countdown as HH:MM:SS */
export function formatDailyCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Deterministic Mulberry32 PRNG */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic Fisher-Yates permutation of 0..n-1 for a given cycle index */
function buildCycleOrder(n: number, cycle: number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  const rng = mulberry32((cycle * 2654435761) ^ 0x51f29a3b);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/** Parse YYYY-MM-DD into UTC day number since Unix epoch */
function parseDailyKeyToDayIndex(dateKey: string): number {
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  if (!Number.isFinite(ms)) {
    return Math.floor(Date.now() / 86400000);
  }
  return Math.floor(ms / 86400000);
}

/**
 * Deterministically picks the Daily Challenge for any UTC date key (YYYY-MM-DD).
 * Every 30-day cycle visits all 30 curated scenarios without repetition, and avoids
 * repeating the exact same scenario across adjacent cycle boundaries.
 */
export function getDailyChallengeForDate(dateKey: string = getTodayDailyKey()): DailyChallengeInfo {
  const presets = SCENARIO_PRESETS;
  const n = presets.length;
  const dayIndex = parseDailyKeyToDayIndex(dateKey);
  const cycle = Math.floor(dayIndex / n);
  const posInCycle = ((dayIndex % n) + n) % n;

  const order = buildCycleOrder(n, cycle);
  // Prevent exact back-to-back repeat across cycle boundaries
  if (posInCycle < 2 && n > 1) {
    const prevOrder = buildCycleOrder(n, cycle - 1);
    if (order[0] === prevOrder[n - 1]) {
      const tmp = order[0];
      order[0] = order[1];
      order[1] = tmp;
    }
  }

  const preset = presets[order[posInCycle]] ?? presets[0];
  const startMs = Date.parse(`${preset.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${preset.endDate}T00:00:00Z`);
  const durationDays =
    Number.isFinite(startMs) && Number.isFinite(endMs)
      ? Math.max(1, Math.round((endMs - startMs) / 86400000) + 1)
      : 7;

  const epochDay = Math.floor(DAILY_ISSUE_EPOCH_UTC_MS / 86400000);
  const issueNumber = Math.max(1, dayIndex - epochDay);

  return {
    dateKey,
    issueNumber,
    preset,
    symbol: (preset.symbol ?? 'BTCUSDT') as MarketSymbol,
    durationDays,
  };
}

function readStoredMap(): StoredDailyMap {
  try {
    const raw = localStorage.getItem(DAILY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredDailyMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredMap(map: StoredDailyMap): void {
  try {
    // Prune records older than 14 days to keep localStorage tidy
    const keys = Object.keys(map).sort().slice(-14);
    const trimmed: StoredDailyMap = {};
    for (const k of keys) trimmed[k] = map[k];
    localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

/** Record that a Daily Challenge attempt was started for `dateKey` */
export function recordDailyAttemptStart(dateKey: string, sessionId: string): void {
  const map = readStoredMap();
  const cur: StoredDailyRecord = map[dateKey] ?? { startedIds: [], completed: [] };
  if (!cur.startedIds.includes(sessionId)) {
    cur.startedIds.push(sessionId);
  }
  map[dateKey] = cur;
  writeStoredMap(map);
}

/** Record a completed Daily Challenge run for `dateKey` */
export function recordDailyAttemptCompletion(
  dateKey: string,
  sessionId: string,
  returnPct: number
): void {
  const map = readStoredMap();
  const cur: StoredDailyRecord = map[dateKey] ?? { startedIds: [], completed: [] };
  if (!cur.startedIds.includes(sessionId)) {
    cur.startedIds.push(sessionId);
  }
  const existingIdx = cur.completed.findIndex((c) => c.sessionId === sessionId);
  const entry = {
    sessionId,
    returnPct: Number(returnPct.toFixed(2)),
    completedAt: Date.now(),
  };
  if (existingIdx >= 0) {
    cur.completed[existingIdx] = entry;
  } else {
    cur.completed.push(entry);
  }
  map[dateKey] = cur;
  writeStoredMap(map);
}

/**
 * Compute unified Daily Challenge attempt status by merging localStorage history
 * and saved/cloud-synced ReplaySessions so attempts cannot be trivially bypassed
 * by deleting local archives or switching devices while signed in.
 */
export function getDailyAttemptSnapshot(
  dateKey: string,
  savedSessions: ReplaySession[]
): DailyAttemptSnapshot {
  const map = readStoredMap();
  const localRec = map[dateKey] ?? { startedIds: [], completed: [] };

  const sessionIds = new Set<string>(localRec.startedIds);
  const todaySessions = savedSessions.filter((s) => s.dailyChallengeDate === dateKey);
  for (const s of todaySessions) {
    sessionIds.add(s.id);
  }

  // Active unfinished daily session (most recently updated)
  const activeSession =
    todaySessions
      .filter((s) => s.status === 'ACTIVE')
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;

  // Merge completed scores from both localStorage and savedSessions
  const completedMap = new Map<string, number>();
  for (const c of localRec.completed) {
    completedMap.set(c.sessionId, c.returnPct);
  }
  for (const s of todaySessions) {
    if (s.status === 'COMPLETED') {
      const lastEq =
        s.equityHistory.length > 0
          ? s.equityHistory[s.equityHistory.length - 1].equity
          : s.walletBalance;
      const retPct =
        s.initialCapital > 0 ? ((lastEq - s.initialCapital) / s.initialCapital) * 100 : 0;
      if (!completedMap.has(s.id)) {
        completedMap.set(s.id, Number(retPct.toFixed(2)));
      }
    }
  }

  let bestReturnPct: number | null = null;
  let bestSessionId: string | null = null;
  for (const [sid, ret] of completedMap.entries()) {
    if (bestReturnPct === null || ret > bestReturnPct) {
      bestReturnPct = ret;
      bestSessionId = sid;
    }
  }

  const attemptsUsed = Math.min(DAILY_MAX_ATTEMPTS, sessionIds.size);
  const attemptsRemaining = Math.max(0, DAILY_MAX_ATTEMPTS - attemptsUsed);

  return {
    attemptsUsed,
    attemptsRemaining,
    hasCompletedToday: completedMap.size > 0,
    activeSession,
    bestReturnPct,
    bestSessionId,
    completedCount: completedMap.size,
  };
}

/** Losing an unfinished archive consumes the attempt but never counts as a finish. */
export function canWatchDailyReplay(snapshot: DailyAttemptSnapshot, isOwn: boolean): boolean {
  return isOwn || snapshot.hasCompletedToday;
}

/** Strict unified fair rules applied to every Daily Challenge run */
export const DAILY_CHALLENGE_RULES = {
  positionMode: 'HEDGE' as const,
  volatilitySlippageEnabled: true,
  indexedPriceEnabled: true,
  isBlindReveal: true,
  calendarEnabled: false,
  initialCapital: 10000,
};
