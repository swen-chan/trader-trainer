export type McpMarketSymbol = 'BTCUSDT' | 'XAUUSD' | 'US100' | 'US500' | 'CN50';
export type McpTimeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface McpCandle {
  time: number; // UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface McpAssetSpec {
  symbol: McpMarketSymbol;
  name: string;
  quoteUnit: string;
  baseUnit: string;
  priceTick: number;
  priceDecimals: number;
  qtyStep: number;
  qtyDecimals: number;
  minQty: number;
  maxLeverage: number;
  makerFeeRate: number;
  takerFeeRate: number;
  baseSpreadBps: number;
  is24x7: boolean;
  defaultBasePrice: number;
}

export interface McpScenario {
  id: string;
  symbol: McpMarketSymbol;
  title: string;
  titleEn: string;
  tag: string;
  startDate: string;
  endDate: string;
  summaryEn: string;
  hasStaticCdn: boolean;
}

export interface ServerMarketDataset {
  symbol: McpMarketSymbol;
  source: 'BINANCE' | 'DUKASCOPY' | 'SYNTHETIC_FALLBACK';
  preWarm: Record<McpTimeframe, McpCandle[]>;
  minuteBars: McpCandle[];
  startTime: number;
  endTime: number;
}

export const MCP_TIMEFRAME_SECONDS: Record<McpTimeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

export const MCP_ASSET_SPECS: Record<McpMarketSymbol, McpAssetSpec> = {
  BTCUSDT: {
    symbol: 'BTCUSDT',
    name: 'Bitcoin Perpetual',
    quoteUnit: 'USDT',
    baseUnit: 'BTC',
    priceTick: 0.1,
    priceDecimals: 1,
    qtyStep: 0.001,
    qtyDecimals: 3,
    minQty: 0.001,
    maxLeverage: 100,
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    baseSpreadBps: 1.0,
    is24x7: true,
    defaultBasePrice: 62000,
  },
  XAUUSD: {
    symbol: 'XAUUSD',
    name: 'Spot Gold',
    quoteUnit: 'USD',
    baseUnit: 'oz',
    priceTick: 0.05,
    priceDecimals: 2,
    qtyStep: 0.01,
    qtyDecimals: 2,
    minQty: 0.01,
    maxLeverage: 100,
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    baseSpreadBps: 1.4,
    is24x7: false,
    defaultBasePrice: 2350,
  },
  US100: {
    symbol: 'US100',
    name: 'Nasdaq 100',
    quoteUnit: 'USD',
    baseUnit: 'U',
    priceTick: 0.25,
    priceDecimals: 1,
    qtyStep: 0.001,
    qtyDecimals: 3,
    minQty: 0.001,
    maxLeverage: 100,
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    baseSpreadBps: 1.2,
    is24x7: false,
    defaultBasePrice: 18500,
  },
  US500: {
    symbol: 'US500',
    name: 'S&P 500',
    quoteUnit: 'USD',
    baseUnit: 'U',
    priceTick: 0.1,
    priceDecimals: 1,
    qtyStep: 0.001,
    qtyDecimals: 3,
    minQty: 0.001,
    maxLeverage: 100,
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    baseSpreadBps: 1.0,
    is24x7: false,
    defaultBasePrice: 5400,
  },
  CN50: {
    symbol: 'CN50',
    name: 'FTSE China A50',
    quoteUnit: 'USD',
    baseUnit: 'U',
    priceTick: 0.5,
    priceDecimals: 1,
    qtyStep: 0.01,
    qtyDecimals: 2,
    minQty: 0.01,
    maxLeverage: 100,
    makerFeeRate: 0.0002,
    takerFeeRate: 0.0005,
    baseSpreadBps: 1.8,
    is24x7: false,
    defaultBasePrice: 13200,
  },
};

