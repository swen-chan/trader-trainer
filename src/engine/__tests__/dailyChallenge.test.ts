import { beforeEach, describe, expect, it } from 'vitest';
import {
  DAILY_CHALLENGE_RULES,
  DAILY_MAX_ATTEMPTS,
  canWatchDailyReplay,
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
import {
  MCP_ASSET_SPECS,
  getServerDailyChallengeForDate,
} from '../../../api/_lib/mcpMarketData';
import { MAKER_FEE_RATE, TAKER_FEE_RATE } from '../matchingEngine';
import { computeRiskBasedOrderSize } from '../riskTools';
import { computeSpectatorSnapshot } from '../spectatorReplayer';
import type { ReplaySession } from '../../types/trading';
import type { ReplayTape } from '../../utils/replayTape';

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

  it('applies both sides of a cycle-boundary swap on Web and MCP', () => {
    // This cycle would otherwise open with the previous cycle's final campaign.
    const start = '2028-08-24';
    const previous = getDailyChallengeForDate(addUtcDays(start, -1)).preset.id;
    const ids = Array.from({ length: SCENARIO_PRESETS.length }, (_, i) => {
      const day = addUtcDays(start, i);
      const id = getDailyChallengeForDate(day).preset.id;
      expect(getServerDailyChallengeForDate(day).id).toBe(id);
      return id;
    });
    expect(ids[0]).not.toBe(previous);
    expect(new Set(ids).size).toBe(SCENARIO_PRESETS.length);
  });

  it('keeps other daily replays locked when an unfinished archive disappears', () => {
    const day = '2026-12-31';
    recordDailyAttemptStart(day, 'lost');
    const missing = getDailyAttemptSnapshot(day, []);
    expect(missing.attemptsRemaining).toBe(0);
    expect(missing.activeSession).toBeNull();
    expect(canWatchDailyReplay(missing, false)).toBe(false);
    expect(canWatchDailyReplay(missing, true)).toBe(true);
    recordDailyAttemptCompletion(day, 'lost', 0);
    expect(canWatchDailyReplay(getDailyAttemptSnapshot(day, []), false)).toBe(true);
    expect(canWatchDailyReplay(getDailyAttemptSnapshot(addUtcDays(day, 1), []), false)).toBe(false);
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
    expect(DAILY_MAX_ATTEMPTS).toBe(1);
    expect(formatDailyCountdown((2 * 3600 + 5 * 60 + 9) * 1000)).toBe('02:05:09');
  });

  it('tracks the 1-run/day Daily Challenge across savedSessions + localStorage', () => {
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

    // 1 active run -> 1 used, 0 remaining, resumable until completed
    const s1Active = makeSession('ses_d1', 'ACTIVE', 10100);
    recordDailyAttemptStart(dateKey, 'ses_d1');
    const snap1 = getDailyAttemptSnapshot(dateKey, [s1Active]);
    expect(snap1.attemptsUsed).toBe(1);
    expect(snap1.attemptsRemaining).toBe(0);
    expect(snap1.hasCompletedToday).toBe(false);
    expect(snap1.activeSession?.id).toBe('ses_d1');

    // Finish s1 at +19.2% -> completed, 0 remaining, no active session
    recordDailyAttemptCompletion(dateKey, 'ses_d1', 19.2);
    const snap2 = getDailyAttemptSnapshot(dateKey, [
      { ...s1Active, status: 'COMPLETED', walletBalance: 11920, updatedAt: 3000 },
    ]);
    expect(snap2.attemptsUsed).toBe(1);
    expect(snap2.attemptsRemaining).toBe(0);
    expect(snap2.hasCompletedToday).toBe(true);
    expect(snap2.activeSession).toBeNull();
    expect(snap2.bestReturnPct).toBe(19.2);
  });

  it('enforces server validation and strict 1-run/day cap on Daily Leaderboard', async () => {
    const todayKey = getTodayDailyKey();
    const expectedDaily = getDailyChallengeForDate(todayKey);

    const submitRaw = async (
      id: string,
      username: string,
      returnPct: number,
      dailyDate?: string,
      overrideSymbol?: string,
      overrideScenarioId?: string
    ) => {
      const req = new Request('http://localhost:5173/api/leaderboard', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': `10.0.0.${Math.floor(Math.random() * 200) + 1}`,
        },
        body: JSON.stringify({
          id,
          username,
          symbol: overrideSymbol ?? expectedDaily.symbol,
          mode: 'SCENARIO',
          scenarioId: overrideScenarioId ?? expectedDaily.preset.id,
          dailyDate,
          sessionLabel: 'Official Daily Run',
          durationDays: expectedDaily.durationDays,
          returnPct,
          netPnl: returnPct * 100,
          maxDrawdownPct: 4.5,
          winRatePct: 60,
          payoffRatio: 1.8,
          closedTradeCount: 4,
          totalExecutions: 8,
        }),
      });
      return leaderboardPOST(req);
    };

    // Rejects spoofed scenario/symbol claiming today's dailyDate
    const spoofResp = await submitRaw('daily_spoof', 'Cheater', 99, todayKey, 'BTCUSDT', 'wrong_scenario');
    expect(spoofResp.status).toBe(400);

    // Alice plays her 1 daily run (+22%), Bob plays his 1 daily run (+14%), Carol plays a normal non-daily run (+50%)
    const aliceResp = await submitRaw('daily_a1', 'Alice', 22, todayKey);
    expect(aliceResp.status).toBe(200);
    const aliceRes = (await aliceResp.json()) as { dailyRank?: number; dailyTotalCount?: number };

    // 2nd distinct session on the same day must be rejected by server 1-run/day cap
    const secondResp = await submitRaw('daily_a2', 'Alice', 88, todayKey);
    expect(secondResp.status).toBe(400);

    // Re-upserting the existing attempt ID (e.g. archive rename) remains allowed
    expect((await submitRaw('daily_a1', 'Alice', 22, todayKey)).status).toBe(200);

    const bobResp = await submitRaw('daily_b1', 'Bob', 14, todayKey);
    expect(bobResp.status).toBe(200);
    const bobRes = (await bobResp.json()) as { dailyRank?: number; dailyTotalCount?: number };
    expect((await submitRaw('normal_c1', 'Carol', 50, undefined)).status).toBe(200);

    expect(aliceRes.dailyRank).toBe(1);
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

    // Total runs today = 2 (Alice +22%, Bob +14%)
    expect(data.dailyAttemptsCount).toBe(2);
    expect(data.totalCount).toBe(2);
    expect(data.entries.map((e) => `${e.username}:${e.returnPct}`)).toEqual([
      'Alice:22',
      'Bob:14',
    ]);
  });

  it('keeps frontend & server Daily Challenge rotation and Web vs MCP fees/leverage 100% aligned', () => {
    for (let i = 0; i < 30; i++) {
      const d = addUtcDays('2026-12-31', i);
      const fe = getDailyChallengeForDate(d);
      const be = getServerDailyChallengeForDate(d);
      expect(be.id).toBe(fe.preset.id);
      expect(be.symbol).toBe(fe.symbol);
    }

    for (const spec of Object.values(MCP_ASSET_SPECS)) {
      expect(spec.makerFeeRate).toBe(MAKER_FEE_RATE);
      expect(spec.takerFeeRate).toBe(TAKER_FEE_RATE);
      expect(spec.maxLeverage).toBe(100);
    }
  });

  it('reserves volatility slippage in leverage-clamped Risk% sizing and preserves remaining position on partial TP in spectator replay', () => {
    const noSlip = computeRiskBasedOrderSize({
      symbol: 'BTCUSDT',
      entryPrice: 50000,
      stopLoss: 49900,
      riskMode: 'PCT',
      riskValue: 50,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 20,
      openFeeRate: TAKER_FEE_RATE,
      adverseSlippagePct: 0,
    });
    const withSlip = computeRiskBasedOrderSize({
      symbol: 'BTCUSDT',
      entryPrice: 50000,
      stopLoss: 49900,
      riskMode: 'PCT',
      riskValue: 50,
      equityBase: 10000,
      availableBalance: 10000,
      leverage: 20,
      openFeeRate: TAKER_FEE_RATE,
      adverseSlippagePct: 0.005,
    });
    expect(withSlip.valid).toBe(true);
    expect(withSlip.clampedByLeverage).toBe(true);
    expect(withSlip.targetSize).toBeLessThan(noSlip.targetSize);

    const tape: ReplayTape = {
      v: 1,
      startTime: 1000,
      endTime: 5000,
      settledAt: 5000,
      dataSource: 'BINANCE',
      initialCapital: 10000,
      positionMode: 'HEDGE',
      marginMode: 'ISOLATED',
      defaultTimeframe: '15m',
      trades: [
        { t: 1200, a: 'OPEN', s: 'LONG', ps: 'LONG', p: 100, q: 10, f: 0.5, rp: 0, gp: 0, ba: 9999.5 },
        { t: 1800, a: 'TP', s: 'SHORT', ps: 'LONG', p: 110, q: 4, f: 0.22, rp: 39.78, gp: 40, ba: 10039.28 },
      ],
      drawings: [],
      equity: [],
    };
    const trades = tape.trades.map((t, i) => ({
      id: `t_${i}`,
      time: t.t,
      action: t.a as 'OPEN' | 'TP',
      side: t.s,
      positionSide: t.ps,
      price: t.p,
      size: t.q,
      fee: t.f,
      realizedPnl: t.rp,
      grossPnl: t.gp,
      balanceAfter: t.ba,
    }));
    const snap = computeSpectatorSnapshot(tape, trades, 2000, 115);
    expect(snap.positions.LONG?.size).toBe(6);
    expect(snap.unrealizedPnl).toBeCloseTo(90, 2);
  });
});
