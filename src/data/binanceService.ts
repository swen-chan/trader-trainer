import { getBucketTime } from '../engine/aggregator';
import { ALL_TIMEFRAMES, Candle, MarketSymbol, TIMEFRAME_SECONDS, Timeframe } from '../types/trading';
import { getAssetSpec, roundAssetPrice } from './assets';
import { SCENARIO_PRESETS } from './scenarios';
import { PRECOOKED_TRADFI_CAMPAIGN_IDS } from './precookedCampaigns';
import { getCachedKlines, setCachedKlines } from './storage';

const BINANCE_ENDPOINTS = [
  'https://data-api.binance.vision/api/v3/klines',
  'https://api.binance.com/api/v3/klines',
];

export interface MarketDataset {
  symbol: MarketSymbol;
  preWarm: Record<Timeframe, Candle[]>;
  minuteBars: Candle[];
  source: 'BINANCE' | 'DUKASCOPY' | 'SYNTHETIC_FALLBACK';
  /** True when loaded instantaneously from pre-baked static CDN campaign JSON */
  fromStaticCdn?: boolean;
  /** Start timestamp of the 3~5s opening warmup fly-through */
  flythroughStartClock: number;
}

type BinanceKlineRaw = [
  number, // openTime ms
  string, // open
  string, // high
  string, // low
  string, // close
  string, // volume
  ...unknown[],
];

type CompactTuple = [number, number, number, number, number, number];

function parseBinanceRows(rows: BinanceKlineRaw[]): Candle[] {
  return rows.map((r) => ({
    time: Math.floor(r[0] / 1000),
    open: parseFloat(r[1]),
    high: parseFloat(r[2]),
    low: parseFloat(r[3]),
    close: parseFloat(r[4]),
    volume: parseFloat(r[5]),
  }));
}

function parseCompactTuples(tuples: CompactTuple[]): Candle[] {
  return tuples.map((t) => ({
    time: t[0],
    open: t[1],
    high: t[2],
    low: t[3],
    close: t[4],
    volume: t[5],
  }));
}

function rollupCandles(bars: Candle[], tf: Timeframe): Candle[] {
  if (bars.length === 0) return [];
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const out: Candle[] = [];
  for (const b of sorted) {
    const bucket = getBucketTime(b.time, tf);
    const last = out[out.length - 1];
    if (!last || last.time !== bucket) {
      out.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    } else {
      if (b.high > last.high) last.high = b.high;
      if (b.low < last.low) last.low = b.low;
      last.close = b.close;
      last.volume += b.volume;
    }
  }
  return out;
}

