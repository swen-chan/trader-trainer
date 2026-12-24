import { describe, expect, it } from 'vitest';
import {
  computeSpectatorLeadInClock,
  computeSpectatorSnapshot,
  getAllTapeTrades,
} from '../spectatorReplayer';
import { ReplayTape } from '../../utils/replayTape';

function makeSampleTape(): ReplayTape {
  const start = Date.UTC(2024, 7, 1, 0, 0, 0) / 1000;
  return {
    v: 1,
    startTime: start,
    endTime: start + 3 * 86400,
    settledAt: start + 2 * 86400,
    dataSource: 'BINANCE',
    initialCapital: 10000,
    positionMode: 'HEDGE',
    marginMode: 'ISOLATED',
    defaultTimeframe: '15m',
    trades: [
      {
        t: start + 7200,
        a: 'OPEN',
        s: 'LONG',
        ps: 'LONG',
        p: 50000,
        q: 1,
        f: 25,
        rp: 0,
        gp: 0,
        ba: 9975,
      },
      {
        t: start + 14400,
        a: 'CLOSE',
        s: 'SHORT',
        ps: 'LONG',
        p: 52000,
        q: 1,
        f: 26,
        rp: 1974,
        gp: 2000,
        ba: 11949,
      },
    ],
    drawings: [],
    equity: [
      { t: start, e: 10000 },
      { t: start + 7200, e: 9975 },
      { t: start + 14400, e: 11949 },
    ],
  };
}

describe('Spectator Replayer deterministic timeline reconstruction', () => {
  it('reconstructs pre-trade, live open position with unrealized PnL, and post-close states accurately', () => {
    const tape = makeSampleTape();
    const trades = getAllTapeTrades(tape);
    const start = tape.startTime;

    // 1. Before first trade (far away -> fast-forward 60m/s)
    const before = computeSpectatorSnapshot(tape, trades, start + 1200, 49800);
    expect(before.visibleTrades).toHaveLength(0);
    expect(before.positions.LONG).toBeNull();
    expect(before.smartSpeedMps).toBe(60);
    expect(before.cue).toBeNull();

    // 2. 5 minutes before first trade -> slow-motion 2m/s + INCOMING cue
    const approaching = computeSpectatorSnapshot(tape, trades, start + 6900, 50010);
    expect(approaching.smartSpeedMps).toBe(2);
    expect(approaching.cue?.kind).toBe('INCOMING');

    // 3. Mid-position (price moved to 51,000 -> +$1,000 unrealized)
    const live = computeSpectatorSnapshot(tape, trades, start + 10800, 51000);
    expect(live.visibleTrades).toHaveLength(1);
    expect(live.positions.LONG?.entryPrice).toBe(50000);
    expect(live.unrealizedPnl).toBe(1000);
    expect(live.equity).toBe(10975);
    expect(live.smartSpeedMps).toBe(12);

    // 4. Immediately after winning close -> FILLED_PROFIT cue, position closed
    const closed = computeSpectatorSnapshot(tape, trades, start + 14460, 52050);
    expect(closed.visibleTrades).toHaveLength(2);
    expect(closed.positions.LONG).toBeNull();
    expect(closed.walletBalance).toBe(11949);
    expect(closed.cue?.kind).toBe('FILLED_PROFIT');
    expect(closed.smartSpeedMps).toBe(2);

    // 5. Scrubbing backwards restores earlier state cleanly
    const rewound = computeSpectatorSnapshot(tape, trades, start + 10800, 51000);
    expect(rewound.positions.LONG?.size).toBe(1);
    expect(rewound.visibleTrades).toHaveLength(1);
  });

  it('computes a sensible lead-in clock shortly before the first trade', () => {
    const tape = makeSampleTape();
    const trades = getAllTapeTrades(tape);
    const leadIn = computeSpectatorLeadInClock(tape, trades);
    expect(leadIn).toBe(tape.startTime + 4800);
  });
});