export const PRECOOKED_CAMPAIGN_IDS = new Set<string>([
  'us100_2020_circuit_breakers',
  'us100_2022_cpi_reversal',
  'us100_2023_nvda_ai_boom',
  'us100_2024_election_rally',
  'us100_2024_yen_carry',
  'us500_2020_circuit_breakers',
  'us500_2022_cpi_bear',
  'us500_2023_svb_crisis',
  'us500_2024_election_breakout',
  'us500_2024_yen_carry',
  'xau_2020_covid_flush',
  'xau_2022_geopolitics',
  'xau_2023_oct_geopolitical_surge',
  'xau_2023_svb_breakout',
  'xau_2024_ath_breakout',
  'xau_2024_nov_election_flush',
]);

export const MCP_SCENARIOS: McpScenario[] = [
  // BTCUSDT
  { id: '2019_1025_surge', symbol: 'BTCUSDT', title: '2019 · 1025 绝地逼空反转', titleEn: '2019 · Oct 25 Short Squeeze Reversal', tag: 'Short Squeeze', startDate: '2019-10-23', endDate: '2019-10-29', summaryEn: 'Vertical short squeeze breakout after months of bleed.', hasStaticCdn: false },
  { id: '2020_312_crash', symbol: 'BTCUSDT', title: '2020 · 312 全球流动性危机', titleEn: '2020 · March 12 Liquidity Crash', tag: 'Black Swan', startDate: '2020-03-11', endDate: '2020-03-16', summaryEn: 'Cascading liquidations across global risk assets.', hasStaticCdn: false },
  { id: '2020_dec_20k_breakout', symbol: 'BTCUSDT', title: '2020 · 突破 20,000 历史前高', titleEn: '2020 · $20K All-Time High Breakout', tag: 'ATH Breakout', startDate: '2020-12-14', endDate: '2020-12-21', summaryEn: 'Clean multi-day trend continuation clearing a 3-year ceiling.', hasStaticCdn: false },
  { id: '2021_519_volatility', symbol: 'BTCUSDT', title: '2021 · 519 高位瀑布与巨震', titleEn: '2021 · May 19 Liquidation Cascade', tag: 'Extreme Volatility', startDate: '2021-05-18', endDate: '2021-05-24', summaryEn: '30%+ intraday capitulation wick followed by violent two-way chop.', hasStaticCdn: false },
  { id: '2022_luna_depeg', symbol: 'BTCUSDT', title: '2022 · LUNA 崩盘连锁反应', titleEn: '2022 · LUNA / UST Collapse', tag: 'Structural Breakdown', startDate: '2022-05-08', endDate: '2022-05-14', summaryEn: 'UST depeg forced relentless downside before oversold bounce.', hasStaticCdn: false },
  { id: '2022_ftx_collapse', symbol: 'BTCUSDT', title: '2022 · FTX 暴雷破产周', titleEn: '2022 · FTX Insolvency Week', tag: 'Contagion Shock', startDate: '2022-11-06', endDate: '2022-11-12', summaryEn: 'Fakeout above range into breakdown compounded by CPI whipsaw.', hasStaticCdn: false },
  { id: '2023_svb_reversal', symbol: 'BTCUSDT', title: '2023 · 硅谷银行危机深V反转', titleEn: '2023 · SVB Banking Crisis V-Reversal', tag: 'V-Shape Reversal', startDate: '2023-03-10', endDate: '2023-03-17', summaryEn: 'Banking panic flushed into support before Fed backstop squeeze.', hasStaticCdn: false },
  { id: '2024_etf_launch', symbol: 'BTCUSDT', title: '2024 · 现货 ETF 获批博弈', titleEn: '2024 · Spot BTC ETF Approval', tag: 'Event Whipsaw', startDate: '2024-01-08', endDate: '2024-01-14', summaryEn: 'Headline pumps and sell-the-news flushes on both sides.', hasStaticCdn: false },
  { id: '2024_yen_carry_flush', symbol: 'BTCUSDT', title: '2024 · 日元套息平仓黑周一深 V', titleEn: '2024 · Yen Carry Unwind Crash & V-Bounce', tag: 'Carry Unwind', startDate: '2024-08-01', endDate: '2024-08-09', summaryEn: 'Global deleveraging flushed BTC below $50K before fierce V-recovery.', hasStaticCdn: false },
  { id: '2024_us_election_breakout', symbol: 'BTCUSDT', title: '2024 · 美国大选夜主升突破行情', titleEn: '2024 · US Election Night Vertical Breakout', tag: 'Trend Breakout', startDate: '2024-11-04', endDate: '2024-11-12', summaryEn: 'Election-night volume breakout cleared ATH into relentless squeeze.', hasStaticCdn: false },
  // XAUUSD
  { id: 'xau_2020_covid_flush', symbol: 'XAUUSD', title: '2020 · 美元荒流动性砸盘与深V', titleEn: '2020 · Dollar Squeeze Flush & V-Reversal', tag: 'Liquidity Flush', startDate: '2020-03-09', endDate: '2020-03-20', summaryEn: 'Gold liquidated to $1,450 before unlimited QE vertical rebound.', hasStaticCdn: true },
  { id: 'xau_2022_geopolitics', symbol: 'XAUUSD', title: '2022 · 地缘危机冲顶 2,070 回落', titleEn: '2022 · Geopolitical Spike to $2,070', tag: 'Safe-Haven Spike', startDate: '2022-03-04', endDate: '2022-03-16', summaryEn: 'Monday gap-up near $2,070 ATH before sharp reversal.', hasStaticCdn: true },
  { id: 'xau_2023_svb_breakout', symbol: 'XAUUSD', title: '2023 · 欧美银行风波避险主升', titleEn: '2023 · Banking Crisis Safe-Haven Breakout', tag: 'Breakout Trend', startDate: '2023-03-09', endDate: '2023-03-21', summaryEn: 'SVB turmoil launched gold from $1,810 past $2,000.', hasStaticCdn: true },
  { id: 'xau_2024_ath_breakout', symbol: 'XAUUSD', title: '2024 · 突破 2,400 历史新高行情', titleEn: '2024 · Central Bank Bid & $2,400 ATH Run', tag: 'ATH Momentum', startDate: '2024-04-01', endDate: '2024-04-15', summaryEn: 'ATH momentum followed by violent $100 Friday flushout.', hasStaticCdn: true },
  { id: 'xau_2023_oct_geopolitical_surge', symbol: 'XAUUSD', title: '2023 · 10月避险买盘暴力逼空', titleEn: '2023 · Oct Geopolitical Safe-Haven Surge', tag: 'Safe-Haven Rally', startDate: '2023-10-06', endDate: '2023-10-20', summaryEn: 'Oversold reversal from $1,810 into $180 safe-haven rally.', hasStaticCdn: true },
  { id: 'xau_2024_nov_election_flush', symbol: 'XAUUSD', title: '2024 · 大选后美元飙升黄金急杀', titleEn: '2024 · Post-Election Dollar Surge Gold Selloff', tag: 'Macro Reversal', startDate: '2024-11-04', endDate: '2024-11-15', summaryEn: 'Strong dollar cracked gold from $2,750 for a $200+ flush.', hasStaticCdn: true },
  // US100
  { id: 'us100_2020_circuit_breakers', symbol: 'US100', title: '2020 · 美股连环熔断史诗巨震', titleEn: '2020 · US Equity Circuit Breakers', tag: 'Circuit Breakers', startDate: '2020-03-09', endDate: '2020-03-20', summaryEn: 'Repeated circuit breakers and massive weekend gaps.', hasStaticCdn: true },
  { id: 'us100_2022_cpi_reversal', symbol: 'US100', title: '2022 · 10月 CPI 史诗级单日反转', titleEn: '2022 · Oct CPI Historic Intraday Reversal', tag: 'CPI Whipsaw', startDate: '2022-10-11', endDate: '2022-10-21', summaryEn: 'Hot CPI flushed Nasdaq to 10,440 before 500+ pt reversal.', hasStaticCdn: true },
  { id: 'us100_2023_nvda_ai_boom', symbol: 'US100', title: '2023 · 英伟达财报引爆 AI 逼空', titleEn: '2023 · NVIDIA Earnings AI Short Squeeze', tag: 'AI Breakout', startDate: '2023-05-22', endDate: '2023-06-02', summaryEn: 'Blowout AI guidance sparked a runaway tech breakout.', hasStaticCdn: true },
  { id: 'us100_2024_yen_carry', symbol: 'US100', title: '2024 · 日元套息平仓黑色星期一', titleEn: '2024 · Yen Carry Unwind Black Monday', tag: 'Gap Crash', startDate: '2024-07-31', endDate: '2024-08-12', summaryEn: 'BOJ hike + weak NFP triggered 6%+ Monday gap crash and V-recovery.', hasStaticCdn: true },
  { id: 'us100_2024_election_rally', symbol: 'US100', title: '2024 · 美国大选科技股跳空主升', titleEn: '2024 · US Election Tech Gap Breakout', tag: 'Gap Breakout', startDate: '2024-11-04', endDate: '2024-11-15', summaryEn: 'Post-election risk-on surge gapped Nasdaq to fresh ATHs.', hasStaticCdn: true },
  // US500
  { id: 'us500_2020_circuit_breakers', symbol: 'US500', title: '2020 · 标普四次熔断史诗暴跌', titleEn: '2020 · S&P 500 Four Circuit Breakers', tag: 'Circuit Breakers', startDate: '2020-03-09', endDate: '2020-03-23', summaryEn: 'Four circuit breakers in two weeks as S&P 500 plunged from 2,950 to 2,200.', hasStaticCdn: true },
  { id: 'us500_2022_cpi_bear', symbol: 'US500', title: '2022 · 6月通胀失控跌入熊市', titleEn: '2022 · June CPI Bear Market Plunge', tag: 'Inflation Bear', startDate: '2022-06-08', endDate: '2022-06-22', summaryEn: '8.6% CPI and 75bp Fed hike sent S&P 500 into bear market.', hasStaticCdn: true },
  { id: 'us500_2023_svb_crisis', symbol: 'US500', title: '2023 · 硅谷银行危机与流动性反转', titleEn: '2023 · SVB Banking Crisis Reversal', tag: 'Banking Shock', startDate: '2023-03-08', endDate: '2023-03-22', summaryEn: 'SVB collapse sparked panic before Fed backstop gap whipsaws.', hasStaticCdn: true },
  { id: 'us500_2024_yen_carry', symbol: 'US500', title: '2024 · 日元套息闪崩与深 V 修复', titleEn: '2024 · Yen Carry Unwind & V-Recovery', tag: 'Gap Crash', startDate: '2024-07-31', endDate: '2024-08-14', summaryEn: 'VIX spiked above 65 in Monday gap crash followed by V-recovery.', hasStaticCdn: true },
  { id: 'us500_2024_election_breakout', symbol: 'US500', title: '2024 · 大选周标普冲破 6,000 大关', titleEn: '2024 · Election Week Breakout Past 6,000', tag: '6,000 Milestone', startDate: '2024-11-04', endDate: '2024-11-15', summaryEn: 'Election clarity and FOMC week launched S&P 500 past 6,000.', hasStaticCdn: true },
  // CN50
  { id: 'cn50_2020_covid_reopen', symbol: 'CN50', title: '2020 · 疫情恐慌与春节后深 V 反击', titleEn: '2020 · COVID Panic & Post-Holiday V-Reversal', tag: 'Panic V-Turn', startDate: '2020-01-23', endDate: '2020-02-07', summaryEn: 'Offshore A50 plunged then staged an explosive post-reopen V-reversal.', hasStaticCdn: false },
  { id: 'cn50_2021_core_assets_top', symbol: 'CN50', title: '2021 · 春节核心抱团资产见顶崩盘', titleEn: '2021 · Core Blue-Chip Blow-Off Top', tag: 'Blow-Off Top', startDate: '2021-02-17', endDate: '2021-03-08', summaryEn: 'Gapped to record 20,600 then dropped 18%+ over two weeks.', hasStaticCdn: false },
  { id: 'cn50_2022_oct_capitulation', symbol: 'CN50', title: '2022 · 10月外资恐慌砸盘与冰点反转', titleEn: '2022 · Oct Capitulation & Sentiment Bottom', tag: 'Capitulation', startDate: '2022-10-21', endDate: '2022-11-08', summaryEn: 'Liquidation to 11,100 followed by explosive volume reversal.', hasStaticCdn: false },
  { id: 'cn50_2024_924_stimulus', symbol: 'CN50', title: '2024 · 「9·24」政策史诗逼空与节后剧震', titleEn: '2024 · 924 Policy Short Squeeze & Whiplash', tag: 'Policy Squeeze', startDate: '2024-09-23', endDate: '2024-10-14', summaryEn: 'Stimulus triggered a 35%+ squeeze followed by violent whipsaws.', hasStaticCdn: false },
];