async function fetchBinanceKlinesRaw(
  interval: string,
  params: { startTimeMs?: number; endTimeMs?: number; limit?: number }
): Promise<Candle[]> {
  const qs = new URLSearchParams({
    symbol: 'BTCUSDT',
    interval,
    limit: String(params.limit ?? 1000),
  });
  if (params.startTimeMs !== undefined) qs.set('startTime', String(params.startTimeMs));
  if (params.endTimeMs !== undefined) qs.set('endTime', String(params.endTimeMs));

  let lastErr: unknown = null;
  for (const base of BINANCE_ENDPOINTS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const resp = await fetch(`${base}?${qs.toString()}`, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as BinanceKlineRaw[];
      return parseBinanceRows(json);
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('Failed to fetch Binance klines');
}

async function fetchBinanceMinuteDayChunk(dayStartSec: number): Promise<Candle[]> {
  const cacheKey = `BTCUSDT_1m_day_${dayStartSec}`;
  const cached = await getCachedKlines(cacheKey);
  if (cached && cached.length >= 1400) {
    return cached;
  }

  const midSec = dayStartSec + 720 * 60;
  const endSec = dayStartSec + 1440 * 60 - 1;

  const [half1, half2] = await Promise.all([
    fetchBinanceKlinesRaw('1m', {
      startTimeMs: dayStartSec * 1000,
      endTimeMs: (midSec - 1) * 1000,
      limit: 720,
    }),
    fetchBinanceKlinesRaw('1m', {
      startTimeMs: midSec * 1000,
      endTimeMs: endSec * 1000,
      limit: 720,
    }),
  ]);

  const combined = [...half1, ...half2].sort((a, b) => a.time - b.time);
  const deduped: Candle[] = [];
  for (const c of combined) {
    if (deduped.length === 0 || deduped[deduped.length - 1].time !== c.time) {
      deduped.push(c);
    }
  }

  if (deduped.length >= 1400) {
    await setCachedKlines(cacheKey, deduped);
  }
  return deduped;
}

/**
 * Time-proportional pre-warm bar targets per timeframe.
 * Ensures lower timeframes (15m / 5m / 1m) carry deep multi-day/multi-week history
 * aligned proportionally with higher timeframes (4h / 1d / 1w) instead of capping
 * every timeframe at the same 260-bar count.
 */
export const PREWARM_BAR_TARGETS: Record<Timeframe, number> = {
  '1w': 260,  // ~5 years
  '1d': 365,  // 1 full year
  '4h': 1080, // 180 days (6 months)
  '1h': 2160, // 90 days (3 months)
  '15m': 2016, // 21 days (3 full weeks)
  '5m': 2016, // 7 days (1 full week)
  '1m': 2000, // ~33 hours (+48h stream pre-roll = ~3.5 days total)
};

async function fetchBinancePreWarmTimeframe(tf: Timeframe, beforeSec: number): Promise<Candle[]> {
  const targetBars = PREWARM_BAR_TARGETS[tf];
  const bucketBefore = getBucketTime(beforeSec, tf);
  const cacheKey = `BTCUSDT_pre_v2_${tf}_${targetBars}_${bucketBefore}`;
  const cached = await getCachedKlines(cacheKey);
  if (cached && cached.length > 0) return cached;

  const tfSec = TIMEFRAME_SECONDS[tf];
  const chunkLimit = 1000;
  const numChunks = Math.ceil(targetBars / chunkLimit);

  // Fetch contiguous 1000-bar windows in parallel for 1-RTT latency
  const chunkJobs: Promise<Candle[]>[] = [];
  for (let i = 0; i < numChunks; i++) {
    const remaining = targetBars - i * chunkLimit;
    const limit = Math.min(chunkLimit, remaining);
    const chunkEndSec = bucketBefore - i * chunkLimit * tfSec - 1;
    if (chunkEndSec <= 0) break;
    chunkJobs.push(
      fetchBinanceKlinesRaw(tf, {
        endTimeMs: chunkEndSec * 1000,
        limit,
      })
    );
  }

  const pages = await Promise.all(chunkJobs);
  const merged = pages.flat().sort((a, b) => a.time - b.time);
  const deduped: Candle[] = [];
  for (const bar of merged) {
    if (bar.time >= bucketBefore) continue;
    if (deduped.length === 0 || deduped[deduped.length - 1].time !== bar.time) {
      deduped.push(bar);
    }
  }
  const rows = deduped.slice(-targetBars);

  if (rows.length > 0) {
    await setCachedKlines(cacheKey, rows);
  }
  return rows;
}

/* ==================== STATIC CDN TRADFI CAMPAIGN LOADER & DUKASCOPY PROXY ==================== */

type TradFiSymbol = 'XAUUSD' | 'US100' | 'US500' | 'CN50';

interface StaticCampaignPayloadV1 {
  v: 1;
  id: string;
  symbol: TradFiSymbol;
  d: CompactTuple[]; // daily bars (~3y pre-warm)
  h: CompactTuple[]; // hourly bars (~6m pre-warm)
  m: CompactTuple[]; // 1m bars (~12d pre-warm + full replay window)
}

interface StaticCampaignPayloadV2 {
  v: 2;
  id: string;
  symbol: TradFiSymbol;
  scale: number;
  w?: number[]; // optional 5y weekly bars (aligned Monday 00:00 UTC, stepSec=604800)
  d: number[]; // delta-encoded [t0, p0, dt, do, dh, dl, dc, ...]
  h: number[];
  m15?: number[];
  m5?: number[];
  m: number[];
}

type StaticCampaignPayload = StaticCampaignPayloadV1 | StaticCampaignPayloadV2;

/**
 * Decodes ultra-compact v2 delta-encoded integer OHLC series back into Candle[].
 * Shrinks static CDN bundles by ~75% while preserving exact tick precision.
 */
export function decodeDeltaSeries(arr: number[], stepSec: number, scale: number): Candle[] {
  if (!Array.isArray(arr) || arr.length < 7 || scale <= 0) return [];
  const tfMult =
    stepSec <= 60
      ? 1
      : stepSec <= 300
        ? 4
        : stepSec <= 900
          ? 11
          : stepSec <= 3600
            ? 40
            : stepSec <= 86400
              ? 320
              : 1600;
  const out: Candle[] = [];
  let prevT = arr[0];
  let prevC = arr[1];
  for (let i = 2; i + 4 < arr.length; i += 5) {
    const time = prevT + arr[i] * stepSec;
    const oi = prevC + arr[i + 1];
    const ci = oi + arr[i + 4];
    const hi = Math.max(oi, ci) + arr[i + 2];
    const li = Math.min(oi, ci) - arr[i + 3];
    const open = oi / scale;
    const high = hi / scale;
    const low = li / scale;
    const close = ci / scale;
    const rangeBps = close > 0 ? ((high - low) / close) * 10000 : 0;
    const bodyBps = close > 0 ? (Math.abs(close - open) / close) * 10000 : 0;
    const volume = Math.round((12 + rangeBps * 18 + bodyBps * 9) * tfMult * 10) / 10;
    out.push({ time, open, high, low, close, volume });
    prevT = time;
    prevC = ci;
  }
  return out;
}

const DUKASCOPY_COOLDOWN_MS = 60_000;
let dukascopyCooldownUntil = 0;

/** Exported for unit tests */
export function resetDukascopyCircuitBreaker(): void {
  dukascopyCooldownUntil = 0;
}

export function isDukascopyCircuitOpen(nowMs = Date.now()): boolean {
  return nowMs < dukascopyCooldownUntil;
}

function tripDukascopyCircuitBreaker(nowMs = Date.now()): void {
  dukascopyCooldownUntil = nowMs + DUKASCOPY_COOLDOWN_MS;
}

function dedupeAndSortCandles(bars: Candle[]): Candle[] {
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const out: Candle[] = [];
  for (const b of sorted) {
    if (out.length === 0 || out[out.length - 1].time !== b.time) {
      out.push(b);
    }
  }
  return out;
}

function assembleTradFiDataset(
  symbol: TradFiSymbol,
  startTimeSec: number,
  endTimeSec: number,
  streamStartSec: number,
  dailyBars: Candle[],
  hourlyBars: Candle[],
  preMinBars: Candle[],
  replayMinBars: Candle[],
  fromStaticCdn: boolean,
  extraPre5m?: Candle[],
  extraPre15m?: Candle[],
  extraPre1w?: Candle[]
): MarketDataset {
  const rawDaily = dedupeAndSortCandles(
    dailyBars.filter((b) => b.time < getBucketTime(streamStartSec, '1d'))
  );
  const rawHourly = dedupeAndSortCandles(
    hourlyBars.filter((b) => b.time < getBucketTime(streamStartSec, '1h'))
  );
  const rawPreMin = dedupeAndSortCandles(preMinBars.filter((b) => b.time < streamStartSec));

  const merged5m = extraPre5m?.length
    ? dedupeAndSortCandles([
        ...extraPre5m.filter((b) => b.time < getBucketTime(streamStartSec, '5m')),
        ...rollupCandles(rawPreMin, '5m'),
      ])
    : rollupCandles(rawPreMin, '5m');
  const merged15m = extraPre15m?.length
    ? dedupeAndSortCandles([
        ...extraPre15m.filter((b) => b.time < getBucketTime(streamStartSec, '15m')),
        ...rollupCandles(rawPreMin, '15m'),
      ])
    : rollupCandles(rawPreMin, '15m');
  const merged1w = extraPre1w?.length
    ? dedupeAndSortCandles([
        ...extraPre1w.filter((b) => b.time < getBucketTime(streamStartSec, '1w')),
        ...rollupCandles(rawDaily, '1w'),
      ])
    : rollupCandles(rawDaily, '1w');

  const preWarm: Record<Timeframe, Candle[]> = {
    '1m': rawPreMin.slice(-PREWARM_BAR_TARGETS['1m']),
    '5m': merged5m.slice(-PREWARM_BAR_TARGETS['5m']),
    '15m': merged15m.slice(-PREWARM_BAR_TARGETS['15m']),
    '1h': rollupCandles(rawHourly, '1h').slice(-PREWARM_BAR_TARGETS['1h']),
    '4h': rollupCandles(rawHourly, '4h').slice(-PREWARM_BAR_TARGETS['4h']),
    '1d': rollupCandles(rawDaily, '1d').slice(-PREWARM_BAR_TARGETS['1d']),
    '1w': merged1w.slice(-PREWARM_BAR_TARGETS['1w']),
  };

  const deduped = dedupeAndSortCandles(
    replayMinBars.filter((b) => b.time >= streamStartSec && b.time < endTimeSec)
  );
  if (deduped.length < 30) {
    throw new Error(`Insufficient Dukascopy bars returned for ${symbol}`);
  }

  const startIdx = deduped.findIndex((b) => b.time >= startTimeSec);
  const flyIdx = startIdx > 0 ? Math.max(0, startIdx - 900) : 0;
  const flythroughStartClock = deduped[flyIdx]?.time ?? streamStartSec;

  return {
    symbol,
    preWarm,
    minuteBars: deduped,
    source: 'DUKASCOPY',
    fromStaticCdn,
    flythroughStartClock,
  };
}

/**
 * Finds a pre-baked featured TradFi scenario matching the requested `[startTimeSec, endTimeSec]` window.
 * Allows ±36h start tolerance because non-24/7 sessions snap `startTime` to the first active market bar.
 */
export function matchStaticTradFiScenarioId(
  symbol: TradFiSymbol,
  startTimeSec: number,
  endTimeSec: number
): string | null {
  for (const sc of SCENARIO_PRESETS) {
    if (sc.symbol !== symbol) continue;
    const scStart = Math.floor(Date.parse(`${sc.startDate}T00:00:00Z`) / 1000);
    const scEnd = Math.floor(Date.parse(`${sc.endDate}T23:59:00Z`) / 1000) + 60;
    const startDelta = Math.abs(startTimeSec - scStart);
    const endDelta = Math.abs(endTimeSec - scEnd);
    if (startDelta <= 36 * 3600 && endDelta <= 12 * 3600) {
      return sc.id;
    }
  }
  return null;
}

async function tryLoadStaticCampaignDataset(
  symbol: TradFiSymbol,
  startTimeSec: number,
  endTimeSec: number,
  streamStartSec: number,
  onProgress?: (pct: number, message: string) => void
): Promise<MarketDataset | null> {
  const scenarioId = matchStaticTradFiScenarioId(symbol, startTimeSec, endTimeSec);
  if (!scenarioId || !PRECOOKED_TRADFI_CAMPAIGN_IDS.has(scenarioId)) return null;

  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
  onProgress?.(
    14,
    isEn
      ? `Loading ${symbol} real historical bundle (CDN)...`
      : `正在高速加载 ${symbol} 精选历史数据 (静态 CDN)...`
  );

  const url = `/data/campaigns/${scenarioId}.json?v=3`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    let resp: Response | undefined;
    const cacheStorage = typeof caches !== 'undefined' ? caches : null;
    if (cacheStorage) {
      try {
        const cache = await cacheStorage.open('tt-campaigns-v3');
        resp = await cache.match(url);
      } catch {
        // Ignore Cache API restriction in private browsing
      }
    }
    if (!resp) {
      resp = await fetch(url, {
        signal: ctrl.signal,
        cache: 'force-cache',
      });
      if (resp.ok && cacheStorage) {
        const ctCheck = resp.headers.get('content-type') || '';
        if (ctCheck.includes('application/json')) {
          const clone = resp.clone();
          cacheStorage
            .open('tt-campaigns-v3')
            .then((c) => c.put(url, clone))
            .catch(() => {});
        }
      }
    }
    clearTimeout(timer);
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;

    let payload: StaticCampaignPayload;
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      const contentLen = Number(resp.headers.get('content-length') || 0);
      // ReadableStream yields decompressed bytes; v2 bundles average ~320 KB raw
      const expectedBytes = contentLen > 200_000 ? contentLen : 330_000;
      let lastReported = 18;
      onProgress?.(
        22,
        isEn
          ? `Streaming ${symbol} historical bars...`
          : `正在流式接收 ${symbol} 历史 K 线...`
      );
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const pct = Math.min(86, Math.round(22 + (received / expectedBytes) * 64));
          if (pct >= lastReported + 4) {
            lastReported = pct;
            onProgress?.(
              pct,
              isEn
                ? `Streaming ${symbol} historical bars...`
                : `正在流式接收 ${symbol} 历史 K 线...`
            );
          }
        }
      }
      const total = new Uint8Array(received);
      let offset = 0;
      for (const ch of chunks) {
        total.set(ch, offset);
        offset += ch.byteLength;
      }
      onProgress?.(
        92,
        isEn
          ? `Building ${symbol} multi-timeframe chart...`
          : `正在构建 ${symbol} 多周期 K 线图...`
      );
      payload = JSON.parse(new TextDecoder().decode(total)) as StaticCampaignPayload;
    } else {
      onProgress?.(
        85,
        isEn
          ? `Building ${symbol} multi-timeframe chart...`
          : `正在构建 ${symbol} 多周期 K 线图...`
      );
      payload = (await resp.json()) as StaticCampaignPayload;
    }
    if (!payload || payload.symbol !== symbol || !Array.isArray(payload.m) || payload.m.length < 30) {
      return null;
    }

    let daily: Candle[];
    let hourly: Candle[];
    let allMin: Candle[];
    let extra5m: Candle[] | undefined;
    let extra15m: Candle[] | undefined;
    let extra1w: Candle[] | undefined;

    if (payload.v === 2) {
      const scale = payload.scale || 100;
      daily = decodeDeltaSeries(payload.d ?? [], 86400, scale);
      hourly = decodeDeltaSeries(payload.h ?? [], 3600, scale);
      allMin = decodeDeltaSeries(payload.m ?? [], 60, scale);
      extra5m = payload.m5 ? decodeDeltaSeries(payload.m5, 300, scale) : undefined;
      extra15m = payload.m15 ? decodeDeltaSeries(payload.m15, 900, scale) : undefined;
      extra1w = payload.w ? decodeDeltaSeries(payload.w, 604800, scale) : undefined;
    } else {
      daily = parseCompactTuples(payload.d ?? []);
      hourly = parseCompactTuples(payload.h ?? []);
      allMin = parseCompactTuples(payload.m ?? []);
    }

    const ds = assembleTradFiDataset(
      symbol,
      startTimeSec,
      endTimeSec,
      streamStartSec,
      daily,
      hourly,
      allMin,
      allMin,
      true,
      extra5m,
      extra15m,
      extra1w
    );
    onProgress?.(100, isEn ? 'Historical data ready' : '历史行情准备就绪');
    return ds;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function fetchDukascopyProxy(
  symbol: TradFiSymbol,
  granularity: 'min' | 'hour' | 'day',
  year: number,
  month?: number,
  day?: number,
  opts?: { probe?: boolean; timeoutMs?: number }
): Promise<Candle[]> {
  const cacheKey = `DUKA_${symbol}_${granularity}_${year}_${month ?? 'x'}_${day ?? 'x'}`;
  const cached = await getCachedKlines(cacheKey);
  if (cached) {
    return cached;
  }

  const qs = new URLSearchParams({
    symbol,
    granularity,
    year: String(year),
  });
  if (month !== undefined) qs.set('month', String(month));
  if (day !== undefined) qs.set('day', String(day));
  if (opts?.probe) qs.set('probe', '1');

  const timeoutMs = opts?.timeoutMs ?? (opts?.probe ? 4000 : 6500);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`/api/market-data?${qs.toString()}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      throw new Error(`Proxy HTTP ${resp.status}`);
    }
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('Proxy unavailable (non-JSON response)');
    }
    const json = (await resp.json()) as {
      candles?: CompactTuple[];
      error?: string;
      unavailable?: boolean;
      reason?: string;
    };
    if (json.unavailable) {
      throw new Error(json.reason || 'Upstream Dukascopy temporarily unavailable');
    }
    if (json.error) throw new Error(json.error);
    const candles = parseCompactTuples(json.candles ?? []);
    // Cache both non-empty and empty weekend/holiday days for past dates (never caches unavailable!)
    await setCachedKlines(cacheKey, candles);
    return candles;
  } catch (e) {
    clearTimeout(timer);
    throw e;
  }
}

/**
 * Runs async jobs with bounded concurrency and immediate fail-fast cancellation when
 * upstream starts failing (prevents sibling workers from firing 20+ cascading requests).
 */
async function runWithGentleConcurrency<T>(
  jobs: Array<() => Promise<T>>,
  concurrency: number,
  onItemDone?: (completed: number, total: number) => void
): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let nextIdx = 0;
  let completed = 0;
  let abortedErr: unknown = null;

  const worker = async () => {
    while (nextIdx < jobs.length && !abortedErr) {
      const idx = nextIdx++;
      try {
        results[idx] = await jobs[idx]();
        completed++;
        onItemDone?.(completed, jobs.length);
      } catch (err) {
        if (!abortedErr) abortedErr = err;
        return;
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker());
  await Promise.all(workers);
  if (abortedErr) throw abortedErr;
  return results;
}

async function loadDukascopyDataset(
  symbol: TradFiSymbol,
  startTimeSec: number,
  endTimeSec: number,
  streamStartSec: number,
  onProgress?: (pct: number, message: string) => void
): Promise<MarketDataset> {
  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';

  // 0. Fast-path: check pre-baked static CDN bundle for featured TradFi campaigns (0 serverless calls!)
  const staticDs = await tryLoadStaticCampaignDataset(
    symbol,
    startTimeSec,
    endTimeSec,
    streamStartSec,
    onProgress
  );
  if (staticDs) {
    return staticDs;
  }

  // 1. Client-side 60s circuit breaker: if Dukascopy just failed, switch to fallback immediately (0ms)
  if (isDukascopyCircuitOpen()) {
    throw new Error('Dukascopy circuit breaker active (cooldown)');
  }

  const startDateObj = new Date(streamStartSec * 1000);
  const startYear = startDateObj.getUTCFullYear();
  const startMonth = startDateObj.getUTCMonth();

  // 2. Single-point health probe (≤4s timeout) BEFORE launching batch fetches!
  onProgress?.(
    8,
    isEn
      ? `Checking ${symbol} historical feed availability...`
      : `正在探测 ${symbol} 历史数据源连通性...`
  );
  const dailyYears = [startYear - 2, startYear - 1, startYear].filter((y) => y >= 2016);
  const probeYear = dailyYears[dailyYears.length - 1] ?? startYear;
  let probeDailyBars: Candle[];
  try {
    probeDailyBars = await fetchDukascopyProxy(symbol, 'day', probeYear, undefined, undefined, {
      probe: true,
      timeoutMs: 4000,
    });
  } catch (probeErr) {
    tripDukascopyCircuitBreaker();
    throw probeErr;
  }

  onProgress?.(
    18,
    isEn
      ? `Loading ${symbol} multi-timeframe pre-warm history (Dukascopy)...`
      : `正在加载 ${symbol} 多周期前置历史数据 (Dukascopy 机构源)...`
  );

  // 3. Build remaining pre-warm & replay fetch jobs with gentle concurrency (max 3 in-flight)
  const remainingDailyYears = dailyYears.filter((y) => y !== probeYear);
  const hourlyMonths: { y: number; m: number }[] = [];
  for (let offset = 5; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(startYear, startMonth - offset, 1));
    hourlyMonths.push({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() });
  }
  const preMinDays: Date[] = [];
  const streamDayFloor = Math.floor(streamStartSec / 86400) * 86400;
  for (let d = streamDayFloor - 12 * 86400; d < streamDayFloor; d += 86400) {
    const dt = new Date(d * 1000);
    if (dt.getUTCDay() === 6) continue;
    preMinDays.push(dt);
  }
  const streamEndDayCeil = Math.ceil(endTimeSec / 86400) * 86400;
  const replayDays: Date[] = [];
  for (let d = streamDayFloor; d < streamEndDayCeil; d += 86400) {
    const dt = new Date(d * 1000);
    if (dt.getUTCDay() === 6) continue;
    replayDays.push(dt);
  }

  type TaggedChunk = { bucket: 'day' | 'hour' | 'preMin' | 'replayMin'; bars: Candle[] };
  const jobs: Array<() => Promise<TaggedChunk>> = [
    ...remainingDailyYears.map(
      (y) => async () => ({ bucket: 'day' as const, bars: await fetchDukascopyProxy(symbol, 'day', y) })
    ),
    ...hourlyMonths.map(
      ({ y, m }) =>
        async () => ({
          bucket: 'hour' as const,
          bars: await fetchDukascopyProxy(symbol, 'hour', y, m),
        })
    ),
    ...preMinDays.map(
      (dt) => async () => ({
        bucket: 'preMin' as const,
        bars: await fetchDukascopyProxy(
          symbol,
          'min',
          dt.getUTCFullYear(),
          dt.getUTCMonth(),
          dt.getUTCDate()
        ),
      })
    ),
    ...replayDays.map(
      (dt) => async () => ({
        bucket: 'replayMin' as const,
        bars: await fetchDukascopyProxy(
          symbol,
          'min',
          dt.getUTCFullYear(),
          dt.getUTCMonth(),
          dt.getUTCDate()
        ),
      })
    ),
  ];

  let taggedResults: TaggedChunk[];
  try {
    taggedResults = await runWithGentleConcurrency(jobs, 3, (done, total) => {
      const pct = Math.min(96, Math.round(20 + (done / Math.max(1, total)) * 76));
      onProgress?.(
        pct,
        isEn
          ? `Syncing ${symbol} Dukascopy feed (${done}/${total} chunks)...`
          : `正在同步 ${symbol} 历史行情 (${done}/${total})...`
      );
    });
  } catch (batchErr) {
    tripDukascopyCircuitBreaker();
    throw batchErr;
  }

  const dailyAll: Candle[] = [...probeDailyBars];
  const hourlyAll: Candle[] = [];
  const preMinAll: Candle[] = [];
  const replayMinAll: Candle[] = [];
  for (const item of taggedResults) {
    if (!item) continue;
    if (item.bucket === 'day') dailyAll.push(...item.bars);
    else if (item.bucket === 'hour') hourlyAll.push(...item.bars);
    else if (item.bucket === 'preMin') preMinAll.push(...item.bars);
    else replayMinAll.push(...item.bars);
  }

  const ds = assembleTradFiDataset(
    symbol,
    startTimeSec,
    endTimeSec,
    streamStartSec,
    dailyAll,
    hourlyAll,
    preMinAll,
    replayMinAll,
    false
  );
  onProgress?.(100, isEn ? 'Historical data ready' : '历史行情准备就绪');
  return ds;
}

/* ==================== DETERMINISTIC MULTI-ASSET FALLBACK ==================== */

function isTraditionalMarketClosedUtc(tsSec: number): boolean {
  const d = new Date(tsSec * 1000);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  // Weekend closure: Friday 21:00 UTC through Sunday 22:00 UTC
  if (day === 5 && hour >= 21) return true;
  if (day === 6) return true;
  if (day === 0 && hour < 22) return true;
  // Daily 1h rollover maintenance: Mon–Thu 21:00–22:00 UTC
  if (day >= 1 && day <= 4 && hour === 21) return true;
  return false;
}

function getHistoricalAnchor(symbol: MarketSymbol, year: number, month: number): {
  anchor: number;
  driftBias: number;
  baseSigma: number;
} {
  if (symbol === 'XAUUSD') {
    const anchors: Record<number, number> = {
      2019: 1410,
      2020: month === 3 ? 1580 : 1850,
      2021: 1800,
      2022: month === 3 ? 1960 : 1790,
      2023: 1960,
      2024: month >= 8 ? 2560 : 2310,
      2025: 2940,
      2026: 3220,
    };
    return {
      anchor: anchors[year] ?? 2400,
      driftBias: 0.000012,
      baseSigma: 0.00048,
    };
  }
  if (symbol === 'US100') {
    const anchors: Record<number, number> = {
      2019: 7850,
      2020: month === 3 ? 8200 : 10900,
      2021: 14400,
      2022: month === 10 ? 11100 : 12600,
      2023: 14600,
      2024: month >= 7 ? 19500 : 18100,
      2025: 21500,
      2026: 23200,
    };
    return {
      anchor: anchors[year] ?? 18500,
      driftBias: 0.000018,
      baseSigma: 0.00062,
    };
  }
  if (symbol === 'US500') {
    const anchors: Record<number, number> = {
      2019: 2950,
      2020: month === 3 ? 2700 : 3380,
      2021: 4250,
      2022: month === 6 ? 3900 : month === 10 ? 3750 : 4100,
      2023: month === 3 ? 3950 : 4380,
      2024: month >= 8 ? 5500 : 5150,
      2025: 5950,
      2026: 6350,
    };
    return {
      anchor: anchors[year] ?? 5200,
      driftBias: 0.000014,
      baseSigma: 0.00046,
    };
  }
  if (symbol === 'CN50') {
    const anchors: Record<number, number> = {
      2019: 13200,
      2020: month <= 2 ? 13100 : 15200,
      2021: month <= 3 ? 18600 : 15800,
      2022: month === 10 ? 11800 : 13600,
      2023: 12700,
      2024: month >= 9 ? 14200 : 12100,
      2025: 13500,
      2026: 14100,
    };
    return {
      anchor: anchors[year] ?? 13500,
      driftBias: 0.000008,
      baseSigma: 0.00058,
    };
  }

  let anchor = 43000;
  let driftBias = 0;
  if (year <= 2020) {
    anchor = 7900;
    driftBias = month === 3 ? -0.00018 : 0.00005;
  } else if (year === 2021) {
    anchor = 45000;
    driftBias = month === 5 ? -0.00012 : 0.00004;
  } else if (year === 2022) {
    anchor = 20800;
    driftBias = month === 11 ? -0.00014 : -0.00003;
  } else if (year === 2023) {
    anchor = 28500;
  } else if (year === 2024) {
    anchor = month >= 8 ? 62500 : 48500;
  } else if (year === 2025) {
    anchor = 94500;
  } else {
    anchor = 104500;
  }
  return { anchor, driftBias, baseSigma: 0.0011 };
}

/**
 * Deterministic realistic offline fallback dataset generator (used ONLY if offline/sandboxed or
 * when running pure Vite dev server without Vercel /api/market-data serverless proxy).
 * For XAUUSD & US100, simulates true Mon–Fri market hours, daily 1h rollover, and Monday opening gaps!
 */
function buildSyntheticFallbackDataset(
  symbol: MarketSymbol,
  startTimeSec: number,
  endTimeSec: number,
  streamStartSec: number
): MarketDataset {
  const spec = getAssetSpec(symbol);
  const year = new Date(startTimeSec * 1000).getUTCFullYear();
  const month = new Date(startTimeSec * 1000).getUTCMonth() + 1;
  const { anchor, driftBias, baseSigma } = getHistoricalAnchor(symbol, year, month);

  const symSalt =
    symbol === 'XAUUSD'
      ? 0x51a3f2
      : symbol === 'US100'
        ? 0x7c9b11
        : symbol === 'US500'
          ? 0x3b8e4d
          : symbol === 'CN50'
            ? 0x6a4d2c
            : 0x9e3779b9;
  let seed = (streamStartSec ^ symSalt) >>> 0;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const randNorm = () => (nextRand() + nextRand() + nextRand() - 1.5) * 1.15;

  const preWarm = {} as Record<Timeframe, Candle[]>;
  for (const tf of ALL_TIMEFRAMES) {
    const step = TIMEFRAME_SECONDS[tf];
    const endBucket = getBucketTime(streamStartSec, tf);
    const barTarget = PREWARM_BAR_TARGETS[tf];
    const bars: Candle[] = [];
    let p = anchor * 0.92;
    for (let i = barTarget; i >= 1; i--) {
      const t = endBucket - i * step;
      if (!spec.is24x7 && step <= 14400 && isTraditionalMarketClosedUtc(t)) continue;
      const volScale = Math.sqrt(step / 60) * baseSigma * 1.2;
      const ret = randNorm() * volScale + 0.00025;
      const open = roundAssetPrice(p, symbol);
      const close = roundAssetPrice(Math.max(anchor * 0.25, open * (1 + ret)), symbol);
      const wickUp = Math.abs(randNorm()) * volScale * 0.65;
      const wickDn = Math.abs(randNorm()) * volScale * 0.65;
      const high = roundAssetPrice(Math.max(open, close) * (1 + wickUp), symbol);
      const low = roundAssetPrice(Math.min(open, close) * (1 - wickDn), symbol);
      const volume = Number(((35 + nextRand() * 120) * (step / 60)).toFixed(2));
      bars.push({ time: t, open, high, low, close, volume });
      p = close;
    }
    preWarm[tf] = bars;
  }

  let price = preWarm['5m'][preWarm['5m'].length - 1]?.close ?? anchor;
  const minuteBars: Candle[] = [];
  let prevBarTime = -1;

  for (let t = streamStartSec; t < endTimeSec; t += 60) {
    if (!spec.is24x7 && isTraditionalMarketClosedUtc(t)) {
      continue;
    }

    // Inject realistic Monday open gap after a weekend closure (>= 12h gap)
    if (!spec.is24x7 && prevBarTime > 0 && t - prevBarTime >= 12 * 3600) {
      const gapDir = nextRand() < 0.5 ? -1 : 1;
      const gapMag = (symbol === 'XAUUSD' ? 0.0055 : 0.0075) * (0.6 + nextRand() * 1.3);
      price = roundAssetPrice(Math.max(anchor * 0.25, price * (1 + gapDir * gapMag)), symbol);
    }

    const wave = Math.sin(t / 21600) * (baseSigma * 0.07);
    const isBurst = nextRand() < 0.032;
    const sigma = isBurst ? baseSigma * 3.4 : baseSigma;
    const ret = randNorm() * sigma + driftBias + wave;
    const open = roundAssetPrice(price, symbol);
    const close = roundAssetPrice(Math.max(anchor * 0.25, open * (1 + ret)), symbol);
    const high = roundAssetPrice(
      Math.max(open, close) * (1 + Math.abs(randNorm()) * sigma * 0.65),
      symbol
    );
    const low = roundAssetPrice(
      Math.min(open, close) * (1 - Math.abs(randNorm()) * sigma * 0.65),
      symbol
    );
    const volume = Number(((isBurst ? 160 : 26) * (0.5 + nextRand() * 1.4)).toFixed(2));
    minuteBars.push({ time: t, open, high, low, close, volume });
    price = close;
    prevBarTime = t;
  }

  const startIdx = minuteBars.findIndex((b) => b.time >= startTimeSec);
  const flyIdx = startIdx > 0 ? Math.max(0, startIdx - 900) : 0;
  const flythroughStartClock =
    minuteBars[flyIdx]?.time ?? Math.max(streamStartSec + 3600, startTimeSec - 36 * 3600);

  return {
    symbol,
    preWarm,
    minuteBars,
    source: 'SYNTHETIC_FALLBACK',
    flythroughStartClock,
  };
}

export async function loadMarketDataset(
  startTimeSec: number,
  endTimeSec: number,
  onProgress?: (pct: number, message: string) => void,
  symbol: MarketSymbol = 'BTCUSDT',
  options?: { forceSynthetic?: boolean }
): Promise<MarketDataset> {
  const spec = getAssetSpec(symbol);
  const weekFloor = getBucketTime(startTimeSec, '1w');
  const priorDays = spec.is24x7 ? 2 : 4;
  const daysPrior = Math.floor((startTimeSec - priorDays * 86400) / 86400) * 86400;
  const streamStartSec = Math.min(weekFloor, daysPrior);
  const streamEndDayCeil = Math.ceil(endTimeSec / 86400) * 86400;

  const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';

  if (options?.forceSynthetic) {
    onProgress?.(100, isEn ? 'Historical data ready' : '历史行情准备就绪');
    return buildSyntheticFallbackDataset(symbol, startTimeSec, endTimeSec, streamStartSec);
  }

  if (symbol === 'XAUUSD' || symbol === 'US100' || symbol === 'US500' || symbol === 'CN50') {
    try {
      return await loadDukascopyDataset(
        symbol,
        startTimeSec,
        endTimeSec,
        streamStartSec,
        onProgress
      );
    } catch (err) {
      console.warn(`Dukascopy proxy fallback for ${symbol}:`, err);
      onProgress?.(
        100,
        isEn
          ? `${symbol} proxy offline — switched to local calibrated feed (with Mon–Fri hours & weekend gaps)`
          : `${symbol} 代理暂不可达，已切换至本地高拟真源（含真实周末休市与周一跳空）`
      );
      return buildSyntheticFallbackDataset(symbol, startTimeSec, endTimeSec, streamStartSec);
    }
  }

  try {
    onProgress?.(
      8,
      isEn
        ? 'Loading multi-timeframe pre-warm history (aligned across 1m–1w)...'
        : '正在加载多周期前置历史 K 线 (按时间深度比例对齐)...'
    );
    let preWarmDone = 0;
    const preWarmEntries = await Promise.all(
      ALL_TIMEFRAMES.map(async (tf) => {
        const bars = await fetchBinancePreWarmTimeframe(tf, streamStartSec);
        preWarmDone++;
        const prePct = Math.round(10 + (preWarmDone / ALL_TIMEFRAMES.length) * 20);
        onProgress?.(
          prePct,
          isEn
            ? `Syncing multi-timeframe history (${preWarmDone}/${ALL_TIMEFRAMES.length})...`
            : `正在同步多周期前置历史 (${preWarmDone}/${ALL_TIMEFRAMES.length})...`
        );
        return [tf, bars] as const;
      })
    );
    const preWarm = Object.fromEntries(preWarmEntries) as Record<Timeframe, Candle[]>;

    const days: number[] = [];
    for (let d = Math.floor(streamStartSec / 86400) * 86400; d < streamEndDayCeil; d += 86400) {
      days.push(d);
    }

    const dayChunks: Candle[][] = new Array(days.length);
    let completed = 0;
    const concurrency = 5;

    for (let i = 0; i < days.length; i += concurrency) {
      const slice = days.slice(i, i + concurrency);
      const results = await Promise.all(slice.map((d) => fetchBinanceMinuteDayChunk(d)));
      for (let j = 0; j < results.length; j++) {
        dayChunks[i + j] = results[j];
        completed++;
      }
      const pct = Math.min(96, Math.round(30 + (completed / days.length) * 66));
      onProgress?.(
        pct,
        isEn
          ? `Syncing Binance 1m history (${completed}/${days.length} days)...`
          : `正在同步 Binance 1m 历史明细 (${completed}/${days.length} 天)...`
      );
    }

    const minuteBars = dayChunks
      .flat()
      .filter((b) => b.time >= streamStartSec && b.time < endTimeSec)
      .sort((a, b) => a.time - b.time);

    if (minuteBars.length === 0) {
      throw new Error('Empty minute bars range');
    }

    onProgress?.(100, isEn ? 'Historical data ready' : '历史行情准备就绪');
    const flythroughStartClock = Math.max(streamStartSec + 3600, startTimeSec - 36 * 3600);

    return {
      symbol: 'BTCUSDT',
      preWarm,
      minuteBars,
      source: 'BINANCE',
      flythroughStartClock,
    };
  } catch (err) {
    console.warn('Falling back to offline historical simulation engine:', err);
    onProgress?.(
      100,
      isEn
        ? 'Network limited — switched to local calibrated historical feed'
        : '网络受限，已切换至本地高拟真历史行情源'
    );
    return buildSyntheticFallbackDataset('BTCUSDT', startTimeSec, endTimeSec, streamStartSec);
  }
}
