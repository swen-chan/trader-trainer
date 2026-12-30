import { beforeEach, describe, expect, it } from 'vitest';
import {
  DAILY_CHALLENGE_RULES,
  DAILY_MAX_ATTEMPTS,
  formatDailyCountdown,
  getDailyAttemptSnapshot,
  getDailyChallengeForDate,
  getTodayDailyKey,
  recordDailyAttemptCompletion,
  recordDailyAttemptStart,
} from '../../data/dailyChallenge';
import { SCENARIO_PRESETS } from '../../data/scenarios';
import {
  GET as leaderboardGET,
  POST as leaderboardPOST,
  resetLeaderboardMemoryStoreForTests,
} from '../../../api/leaderboard';
import type { ReplaySession } from '../../types/trading';

function addUtcDays(baseYmd: string, offsetDays: number): string {
  const ms = Date.parse(`${baseYmd}T00:00:00Z`) + offsetDays * 86400000;
  return getTodayDailyKey(ms);
}

describe('Daily Challenge rotation, rules & attempt cap', () => {
  beforeEach(() => {
    resetLeaderboardMemoryStoreForTests();
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it('covers all 30 scenarios in every 30-day cycle without repetition or boundary back-to-back repeats', () => {
    const n = SCENARIO_PRESETS.length;
    expect(n).toBe(30);

    // Check cycle alignment from dayIndex multiple of 30
    const cycle0StartMs = Math.floor(Date.UTC(2026, 11, 31) / (86400000 * n)) * (86400000 * n);
    const startKey = getTodayDailyKey(cycle0StartMs);
    const seenCycle1 = new Set<string>();
    let lastCycle1Id = '';
    for (let i = 0; i < n; i++) {
      const info = getDailyChallengeForDate(addUtcDays(startKey, i));
      seenCycle1.add(info.preset.id);
      if (i === n - 1) lastCycle1Id = info.preset.id;
    }
    expect(seenCycle1.size).toBe(n);

    // Next cycle first day must differ from previous cycle last day
    const nextCycleFirst = getDailyChallengeForDate(addUtcDays(startKey, n));
    expect(nextCycleFirst.preset.id).not.toBe(lastCycle1Id);
  });

  it('is strictly deterministic for the same UTC date and enforces locked fair rules', () => {
    const a = getDailyChallengeForDate('2026-12-31');
    const b = getDailyChallengeForDate('2026-12-31');
    expect(a.preset.id).toBe(b.preset.id);
    expect(a.symbol).toBe(b.symbol);
    expect(a.issueNumber).toBe(b.issueNumber);

    expect(DAILY_CHALLENGE_RULES.positionMode).toBe('HEDGE');
    expect(DAILY_CHALLENGE_RULES.volatilitySlippageEnabled).toBe(true);
    expect(DAILY_CHALLENGE_RULES.indexedPriceEnabled).toBe(true);
    expect(DAILY_CHALLENGE_RULES.isBlindReveal).toBe(true);
    expect(DAILY_MAX_ATTEMPTS).toBe(3);
    expect(formatDailyCountdown((2 * 3600 + 5 * 60 + 9) * 1000)).toBe('02:05:09');
  });

  it('tracks up to 3 attempts/day across savedSessions + localStorage and picks best score', () => {
    const dateKey = '2026-12-31';
    const makeSession = (id: string, status: 'ACTIVE' | 'COMPLETED', finalEquity: number): ReplaySession =>
      ({
        id,
        name: 'Daily Run',
        symbol: 'BTCUSDT',
        dailyChallengeDate: dateKey,
        dailyAttemptNumber: 1,
        startTime: 1700000000,
        endTime: 1700500000,
        currentClock: 1700500000,
        status,
        initialCapital: 10000,
        walletBalance: finalEquity,
        position: null,
        openOrders: [],
        trades: [],
        equityHistory: [{ time: 1700500000, equity: finalEquity, balance: finalEquity, drawdownPct: 0 }],
        peakEquity: Math.max(10000, finalEquity),
        maxDrawdownPct: 2,
        drawings: [],
        pinnedTimeframes: ['15m'],
        layoutMode: 'SINGLE',
        leftTimeframe: '15m',
        rightTimeframe: '4h',
        indicators: { showVolume: true, maList: [] },
        autoPause: { onOrderFill: true, onTpSl: true, onPriceAlert: true, onMacroEvent: true },
        calendarEnabled: false,
        notifiedMacroIds: [],
        createdAt: 1000,
        updatedAt: 2000,
      }) as ReplaySession;

    // 1 active attempt + 1 completed attempt -> 2 used, 1 remaining
    const s1 = makeSession('ses_d1', 'COMPLETED', 10850); // +8.5%
    const s2 = makeSession('ses_d2', 'ACTIVE', 10100);
    const snap1 = getDailyAttemptSnapshot(dateKey, [s1, s2]);
    expect(snap1.attemptsUsed).toBe(2);
    expect(snap1.attemptsRemaining).toBe(1);
    expect(snap1.hasCompletedToday).toBe(true);
    expect(snap1.activeSession?.id).toBe('ses_d2');
    expect(snap1.bestReturnPct).toBe(8.5);

    // Finish s2 at +19.2% and start s3 -> capped at 3/3 used, 0 remaining
    recordDailyAttemptCompletion(dateKey, 'ses_d2', 19.2);
    recordDailyAttemptStart(dateKey, 'ses_d3');
    const snap2 = getDailyAttemptSnapshot(dateKey, [
      s1,
      { ...s2, status: 'COMPLETED', updatedAt: 3000 },
      makeSession('ses_d3', 'COMPLETED', 9700),
    ]);
    expect(snap2.attemptsUsed).toBe(3);
    expect(snap2.attemptsRemaining).toBe(0);
    expect(snap2.activeSession).toBeNull();
    expect(snap2.bestReturnPct).toBe(19.2);
  });

  it('deduplicates best score per trader on Daily Leaderboard while counting total daily runs', async () => {
    const todayKey = getTodayDailyKey();

    const submit = async (id: string, username: string, returnPct: number, dailyDate?: string) => {
      const req = new Request('http://localhost:5173/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 200) + 1}`,
        },
        body: JSON.stringify({
          id,
          username,
          symbol: 'XAUUSD',
          mode: 'SCENARIO',
          scenarioId: 'xau_2024_ath_breakout',
          dailyDate,
          sessionLabel: 'Gold Daily',
          durationDays: 7,
          returnPct,
          netPnl: returnPct * 100,
          maxDrawdownPct: 4.5,
          winRatePct: 60,
          payoffRatio: 1.8,
          closedTradeCount: 4,
          totalExecutions: 8,
        }),
      });
      const resp = await leaderboardPOST(req);
      expect(resp.status).toBe(200);
      return (await resp.json()) as {
        ok: boolean;
        dailyRank?: number;
        dailyTotalCount?: number;
      };
    };

    // Alice plays twice (+6%, then +22%), Bob plays once (+14%), Carol plays a normal non-daily run (+50%)
    await submit('daily_a1', 'Alice', 6, todayKey);
    const aliceBest = await submit('daily_a2', 'Alice', 22, todayKey);
    const bobRes = await submit('daily_b1', 'Bob', 14, todayKey);
    await submit('normal_c1', 'Carol', 50, undefined);

    expect(aliceBest.dailyRank).toBe(1);
    expect(bobRes.dailyRank).toBe(2);
    expect(bobRes.dailyTotalCount).toBe(2);

    const getResp = await leaderboardGET(
      new Request(`http://localhost:5173/api/leaderboard?dailyDate=${todayKey}&sort=return`)
    );
    expect(getResp.status).toBe(200);
    const data = (await getResp.json()) as {
      ok: boolean;
      totalCount: number;
      dailyAttemptsCount?: number;
      entries: { id: string; username: string; returnPct: number }[];
    };

    // Total runs today = 3 (Alice x2 + Bob x1), deduplicated ranked players = 2 (Alice +22%, Bob +14%)
    expect(data.dailyAttemptsCount).toBe(3);
    expect(data.totalCount).toBe(2);
    expect(data.entries.map((e) => `${e.username}:${e.returnPct}`)).toEqual([
      'Alice:22',
      'Bob:14',
    ]);
  });
});