export function normalizeMcpSymbol(raw?: string): McpMarketSymbol {
  const up = String(raw || 'BTCUSDT').trim().toUpperCase();
  if (up === 'XAUUSD' || up === 'GOLD' || up === 'XAU') return 'XAUUSD';
  if (up === 'US100' || up === 'NASDAQ' || up === 'NDX' || up === 'NAS100') return 'US100';
  if (up === 'US500' || up === 'SPX' || up === 'SPY' || up === 'SP500') return 'US500';
  if (up === 'CN50' || up === 'A50') return 'CN50';
  return 'BTCUSDT';
}

export function roundMcpPrice(price: number, symbol: McpMarketSymbol): number {
  const spec = MCP_ASSET_SPECS[symbol];
  return Number((Math.round(price / spec.priceTick) * spec.priceTick).toFixed(spec.priceDecimals));
}

export function floorMcpQty(qty: number, symbol: McpMarketSymbol): number {
  const spec = MCP_ASSET_SPECS[symbol];
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  return Number((Math.floor(qty / spec.qtyStep + 1e-9) * spec.qtyStep).toFixed(spec.qtyDecimals));
}

export function getMcpBucketTime(tsSec: number, tf: McpTimeframe): number {
  const step = MCP_TIMEFRAME_SECONDS[tf];
  return Math.floor(tsSec / step) * step;
}

