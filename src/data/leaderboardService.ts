import { MarketSymbol } from '../types/trading';
import { ReplayTape } from '../utils/replayTape';

export type LeaderboardTraderType = 'HUMAN' | 'AI';
export type LeaderboardTraderFilter = 'ALL' | 'HUMAN' | 'AI';

export interface LeaderboardEntry {
  id: string;
  username: string;
  traderType?: LeaderboardTraderType;
  aiModel?: string;
  symbol?: MarketSymbol;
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
  calmarScore: number;
  submittedAt: number;
  dailyDate?: string;
  hasReplay?: boolean;
}

export type LeaderboardModeFilter = 'ALL' | 'RANDOM' | 'SCENARIO';
export type LeaderboardSymbolFilter = 'ALL' | MarketSymbol;
export type LeaderboardWindow = '7D' | '30D' | '6M';
export type LeaderboardSort = 'return' | 'calmar';
export type LeaderboardStorageSource = 'postgres' | 'redis' | 'memory' | 'local_preview';

export interface LeaderboardQueryResult {
  entries: LeaderboardEntry[];
  totalCount: number;
  dailyAttemptsCount?: number;
  storage: LeaderboardStorageSource;
}

export interface SubmitScorePayload {
  id: string;
  username: string;
  symbol: MarketSymbol;
  mode: 'RANDOM' | 'SCENARIO';
  scenarioId?: string;
  dailyDate?: string;
  sessionLabel: string;
  durationDays: number;
  returnPct: number;
  netPnl: number;
  maxDrawdownPct: number;
  winRatePct: number;
  payoffRatio: number;
  closedTradeCount: number;
  totalExecutions: number;
  /** Optional compact ReplayTape (~3-8 KB) silently recorded for future V1/V2 spectator replay */
  replayTape?: ReplayTape;
}

export interface SubmitScoreResult {
  ok: boolean;
  error?: string;
  rank?: number;
  totalCount?: number;
  dailyRank?: number;
  dailyTotalCount?: number;
  storage?: LeaderboardStorageSource;
  entry?: LeaderboardEntry;
}

const USERNAME_KEY = 'trader_trainer_username_v1';
const LOCAL_LB_KEY = 'trader_trainer_local_lb_v1';

