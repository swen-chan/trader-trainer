import { MarketSymbol, ScenarioPreset } from '../types/trading';

export const SCENARIO_PRESETS: ScenarioPreset[] = [
  /* ==================== BTCUSDT CAMPAIGNS ==================== */
  {
    id: '2019_1025_surge',
    symbol: 'BTCUSDT',
    title: '2019 · 1025 绝地逼空反转',
    titleEn: '2019 · Oct 25 Short Squeeze Reversal',
    tag: '单边爆拉',
    tagEn: 'Short Squeeze',
    startDate: '2019-10-23',
    endDate: '2019-10-29',
    summary: '长期阴跌缩量后突发巨量长阳反包，测试空头止损反应与右侧突破追进的果断度。',
    summaryEn: 'Massive volume vertical breakout after months of bleed. Tests short stop-loss discipline and breakout conviction.',
  },
  {
    id: '2020_312_crash',
    symbol: 'BTCUSDT',
    title: '2020 · 312 全球流动性危机',
    titleEn: '2020 · March 12 Liquidity Crash',
    tag: '极端暴跌',
    tagEn: 'Black Swan',
    startDate: '2020-03-11',
    endDate: '2020-03-16',
    summary: '美股熔断引发全球资产恐慌抛售，测试单边急跌与连环清算行情下的止损执行力。',
    summaryEn: 'Equity circuit-breakers triggered cascading liquidations across crypto. Ultimate test of risk limits and stop execution.',
  },
  {
    id: '2020_dec_20k_breakout',
    symbol: 'BTCUSDT',
    title: '2020 · 突破 20,000 历史前高',
    titleEn: '2020 · $20K All-Time High Breakout',
    tag: '主升突破',
    tagEn: 'ATH Breakout',
    startDate: '2020-12-14',
    endDate: '2020-12-21',
    summary: '三年历史大顶蓄势突破后的流畅多头趋势，适合练习顺势回踩均线加仓与拿住利润。',
    summaryEn: 'Clean trend continuation after clearing a 3-year ceiling. Ideal for practicing EMA pullback adds and riding winners.',
  },
  {
    id: '2021_519_volatility',
    symbol: 'BTCUSDT',
    title: '2021 · 519 高位瀑布与巨震',
    titleEn: '2021 · May 19 Liquidation Cascade',
    tag: '宽幅巨震',
    tagEn: 'Extreme Volatility',
    startDate: '2021-05-18',
    endDate: '2021-05-24',
    summary: '日内超 30% 深针急跌后进入高波动双边拉锯，适合训练大周期支撑阻力与仓位控制。',
    summaryEn: '30%+ intraday capitulation wick followed by violent two-way chop. Trains HTF level reading and sizing restraint.',
  },
  {
    id: '2022_luna_depeg',
    symbol: 'BTCUSDT',
    title: '2022 · LUNA 崩盘连锁反应',
    titleEn: '2022 · LUNA / UST Collapse',
    tag: '趋势破位',
    tagEn: 'Structural Breakdown',
    startDate: '2022-05-08',
    endDate: '2022-05-14',
    summary: 'UST 脱钩引发全市场抛售储备护盘失败，连续阴跌后出现超跌深针反弹。',
    summaryEn: 'UST depeg forced reserve liquidation and relentless downside before a sharp oversold capitulation bounce.',
  },
  {
    id: '2022_ftx_collapse',
    symbol: 'BTCUSDT',
    title: '2022 · FTX 暴雷破产周',
    titleEn: '2022 · FTX Insolvency Week',
    tag: '黑天鹅破位',
    tagEn: 'Contagion Shock',
    startDate: '2022-11-06',
    endDate: '2022-11-12',
    summary: '横盘区间假突破后连续破位下行，叠加美国 CPI 数据降温后的剧烈反抽。',
    summaryEn: 'Fakeout above range into multi-day breakdown, compounded by a violent US CPI relief whipsaw.',
  },
  {
    id: '2023_svb_reversal',
    symbol: 'BTCUSDT',
    title: '2023 · 硅谷银行危机深V反转',
    titleEn: '2023 · SVB Banking Crisis V-Reversal',
    tag: '深V反转',
    tagEn: 'V-Shape Reversal',
    startDate: '2023-03-10',
    endDate: '2023-03-17',
    summary: '传统银行风波先砸出黄金坑，随后美联储救市引爆连续逼空上涨行情。',
    summaryEn: 'Regional banking panic flushed price into support before Fed backstop news ignited a multi-day short squeeze.',
  },
  {
    id: '2024_etf_launch',
    symbol: 'BTCUSDT',
    title: '2024 · 现货 ETF 获批博弈',
    titleEn: '2024 · Spot BTC ETF Approval',
    tag: '多空双杀',
    tagEn: 'Event Whipsaw',
    startDate: '2024-01-08',
    endDate: '2024-01-14',
    summary: '利好预期冲高与落地洗盘交替出现，频繁上下插针，考验盈亏比选择与不追高纪律。',
    summaryEn: 'Headline pumps and sell-the-news flushes on both sides. Tests R:R selectivity and anti-FOMO discipline.',
  },
  {
    id: '2024_yen_carry_flush',
    symbol: 'BTCUSDT',
    title: '2024 · 日元套息平仓黑周一深 V',
    titleEn: '2024 · Yen Carry Unwind Crash & V-Bounce',
    tag: '流动性闪崩',
    tagEn: 'Carry Unwind',
    startDate: '2024-08-01',
    endDate: '2024-08-09',
    summary: '全球去杠杆引发周末连环急跌砸穿 50,000，随后数日强势反抽超 20%，检验恐慌盘止损与右侧反手节奏。',
    summaryEn: 'Global deleveraging flushed BTC below $50K on Monday before a fierce 20%+ V-shaped recovery.',
  },
  {
    id: '2024_us_election_breakout',
    symbol: 'BTCUSDT',
    title: '2024 · 美国大选夜主升突破行情',
    titleEn: '2024 · US Election Night Vertical Breakout',
    tag: '主升浪',
    tagEn: 'Trend Breakout',
    startDate: '2024-11-04',
    endDate: '2024-11-12',
    summary: '大选结果落地瞬间放量突破历史前高并一路逼空上行，专练顺势加仓拿单与不轻易逆势摸顶的定力。',
    summaryEn: 'Election-night volume breakout cleared ATH into a relentless short squeeze. Drills riding winners without top-calling.',
  },

  /* ==================== XAUUSD (SPOT GOLD) CAMPAIGNS ==================== */
  {
    id: 'xau_2020_covid_flush',
    symbol: 'XAUUSD',
    title: '2020 · 美元荒流动性砸盘与深V',
    titleEn: '2020 · Dollar Squeeze Flush & V-Reversal',
    tag: '流动性踩踏',
    tagEn: 'Liquidity Flush',
    startDate: '2020-03-09',
    endDate: '2020-03-20',
    summary: '疫情恐慌期避险资产亦遭无差别抛售换现金，暴跌至 1,450 后随美联储无限 QE 迅速反抽，含完整周末跳空考验。',
    summaryEn: 'Even gold got liquidated for cash during the dash-for-dollars crash to $1,450 before unlimited QE ignited a vertical rebound — includes real weekend gap risk.',
  },
  {
    id: 'xau_2022_geopolitics',
    symbol: 'XAUUSD',
    title: '2022 · 地缘危机冲顶 2,070 回落',
    titleEn: '2022 · Geopolitical Spike to $2,070',
    tag: '避险冲高',
    tagEn: 'Safe-Haven Spike',
    startDate: '2022-03-04',
    endDate: '2022-03-16',
    summary: '避险买盘推动黄金周一跳空高开并逼近历史前高 2,070，随后急转直下收割追高筹码，检验见顶止盈与周末隔夜风控。',
    summaryEn: 'Safe-haven demand sparked a Monday gap-up near $2,070 ATH before a sharp reversal punished late longs. Tests take-profit discipline and weekend gap management.',
  },
  {
    id: 'xau_2023_svb_breakout',
    symbol: 'XAUUSD',
    title: '2023 · 欧美银行风波避险主升',
    titleEn: '2023 · Banking Crisis Safe-Haven Breakout',
    tag: '避险主升',
    tagEn: 'Breakout Trend',
    startDate: '2023-03-09',
    endDate: '2023-03-21',
    summary: '硅谷银行与瑞信风波接连引爆，美债收益率暴跌助推黄金从 1,810 一路飙升突破 2,000 关口。',
    summaryEn: 'SVB and Credit Suisse turmoil crushed yields and launched gold straight from $1,810 past $2,000 across two tense trading weeks.',
  },
  {
    id: 'xau_2024_ath_breakout',
    symbol: 'XAUUSD',
    title: '2024 · 突破 2,400 历史新高行情',
    titleEn: '2024 · Central Bank Bid & $2,400 ATH Run',
    tag: '主升巨震',
    tagEn: 'ATH Momentum',
    startDate: '2024-04-01',
    endDate: '2024-04-15',
    summary: '强势单边突破连创历史新高，周五尾盘突发百美元天量闪崩洗盘，极度考验顺势拿单与止损纪律。',
    summaryEn: 'Relentless ATH momentum followed by a violent $100 Friday afternoon flushout. Trains trailing stops and trend discipline.',
  },
  {
    id: 'xau_2023_oct_geopolitical_surge',
    symbol: 'XAUUSD',
    title: '2023 · 10月避险买盘暴力逼空',
    titleEn: '2023 · Oct Geopolitical Safe-Haven Surge',
    tag: '避险逼空',
    tagEn: 'Safe-Haven Rally',
    startDate: '2023-10-06',
    endDate: '2023-10-20',
    summary: '超跌 1,810 后突发地缘避险需求，两周拉升近 180 美元直冲 1,990，极佳的底部反转与顺势持仓范本。',
    summaryEn: 'Sharp reversal from $1,810 oversold lows into a $180 safe-haven rally. Great drill for catching regime shifts.',
  },
  {
    id: 'xau_2024_nov_election_flush',
    symbol: 'XAUUSD',
    title: '2024 · 大选后美元飙升黄金急杀',
    titleEn: '2024 · Post-Election Dollar Surge Gold Selloff',
    tag: '高位回撤',
    tagEn: 'Macro Reversal',
    startDate: '2024-11-04',
    endDate: '2024-11-15',
    summary: '历史高位 2,750 附近突发强美元冲击，连续破位急跌超 200 美元，考验趋势反转果断止损与顺势做空执行。',
    summaryEn: 'Strong dollar shock cracked gold from $2,750 highs for a $200+ flush. Tests cutting longs early and flipping with momentum.',
  },

  /* ==================== US100 (NASDAQ 100) CAMPAIGNS ==================== */
  {
    id: 'us100_2020_circuit_breakers',
    symbol: 'US100',
    title: '2020 · 美股连环熔断史诗巨震',
    titleEn: '2020 · US Equity Circuit Breakers',
    tag: '熔断极端',
    tagEn: 'Circuit Breakers',
    startDate: '2020-03-09',
    endDate: '2020-03-20',
    summary: '两周内多次触发熔断，隔夜与周末大幅跳空常态化，极高波动率下唯有严控杠杆与仓位方能存活。',
    summaryEn: 'Repeated market-wide circuit breakers and massive weekend gaps. Only strict sizing and low leverage survive.',
  },
  {
    id: 'us100_2022_cpi_reversal',
    symbol: 'US100',
    title: '2022 · 10月 CPI 史诗级单日反转',
    titleEn: '2022 · Oct CPI Historic Intraday Reversal',
    tag: '数据深V',
    tagEn: 'CPI Whipsaw',
    startDate: '2022-10-11',
    endDate: '2022-10-21',
    summary: '超预期 CPI 瞬间砸穿熊市新低 10,440 后惊天反包暴拉超 500 点，经典多空双杀数据行情。',
    summaryEn: 'Hot CPI flushed Nasdaq to fresh bear lows at 10,440 before an explosive 500+ point intraday reversal trapped shorts.',
  },
  {
    id: 'us100_2023_nvda_ai_boom',
    symbol: 'US100',
    title: '2023 · 英伟达财报引爆 AI 逼空',
    titleEn: '2023 · NVIDIA Earnings AI Short Squeeze',
    tag: 'AI 逼空',
    tagEn: 'AI Breakout',
    startDate: '2023-05-22',
    endDate: '2023-06-02',
    summary: '盘后财报远超预期引爆科技股跳空主升浪，练习顺势回调做多与不逆势摸顶的交易纪律。',
    summaryEn: 'Blowout AI guidance sparked a runaway tech breakout. Tests trend-following conviction and resisting premature top-calling.',
  },
  {
    id: 'us100_2024_yen_carry',
    symbol: 'US100',
    title: '2024 · 日元套息平仓黑色星期一',
    titleEn: '2024 · Yen Carry Unwind Black Monday',
    tag: '跳空暴跌',
    tagEn: 'Gap Crash',
    startDate: '2024-07-31',
    endDate: '2024-08-12',
    summary: '非农爆冷叠加日本央行加息触发全球套息平仓，周一亚盘大幅跳空暴跌超 6% 后迅速展开深 V 修复。',
    summaryEn: 'Weak NFP plus BOJ hike triggered global carry-trade liquidations, a 6%+ Monday gap crash, and a fierce multi-day recovery.',
  },
  {
    id: 'us100_2024_election_rally',
    symbol: 'US100',
    title: '2024 · 美国大选科技股跳空主升',
    titleEn: '2024 · US Election Tech Gap Breakout',
    tag: '跳空主升',
    tagEn: 'Gap Breakout',
    startDate: '2024-11-04',
    endDate: '2024-11-15',
    summary: '大选靴子落地引爆风险偏好，纳指跳空高开创历史新高后在高位剧烈换手回踩，考验追高风控与止盈节奏。',
    summaryEn: 'Post-election risk-on surge gapped Nasdaq to fresh ATHs before sharp profit-taking volatility tested stop discipline.',
  },

  /* ==================== US500 (S&P 500 / SPY) CAMPAIGNS ==================== */
  {
    id: 'us500_2020_circuit_breakers',
    symbol: 'US500',
    title: '2020 · 标普四次熔断史诗暴跌',
    titleEn: '2020 · S&P 500 Four Circuit Breakers',
    tag: '四次熔断',
    tagEn: 'Circuit Breakers',
    startDate: '2020-03-09',
    endDate: '2020-03-23',
    summary: '两周内史无前例触发四次熔断，标普自 2,950 垂直砸穿 2,200 关口，极端跳空行情下严守轻仓与止损底线。',
    summaryEn: 'Four historic circuit breakers in two weeks as S&P 500 plunged from 2,950 to 2,200. Ultimate test of sizing and gap risk.',
  },
  {
    id: 'us500_2022_cpi_bear',
    symbol: 'US500',
    title: '2022 · 6月通胀失控跌入熊市',
    titleEn: '2022 · June CPI Bear Market Plunge',
    tag: '加息熊市',
    tagEn: 'Inflation Bear',
    startDate: '2022-06-08',
    endDate: '2022-06-22',
    summary: 'CPI 飙至 8.6% 叠加美联储超预期加息 75bp，标普跳空破位正式跌入技术熊市，专注顺势空头与反抽风控。',
    summaryEn: '8.6% CPI shock and a 75bp Fed hike sent S&P 500 gapping into an official bear market. Sharpens trend-short discipline.',
  },
  {
    id: 'us500_2023_svb_crisis',
    symbol: 'US500',
    title: '2023 · 硅谷银行危机与流动性反转',
    titleEn: '2023 · SVB Banking Crisis Reversal',
    tag: '危机深V',
    tagEn: 'Banking Shock',
    startDate: '2023-03-08',
    endDate: '2023-03-22',
    summary: '硅谷银行突发挤兑倒闭引爆恐慌抛售，周末紧急兜底方案落地后迎来剧烈跳空拉扯，考验宏观突发事件应对。',
    summaryEn: 'SVB collapse sparked panic selling before weekend Fed backstop triggered violent gap whipsaws and structure rebuilds.',
  },
  {
    id: 'us500_2024_yen_carry',
    symbol: 'US500',
    title: '2024 · 日元套息闪崩与深 V 修复',
    titleEn: '2024 · Yen Carry Unwind & V-Recovery',
    tag: '跳空深V',
    tagEn: 'Gap Crash',
    startDate: '2024-07-31',
    endDate: '2024-08-14',
    summary: '日本加息叠加美国非农爆冷引发跨资产去杠杆，VIX 飙破 65 后标普展开连续逼空修复，经典危机转折点。',
    summaryEn: 'BOJ hike and weak NFP spiked VIX above 65 in a Monday gap crash, followed by a relentless multi-session V-recovery.',
  },
  {
    id: 'us500_2024_election_breakout',
    symbol: 'US500',
    title: '2024 · 大选周标普冲破 6,000 大关',
    titleEn: '2024 · Election Week Breakout Past 6,000',
    tag: '突破整数关',
    tagEn: '6,000 Milestone',
    startDate: '2024-11-04',
    endDate: '2024-11-15',
    summary: '大选结果叠加美联储降息周推动标普强势站上 6,000 点里程碑，随后鲍威尔偏鹰表态引发高位回吐洗盘。',
    summaryEn: 'Election clarity and FOMC week launched S&P 500 past 6,000 before hawkish Fed remarks sparked a sharp pullback.',
  },

  /* ==================== CN50 (FTSE CHINA A50) CAMPAIGNS ==================== */
  {
    id: 'cn50_2020_covid_reopen',
    symbol: 'CN50',
    title: '2020 · 疫情恐慌与春节后深 V 反击',
    titleEn: '2020 · COVID Panic & Post-Holiday V-Reversal',
    tag: '极端跳空',
    tagEn: 'Panic V-Turn',
    startDate: '2020-01-23',
    endDate: '2020-02-07',
    summary: '春节休市期间外盘 A50 剧烈重挫，A 股节后千股跌停开盘随即展开暴力深 V 修复，极度考验恐慌盘纪律。',
    summaryEn: 'Offshore A50 plunged during Lunar New Year closure before an explosive post-reopen V-reversal punished panic shorts.',
  },
  {
    id: 'cn50_2021_core_assets_top',
    symbol: 'CN50',
    title: '2021 · 春节核心抱团资产见顶崩盘',
    titleEn: '2021 · Core Blue-Chip Blow-Off Top',
    tag: '高位见顶',
    tagEn: 'Blow-Off Top',
    startDate: '2021-02-17',
    endDate: '2021-03-08',
    summary: '开年跳空冲上 20,600 历史天价后迅速反转跌破所有均线，两周急跌超 18%，经典高位假突破与止损试金石。',
    summaryEn: 'Gapped to a record 20,600 before reversing violently for an 18%+ two-week selloff. Classic blow-off top stop-loss drill.',
  },
  {
    id: 'cn50_2022_oct_capitulation',
    symbol: 'CN50',
    title: '2022 · 10月外资恐慌砸盘与冰点反转',
    titleEn: '2022 · Oct Capitulation & Sentiment Bottom',
    tag: '情绪冰点',
    tagEn: 'Capitulation',
    startDate: '2022-10-21',
    endDate: '2022-11-08',
    summary: '情绪极端出清连续破位探底 11,100 后突发巨量放量长阳反转，训练左侧不盲目接飞刀、右侧确认顺势切入。',
    summaryEn: 'Relentless foreign-flow liquidation to 11,100 followed by an explosive volume reversal. Trains waiting for confirmation.',
  },
  {
    id: 'cn50_2024_924_stimulus',
    symbol: 'CN50',
    title: '2024 · 「9·24」政策史诗逼空与节后剧震',
    titleEn: '2024 · 924 Policy Short Squeeze & Whiplash',
    tag: '史诗逼空',
    tagEn: 'Policy Squeeze',
    startDate: '2024-09-23',
    endDate: '2024-10-14',
    summary: '重磅政策组合拳点燃 A50 十日暴涨超 35%，国庆后高位天量过山车剧烈洗盘，最极致的趋势拿单与高位止盈课。',
    summaryEn: 'Landmark stimulus triggered a 35%+ ten-day vertical squeeze followed by violent post-holiday whipsaws. Ultimate trend & profit-taking drill.',
  },
];

