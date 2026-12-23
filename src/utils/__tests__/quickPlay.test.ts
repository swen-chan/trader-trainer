import { describe, expect, it } from 'vitest';
import {
  formatRelativeDayClock,
  getScenariosForSymbol,
  pickQuickPlayScenario,
} from '../../data/scenarios';

describe('Quick Play scenario rotation & light date masking', () => {
  it('picks unplayed high-volatility scenarios before repeating', () => {
    const btcPool = getScenariosForSymbol('BTCUSDT');
    expect(btcPool.length).toBeGreaterThanOrEqual(8);

    const played: string[] = [];
    for (let i = 0; i < btcPool.length; i++) {
      const picked = pickQuickPlayScenario('BTCUSDT', played, () => 0);
      expect(played).not.toContain(picked.id);
      played.push(picked.id);
    }
    expect(new Set(played).size).toBe(btcPool.length);

    // After exhausting the full pool, avoids immediate back-to-back repeat
    const nextAfterReset = pickQuickPlayScenario('BTCUSDT', played, () => 0);
    expect(nextAfterReset.id).not.toBe(played[played.length - 1]);
  });

  it('provides curated high-volatility pools for every supported market symbol', () => {
    for (const sym of ['BTCUSDT', 'XAUUSD', 'US100', 'US500', 'CN50'] as const) {
      const pool = getScenariosForSymbol(sym);
      expect(pool.length).toBeGreaterThanOrEqual(4);
      const picked = pickQuickPlayScenario(sym, [], () => 0.5);
      expect(picked.symbol ?? 'BTCUSDT').toBe(sym);
    }
  });

  it('formats relative day clocks without leaking calendar year or date', () => {
    const startSec = Date.UTC(2024, 7, 1, 0, 0, 0) / 1000; // 2024-08-01 00:00 UTC
    const day1Mid = Date.UTC(2024, 7, 1, 8, 30, 0) / 1000;
    const day4Close = Date.UTC(2024, 7, 4, 21, 15, 0) / 1000;
    const preWarm = Date.UTC(2024, 6, 30, 12, 0, 0) / 1000;

    expect(formatRelativeDayClock(day1Mid, startSec)).toBe('Day 1 · 08:30 UTC');
    expect(formatRelativeDayClock(day1Mid, startSec, true)).toBe('D1 08:30');
    expect(formatRelativeDayClock(day4Close, startSec)).toBe('Day 4 · 21:15 UTC');
    expect(formatRelativeDayClock(preWarm, startSec, true)).toBe('-2D 12:00');
    expect(formatRelativeDayClock(day4Close, startSec)).not.toContain('2024');
  });
});
