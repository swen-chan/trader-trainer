// Vercel Serverless Proxy for Dukascopy historical binary `.bi5` candle feeds.
// Supports Spot Gold (XAUUSD), Nasdaq 100 (US100), S&P 500 (US500), and FTSE China A50 (CN50).
// Zero external npm dependencies (self-contained pure-TS LZMA1 decoder) to guarantee
// spotless Vercel Node ESM bundling with zero `amdefine` / NFT trace failures.
// Responses for historical dates are cached at Vercel's Edge CDN (`s-maxage=31536000, immutable`).

/* ==================== SELF-CONTAINED PURE-TS LZMA1 (.bi5) DECODER ==================== */
// Based on Igor Pavlov's public-domain LZMA SDK & Juan Mellado's MIT-licensed js-lzma decoder.

const K_NUM_STATES = 12;
const K_NUM_POS_SLOT_BITS = 6;
const K_NUM_LEN_TO_POS_STATES = 4;
const K_MATCH_MIN_LEN = 2;
const K_NUM_ALIGN_BITS = 4;
const K_START_POS_MODEL_INDEX = 4;
const K_END_POS_MODEL_INDEX = 14;
const K_NUM_FULL_DISTANCES = 1 << (K_END_POS_MODEL_INDEX / 2);
const K_NUM_LIT_CONTEXT_BITS_MAX = 8;
const K_NUM_POS_STATES_BITS_MAX = 4;
const MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024;

function initBitModels(probs: Int16Array): Int16Array {
  probs.fill(1024);
  return probs;
}

class ByteReader {
  private pos = 0;
  constructor(private readonly data: Uint8Array) {}
  readByte(): number {
    if (this.pos >= this.data.length) return 0;
    return this.data[this.pos++];
  }
}

class GrowableByteWriter {
  private buf: Uint8Array;
  private pos = 0;
  constructor(initialCapacity: number) {
    const cap = Math.max(1024, Math.min(initialCapacity, MAX_DECOMPRESSED_BYTES));
    this.buf = new Uint8Array(cap);
  }
  writeByte(b: number): void {
    if (this.pos >= MAX_DECOMPRESSED_BYTES) {
      throw new Error('LZMA output exceeds safety limit');
    }
    if (this.pos >= this.buf.length) {
      const next = new Uint8Array(Math.min(this.buf.length * 2, MAX_DECOMPRESSED_BYTES));
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.pos++] = b;
  }
  toUint8Array(): Uint8Array {
    return this.buf.subarray(0, this.pos);
  }
}

class LzOutWindow {
  private buffer = new Uint8Array(0);
  private windowSize = 0;
  private pos = 0;
  private streamPos = 0;
  private stream: GrowableByteWriter | null = null;

  create(windowSize: number): void {
    if (this.windowSize !== windowSize) {
      this.buffer = new Uint8Array(windowSize);
    }
    this.windowSize = windowSize;
    this.pos = 0;
    this.streamPos = 0;
  }

  setStream(stream: GrowableByteWriter): void {
    this.releaseStream();
    this.stream = stream;
  }

  releaseStream(): void {
    this.flush();
    this.stream = null;
  }

  init(): void {
    this.streamPos = 0;
    this.pos = 0;
  }

  flush(): void {
    if (!this.stream) return;
    let size = this.pos - this.streamPos;
    if (size !== 0) {
      while (size--) {
        this.stream.writeByte(this.buffer[this.streamPos++]);
      }
      if (this.pos >= this.windowSize) {
        this.pos = 0;
      }
      this.streamPos = this.pos;
    }
  }

  copyBlock(distance: number, len: number): void {
    let pos = this.pos - distance - 1;
    if (pos < 0) pos += this.windowSize;
    while (len--) {
      if (pos >= this.windowSize) pos = 0;
      this.buffer[this.pos++] = this.buffer[pos++];
      if (this.pos >= this.windowSize) this.flush();
    }
  }

  putByte(b: number): void {
    this.buffer[this.pos++] = b;
    if (this.pos >= this.windowSize) this.flush();
  }

  getByte(distance: number): number {
    let pos = this.pos - distance - 1;
    if (pos < 0) pos += this.windowSize;
    return this.buffer[pos];
  }
}

