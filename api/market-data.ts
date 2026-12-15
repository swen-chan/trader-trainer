import lzma from 'lzma-purejs';

// Vercel Serverless Proxy for Dukascopy historical binary `.bi5` candle feeds.
// Supports Spot Gold (XAUUSD) and Nasdaq 100 CFD (USATECHIDXUSD -> US100).
// Responses for historical dates are cached at Vercel's Edge CDN (`s-maxage=31536000, immutable`).

type ProxySymbol = 'XAUUSD' | 'US100';
type ProxyGranularity = 'min' | 'hour' | 'day';

const DUKASCOPY_INSTRUMENT: Record<ProxySymbol, string> = {
  XAUUSD: 'XAUUSD',
  US100: 'USATECHIDXUSD',
};

const PLAUSIBLE_BAND: Record<ProxySymbol, [number, number]> = {
  XAUUSD: [400, 12000],
  US100: [2000, 60000],
};

const CANDIDATE_DIVISORS = [1000, 100, 10, 100000, 1];

export type CompactCandleTuple = [
  number, // time (UTC seconds)
  number, // open
  number, // high
  number, // low
  number, // close
  number, // volume
];

export function resolveDukascopyDivisor(symbol: ProxySymbol, sampleOpenRaw: number): number {
  const [minP, maxP] = PLAUSIBLE_BAND[symbol];
  for (const div of CANDIDATE_DIVISORS) {
    const val = sampleOpenRaw / div;
    if (val >= minP && val <= maxP) {
      return div;
    }
  }
  return 1000;
}

/**
 * Decompresses and decodes a Dukascopy `.bi5` candle binary buffer.
 * Each record is 24 bytes big-endian: >IIIIIf (offsetSec, open, close, low, high, volume).
 */
export function parseDukascopyBi5(
  compressedBytes: Uint8Array,
  baseTimeSec: number,
  symbol: ProxySymbol
): CompactCandleTuple[] {
  if (!compressedBytes || compressedBytes.length === 0) return [];

  const rawArray = (lzma as unknown as {
    decompressFile: (input: Uint8Array) => number[] | Uint8Array;
  }).decompressFile(compressedBytes);
  const raw = rawArray instanceof Uint8Array ? rawArray : Uint8Array.from(rawArray);

  if (raw.length < 24) return [];

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const count = Math.floor(raw.length / 24);

  // Pick first non-zero open price to auto-calibrate point divisor cleanly
  let sampleOpen = 0;
  for (let i = 0; i < count; i++) {
    const o = view.getUint32(i * 24 + 4, false);
    if (o > 0) {
      sampleOpen = o;
      break;
    }
  }
  if (sampleOpen <= 0) return [];

  const divisor = resolveDukascopyDivisor(symbol, sampleOpen);
  const decimals = symbol === 'XAUUSD' ? 2 : 1;
  const roundFactor = Math.pow(10, decimals);
  const roundP = (v: number) => Math.round(v * roundFactor) / roundFactor;

  const candles: CompactCandleTuple[] = [];
  let prevTime = -1;

  for (let i = 0; i < count; i++) {
    const off = i * 24;
    const secOffset = view.getUint32(off, false);
    const openRaw = view.getUint32(off + 4, false);
    const closeRaw = view.getUint32(off + 8, false);
    const lowRaw = view.getUint32(off + 12, false);
    const highRaw = view.getUint32(off + 16, false);
    const vol = view.getFloat32(off + 20, false);

    if (openRaw === 0 || highRaw === 0 || lowRaw === 0 || closeRaw === 0) continue;

    const open = roundP(openRaw / divisor);
    const close = roundP(closeRaw / divisor);
    const low = roundP(lowRaw / divisor);
    const high = roundP(highRaw / divisor);
    const volume = Number.isFinite(vol) && vol >= 0 ? Number(vol.toFixed(4)) : 0;

    // Filter out Dukascopy zero-volume flat placeholder ticks during market closure
    if (volume === 0 && open === close && high === low && open === high) {
      continue;
    }

    const time = baseTimeSec + secOffset;
    if (time <= prevTime) continue;
    prevTime = time;

    // Guarantee valid OHLC envelope
    const safeHigh = Math.max(open, close, high, low);
    const safeLow = Math.min(open, close, high, low);

    candles.push([time, open, safeHigh, safeLow, close, volume]);
  }

  return candles;
}