export function resampleCandles(bars: McpCandle[], tf: McpTimeframe): McpCandle[] {
  if (bars.length === 0) return [];
  const out: McpCandle[] = [];
  for (const b of bars) {
    const bucket = getMcpBucketTime(b.time, tf);
    const last = out[out.length - 1];
    if (!last || last.time !== bucket) {
      out.push({ time: bucket, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });
    } else {
      if (b.high > last.high) last.high = b.high;
      if (b.low < last.low) last.low = b.low;
      last.close = b.close;
      last.volume += b.volume;
    }
  }
  return out;
}

export function decodeDeltaSeries(arr: number[], stepSec: number, scale: number): McpCandle[] {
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
  const out: McpCandle[] = [];
  let prevT = Number(arr[0]);
  let prevC = Number(arr[1]);
  if (!Number.isFinite(prevT) || !Number.isFinite(prevC)) return [];
  for (let i = 2; i + 4 < arr.length; i += 5) {
    const time = prevT + Number(arr[i]) * stepSec;
    const oi = prevC + Number(arr[i + 1]);
    const ci = oi + Number(arr[i + 4]);
    const hi = Math.max(oi, ci) + Number(arr[i + 2]);
    const li = Math.min(oi, ci) - Number(arr[i + 3]);
    const open = oi / scale;
    const high = hi / scale;
    const low = li / scale;
    const close = ci / scale;
    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      close <= 0
    ) {
      continue;
    }
    const rangeBps = ((high - low) / close) * 10000;
    const bodyBps = (Math.abs(close - open) / close) * 10000;
    const volume = Math.round((12 + rangeBps * 18 + bodyBps * 9) * tfMult * 10) / 10;
    out.push({ time, open, high, low, close, volume });
    prevT = time;
    prevC = ci;
  }
  return out;
}