class RangeDecoder {
  private stream: ByteReader | null = null;
  private code = 0;
  private range = -1;

  setStream(stream: ByteReader): void {
    this.stream = stream;
  }

  init(): void {
    this.code = 0;
    this.range = -1;
    for (let i = 0; i < 5; i++) {
      this.code = (this.code << 8) | this.stream!.readByte();
    }
  }

  decodeDirectBits(numTotalBits: number): number {
    let result = 0;
    for (let i = numTotalBits; i > 0; i--) {
      this.range >>>= 1;
      const t = (this.code - this.range) >>> 31;
      this.code -= this.range & (t - 1);
      result = (result << 1) | (1 - t);
      if ((this.range & 0xff000000) === 0) {
        this.code = (this.code << 8) | this.stream!.readByte();
        this.range <<= 8;
      }
    }
    return result;
  }

  decodeBit(probs: Int16Array, index: number): number {
    const prob = probs[index];
    const newBound = (this.range >>> 11) * prob;
    if ((this.code ^ 0x80000000) < (newBound ^ 0x80000000)) {
      this.range = newBound;
      probs[index] = prob + ((2048 - prob) >>> 5);
      if ((this.range & 0xff000000) === 0) {
        this.code = (this.code << 8) | this.stream!.readByte();
        this.range <<= 8;
      }
      return 0;
    }
    this.range -= newBound;
    this.code -= newBound;
    probs[index] = prob - (prob >>> 5);
    if ((this.range & 0xff000000) === 0) {
      this.code = (this.code << 8) | this.stream!.readByte();
      this.range <<= 8;
    }
    return 1;
  }
}

class BitTreeDecoder {
  private models: Int16Array;
  constructor(private readonly numBitLevels: number) {
    this.models = initBitModels(new Int16Array(1 << numBitLevels));
  }
  init(): void {
    initBitModels(this.models);
  }
  decode(rd: RangeDecoder): number {
    let m = 1;
    for (let i = this.numBitLevels; i > 0; i--) {
      m = (m << 1) | rd.decodeBit(this.models, m);
    }
    return m - (1 << this.numBitLevels);
  }
  reverseDecode(rd: RangeDecoder): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < this.numBitLevels; i++) {
      const bit = rd.decodeBit(this.models, m);
      m = (m << 1) | bit;
      symbol |= bit << i;
    }
    return symbol;
  }
  static reverseDecodeAt(
    models: Int16Array,
    startIndex: number,
    rd: RangeDecoder,
    numBitLevels: number
  ): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < numBitLevels; i++) {
      const bit = rd.decodeBit(models, startIndex + m);
      m = (m << 1) | bit;
      symbol |= bit << i;
    }
    return symbol;
  }
}

class LenDecoder {
  private choice = initBitModels(new Int16Array(2));
  private lowCoder: BitTreeDecoder[] = [];
  private midCoder: BitTreeDecoder[] = [];
  private highCoder = new BitTreeDecoder(8);
  private numPosStates = 0;

  create(numPosStates: number): void {
    for (; this.numPosStates < numPosStates; this.numPosStates++) {
      this.lowCoder[this.numPosStates] = new BitTreeDecoder(3);
      this.midCoder[this.numPosStates] = new BitTreeDecoder(3);
    }
  }

  init(): void {
    initBitModels(this.choice);
    for (let i = 0; i < this.numPosStates; i++) {
      this.lowCoder[i].init();
      this.midCoder[i].init();
    }
    this.highCoder.init();
  }

  decode(rd: RangeDecoder, posState: number): number {
    if (rd.decodeBit(this.choice, 0) === 0) {
      return this.lowCoder[posState].decode(rd);
    }
    if (rd.decodeBit(this.choice, 1) === 0) {
      return 8 + this.midCoder[posState].decode(rd);
    }
    return 16 + this.highCoder.decode(rd);
  }
}

