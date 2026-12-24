import { Candle, TIMEFRAME_SECONDS, Timeframe } from '../types/trading';

const MONDAY_EPOCH_OFFSET = 259200; // 3 days in seconds (1970-01-01 was Thursday)

/**
 * Computes the UTC open timestamp bucket for any timeframe.
 * Weekly candles align to Monday 00:00:00 UTC (matching Binance 1w klines).
 */
export function getBucketTime(timestampSec: number, tf: Timeframe): number {
  const sec = TIMEFRAME_SECONDS[tf];
  if (tf === '1w') {
    return Math.floor((timestampSec + MONDAY_EPOCH_OFFSET) / sec) * sec - MONDAY_EPOCH_OFFSET;
  }
  return Math.floor(timestampSec / sec) * sec;
}

/**
 * Binary search upper bound: returns index of first candle with candle.time >= targetTime.
 */
export function lowerBoundTime(candles: Candle[], targetTime: number): number {
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Zero-lookahead multi-timeframe aggregator.
 *
 * All 1m candles with `m1.time < currentClock` have completed (since a 1m bar at T covers [T, T+60s)).
 * Higher-timeframe bars overlapping the 1m stream are dynamically aggregated ONLY from completed 1m bars,
 * strictly preventing any lookahead leak on 4h / 1d / 1w charts.
 */
const MAX_1M_RENDER_BARS = 3600;

export function buildTimeframeSeries(
  tf: Timeframe,
  preWarmBars: Candle[],
  minuteBars: Candle[],
  currentClock: number
): Candle[] {
  const endIdx = lowerBoundTime(minuteBars, currentClock);
  if (minuteBars.length === 0 || endIdx === 0) {
    // Only return pre-warm bars strictly closed before currentClock
    const tfSec = TIMEFRAME_SECONDS[tf];
    const closed = preWarmBars.filter((b) => b.time + tfSec <= currentClock);
    return tf === '1m' ? closed.slice(-MAX_1M_RENDER_BARS) : closed;
  }

  // Fast-path for 1m: directly slice completed 1m bars capped to a smooth 3,000-bar rolling window
  if (tf === '1m') {
    if (endIdx >= MAX_1M_RENDER_BARS) {
      return minuteBars.slice(endIdx - MAX_1M_RENDER_BARS, endIdx);
    }
    const firstMinuteTime = minuteBars[0].time;
    const prefixCutoff = lowerBoundTime(preWarmBars, firstMinuteTime);
    const neededPre = MAX_1M_RENDER_BARS - endIdx;
    const preStart = Math.max(0, prefixCutoff - neededPre);
    return preWarmBars.slice(preStart, prefixCutoff).concat(minuteBars.slice(0, endIdx));
  }

  const firstMinuteTime = minuteBars[0].time;
  const firstStreamBucket = getBucketTime(firstMinuteTime, tf);

  // Keep pre-warm bars strictly before the bucket where our 1m stream takes over
  const prefixCutoff = lowerBoundTime(preWarmBars, firstStreamBucket);
  const result: Candle[] = preWarmBars.slice(0, prefixCutoff);

  let currentBar: Candle | null = null;

  for (let i = 0; i < endIdx; i++) {
    const m = minuteBars[i];
    const bucket = getBucketTime(m.time, tf);

    if (!currentBar || currentBar.time !== bucket) {
      if (currentBar) {
        result.push(currentBar);
      }
      currentBar = {
        time: bucket,
        open: m.open,
        high: m.high,
        low: m.low,
        close: m.close,
        volume: m.volume,
      };
    } else {
      if (m.high > currentBar.high) currentBar.high = m.high;
      if (m.low < currentBar.low) currentBar.low = m.low;
      currentBar.close = m.close;
      currentBar.volume += m.volume;
    }
  }

  if (currentBar) {
    result.push(currentBar);
  }

  return result;
}

export function getCurrentMarkPrice(
  minuteBars: Candle[],
  preWarm5m: Candle[],
  currentClock: number
): number {
  const idx = lowerBoundTime(minuteBars, currentClock);
  if (idx > 0) {
    return minuteBars[idx - 1].close;
  }
  const pIdx = lowerBoundTime(preWarm5m, currentClock);
  if (pIdx > 0) {
    return preWarm5m[pIdx - 1].close;
  }
  return minuteBars[0]?.open ?? 0;
}

export interface LinePoint {
  time: number;
  value: number;
}

export function calculateMA(candles: Candle[], period: number): LinePoint[] {
  if (period <= 0 || candles.length < period) return [];
  const out: LinePoint[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) {
      sum -= candles[i - period].close;
    }
    if (i >= period - 1) {
      out.push({
        time: candles[i].time,
        value: sum / period,
      });
    }
  }
  return out;
}