function makeSeededRng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic calibrated 1m candle generator used when upstream is unreachable
 * or in offline unit tests. Always produces smooth realistic multi-regime candles.
 */
export function generateCalibratedDataset(
  symbol: McpMarketSymbol,
  startTimeSec: number,
  endTimeSec: number
): ServerMarketDataset {
  const spec = MCP_ASSET_SPECS[symbol];
  const seed = (startTimeSec ^ (endTimeSec >>> 1) ^ symbol.charCodeAt(0) * 9973) >>> 0;
  const rng = makeSeededRng(seed);
  const preRollSec = 48 * 3600;
  const streamStart = Math.floor((startTimeSec - preRollSec) / 60) * 60;
  const streamEnd = Math.floor(endTimeSec / 60) * 60;
  const volPerMin = symbol === 'BTCUSDT' ? 0.0015 : symbol === 'XAUUSD' ? 0.0007 : 0.0009;

  let price = spec.defaultBasePrice * (0.85 + rng() * 0.3);
  let drift = (rng() - 0.5) * volPerMin * 0.35;
  const minuteBars: McpCandle[] = [];

  for (let t = streamStart; t <= streamEnd; t += 60) {
    // Respect Sat/Sun closure for TradFi symbols
    if (!spec.is24x7) {
      const dow = new Date(t * 1000).getUTCDay();
      const hour = new Date(t * 1000).getUTCHours();
      if (dow === 6 || (dow === 5 && hour >= 22) || (dow === 0 && hour < 22)) {
        continue;
      }
    }
    if (rng() < 0.008) {
      drift = (rng() - 0.5) * volPerMin * 0.65;
    }
    const z = (rng() + rng() + rng() - 1.5) * 1.15;
    const open = roundMcpPrice(price, symbol);
    const move = open * (drift + z * volPerMin);
    const close = roundMcpPrice(Math.max(spec.priceTick * 10, open + move), symbol);
    const wickUp = Math.abs(rng() * open * volPerMin * 0.9);
    const wickDn = Math.abs(rng() * open * volPerMin * 0.9);
    const high = roundMcpPrice(Math.max(open, close) + wickUp, symbol);
    const low = roundMcpPrice(Math.max(spec.priceTick * 5, Math.min(open, close) - wickDn), symbol);
    const volume = Number((10 + rng() * 120).toFixed(1));
    minuteBars.push({ time: t, open, high, low, close, volume });
    price = close;
  }

  const preBars = minuteBars.filter((b) => b.time < startTimeSec);
  return {
    symbol,
    source: 'SYNTHETIC_FALLBACK',
    minuteBars,
    preWarm: {
      '1m': preBars,
      '5m': resampleCandles(preBars, '5m'),
      '15m': resampleCandles(preBars, '15m'),
      '1h': resampleCandles(preBars, '1h'),
      '4h': resampleCandles(preBars, '4h'),
      '1d': resampleCandles(preBars, '1d'),
    },
    startTime: startTimeSec,
    endTime: endTimeSec,
  };
}