class LiteralSubDecoder {
  private decoders = initBitModels(new Int16Array(0x300));
  init(): void {
    initBitModels(this.decoders);
  }
  decodeNormal(rd: RangeDecoder): number {
    let symbol = 1;
    do {
      symbol = (symbol << 1) | rd.decodeBit(this.decoders, symbol);
    } while (symbol < 0x100);
    return symbol & 0xff;
  }
  decodeWithMatchByte(rd: RangeDecoder, matchByte: number): number {
    let symbol = 1;
    let mb = matchByte;
    do {
      const matchBit = (mb >> 7) & 1;
      mb <<= 1;
      const bit = rd.decodeBit(this.decoders, ((1 + matchBit) << 8) + symbol);
      symbol = (symbol << 1) | bit;
      if (matchBit !== bit) {
        while (symbol < 0x100) {
          symbol = (symbol << 1) | rd.decodeBit(this.decoders, symbol);
        }
        break;
      }
    } while (symbol < 0x100);
    return symbol & 0xff;
  }
}

export function decompressLzmaAlone(input: Uint8Array): Uint8Array {
  if (!input || input.length < 13) return new Uint8Array(0);

  const reader = new ByteReader(input);
  const propByte = reader.readByte();
  const lc = propByte % 9;
  const rem = Math.floor(propByte / 9);
  const lp = rem % 5;
  const pb = Math.floor(rem / 5);
  if (lc > K_NUM_LIT_CONTEXT_BITS_MAX || lp > 4 || pb > K_NUM_POS_STATES_BITS_MAX) {
    throw new Error('Invalid LZMA header properties');
  }

  let dictSize = 0;
  for (let i = 0, shift = 1; i < 4; i++, shift *= 256) {
    dictSize += reader.readByte() * shift;
  }
  if (dictSize < 0 || dictSize > 64 * 1024 * 1024) {
    throw new Error('Invalid LZMA dictionary size');
  }

  // Read 8-byte little-endian uncompressed size (all 0xFF = unknown / streaming EOF)
  let outSize = 0;
  let allFF = true;
  for (let i = 0; i < 8; i++) {
    const b = reader.readByte();
    if (b !== 0xff) allFF = false;
    if (i < 6) {
      outSize += b * Math.pow(256, i);
    }
  }
  if (allFF) outSize = -1;
  if (outSize === 0) return new Uint8Array(0);

  const numPosStates = 1 << pb;
  const posStateMask = numPosStates - 1;
  const litPosMask = (1 << lp) - 1;
  const literalCoders: LiteralSubDecoder[] = Array.from(
    { length: 1 << (lc + lp) },
    () => new LiteralSubDecoder()
  );

  const outWindow = new LzOutWindow();
  const dictSizeCheck = Math.max(dictSize, 1);
  outWindow.create(Math.max(dictSizeCheck, 1 << 12));

  const writer = new GrowableByteWriter(outSize > 0 ? outSize : input.length * 4);
  outWindow.setStream(writer);
  outWindow.init();

  const rd = new RangeDecoder();
  rd.setStream(reader);
  rd.init();

  const isMatchDecoders = initBitModels(new Int16Array(K_NUM_STATES << K_NUM_POS_STATES_BITS_MAX));
  const isRepDecoders = initBitModels(new Int16Array(K_NUM_STATES));
  const isRepG0Decoders = initBitModels(new Int16Array(K_NUM_STATES));
  const isRepG1Decoders = initBitModels(new Int16Array(K_NUM_STATES));
  const isRepG2Decoders = initBitModels(new Int16Array(K_NUM_STATES));
  const isRep0LongDecoders = initBitModels(
    new Int16Array(K_NUM_STATES << K_NUM_POS_STATES_BITS_MAX)
  );
  const posDecoders = initBitModels(
    new Int16Array(K_NUM_FULL_DISTANCES - K_END_POS_MODEL_INDEX)
  );
  const posSlotDecoder = Array.from(
    { length: K_NUM_LEN_TO_POS_STATES },
    () => new BitTreeDecoder(K_NUM_POS_SLOT_BITS)
  );
  const posAlignDecoder = new BitTreeDecoder(K_NUM_ALIGN_BITS);

  const lenDecoder = new LenDecoder();
  lenDecoder.create(numPosStates);
  lenDecoder.init();

  const repLenDecoder = new LenDecoder();
  repLenDecoder.create(numPosStates);
  repLenDecoder.init();

  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  let nowPos64 = 0;
  let prevByte = 0;

  while (outSize < 0 || nowPos64 < outSize) {
    const posState = nowPos64 & posStateMask;

    if (rd.decodeBit(isMatchDecoders, (state << K_NUM_POS_STATES_BITS_MAX) + posState) === 0) {
      const litIdx = ((nowPos64 & litPosMask) << lc) + ((prevByte & 0xff) >>> (8 - lc));
      const dec2 = literalCoders[litIdx];
      prevByte =
        state < 7
          ? dec2.decodeNormal(rd)
          : dec2.decodeWithMatchByte(rd, outWindow.getByte(rep0));
      outWindow.putByte(prevByte);
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      nowPos64++;
    } else {
      let len = 0;
      if (rd.decodeBit(isRepDecoders, state) === 1) {
        if (rd.decodeBit(isRepG0Decoders, state) === 0) {
          if (
            rd.decodeBit(isRep0LongDecoders, (state << K_NUM_POS_STATES_BITS_MAX) + posState) === 0
          ) {
            state = state < 7 ? 9 : 11;
            len = 1;
          }
        } else {
          let distance: number;
          if (rd.decodeBit(isRepG1Decoders, state) === 0) {
            distance = rep1;
          } else {
            if (rd.decodeBit(isRepG2Decoders, state) === 0) {
              distance = rep2;
            } else {
              distance = rep3;
              rep3 = rep2;
            }
            rep2 = rep1;
          }
          rep1 = rep0;
          rep0 = distance;
        }
        if (len === 0) {
          len = K_MATCH_MIN_LEN + repLenDecoder.decode(rd, posState);
          state = state < 7 ? 8 : 11;
        }
      } else {
        rep3 = rep2;
        rep2 = rep1;
        rep1 = rep0;

        len = K_MATCH_MIN_LEN + lenDecoder.decode(rd, posState);
        state = state < 7 ? 7 : 10;

        const lenToPosState =
          len - K_MATCH_MIN_LEN < K_NUM_LEN_TO_POS_STATES
            ? len - K_MATCH_MIN_LEN
            : K_NUM_LEN_TO_POS_STATES - 1;
        const posSlot = posSlotDecoder[lenToPosState].decode(rd);
        if (posSlot >= K_START_POS_MODEL_INDEX) {
          const numDirectBits = (posSlot >> 1) - 1;
          rep0 = (2 | (posSlot & 1)) << numDirectBits;
          if (posSlot < K_END_POS_MODEL_INDEX) {
            rep0 += BitTreeDecoder.reverseDecodeAt(
              posDecoders,
              rep0 - posSlot - 1,
              rd,
              numDirectBits
            );
          } else {
            rep0 += rd.decodeDirectBits(numDirectBits - K_NUM_ALIGN_BITS) << K_NUM_ALIGN_BITS;
            rep0 += posAlignDecoder.reverseDecode(rd);
            if (rep0 < 0) {
              if (rep0 === -1) break;
              throw new Error('Corrupt LZMA stream distance');
            }
          }
        } else {
          rep0 = posSlot;
        }
      }

      if (rep0 >= nowPos64 || rep0 >= dictSizeCheck) {
        throw new Error('Invalid LZMA back-reference distance');
      }

      outWindow.copyBlock(rep0, len);
      nowPos64 += len;
      prevByte = outWindow.getByte(0);
    }
  }

  outWindow.releaseStream();
  return writer.toUint8Array();
}

