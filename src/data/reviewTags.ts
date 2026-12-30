export type ReviewTagCategory = 'strategy' | 'discipline';
export type ReviewTagTone = 'neutral' | 'positive' | 'negative';

export interface PresetReviewTag {
  id: string;
  category: ReviewTagCategory;
  tone: ReviewTagTone;
  zh: string;
  en: string;
}

export const PRESET_REVIEW_TAGS: PresetReviewTag[] = [
  // Strategy setups
  { id: 'trend_follow', category: 'strategy', tone: 'neutral', zh: '顺势趋势', en: 'Trend Follow' },
  { id: 'breakout', category: 'strategy', tone: 'neutral', zh: '突破入场', en: 'Breakout' },
  { id: 'pullback', category: 'strategy', tone: 'neutral', zh: '回踩接针', en: 'Pullback' },
  { id: 'mean_reversion', category: 'strategy', tone: 'neutral', zh: '均值回归', en: 'Mean Reversion' },
  { id: 'range_scalp', category: 'strategy', tone: 'neutral', zh: '区间波段', en: 'Range Scalp' },
  { id: 'news_event', category: 'strategy', tone: 'neutral', zh: '事件波动', en: 'Event Volatility' },

  // Discipline & psychology
  { id: 'strict_sl', category: 'discipline', tone: 'positive', zh: '严格止损', en: 'Strict SL' },
  { id: 'let_winners_run', category: 'discipline', tone: 'positive', zh: '拿住利润', en: 'Let Winners Run' },
  { id: 'fomo_chase', category: 'discipline', tone: 'negative', zh: '冲动追单', en: 'FOMO Chase' },
  { id: 'hold_loser', category: 'discipline', tone: 'negative', zh: '逆势扛单', en: 'Held Loser' },
  { id: 'revenge_trade', category: 'discipline', tone: 'negative', zh: '报复交易', en: 'Revenge Trade' },
  { id: 'overtrading', category: 'discipline', tone: 'negative', zh: '频繁交易', en: 'Overtrading' },
];

const PRESET_MAP = new Map<string, PresetReviewTag>(
  PRESET_REVIEW_TAGS.map((t) => [t.id, t])
);

export function getPresetReviewTag(id: string): PresetReviewTag | undefined {
  return PRESET_MAP.get(id);
}

export function formatReviewTagLabel(tag: string, lang: 'zh' | 'en'): string {
  const preset = PRESET_MAP.get(tag);
  if (preset) return lang === 'en' ? preset.en : preset.zh;
  return tag;
}

export function sanitizeCustomTag(raw: string): string {
  return raw
    .replace(/[<>&"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
}

export function normalizeReviewTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const cleaned = PRESET_MAP.has(raw) ? raw : sanitizeCustomTag(String(raw || ''));
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 8) break;
  }
  return out;
}