export function calculateEMA(candles: Candle[], period: number): LinePoint[] {
  if (period <= 0 || candles.length < period) return [];
  const out: LinePoint[] = [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += candles[i].close;
  }
  let ema = sum / period;
  out.push({ time: candles[period - 1].time, value: ema });

  for (let i = period; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time, value: ema });
  }
  return out;
}

export interface MacdHistPoint {
  time: number;
  value: number;
  color: string;
}

export interface MacdSeriesResult {
  dif: LinePoint[];
  dea: LinePoint[];
  hist: MacdHistPoint[];
}

/**
 * Standard EMA-based MACD (default 12, 26, 9) matching TradingView / Binance.
 * Strictly computed from zero-lookahead candles.
 */
export function calculateMACD(
  candles: Candle[],
  fastPeriod = 12,
  slowPeriod = 26,
  signalPeriod = 9
): MacdSeriesResult {
  const fast = Math.max(2, Math.round(fastPeriod));
  const slow = Math.max(fast + 1, Math.round(slowPeriod));
  const sig = Math.max(2, Math.round(signalPeriod));

  if (candles.length < slow) {
    return { dif: [], dea: [], hist: [] };
  }

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSig = 2 / (sig + 1);

  // Seed fast EMA at index fast - 1
  let fastSum = 0;
  for (let i = 0; i < fast; i++) fastSum += candles[i].close;
  let emaFast = fastSum / fast;
  for (let i = fast; i < slow; i++) {
    emaFast = candles[i].close * kFast + emaFast * (1 - kFast);
  }

  // Seed slow EMA at index slow - 1
  let slowSum = 0;
  for (let i = 0; i < slow; i++) slowSum += candles[i].close;
  let emaSlow = slowSum / slow;

  const dif: LinePoint[] = [{ time: candles[slow - 1].time, value: emaFast - emaSlow }];

  for (let i = slow; i < candles.length; i++) {
    emaFast = candles[i].close * kFast + emaFast * (1 - kFast);
    emaSlow = candles[i].close * kSlow + emaSlow * (1 - kSlow);
    dif.push({ time: candles[i].time, value: emaFast - emaSlow });
  }

  const dea: LinePoint[] = [];
  const hist: MacdHistPoint[] = [];

  if (dif.length >= sig) {
    let sigSum = 0;
    for (let i = 0; i < sig; i++) sigSum += dif[i].value;
    let emaSig = sigSum / sig;

    let prevHist = 0;
    for (let i = sig - 1; i < dif.length; i++) {
      if (i > sig - 1) {
        emaSig = dif[i].value * kSig + emaSig * (1 - kSig);
      }
      const hVal = dif[i].value - emaSig;
      const color =
        hVal >= 0
          ? hVal >= prevHist
            ? 'rgba(0, 208, 132, 0.85)'
            : 'rgba(0, 208, 132, 0.42)'
          : hVal <= prevHist
            ? 'rgba(240, 68, 82, 0.85)'
            : 'rgba(240, 68, 82, 0.42)';
      dea.push({ time: dif[i].time, value: emaSig });
      hist.push({ time: dif[i].time, value: hVal, color });
      prevHist = hVal;
    }
  }

  return { dif, dea, hist };
}

/**
 * Standard Wilder-smoothed RSI (default 14) matching TradingView / Binance.
 * Strictly computed from zero-lookahead candles and bounded to [0, 100].
 */
export function calculateRSI(candles: Candle[], period = 14): LinePoint[] {
  const p = Math.max(2, Math.round(period));
  if (candles.length <= p) return [];

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;

  const toRsi = (g: number, l: number) => {
    if (l === 0) return g === 0 ? 50 : 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  const out: LinePoint[] = [{ time: candles[p].time, value: toRsi(avgGain, avgLoss) }];

  for (let i = p + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    out.push({ time: candles[i].time, value: toRsi(avgGain, avgLoss) });
  }

  return out;
}
