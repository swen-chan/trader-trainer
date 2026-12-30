import { formatAssetPrice, getAssetSpec } from '../data/assets';
import { SessionAnalytics } from '../engine/analytics';
import { ReplaySession, TradeRecord } from '../types/trading';
import { formatPct, formatUTC, tradeActionLabel } from './format';

export interface TradeStatementPayload {
  session: ReplaySession;
  stats: SessionAnalytics;
  sessionTitle: string;
  lang: 'zh' | 'en';
}

export function escapeCsvCell(value: string | number | undefined | null): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function resolvePositionSlot(trade: TradeRecord): 'LONG' | 'SHORT' {
  if (trade.positionSide) return trade.positionSide;
  const isClose =
    trade.action === 'CLOSE' ||
    trade.action === 'PARTIAL_CLOSE' ||
    trade.action === 'TP' ||
    trade.action === 'SL' ||
    trade.action === 'LIQUIDATION';
  if (isClose) {
    return trade.side === 'SHORT' ? 'LONG' : 'SHORT';
  }
  return trade.side;
}

/**
 * Generates an Excel/Numbers-friendly UTF-8 BOM CSV trade statement for a settled session.
 */
export function buildTradeStatementCsv(payload: TradeStatementPayload): string {
  const { session, stats, sessionTitle, lang } = payload;
  const isZh = lang === 'zh';
  const spec = getAssetSpec(session.symbol);
  const fmtPrice = (v: number) => formatAssetPrice(v, session.symbol);

  const lines: string[][] = [
    [isZh ? 'Trader Trainer 模拟交易交割单' : 'Trader Trainer Trade Statement'],
    [isZh ? '训练场次' : 'Session', sessionTitle],
    [isZh ? '品种' : 'Symbol', `${spec.symbol} (${isZh ? spec.nameZh : spec.nameEn})`],
    [
      isZh ? '行情区间 (UTC)' : 'Market Window (UTC)',
      `${formatUTC(session.startTime)} ~ ${formatUTC(session.endTime)}`,
    ],
    [
      isZh ? '持仓模式' : 'Position Mode',
      session.positionMode === 'ONE_WAY'
        ? isZh
          ? '单向持仓'
          : 'One-Way'
        : isZh
          ? '双向持仓'
          : 'Hedge',
    ],
    [
      isZh ? `初始资金 (${spec.quoteUnit})` : `Initial Capital (${spec.quoteUnit})`,
      session.initialCapital.toFixed(2),
      isZh ? `结算净值 (${spec.quoteUnit})` : `Final Equity (${spec.quoteUnit})`,
      stats.finalEquity.toFixed(2),
    ],
    [
      isZh ? `净盈亏 (${spec.quoteUnit})` : `Net PnL (${spec.quoteUnit})`,
      stats.netPnl.toFixed(2),
      isZh ? '收益率' : 'Return',
      formatPct(stats.returnPct),
    ],
    [
      isZh ? '胜率' : 'Win Rate',
      `${stats.winRatePct.toFixed(1)}% (${stats.winCount}W/${stats.lossCount}L)`,
      isZh ? '盈亏比' : 'Payoff Ratio',
      Number.isFinite(stats.payoffRatio) ? `${stats.payoffRatio.toFixed(2)}:1` : 'INF',
    ],
    [
      isZh ? '最大回撤' : 'Max Drawdown',
      `-${stats.maxDrawdownPct.toFixed(2)}%`,
      isZh ? `累计手续费 (${spec.quoteUnit})` : `Total Fees (${spec.quoteUnit})`,
      stats.totalFees.toFixed(2),
    ],
    [],
    isZh
      ? [
          '序号',
          '时间 (UTC)',
          '操作',
          '成交方向',
          '归属仓位',
          `成交价 (${spec.quoteUnit})`,
          `数量 (${spec.baseUnit})`,
          `手续费 (${spec.quoteUnit})`,
          `毛盈亏 (${spec.quoteUnit})`,
          `净盈亏 (${spec.quoteUnit})`,
          `成交后余额 (${spec.quoteUnit})`,
          '备注',
        ]
      : [
          '#',
          'Time (UTC)',
          'Action',
          'Side',
          'Position',
          `Price (${spec.quoteUnit})`,
          `Size (${spec.baseUnit})`,
          `Fee (${spec.quoteUnit})`,
          `Gross PnL (${spec.quoteUnit})`,
          `Net PnL (${spec.quoteUnit})`,
          `Balance After (${spec.quoteUnit})`,
          'Note',
        ],
  ];

  session.trades.forEach((t, idx) => {
    const slot = resolvePositionSlot(t);
    lines.push([
      String(idx + 1),
      formatUTC(t.time),
      tradeActionLabel(t.action, t.side, lang),
      t.side === 'LONG' ? (isZh ? '买入/多' : 'BUY/LONG') : isZh ? '卖出/空' : 'SELL/SHORT',
      slot === 'LONG' ? (isZh ? '多仓' : 'LONG') : isZh ? '空仓' : 'SHORT',
      fmtPrice(t.price),
      String(t.size),
      t.fee.toFixed(4),
      t.grossPnl.toFixed(2),
      t.realizedPnl.toFixed(2),
      t.balanceAfter.toFixed(2),
      t.note ?? '',
    ]);
  });

  return '\uFEFF' + lines.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

/**
 * Generates a combined UTF-8 BOM CSV ledger across multiple settled local archive sessions.
 */
export function buildMultiSessionCsv(
  items: TradeStatementPayload[],
  lang: 'zh' | 'en'
): string {
  const isZh = lang === 'zh';
  const rows: string[][] = [
    isZh
      ? [
          '存档名称',
          '品种',
          '收益率',
          '时间 (UTC)',
          '操作',
          '成交方向',
          '归属仓位',
          '成交价',
          '数量',
          '手续费 (USDT)',
          '毛盈亏 (USDT)',
          '净盈亏 (USDT)',
          '成交后余额 (USDT)',
          '备注',
        ]
      : [
          'Session',
          'Symbol',
          'Session Return',
          'Time (UTC)',
          'Action',
          'Side',
          'Position',
          'Price',
          'Size',
          'Fee (USDT)',
          'Gross PnL (USDT)',
          'Net PnL (USDT)',
          'Balance After (USDT)',
          'Note',
        ],
  ];

  for (const item of items) {
    const spec = getAssetSpec(item.session.symbol);
    const fmtPrice = (v: number) => formatAssetPrice(v, item.session.symbol);
    for (const t of item.session.trades) {
      const slot = resolvePositionSlot(t);
      rows.push([
        item.sessionTitle,
        spec.symbol,
        formatPct(item.stats.returnPct),
        formatUTC(t.time),
        tradeActionLabel(t.action, t.side, lang),
        t.side === 'LONG' ? (isZh ? '买入/多' : 'BUY/LONG') : isZh ? '卖出/空' : 'SELL/SHORT',
        slot === 'LONG' ? (isZh ? '多仓' : 'LONG') : isZh ? '空仓' : 'SHORT',
        fmtPrice(t.price),
        String(t.size),
        t.fee.toFixed(4),
        t.grossPnl.toFixed(2),
        t.realizedPnl.toFixed(2),
        t.balanceAfter.toFixed(2),
        t.note ?? '',
      ]);
    }
  }

  return '\uFEFF' + rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function buildStatementFilename(session: ReplaySession, stats: SessionAnalytics): string {
  const symSlug = getAssetSpec(session.symbol).symbol.toLowerCase();
  const pctTag = `${stats.returnPct >= 0 ? 'plus' : 'minus'}${Math.abs(stats.returnPct).toFixed(1)}pct`;
  const d = new Date(session.startTime * 1000);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `trader-trainer-${symSlug}-${ymd}-${pctTag}.csv`;
}

export function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
