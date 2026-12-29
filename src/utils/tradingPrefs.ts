export type ColorPaletteId = 'GREEN_UP' | 'RED_UP' | 'BLUE_UP';

export interface PaletteColors {
  id: ColorPaletteId;
  up: string;
  down: string;
  upRgb: string;
  downRgb: string;
  upBgSoft: string;
  downBgSoft: string;
  upVol: string;
  downVol: string;
}

export const COLOR_PALETTES: Record<ColorPaletteId, PaletteColors> = {
  GREEN_UP: {
    id: 'GREEN_UP',
    up: '#00d084',
    down: '#f04452',
    upRgb: '0, 208, 132',
    downRgb: '240, 68, 82',
    upBgSoft: 'rgba(0, 208, 132, 0.14)',
    downBgSoft: 'rgba(240, 68, 82, 0.14)',
    upVol: 'rgba(0, 208, 132, 0.55)',
    downVol: 'rgba(240, 68, 82, 0.55)',
  },
  RED_UP: {
    id: 'RED_UP',
    up: '#f04452',
    down: '#00d084',
    upRgb: '240, 68, 82',
    downRgb: '0, 208, 132',
    upBgSoft: 'rgba(240, 68, 82, 0.14)',
    downBgSoft: 'rgba(0, 208, 132, 0.14)',
    upVol: 'rgba(240, 68, 82, 0.55)',
    downVol: 'rgba(0, 208, 132, 0.55)',
  },
  BLUE_UP: {
    id: 'BLUE_UP',
    up: '#2589ff',
    down: '#ec4899',
    upRgb: '37, 137, 255',
    downRgb: '236, 72, 153',
    upBgSoft: 'rgba(37, 137, 255, 0.15)',
    downBgSoft: 'rgba(236, 72, 153, 0.15)',
    upVol: 'rgba(37, 137, 255, 0.55)',
    downVol: 'rgba(236, 72, 153, 0.55)',
  },
};

export interface TradingUiPrefs {
  palette: ColorPaletteId;
  showQuickTradeBar: boolean;
  soundEnabled: boolean;
  soundVolume: number; // 0 .. 1
  profitEffectEnabled: boolean;
  quickTradeNotional: number;
  quickTradeLeverage: number;
}

const PREFS_STORAGE_KEY = 'trader_trainer_ui_prefs_v1';

export const DEFAULT_TRADING_UI_PREFS: TradingUiPrefs = {
  palette: 'GREEN_UP',
  showQuickTradeBar: false,
  soundEnabled: true,
  soundVolume: 0.45,
  profitEffectEnabled: true,
  quickTradeNotional: 1000,
  quickTradeLeverage: 10,
};

export function loadTradingUiPrefs(): TradingUiPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_TRADING_UI_PREFS;
    const parsed = JSON.parse(raw) as Partial<TradingUiPrefs>;
    const palette: ColorPaletteId =
      parsed.palette === 'RED_UP' || parsed.palette === 'BLUE_UP' || parsed.palette === 'GREEN_UP'
        ? parsed.palette
        : 'GREEN_UP';
    const soundVolume =
      typeof parsed.soundVolume === 'number' && Number.isFinite(parsed.soundVolume)
        ? Math.max(0, Math.min(1, parsed.soundVolume))
        : DEFAULT_TRADING_UI_PREFS.soundVolume;
    const quickTradeNotional =
      typeof parsed.quickTradeNotional === 'number' && parsed.quickTradeNotional > 0
        ? parsed.quickTradeNotional
        : DEFAULT_TRADING_UI_PREFS.quickTradeNotional;
    const quickTradeLeverage =
      typeof parsed.quickTradeLeverage === 'number' && parsed.quickTradeLeverage >= 1
        ? Math.max(1, Math.min(100, Math.round(parsed.quickTradeLeverage)))
        : DEFAULT_TRADING_UI_PREFS.quickTradeLeverage;

    return {
      palette,
      showQuickTradeBar: Boolean(parsed.showQuickTradeBar),
      soundEnabled: parsed.soundEnabled !== false,
      soundVolume,
      profitEffectEnabled: parsed.profitEffectEnabled !== false,
      quickTradeNotional,
      quickTradeLeverage,
    };
  } catch {
    return DEFAULT_TRADING_UI_PREFS;
  }
}

export function saveTradingUiPrefs(prefs: TradingUiPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function applyPaletteToDocument(paletteId: ColorPaletteId): void {
  if (typeof document === 'undefined') return;
  const pal = COLOR_PALETTES[paletteId] ?? COLOR_PALETTES.GREEN_UP;
  const root = document.documentElement;
  root.dataset.palette = pal.id.toLowerCase();
  root.style.setProperty('--up-green', pal.up);
  root.style.setProperty('--down-red', pal.down);
  root.style.setProperty('--up-green-bg', pal.upBgSoft);
  root.style.setProperty('--down-red-bg', pal.downBgSoft);
  root.style.setProperty('--up-rgb', pal.upRgb);
  root.style.setProperty('--down-rgb', pal.downRgb);
}
