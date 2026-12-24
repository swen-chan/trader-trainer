import { describe, expect, it } from 'vitest';
import { Candle, ReplaySession } from '../../types/trading';
import {
  buildReplayTape,
  expandReplayTapeTrades,
  verifyReplayTapeAgainstCandles,
} from '../replayTape';

function makeSession(overrides: Partial<ReplaySession> = {}): ReplaySession {
  const start = Date.UTC(2024, 7, 1, 0, 0, 0) / 1000;
  const end = start + 7 * 86400;
  return {
    id: 'ses_tape_test',
    name: 'Test Replay',
    scenarioId: '2024_yen_carry_flush',
    symbol: 'BTCUSDT',
    dataSource: 'BINANCE',
    startTime: start,
    endTime: end,
    currentClock: end,
    status: 'COMPLETED',
    initialCapital: 10000,
    walletBalance: 11840,
    marginMode: 'ISOLATED',
    positionMode: 'HEDGE',
    position: null,
    positions: { LONG: null, SHORT: null },
    openOrders: [],
    trades: [
      {
        id: 't1',
        time: start + 3600,
        action: 'OPEN',
        side: 'LONG',
        positionSide: 'LONG',
        price: 54200.5,
        size: 0.5,
        fee: 13.55,
        realizedPnl: 0,
        grossPnl: 0,
        balanceAfter: 9986.45,
      },
      {
        id: 't2',
        time: start + 7200,
        action: 'CLOSE',
        side: 'SHORT',
        positionSide: 'LONG',
        price: 57900.5,
        size: 0.5,
        fee: 14.48,
        realizedPnl: 1835.52,
        grossPnl: 1850,
        balanceAfter: 11840,
      },
    ],
    equityHistory: Array.from({ length: 400 }, (_, i) => ({
      time: start + i * 600,
      equity: 10000 + i * 4.6,
      balance: 10000 + i * 4.6,
      drawdownPct: 0,
    })),
    peakEquity: 11840,
    maxDrawdownPct: 1.5,
    drawings: [
      {
        id: 'd1',
        type: 'trendline',
        points: [
          { time: start + 1800, price: 54000 },
          { time: start + 7200, price: 58000 },
        ],
        color: '#00d084',
        label: 'Breakout <script>',
      },
    ],
    pinnedTimeframes: ['1m', '5m', '15m', '1h', '4h', '1d'],
    layoutMode: 'SINGLE',
    leftTimeframe: '15m',
    rightTimeframe: '4h',
    indicators: { showVolume: true, maList: [] },
    autoPause: { onOrderFill: true, onTpSl: true, onPriceAlert: true, onMacroEvent: true },
    calendarEnabled: false,
    notifiedMacroIds: [],
    reviewNote: 'PRIVATE PERSONAL NOTE SHOULD NEVER BE INCLUDED',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('ReplayTape builder & compaction', () => {
  it('compacts trades, drawings, downsamples equity, and excludes private reviewNote', () => {
    const session = makeSession();
    const tape = buildReplayTape(session);

    expect(tape.v).toBe(1);
    expect(tape.dataSource).toBe('BINANCE');
    expect(tape.trades).toHaveLength(2);
    expect(tape.drawings).toHaveLength(1);
    expect(tape.drawings[0].lb).toBe('Breakout script');
    expect(tape.equity.length).toBeLessThanOrEqual(120);
    expect(JSON.stringify(tape)).not.toContain('PRIVATE PERSONAL NOTE');

    const restored = expandReplayTapeTrades(tape);
    expect(restored[0].action).toBe('OPEN');
    expect(restored[1].realizedPnl).toBe(1835.52);
  });

  it('verifies trade fill prices against historical 1m candles and rejects forged fills', () => {
    const session = makeSession();
    const tape = buildReplayTape(session);
    const start = session.startTime;

    const realBars: Candle[] = [
      { time: start + 3600, open: 54100, high: 54350, low: 54050, close: 54250, volume: 100 },
      { time: start + 7200, open: 57800, high: 58050, low: 57750, close: 57950, volume: 120 },
    ];
    expect(verifyReplayTapeAgainstCandles(tape, realBars)).toBe(true);

    // Forged fill claiming an impossible low entry when actual price was 61,000
    const forgedBars: Candle[] = [
      { time: start + 3600, open: 61000, high: 61200, low: 60900, close: 61100, volume: 100 },
      { time: start + 7200, open: 57800, high: 58050, low: 57750, close: 57950, volume: 120 },
    ];
    expect(verifyReplayTapeAgainstCandles(tape, forgedBars)).toBe(false);
  });
});