function jsonResp(body: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const symbolParam = (url.searchParams.get('symbol') || '').toUpperCase();
    if (symbolParam !== 'XAUUSD' && symbolParam !== 'US100') {
      return jsonResp({ error: 'Unsupported symbol. Use XAUUSD or US100.' }, 400);
    }
    const symbol: ProxySymbol = symbolParam;

    const granParam = (url.searchParams.get('granularity') || 'min').toLowerCase();
    if (granParam !== 'min' && granParam !== 'hour' && granParam !== 'day') {
      return jsonResp({ error: 'Invalid granularity. Use min, hour, or day.' }, 400);
    }
    const granularity: ProxyGranularity = granParam;

    const year = Number(url.searchParams.get('year'));
    if (!Number.isInteger(year) || year < 2015 || year > 2027) {
      return jsonResp({ error: 'Invalid year parameter.' }, 400);
    }

    const instrument = DUKASCOPY_INSTRUMENT[symbol];
    let upstreamUrl = '';
    let baseTimeSec = 0;
    let periodEndMs = 0;

    if (granularity === 'day') {
      upstreamUrl = `https://datafeed.dukascopy.com/datafeed/${instrument}/${year}/BID_candles_day_1.bi5`;
      baseTimeSec = Math.floor(Date.UTC(year, 0, 1) / 1000);
      periodEndMs = Date.UTC(year + 1, 0, 1);
    } else if (granularity === 'hour') {
      const month = Number(url.searchParams.get('month'));
      if (!Number.isInteger(month) || month < 0 || month > 11) {
        return jsonResp({ error: 'Invalid month (0-11).' }, 400);
      }
      const mm = String(month).padStart(2, '0');
      upstreamUrl = `https://datafeed.dukascopy.com/datafeed/${instrument}/${year}/${mm}/BID_candles_hour_1.bi5`;
      baseTimeSec = Math.floor(Date.UTC(year, month, 1) / 1000);
      periodEndMs = Date.UTC(year, month + 1, 1);
    } else {
      const month = Number(url.searchParams.get('month'));
      const day = Number(url.searchParams.get('day'));
      if (!Number.isInteger(month) || month < 0 || month > 11) {
        return jsonResp({ error: 'Invalid month (0-11).' }, 400);
      }
      if (!Number.isInteger(day) || day < 1 || day > 31) {
        return jsonResp({ error: 'Invalid day (1-31).' }, 400);
      }
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      upstreamUrl = `https://datafeed.dukascopy.com/datafeed/${instrument}/${year}/${mm}/${dd}/BID_candles_min_1.bi5`;
      baseTimeSec = Math.floor(Date.UTC(year, month, day) / 1000);
      periodEndMs = Date.UTC(year, month, day + 1);
    }

    // Historical periods older than 2 days are immutable on Vercel Edge CDN!
    const isImmutable = periodEndMs < Date.now() - 2 * 86400 * 1000;
    const cacheHeader = isImmutable
      ? 'public, s-maxage=31536000, stale-while-revalidate=86400, immutable'
      : 'public, s-maxage=300, stale-while-revalidate=600';

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let upstreamResp: Response;
    try {
      upstreamResp = await fetch(upstreamUrl, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TraderTrainer/0.2)',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (upstreamResp.status === 404) {
      return jsonResp({ symbol, granularity, candles: [], empty: true }, 200, cacheHeader);
    }
    if (!upstreamResp.ok) {
      return jsonResp(
        { error: `Upstream Dukascopy HTTP ${upstreamResp.status}` },
        502,
        'no-store'
      );
    }

    const arrayBuf = await upstreamResp.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    if (bytes.length === 0) {
      return jsonResp({ symbol, granularity, candles: [], empty: true }, 200, cacheHeader);
    }

    const candles = parseDukascopyBi5(bytes, baseTimeSec, symbol);
    return jsonResp({ symbol, granularity, candles }, 200, cacheHeader);
  } catch (err) {
    return jsonResp(
      { error: err instanceof Error ? err.message : 'Market data proxy error' },
      500,
      'no-store'
    );
  }
}