const datasetCache = new Map<string, ServerMarketDataset>();
const MAX_CACHE_ENTRIES = 10;

function cacheDataset(key: string, ds: ServerMarketDataset): void {
  if (datasetCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = datasetCache.keys().next().value;
    if (oldest) datasetCache.delete(oldest);
  }
  datasetCache.set(key, ds);
}

async function fetchBinance1mRange(startSec: number, endSec: number): Promise<McpCandle[]> {
  const endpoints = [
    'https://data-api.binance.vision/api/v3/klines',
    'https://api.binance.com/api/v3/klines',
  ];
  const out: McpCandle[] = [];
  const stepMs = 1000 * 60 * 1000; // 1000 minutes per page
  const startMs = startSec * 1000;
  const endMs = endSec * 1000;

  const pages: Array<{ s: number; e: number }> = [];
  for (let cur = startMs; cur <= endMs; cur += stepMs) {
    pages.push({ s: cur, e: Math.min(endMs, cur + stepMs - 1) });
  }

  // Fetch up to 6 pages concurrently
  const fetchPage = async (p: { s: number; e: number }): Promise<McpCandle[]> => {
    const qs = `symbol=BTCUSDT&interval=1m&startTime=${p.s}&endTime=${p.e}&limit=1000`;
    for (const base of endpoints) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      try {
        const resp = await fetch(`${base}?${qs}`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!resp.ok) continue;
        const rows = (await resp.json()) as Array<[number, string, string, string, string, string]>;
        if (!Array.isArray(rows)) continue;
        return rows.map((r) => ({
          time: Math.floor(r[0] / 1000),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
        }));
      } catch {
        clearTimeout(timer);
      }
    }
    return [];
  };

  for (let i = 0; i < pages.length; i += 6) {
    const batch = await Promise.all(pages.slice(i, i + 6).map(fetchPage));
    for (const chunk of batch) {
      for (const c of chunk) out.push(c);
    }
  }

  out.sort((a, b) => a.time - b.time);
  const deduped: McpCandle[] = [];
  for (const c of out) {
    if (deduped.length === 0 || deduped[deduped.length - 1].time !== c.time) {
      deduped.push(c);
    }
  }
  return deduped;
}