export function getScenariosForSymbol(symbol: MarketSymbol): ScenarioPreset[] {
  return SCENARIO_PRESETS.filter((s) => (s.symbol ?? 'BTCUSDT') === symbol);
}

export function getScenarioById(scenarioId?: string): ScenarioPreset | undefined {
  if (!scenarioId) return undefined;
  return SCENARIO_PRESETS.find((s) => s.id === scenarioId);
}

const QUICK_PLAY_HISTORY_KEY = 'trader_trainer_quick_play_history_v1';

export function loadQuickPlayHistory(symbol: MarketSymbol): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUICK_PLAY_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, string[]>;
    return Array.isArray(parsed[symbol]) ? parsed[symbol] : [];
  } catch {
    return [];
  }
}

export function recordQuickPlayHistory(symbol: MarketSymbol, scenarioId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(QUICK_PLAY_HISTORY_KEY);
    const parsed: Record<string, string[]> = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const poolSize = Math.max(1, getScenariosForSymbol(symbol).length);
    const prev = Array.isArray(parsed[symbol]) ? parsed[symbol] : [];
    const next = [...prev.filter((id) => id !== scenarioId), scenarioId];
    // Reset cycle once the user has experienced every curated scenario for this symbol
    parsed[symbol] = next.length >= poolSize ? [scenarioId] : next;
    localStorage.setItem(QUICK_PLAY_HISTORY_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

export function pickQuickPlayScenario(
  symbol: MarketSymbol,
  playedIds: string[] = [],
  rng: () => number = Math.random
): ScenarioPreset {
  const pool = getScenariosForSymbol(symbol);
  if (pool.length === 0) {
    return SCENARIO_PRESETS[0];
  }
  const playedSet = new Set(playedIds);
  const fresh = pool.filter((s) => !playedSet.has(s.id));
  let candidates = fresh;
  if (candidates.length === 0) {
    const lastPlayed = playedIds[playedIds.length - 1];
    candidates = pool.length > 1 ? pool.filter((s) => s.id !== lastPlayed) : pool;
  }
  const idx = Math.floor(Math.max(0, Math.min(0.999999, rng())) * candidates.length);
  return candidates[idx] ?? pool[0];
}

/**
 * Formats a UTC timestamp relative to session start day while keeping real UTC HH:MM
 * so traders still feel London / NY session cadence without revealing the calendar date.
 */
export function formatRelativeDayClock(
  tsSec: number,
  anchorStartSec: number,
  compact: boolean = false
): string {
  const anchorDayFloor = Math.floor(anchorStartSec / 86400) * 86400;
  const targetDayFloor = Math.floor(tsSec / 86400) * 86400;
  const dayDelta = Math.round((targetDayFloor - anchorDayFloor) / 86400);
  const d = new Date(tsSec * 1000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');

  if (dayDelta < 0) {
    return compact ? `${dayDelta}D ${hh}:${mm}` : `Pre ${dayDelta}D · ${hh}:${mm} UTC`;
  }
  const dayNum = dayDelta + 1;
  return compact ? `D${dayNum} ${hh}:${mm}` : `Day ${dayNum} · ${hh}:${mm} UTC`;
}
