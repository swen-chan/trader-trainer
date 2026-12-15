import { MarketSymbol } from '../types/trading';

export interface AssetSpec {
  symbol: MarketSymbol;
  nameZh: string;
  nameEn: string;
  shortLabel: string;
  badgeZh: string;
  badgeEn: string;
  baseUnit: string;
  quoteUnit: string;
  priceDecimals: number;
  qtyDecimals: number;
  is24x7: boolean;
  feedZh: string;
  feedEn: string;
  hoursHintZh: string;
  hoursHintEn: string;
}

export const ALL_SYMBOLS: MarketSymbol[] = ['BTCUSDT', 'XAUUSD', 'US100'];

export const ASSET_SPECS: Record<MarketSymbol, AssetSpec> = {
  BTCUSDT: {
    symbol: 'BTCUSDT',
    nameZh: '比特币永续',
    nameEn: 'Bitcoin Perp',
    shortLabel: 'BTC',
    badgeZh: '永续 24/7',
    badgeEn: 'PERP 24/7',
    baseUnit: 'BTC',
    quoteUnit: 'USDT',
    priceDecimals: 1,
    qtyDecimals: 4,
    is24x7: true,
    feedZh: 'Binance 1m 实盘源',
    feedEn: 'Binance 1m Feed',
    hoursHintZh: '7×24h 全天候交易',
    hoursHintEn: '24/7 Continuous',
  },
  XAUUSD: {
    symbol: 'XAUUSD',
    nameZh: '现货黄金',
    nameEn: 'Spot Gold',
    shortLabel: 'GOLD',
    badgeZh: '贵金属 CFD',
    badgeEn: 'GOLD CFD',
    baseUnit: 'oz',
    quoteUnit: 'USD',
    priceDecimals: 2,
    qtyDecimals: 2,
    is24x7: false,
    feedZh: 'Dukascopy 1m 机构源',
    feedEn: 'Dukascopy 1m Feed',
    hoursHintZh: '周一至周五 · 周末休市跳空',
    hoursHintEn: 'Mon–Fri · Weekend Gaps',
  },
  US100: {
    symbol: 'US100',
    nameZh: '纳斯达克 100',
    nameEn: 'Nasdaq 100',
    shortLabel: 'US100',
    badgeZh: '美股指数 CFD',
    badgeEn: 'INDEX CFD',
    baseUnit: 'US100',
    quoteUnit: 'USD',
    priceDecimals: 1,
    qtyDecimals: 3,
    is24x7: false,
    feedZh: 'Dukascopy 1m 机构源',
    feedEn: 'Dukascopy 1m Feed',
    hoursHintZh: '周一至周五 · 周末休市跳空',
    hoursHintEn: 'Mon–Fri · Weekend Gaps',
  },
};

export function normalizeSymbol(symbol?: string | null): MarketSymbol {
  if (symbol === 'XAUUSD' || symbol === 'US100' || symbol === 'BTCUSDT') {
    return symbol;
  }
  return 'BTCUSDT';
}

export function getAssetSpec(symbol?: string | null): AssetSpec {
  return ASSET_SPECS[normalizeSymbol(symbol)];
}

export function formatAssetPrice(value: number, symbol?: string | null): string {
  if (!Number.isFinite(value)) return '--';
  const decimals = getAssetSpec(symbol).priceDecimals;
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function roundAssetPrice(value: number, symbol?: string | null): number {
  const decimals = getAssetSpec(symbol).priceDecimals;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function floorAssetQty(value: number, symbol?: string | null): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const decimals = getAssetSpec(symbol).qtyDecimals;
  const factor = Math.pow(10, decimals);
  return Math.floor(value * factor + 1e-9) / factor;
}

export function formatAssetQty(value: number, symbol?: string | null): string {
  const decimals = getAssetSpec(symbol).qtyDecimals;
  const floored = floorAssetQty(value, symbol);
  return floored.toFixed(decimals);
}