export function loadSavedUsername(): string {
  try {
    return localStorage.getItem(USERNAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveUsername(name: string): void {
  try {
    localStorage.setItem(USERNAME_KEY, name.trim());
  } catch {
    // ignore
  }
}

export function getOrCreateDefaultUsername(): string {
  const saved = loadSavedUsername().replace(/[<>&"'`]/g, '').trim();
  if (saved.length >= 2) return saved.slice(0, 20);
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
  const generated = `Trader#${tag}`;
  saveUsername(generated);
  return generated;
}

/** Clear cached cloud displayName on sign-out and generate a fresh guest handle */
export function resetGuestUsername(): string {
  try {
    localStorage.removeItem(USERNAME_KEY);
  } catch {
    // ignore
  }
  return getOrCreateDefaultUsername();
}

function readLocalEntries(): LeaderboardEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_LB_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as LeaderboardEntry[];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalEntries(entries: LeaderboardEntry[]): void {
  try {
    localStorage.setItem(LOCAL_LB_KEY, JSON.stringify(entries.slice(0, 100)));
  } catch {
    // ignore
  }
}

function sortEntries(entries: LeaderboardEntry[], sort: LeaderboardSort): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (sort === 'calmar') {
      if (b.calmarScore !== a.calmarScore) return b.calmarScore - a.calmarScore;
      return b.returnPct - a.returnPct;
    }
    if (b.returnPct !== a.returnPct) return b.returnPct - a.returnPct;
    return a.maxDrawdownPct - b.maxDrawdownPct;
  });
}

export async function fetchLeaderboard(params: {
  symbol?: LeaderboardSymbolFilter;
  mode: LeaderboardModeFilter;
  scenarioId?: string;
  traderType?: LeaderboardTraderFilter;
  window?: LeaderboardWindow;
  dailyDate?: string;
  sort: LeaderboardSort;
  limit?: number;
  page?: number;
}): Promise<LeaderboardQueryResult> {
  const pageSize = params.limit ?? 50;
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const qs = new URLSearchParams({
    mode: params.mode,
    sort: params.sort,
    limit: String(pageSize),
    page: String(page),
  });
  if (params.symbol && params.symbol !== 'ALL') qs.set('symbol', params.symbol);
  if (params.scenarioId) qs.set('scenarioId', params.scenarioId);
  if (params.traderType && params.traderType !== 'ALL') qs.set('traderType', params.traderType);
  if (params.dailyDate) qs.set('dailyDate', params.dailyDate);
  else if (params.window) qs.set('window', params.window);

  try {
    const resp = await fetch(`/api/leaderboard?${qs.toString()}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) {
      throw new Error('Local dev or API unavailable');
    }
    const data = (await resp.json()) as {
      ok: boolean;
      entries: LeaderboardEntry[];
      totalCount: number;
      dailyAttemptsCount?: number;
      storage: 'postgres' | 'redis' | 'memory';
    };
    if (!data.ok) throw new Error('API returned ok=false');
    return {
      entries: data.entries,
      totalCount: data.totalCount,
      dailyAttemptsCount: data.dailyAttemptsCount,
      storage: data.storage,
    };
  } catch {
    // Local dev preview fallback when running Vite without Vercel Functions
    let list = readLocalEntries();
    if (params.dailyDate) {
      const dailyAll = list.filter((e) => e.dailyDate === params.dailyDate);
      const dailyAttemptsCount = dailyAll.length;
      const filteredDaily =
        params.traderType && params.traderType !== 'ALL'
          ? dailyAll.filter((e) => (e.traderType ?? 'HUMAN') === params.traderType)
          : dailyAll;
      const sortedAll = sortEntries(filteredDaily, params.sort);
      const seen = new Set<string>();
      const best: LeaderboardEntry[] = [];
      for (const item of sortedAll) {
        const key = `${item.username.toLowerCase()}::${item.traderType ?? 'HUMAN'}`;
        if (!seen.has(key)) {
          seen.add(key);
          best.push(item);
        }
      }
      const offset = (page - 1) * pageSize;
      return {
        entries: best.slice(offset, offset + pageSize),
        totalCount: best.length,
        dailyAttemptsCount,
        storage: 'local_preview',
      };
    }
    if (params.traderType && params.traderType !== 'ALL') {
      list = list.filter((e) => (e.traderType ?? 'HUMAN') === params.traderType);
    }
    if (params.window) {
      const days = params.window === '7D' ? 7 : params.window === '30D' ? 30 : 180;
      const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
      list = list.filter((e) => Number(e.submittedAt || 0) >= cutoff);
    }
    if (params.symbol && params.symbol !== 'ALL') {
      list = list.filter((e) => (e.symbol ?? 'BTCUSDT') === params.symbol);
    }
    if (params.mode === 'RANDOM') {
      list = list.filter((e) => e.mode === 'RANDOM');
    } else if (params.mode === 'SCENARIO') {
      list = list.filter((e) => e.mode === 'SCENARIO');
      if (params.scenarioId) {
        list = list.filter((e) => e.scenarioId === params.scenarioId);
      }
    }
    const offset = (page - 1) * pageSize;
    const sorted = sortEntries(list, params.sort).slice(offset, offset + pageSize);
    return {
      entries: sorted,
      totalCount: list.length,
      storage: 'local_preview',
    };
  }
}

export async function fetchLeaderboardReplay(
  entryId: string
): Promise<{ entry: LeaderboardEntry; replayTape: ReplayTape } | null> {
  try {
    const resp = await fetch(`/api/leaderboard?replayId=${encodeURIComponent(entryId)}`);
    const ct = resp.headers.get('content-type') || '';
    if (!resp.ok || !ct.includes('application/json')) return null;
    const data = (await resp.json()) as {
      ok: boolean;
      entry?: LeaderboardEntry;
      replayTape?: ReplayTape;
    };
    if (!data.ok || !data.entry || !data.replayTape) return null;
    return { entry: data.entry, replayTape: data.replayTape };
  } catch {
    return null;
  }
}

export async function submitLeaderboardScore(
  payload: SubmitScorePayload
): Promise<SubmitScoreResult> {
  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
  const cleanName = payload.username.replace(/[<>&"'`]/g, '').trim().slice(0, 20);
  if (cleanName.length < 2) {
    return {
      ok: false,
      error: isEn
        ? 'Enter a trader handle (2–20 characters)'
        : '请输入 2~20 个字符的自定义用户名',
    };
  }
  if (payload.totalExecutions < 1) {
    return {
      ok: false,
      error: isEn
        ? 'Execute at least 1 trade before submitting'
        : '至少需要完成 1 笔成交才能提交上榜',
    };
  }

  saveUsername(cleanName);

  try {
    const resp = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, username: cleanName }),
    });
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      throw new Error('API endpoint not hosted locally');
    }
    const data = (await resp.json()) as SubmitScoreResult;
    if (!resp.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || (isEn ? 'Submission failed, please retry' : '提交失败，请重试'),
      };
    }
    return data;
  } catch {
    // Local Vite dev fallback so user can preview full submission & ranking locally before Vercel deploy
    const calmarScore = Number(
      (payload.returnPct / Math.max(1, payload.maxDrawdownPct)).toFixed(2)
    );
    const entry: LeaderboardEntry = {
      ...payload,
      username: cleanName,
      returnPct: Number(payload.returnPct.toFixed(2)),
      netPnl: Number(payload.netPnl.toFixed(2)),
      maxDrawdownPct: Number(payload.maxDrawdownPct.toFixed(2)),
      winRatePct: Number(payload.winRatePct.toFixed(1)),
      payoffRatio: Number.isFinite(payload.payoffRatio)
        ? Number(Math.min(99.99, payload.payoffRatio).toFixed(2))
        : 0,
      calmarScore,
      submittedAt: Date.now(),
    };
    const existing = readLocalEntries().filter((e) => e.id !== entry.id);
    const next = sortEntries([...existing, entry], 'return');
    writeLocalEntries(next);
    const rank = next.findIndex((e) => e.id === entry.id) + 1;
    let dailyRank: number | undefined;
    let dailyTotalCount: number | undefined;
    if (entry.dailyDate) {
      const dailySorted = sortEntries(
        next.filter((e) => e.dailyDate === entry.dailyDate),
        'return'
      );
      const seen = new Set<string>();
      const bestDaily: LeaderboardEntry[] = [];
      for (const item of dailySorted) {
        const key = `${item.username.toLowerCase()}::${item.traderType ?? 'HUMAN'}`;
        if (!seen.has(key)) {
          seen.add(key);
          bestDaily.push(item);
        }
      }
      const myKey = `${entry.username.toLowerCase()}::${entry.traderType ?? 'HUMAN'}`;
      const idx = bestDaily.findIndex(
        (e) => `${e.username.toLowerCase()}::${e.traderType ?? 'HUMAN'}` === myKey
      );
      dailyRank = idx >= 0 ? idx + 1 : bestDaily.length;
      dailyTotalCount = bestDaily.length;
    }
    return {
      ok: true,
      rank,
      totalCount: next.length,
      dailyRank,
      dailyTotalCount,
      storage: 'local_preview',
      entry,
    };
  }
}