/* ==================== DUKASCOPY .bi5 PROXY & PARSER ==================== */

type ProxySymbol = 'XAUUSD' | 'US100' | 'US500' | 'CN50';
type ProxyGranularity = 'min' | 'hour' | 'day';

const DUKASCOPY_INSTRUMENT: Record<ProxySymbol, string> = {
  XAUUSD: 'XAUUSD',
  US100: 'USATECHIDXUSD',
  US500: 'USA500IDXUSD',
  CN50: 'CHIIDXUSD',
};

const PLAUSIBLE_BAND: Record<ProxySymbol, [number, number]> = {
  XAUUSD: [400, 12000],
  US100: [2000, 60000],
  US500: [800, 15000],
  CN50: [4000, 35000],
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

  const raw = decompressLzmaAlone(compressedBytes);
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

function isAllowedOrigin(request: Request): boolean {
  const reqHost = new URL(request.url).host.toLowerCase();
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');

  const checkUrlHost = (raw: string): boolean => {
    try {
      return new URL(raw).host.toLowerCase() === reqHost;
    } catch {
      return false;
    }
  };

  if (origin) return checkUrlHost(origin);
  if (referer) return checkUrlHost(referer);
  // Allow same-origin navigation/test requests without Origin/Referer
  return true;
}

function jsonResp(
  body: unknown,
  status = 200,
  cacheControl = 'no-store',
  dataStatus = 'ok'
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'X-Market-Data-Status': dataStatus,
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (!isAllowedOrigin(request)) {
      return jsonResp({ error: 'Cross-origin access is not permitted.' }, 403);
    }
    const url = new URL(request.url);
    const symbolParam = (url.searchParams.get('symbol') || '').toUpperCase();
    if (
      symbolParam !== 'XAUUSD' &&
      symbolParam !== 'US100' &&
      symbolParam !== 'US500' &&
      symbolParam !== 'CN50'
    ) {
      return jsonResp({ error: 'Unsupported symbol. Use XAUUSD, US100, US500, or CN50.' }, 400);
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

    const isProbe = url.searchParams.get('probe') === '1';
    const upstreamTimeoutMs = isProbe ? 3500 : 5000;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), upstreamTimeoutMs);
    let upstreamResp: Response;
    try {
      upstreamResp = await fetch(upstreamUrl, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; TraderTrainer/0.8)',
        },
      });
    } catch (fetchErr) {
      const isTimeout =
        fetchErr instanceof Error &&
        (fetchErr.name === 'AbortError' || /abort|timeout/i.test(fetchErr.message));
      const statusTag = isTimeout ? 'upstream-timeout' : 'upstream-network';
      const reason = isTimeout
        ? `Dukascopy timeout (${upstreamTimeoutMs}ms)`
        : fetchErr instanceof Error
          ? fetchErr.message
          : 'Upstream network error';
      console.warn(
        `[market-data] unavailable symbol=${symbol} gran=${granularity} probe=${isProbe ? 1 : 0} status=${statusTag} reason=${reason}`
      );
      return jsonResp(
        {
          symbol,
          granularity,
          candles: [],
          unavailable: true,
          upstreamStatus: isTimeout ? 504 : 502,
          reason,
        },
        200,
        'public, s-maxage=20, stale-while-revalidate=10',
        statusTag
      );
    } finally {
      clearTimeout(timer);
    }

    if (upstreamResp.status === 404) {
      return jsonResp({ symbol, granularity, candles: [], empty: true }, 200, cacheHeader, 'empty');
    }
    if (!upstreamResp.ok) {
      const statusTag =
        upstreamResp.status === 429
          ? 'upstream-429'
          : upstreamResp.status >= 500
            ? 'upstream-5xx'
            : `upstream-${upstreamResp.status}`;
      const reason = `Upstream Dukascopy HTTP ${upstreamResp.status}`;
      console.warn(
        `[market-data] unavailable symbol=${symbol} gran=${granularity} probe=${isProbe ? 1 : 0} status=${statusTag} reason=${reason}`
      );
      return jsonResp(
        {
          symbol,
          granularity,
          candles: [],
          unavailable: true,
          upstreamStatus: upstreamResp.status,
          reason,
        },
        200,
        'public, s-maxage=20, stale-while-revalidate=10',
        statusTag
      );
    }

    const arrayBuf = await upstreamResp.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    if (bytes.length === 0) {
      return jsonResp({ symbol, granularity, candles: [], empty: true }, 200, cacheHeader, 'empty');
    }

    const candles = parseDukascopyBi5(bytes, baseTimeSec, symbol);
    return jsonResp({ symbol, granularity, candles }, 200, cacheHeader, 'ok');
  } catch (err) {
    console.error('[market-data] unexpected server error:', err);
    return jsonResp(
      { error: err instanceof Error ? err.message : 'Market data proxy error' },
      500,
      'no-store',
      'server-error'
    );
  }
}