export async function loadServerMarketDataset(params: {
  symbol: McpMarketSymbol;
  startTimeSec: number;
  endTimeSec: number;
  scenarioId?: string;
  origin?: string;
  forceSynthetic?: boolean;
}): Promise<ServerMarketDataset> {
  const { symbol, startTimeSec, endTimeSec, scenarioId, origin, forceSynthetic } = params;
  const cacheKey = `${symbol}_${scenarioId || ''}_${startTimeSec}_${endTimeSec}_${forceSynthetic ? 'syn' : 'real'}`;
  const cached = datasetCache.get(cacheKey);
  if (cached) return cached;

  if (forceSynthetic) {
    const syn = generateCalibratedDataset(symbol, startTimeSec, endTimeSec);
    cacheDataset(cacheKey, syn);
    return syn;
  }

  // 1. Pre-baked static CDN bundle for 16 featured TradFi campaigns (Gold / US100 / US500)
  if (scenarioId && PRECOOKED_CAMPAIGN_IDS.has(scenarioId) && origin && origin.startsWith('http')) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      const resp = await fetch(`${origin}/data/campaigns/${scenarioId}.json?v=3`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const payload = (await resp.json()) as {
          v?: number;
          scale?: number;
          symbol?: string;
          d?: number[];
          h?: number[];
          m?: number[];
          m5?: number[];
          m15?: number[];
        };
        if (payload && payload.v === 2 && Array.isArray(payload.m) && payload.m.length >= 30) {
          const scale = payload.scale || 100;
          const allMin = decodeDeltaSeries(payload.m, 60, scale);
          if (allMin.length >= 30 && Number.isFinite(allMin[0].close) && allMin[0].close > 0) {
            const daily = decodeDeltaSeries(payload.d ?? [], 86400, scale);
            const hourly = decodeDeltaSeries(payload.h ?? [], 3600, scale);
            const m5 = payload.m5
              ? decodeDeltaSeries(payload.m5, 300, scale)
              : resampleCandles(allMin, '5m');
            const m15 = payload.m15
              ? decodeDeltaSeries(payload.m15, 900, scale)
              : resampleCandles(allMin, '15m');
            const h4 = resampleCandles(hourly, '4h');
            const preMin = allMin.filter((b) => b.time < startTimeSec);
            const ds: ServerMarketDataset = {
              symbol,
              source: 'DUKASCOPY',
              minuteBars: allMin,
              preWarm: {
                '1m': preMin,
                '5m': m5.filter((b) => b.time < startTimeSec),
                '15m': m15.filter((b) => b.time < startTimeSec),
                '1h': hourly.filter((b) => b.time < startTimeSec),
                '4h': h4.filter((b) => b.time < startTimeSec),
                '1d': daily.filter((b) => b.time < startTimeSec),
              },
              startTime: startTimeSec,
              endTime: endTimeSec,
            };
            cacheDataset(cacheKey, ds);
            return ds;
          }
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 2. Real Binance 1m feed for BTCUSDT (with 48h pre-roll so 15m/1h/4h have instant indicator warm-up)
  if (symbol === 'BTCUSDT') {
    try {
      const preRollStart = startTimeSec - 48 * 3600;
      const bars = await fetchBinance1mRange(preRollStart, endTimeSec);
      if (bars.length >= 120) {
        const preMin = bars.filter((b) => b.time < startTimeSec);
        const ds: ServerMarketDataset = {
          symbol,
          source: 'BINANCE',
          minuteBars: bars,
          preWarm: {
            '1m': preMin,
            '5m': resampleCandles(preMin, '5m'),
            '15m': resampleCandles(preMin, '15m'),
            '1h': resampleCandles(preMin, '1h'),
            '4h': resampleCandles(preMin, '4h'),
            '1d': resampleCandles(preMin, '1d'),
          },
          startTime: startTimeSec,
          endTime: endTimeSec,
        };
        cacheDataset(cacheKey, ds);
        return ds;
      }
    } catch {
      // Fall through to deterministic synthetic
    }
  }

  // 3. Calibrated deterministic fallback (never fails)
  const syn = generateCalibratedDataset(symbol, startTimeSec, endTimeSec);
  cacheDataset(cacheKey, syn);
  return syn;
}

/**
 * Strictly zero-lookahead multi-timeframe candle builder:
 * Never includes any 1m bar with `bar.time > currentClock`.
 */
export function buildZeroLookaheadCandles(
  ds: ServerMarketDataset,
  tf: McpTimeframe,
  currentClock: number,
  limit = 60
): McpCandle[] {
  const pre = ds.preWarm[tf] ?? [];
  const stepSec = MCP_TIMEFRAME_SECONDS[tf];
  const cutoffBucket = getMcpBucketTime(currentClock, tf);
  const out: McpCandle[] = [];

  for (const c of pre) {
    if (c.time < cutoffBucket) {
      out.push({ ...c });
    }
  }

  const lastPreTime = out.length > 0 ? out[out.length - 1].time : -Infinity;

  for (const m of ds.minuteBars) {
    if (m.time > currentClock) break;
    const bucket = Math.floor(m.time / stepSec) * stepSec;
    if (bucket < lastPreTime) continue;
    const last = out[out.length - 1];
    if (!last || last.time !== bucket) {
      out.push({
        time: bucket,
        open: m.open,
        high: m.high,
        low: m.low,
        close: m.close,
        volume: m.volume,
      });
    } else {
      if (m.high > last.high) last.high = m.high;
      if (m.low < last.low) last.low = m.low;
      last.close = m.close;
      last.volume += m.volume;
    }
  }

  const clamped = Math.max(5, Math.min(240, Math.floor(limit)));
  return out.length > clamped ? out.slice(out.length - clamped) : out;
}

export function getMarkPriceAtClock(ds: ServerMarketDataset, clock: number): number {
  const bars = ds.minuteBars;
  if (bars.length === 0) return MCP_ASSET_SPECS[ds.symbol].defaultBasePrice;
  // Binary search for latest bar with time <= clock
  let lo = 0;
  let hi = bars.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= clock) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return bars[ans].close;
}

export const SERVER_DAILY_MAX_ATTEMPTS = 3;

export function getServerTodayDailyKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dailyMulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function buildServerDailyCycleOrder(n: number, cycle: number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  const rng = dailyMulberry32((cycle * 2654435761) ^ 0x51f29a3b);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Mirrors `src/data/dailyChallenge.ts` bit-for-bit so server validation and MCP AI agents
 * always resolve the exact same Daily Challenge scenario as the frontend for any UTC dateKey.
 */
export function getServerDailyChallengeForDate(
  dateKey: string = getServerTodayDailyKey()
): (typeof MCP_SCENARIOS)[number] {
  const n = MCP_SCENARIOS.length;
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  const dayIndex = Number.isFinite(ms) ? Math.floor(ms / 86400000) : Math.floor(Date.now() / 86400000);
  const cycle = Math.floor(dayIndex / n);
  const posInCycle = ((dayIndex % n) + n) % n;
  const order = buildServerDailyCycleOrder(n, cycle);
  if (posInCycle === 0 && n > 1) {
    const prevOrder = buildServerDailyCycleOrder(n, cycle - 1);
    if (order[0] === prevOrder[n - 1]) {
      const tmp = order[0];
      order[0] = order[1];
      order[1] = tmp;
    }
  }
  return MCP_SCENARIOS[order[posInCycle]] ?? MCP_SCENARIOS[0];
}
