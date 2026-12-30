import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Bell, ChevronDown, ChevronUp, Crosshair, Edit3, Lock, ShieldCheck, Tag, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  MAKER_FEE_RATE,
  UpdateLimitOrderParams,
  computeAvailableBalance,
  computeLiquidationPrice,
  computeUnrealizedPnl,
  getActivePositions,
  getOrderTargetPositionSide,
  getPendingReduceOnlySize,
  getPositionBySide,
} from '../engine/matchingEngine';
import { computeBreakevenStopLoss } from '../engine/riskTools';
import {
  DrawingItem,
  LimitOrder,
  MacroEvent,
  OrderSide,
  ReplaySession,
} from '../types/trading';
import { floorAssetQty, getAssetSpec } from '../data/assets';
import {
  formatDisplayPrice,
  formatDisplayPriceRaw,
  formatDisplayQty,
  getDisplayBaseUnit,
  isIndexedScale,
  toRealPrice,
  toRealQty,
} from '../utils/priceScale';
import { formatRelativeDayClock } from '../data/scenarios';
import {
  formatPct,
  formatShortUTC,
  formatUSDT,
  formatUTC,
  tradeActionLabel,
} from '../utils/format';
import { PercentSlider } from './PercentSlider';

const POS_LEVERAGE_TICKS = [1, 3, 5, 10, 25, 50, 100];

interface BottomAccountPanelProps {
  session: ReplaySession;
  markPrice: number;
  /** Display scale factor for Indexed Price mode (1 when real prices, 100/anchor when indexed) */
  priceScale?: number;
  macroEvents: MacroEvent[];
  heightPx?: number;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  onClosePositionPct: (pct: number, side: OrderSide) => void;
  onReversePosition?: (side: OrderSide) => void;
  onCloseAllPositions?: () => void;
  onPlaceLimitClose: (price: number, size: number, side: OrderSide) => string | undefined;
  onUpdateTpSl: (
    tp?: number,
    sl?: number,
    side?: OrderSide,
    tpPct?: number,
    slPct?: number
  ) => string | undefined;
  onAdjustPositionLeverage: (side: OrderSide, newLeverage: number) => string | undefined;
  onUpdateLimitOrder: (
    orderId: string,
    updates: UpdateLimitOrderParams
  ) => string | undefined;
  onCancelOrder: (orderId: string) => void;
  onCancelAllOrders: () => void;
  onFocusTradeTime: (time: number) => void;
  onRemoveDrawing: (id: string) => void;
  onToggleAlertArm: (id: string) => void;
}

type BottomTab = 'POSITION' | 'ORDERS' | 'HISTORY' | 'DRAWINGS' | 'CALENDAR';

export const BottomAccountPanel: React.FC<BottomAccountPanelProps> = ({
  session,
  markPrice,
  priceScale = 1,
  macroEvents,
  heightPx,
  isCollapsed = false,
  onToggleCollapse,
  onClosePositionPct,
  onReversePosition,
  onCloseAllPositions,
  onPlaceLimitClose,
  onUpdateTpSl,
  onAdjustPositionLeverage,
  onUpdateLimitOrder,
  onCancelOrder,
  onCancelAllOrders,
  onFocusTradeTime,
  onRemoveDrawing,
  onToggleAlertArm,
}) => {
  const { lang, tr } = useI18n();
  const assetSpec = getAssetSpec(session.symbol);
  const isIndexed = isIndexedScale(priceScale);
  const displayBaseUnit = getDisplayBaseUnit(session.symbol, priceScale);
  const fmtPrice = (v: number) => formatDisplayPrice(v, session.symbol, priceScale);
  const fmtPriceRaw = (v: number) => formatDisplayPriceRaw(v, session.symbol, priceScale);
  const fmtQty = (q: number) => formatDisplayQty(q, session.symbol, priceScale);
  const maskDates = Boolean(session.isBlindReveal && session.status !== 'COMPLETED');
  const fmtTime = (ts: number) =>
    maskDates ? formatRelativeDayClock(ts, session.startTime, true) : formatUTC(ts);
  const fmtShortTime = (ts: number) =>
    maskDates ? formatRelativeDayClock(ts, session.startTime, true) : formatShortUTC(ts);
  const [activeTab, setActiveTab] = useState<BottomTab>('POSITION');

  // TP/SL trigger modal state (per-side for Hedge Mode, with partial close %)
  const [editingSide, setEditingSide] = useState<OrderSide | null>(null);
  const [tpInput, setTpInput] = useState<string>('');
  const [tpPctInput, setTpPctInput] = useState<number>(100);
  const [slInput, setSlInput] = useState<string>('');
  const [slPctInput, setSlPctInput] = useState<number>(100);
  const [editError, setEditError] = useState<string | null>(null);

  // Adjust Open Position Leverage modal state
  const [levEditSide, setLevEditSide] = useState<OrderSide | null>(null);
  const [levEditVal, setLevEditVal] = useState<number>(10);
  const [levEditError, setLevEditError] = useState<string | null>(null);

  // Edit Open Limit / Conditional Order modal state
  const [editOrderId, setEditOrderId] = useState<string | null>(null);
  const [editOrdTriggerStr, setEditOrdTriggerStr] = useState<string>('');
  const [editOrdPriceStr, setEditOrdPriceStr] = useState<string>('');
  const [editOrdSizeStr, setEditOrdSizeStr] = useState<string>('');
  const [editOrdLev, setEditOrdLev] = useState<number>(10);
  const [editOrdTpStr, setEditOrdTpStr] = useState<string>('');
  const [editOrdTpPct, setEditOrdTpPct] = useState<number>(100);
  const [editOrdSlStr, setEditOrdSlStr] = useState<string>('');
  const [editOrdSlPct, setEditOrdSlPct] = useState<number>(100);
  const [editOrdError, setEditOrdError] = useState<string | null>(null);

  // Limit Close modal state (per-side for Hedge Mode)
  const [limitCloseSide, setLimitCloseSide] = useState<OrderSide | null>(null);
  const [limitClosePriceStr, setLimitClosePriceStr] = useState<string>('');
  const [limitCloseSizeStr, setLimitCloseSizeStr] = useState<string>('');
  const [limitClosePct, setLimitClosePct] = useState<number | null>(100);
  const [limitCloseError, setLimitCloseError] = useState<string | null>(null);

  const activePositions = getActivePositions(session);
  const editingPos = editingSide ? getPositionBySide(session, editingSide) : null;
  const levEditPos = levEditSide ? getPositionBySide(session, levEditSide) : null;
  const editingOrder: LimitOrder | null = editOrderId
    ? session.openOrders.find((o) => o.id === editOrderId) ?? null
    : null;
  const limitClosePos = limitCloseSide ? getPositionBySide(session, limitCloseSide) : null;
  const limitClosePending = limitCloseSide ? getPendingReduceOnlySize(session, limitCloseSide) : 0;
  const maxClosableSize = limitClosePos
    ? Math.max(0, Number((limitClosePos.size - limitClosePending).toFixed(6)))
    : 0;

  const openEditModal = (side: OrderSide) => {
    const target = getPositionBySide(session, side);
    if (!target) return;
    setTpInput(target.takeProfit ? fmtPriceRaw(target.takeProfit) : '');
    setTpPctInput(target.takeProfitPct ?? 100);
    setSlInput(target.stopLoss ? fmtPriceRaw(target.stopLoss) : '');
    setSlPctInput(target.stopLossPct ?? 100);
    setEditError(null);
    setEditingSide(side);
  };

  const handleSaveTpSl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSide) return;
    const tp =
      parseFloat(tpInput) > 0
        ? toRealPrice(parseFloat(tpInput), priceScale, session.symbol)
        : undefined;
    const sl =
      parseFloat(slInput) > 0
        ? toRealPrice(parseFloat(slInput), priceScale, session.symbol)
        : undefined;
    const err = onUpdateTpSl(
      tp,
      sl,
      editingSide,
      tp ? tpPctInput : undefined,
      sl ? slPctInput : undefined
    );
    if (err) {
      setEditError(err);
    } else {
      setEditingSide(null);
    }
  };

  const openLevEditModal = (side: OrderSide) => {
    const target = getPositionBySide(session, side);
    if (!target) return;
    setLevEditVal(target.leverage);
    setLevEditError(null);
    setLevEditSide(side);
  };

  const handleSavePositionLeverage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!levEditSide) return;
    const err = onAdjustPositionLeverage(levEditSide, levEditVal);
    if (err) {
      setLevEditError(err);
    } else {
      setLevEditSide(null);
    }
  };

  const openEditOrderModal = (ord: LimitOrder) => {
    setEditOrderId(ord.id);
    setEditOrdTriggerStr(ord.triggerPrice ? fmtPriceRaw(ord.triggerPrice) : '');
    setEditOrdPriceStr(fmtPriceRaw(ord.price));
    setEditOrdSizeStr(isIndexed ? fmtQty(ord.size) : String(ord.size));
    setEditOrdLev(ord.leverage);
    setEditOrdTpStr(ord.takeProfit ? fmtPriceRaw(ord.takeProfit) : '');
    setEditOrdTpPct(ord.takeProfitPct ?? 100);
    setEditOrdSlStr(ord.stopLoss ? fmtPriceRaw(ord.stopLoss) : '');
    setEditOrdSlPct(ord.stopLossPct ?? 100);
    setEditOrdError(null);
  };

  const editOrderMaxSize = useMemo(() => {
    if (!editingOrder) return 0;
    if (editingOrder.reduceOnly) {
      const targetPosSide = getOrderTargetPositionSide(editingOrder);
      const pos = getPositionBySide(session, targetPosSide);
      if (!pos) return 0;
      const otherPending = session.openOrders
        .filter(
          (o) =>
            o.id !== editingOrder.id &&
            o.reduceOnly &&
            getOrderTargetPositionSide(o) === targetPosSide
        )
        .reduce((acc, o) => acc + o.size, 0);
      return Math.max(0, Number((pos.size - otherPending).toFixed(6)));
    }
    const pDisplay = parseFloat(editOrdPriceStr);
    const p =
      pDisplay > 0 ? toRealPrice(pDisplay, priceScale, session.symbol) : editingOrder.price;
    if (p <= 0) return 0;
    const availPlusOwn = computeAvailableBalance(session) + editingOrder.reservedMargin;
    return floorAssetQty((availPlusOwn * Math.max(1, editOrdLev)) / p, session.symbol);
  }, [editingOrder, session, editOrdPriceStr, editOrdLev, priceScale]);

  const editOrderSliderPct = useMemo(() => {
    if (editOrderMaxSize <= 0) return 0;
    const rawSz = parseFloat(editOrdSizeStr);
    if (!(rawSz > 0)) return 0;
    const realSz = toRealQty(rawSz, priceScale, session.symbol);
    return Math.max(0, Math.min(100, Math.round((realSz / editOrderMaxSize) * 100)));
  }, [editOrdSizeStr, editOrderMaxSize, priceScale, session.symbol]);

  const handleSelectEditOrderPct = (pct: number) => {
    setEditOrdError(null);
    if (editOrderMaxSize <= 0 || pct <= 0) {
      setEditOrdSizeStr('');
      return;
    }
    if (pct >= 100) {
      setEditOrdSizeStr(
        isIndexed ? fmtQty(editOrderMaxSize) : String(Number(editOrderMaxSize.toFixed(6)))
      );
      return;
    }
    const qty = floorAssetQty((editOrderMaxSize * pct) / 100, session.symbol);
    setEditOrdSizeStr(qty > 0 ? fmtQty(qty) : '');
  };

  const handleSaveEditOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOrder) return;
    const isCond = Boolean(editingOrder.triggerPrice && editingOrder.triggerPrice > 0);
    const trigDisplay = parseFloat(editOrdTriggerStr);
    const trig = isCond && trigDisplay > 0 ? toRealPrice(trigDisplay, priceScale, session.symbol) : undefined;
    const pDisplay = parseFloat(editOrdPriceStr);
    const szDisplay = parseFloat(editOrdSizeStr);
    const p =
      isCond && editingOrder.triggerExecType === 'MARKET' && trig
        ? trig
        : pDisplay > 0
          ? toRealPrice(pDisplay, priceScale, session.symbol)
          : 0;
    const sz =
      szDisplay > 0
        ? editOrderSliderPct >= 100 && editOrderMaxSize > 0
          ? editOrderMaxSize
          : toRealQty(szDisplay, priceScale, session.symbol)
        : 0;
    if (!(p > 0) || !(sz > 0) || (isCond && !(trig && trig > 0))) {
      setEditOrdError(tr('请输入有效的委托价格与数量', 'Enter valid limit price and size'));
      return;
    }
    const tpVal =
      parseFloat(editOrdTpStr) > 0
        ? toRealPrice(parseFloat(editOrdTpStr), priceScale, session.symbol)
        : null;
    const slVal =
      parseFloat(editOrdSlStr) > 0
        ? toRealPrice(parseFloat(editOrdSlStr), priceScale, session.symbol)
        : null;
    const err = onUpdateLimitOrder(editingOrder.id, {
      price: p,
      triggerPrice: trig,
      size: sz,
      leverage: editingOrder.reduceOnly ? undefined : editOrdLev,
      takeProfit: editingOrder.reduceOnly ? undefined : tpVal,
      takeProfitPct: editingOrder.reduceOnly || !tpVal ? undefined : editOrdTpPct,
      stopLoss: editingOrder.reduceOnly ? undefined : slVal,
      stopLossPct: editingOrder.reduceOnly || !slVal ? undefined : editOrdSlPct,
    });
    if (err) {
      setEditOrdError(err);
    } else {
      setEditOrderId(null);
    }
  };

  const openLimitCloseModal = (side: OrderSide) => {
    const target = getPositionBySide(session, side);
    if (!target) return;
    const defaultTarget = target.side === 'LONG' ? markPrice * 1.01 : markPrice * 0.99;
    setLimitClosePriceStr(fmtPriceRaw(defaultTarget));
    const pending = getPendingReduceOnlySize(session, side);
    const rem = Math.max(0, Number((target.size - pending).toFixed(6)));
    setLimitCloseSizeStr(rem > 0 ? (isIndexed ? fmtQty(rem) : String(rem)) : '');
    setLimitClosePct(rem > 0 ? 100 : null);
    setLimitCloseError(null);
    setLimitCloseSide(side);
  };

  const handleSelectLimitClosePct = (pct: number) => {
    setLimitClosePct(pct);
    setLimitCloseError(null);
    if (maxClosableSize <= 0) {
      setLimitCloseSizeStr('');
      return;
    }
    if (pct >= 100) {
      setLimitCloseSizeStr(
        isIndexed ? fmtQty(maxClosableSize) : String(Number(maxClosableSize.toFixed(6)))
      );
      return;
    }
    const qty = floorAssetQty((maxClosableSize * pct) / 100, session.symbol);
    setLimitCloseSizeStr(qty > 0 ? fmtQty(qty) : '');
  };

  const handleApplyPriceOffsetPct = (offsetPct: number) => {
    if (markPrice <= 0) return;
    const p = markPrice * (1 + offsetPct / 100);
    setLimitClosePriceStr(fmtPriceRaw(Math.max(0.01, p)));
  };

  const handleSubmitLimitClose = (e: React.FormEvent) => {
    e.preventDefault();
    if (!limitCloseSide) return;
    const pDisplay = parseFloat(limitClosePriceStr);
    const szDisplay = parseFloat(limitCloseSizeStr);
    const p = pDisplay > 0 ? toRealPrice(pDisplay, priceScale, session.symbol) : 0;
    const sz =
      limitClosePct === 100 && maxClosableSize > 0
        ? maxClosableSize
        : szDisplay > 0
          ? toRealQty(szDisplay, priceScale, session.symbol)
          : 0;
    if (!(p > 0) || !(sz > 0)) {
      setLimitCloseError(tr('请输入有效的平仓价格与平仓数量', 'Enter valid close price and size'));
      return;
    }
    const err = onPlaceLimitClose(p, sz, limitCloseSide);
    if (err) {
      setLimitCloseError(err);
    } else {
      setLimitCloseSide(null);
      setActiveTab('ORDERS');
    }
  };

  const limitClosePreview = useMemo(() => {
    if (!limitClosePos) return null;
    const pDisplay = parseFloat(limitClosePriceStr);
    const szDisplay = parseFloat(limitCloseSizeStr);
    const p = pDisplay > 0 ? toRealPrice(pDisplay, priceScale, session.symbol) : 0;
    const sz =
      limitClosePct === 100 && maxClosableSize > 0
        ? maxClosableSize
        : szDisplay > 0
          ? toRealQty(szDisplay, priceScale, session.symbol)
          : 0;
    if (!(p > 0) || !(sz > 0)) return null;
    const dir = limitClosePos.side === 'LONG' ? 1 : -1;
    const gross = (p - limitClosePos.entryPrice) * sz * dir;
    const fee = p * sz * MAKER_FEE_RATE;
    return { net: gross - fee, fee };
  }, [limitClosePos, limitClosePriceStr, limitCloseSizeStr, limitClosePct, maxClosableSize, priceScale, session.symbol]);

  const handleSelectTab = (tab: BottomTab) => {
    setActiveTab(tab);
    if (isCollapsed && onToggleCollapse) {
      onToggleCollapse();
    }
  };

  return (
    <section
      className={`bottom-account-panel ${isCollapsed ? 'is-collapsed' : ''}`}
      style={
        heightPx !== undefined
          ? { height: isCollapsed ? 38 : heightPx }
          : undefined
      }
    >
      <div className="bottom-tabs-bar">
        <div className="bottom-tabs-left">
          <button
            className={activeTab === 'POSITION' ? 'active' : ''}
            onClick={() => handleSelectTab('POSITION')}
          >
            {tr('当前持仓', 'Positions')} ({activePositions.length})
          </button>
          <button
            className={activeTab === 'ORDERS' ? 'active' : ''}
            onClick={() => handleSelectTab('ORDERS')}
          >
            {tr('当前委托', 'Open Orders')} ({session.openOrders.length})
          </button>
          <button
            className={activeTab === 'HISTORY' ? 'active' : ''}
            onClick={() => handleSelectTab('HISTORY')}
          >
            {tr('历史成交', 'Trade History')} ({session.trades.length})
          </button>
          <button
            className={activeTab === 'DRAWINGS' ? 'active' : ''}
            onClick={() => handleSelectTab('DRAWINGS')}
          >
            {tr('画线与预警', 'Drawings')} ({session.drawings.length})
          </button>
          {session.calendarEnabled && (
            <button
              className={activeTab === 'CALENDAR' ? 'active' : ''}
              onClick={() => handleSelectTab('CALENDAR')}
            >
              {tr('财经日历', 'Calendar')} ({macroEvents.length})
            </button>
          )}
        </div>

        <div className="bottom-tabs-right">
          {!isCollapsed && activeTab === 'POSITION' && activePositions.length > 0 && onCloseAllPositions && (
            <button
              className="cancel-all-btn"
              onClick={onCloseAllPositions}
              title={tr('市价一键平掉当前所有持仓 (⇧⌥P)', 'Market close all open positions (⇧⌥P)')}
            >
              {tr('一键全平', 'Close All')}
            </button>
          )}
          {!isCollapsed && activeTab === 'ORDERS' && session.openOrders.length > 0 && (
            <button className="cancel-all-btn" onClick={onCancelAllOrders}>
              {tr('全部撤单', 'Cancel All')}
            </button>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              className="bottom-collapse-btn"
              onClick={onToggleCollapse}
              title={
                isCollapsed
                  ? tr('展开底部持仓与明细面板', 'Expand account panel')
                  : tr('收起底部面板以最大化 K 线图', 'Collapse panel to maximize chart')
              }
              aria-label={isCollapsed ? 'Expand panel' : 'Collapse panel'}
            >
              {isCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>
      </div>

      {!isCollapsed && (
      <div className="bottom-tab-body">
        {/* TAB 1: CURRENT POSITIONS (supports Hedge Mode: 1 Long + 1 Short) */}
        {activeTab === 'POSITION' && (
          <>
            {activePositions.length === 0 ? (
              <div className="table-empty">
                {tr('当前空仓，等待图表信号开仓', 'No active position — waiting for setup')}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('合约 / 方向', 'Contract / Side')}</th>
                    <th>{tr('持仓数量', 'Size')}</th>
                    <th>{tr('开仓均价', 'Entry Price')}</th>
                    <th>{tr('当前标记价', 'Mark Price')}</th>
                    <th>{tr('强平参考价', 'Liq. Price')}</th>
                    <th>{tr('保证金 (模式)', 'Margin (Mode)')}</th>
                    <th>{tr('未实现盈亏 (ROE)', 'Unrealized PnL (ROE)')}</th>
                    <th>{tr('触发止盈 / 止损', 'TP / SL')}</th>
                    <th>{tr('平仓操作 (限价 / 市价)', 'Close (Limit / Market)')}</th>
                  </tr>
                </thead>
                <tbody>
                  {activePositions.map((pos) => {
                    const unrealizedPnl = computeUnrealizedPnl(pos, markPrice);
                    const roePct = pos.margin > 0 ? (unrealizedPnl / pos.margin) * 100 : 0;
                    const pendingCloseSize = getPendingReduceOnlySize(session, pos.side);
                    const beInfo = computeBreakevenStopLoss({
                      symbol: session.symbol,
                      side: pos.side,
                      entryPrice: pos.entryPrice,
                      markPrice,
                      currentStopLoss: pos.stopLoss,
                    });
                    const beTooltip = beInfo.canMove
                      ? tr(
                          `一键移至保本止损 @ ${fmtPrice(beInfo.breakevenPrice)}（已覆盖开平仓双边手续费）`,
                          `Move SL to fee-covered breakeven @ ${fmtPrice(beInfo.breakevenPrice)}`
                        )
                      : beInfo.reason === 'ALREADY_AT_BE'
                        ? tr(
                            `止损已位于保本价 @ ${fmtPrice(beInfo.breakevenPrice)}`,
                            `Stop Loss is already at breakeven @ ${fmtPrice(beInfo.breakevenPrice)}`
                          )
                        : tr(
                            `需浮盈并超过保本价 ${fmtPrice(beInfo.breakevenPrice)}（含双边手续费）后方可移至保本`,
                            `Requires profit beyond fee-adjusted breakeven (${fmtPrice(beInfo.breakevenPrice)})`
                          );
                    return (
                      <tr key={pos.side}>
                        <td>
                          <button
                            type="button"
                            className={`side-pill side-pill-clickable ${pos.side === 'LONG' ? 'pill-long' : 'pill-short'}`}
                            title={tr('点击调整该持仓杠杆与保证金', 'Click to adjust position leverage & margin')}
                            onClick={() => openLevEditModal(pos.side)}
                          >
                            {pos.side === 'LONG' ? tr('多', 'LONG') : tr('空', 'SHORT')} {pos.leverage}x
                            <Edit3 size={10} />
                          </button>{' '}
                          <b>{assetSpec.symbol}</b>
                        </td>
                        <td>
                          {fmtQty(pos.size)} {displayBaseUnit}
                          {pendingCloseSize > 0 && (
                            <small className="pending-close-hint">
                              {' '}
                              ({tr('已挂平仓', 'Pending close')} {fmtQty(pendingCloseSize)})
                            </small>
                          )}
                        </td>
                        <td>{fmtPrice(pos.entryPrice)}</td>
                        <td>{fmtPrice(markPrice)}</td>
                        <td className="text-warn">
                          {pos.liquidationPrice > 0
                            ? fmtPrice(pos.liquidationPrice)
                            : tr('无强平', 'None')}
                        </td>
                        <td>
                          {formatUSDT(pos.margin)} {assetSpec.quoteUnit}{' '}
                          <span className="mode-sub-badge">
                            {pos.marginMode === 'CROSS'
                              ? tr('全仓', 'Cross')
                              : tr('逐仓', 'Isolated')}
                          </span>
                        </td>
                        <td className={unrealizedPnl >= 0 ? 'text-up' : 'text-down'}>
                          <b>
                            {formatUSDT(unrealizedPnl, true)} ({formatPct(roePct)})
                          </b>
                        </td>
                        <td>
                          <span className="text-up">
                            {pos.takeProfit
                              ? `${fmtPrice(pos.takeProfit)}${
                                  pos.takeProfitPct && pos.takeProfitPct < 100
                                    ? ` (${pos.takeProfitPct}%)`
                                    : ''
                                }`
                              : '--'}
                          </span>
                          {' / '}
                          <span className="text-down">
                            {pos.stopLoss
                              ? `${fmtPrice(pos.stopLoss)}${
                                  pos.stopLossPct && pos.stopLossPct < 100
                                    ? ` (${pos.stopLossPct}%)`
                                    : ''
                                }`
                              : '--'}
                          </span>
                          <button
                            type="button"
                            className="table-inline-btn"
                            title={tr('修改触发式止盈止损（支持分仓百分比）', 'Edit TP / SL (supports partial %)')}
                            onClick={() => openEditModal(pos.side)}
                          >
                            <Edit3 size={12} /> {tr('修改', 'Edit')}
                          </button>
                          <button
                            type="button"
                            className={`table-inline-btn be-sl-btn ${
                              beInfo.canMove
                                ? 'is-ready'
                                : beInfo.reason === 'ALREADY_AT_BE'
                                  ? 'is-locked'
                                  : 'is-disabled'
                            }`}
                            disabled={!beInfo.canMove}
                            title={beTooltip}
                            onClick={() => {
                              if (!beInfo.canMove) return;
                              onUpdateTpSl(
                                pos.takeProfit,
                                beInfo.breakevenPrice,
                                pos.side,
                                pos.takeProfitPct,
                                pos.stopLossPct ?? 100
                              );
                            }}
                          >
                            <ShieldCheck size={11} /> {tr('保本', 'BE')}
                          </button>
                        </td>
                        <td>
                          <div className="close-btn-group">
                            {onReversePosition && (
                              <button
                                className="reverse-pos-btn"
                                title={tr(
                                  '一键反手：市价全平当前仓位并按同杠杆同仓位立即开反向仓',
                                  'Reverse: close 100% at market and immediately open opposite position'
                                )}
                                onClick={() => onReversePosition(pos.side)}
                              >
                                <ArrowLeftRight size={11} /> {tr('反手', 'Reverse')}
                              </button>
                            )}
                            <button
                              className="limit-close-btn"
                              onClick={() => openLimitCloseModal(pos.side)}
                            >
                              <Tag size={11} /> {tr('限价平仓', 'Limit Close')}
                            </button>
                            <button onClick={() => onClosePositionPct(50, pos.side)}>
                              {tr('市价平50%', 'Mkt 50%')}
                            </button>
                            <button className="danger" onClick={() => onClosePositionPct(100, pos.side)}>
                              {tr('市价全平', 'Mkt 100%')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}

        {/* TAB 2: OPEN LIMIT ORDERS */}
        {activeTab === 'ORDERS' && (
          <>
            {session.openOrders.length === 0 ? (
              <div className="table-empty">
                {tr('当前没有未成交的限价委托', 'No open limit orders')}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('挂单时间 (UTC)', 'Time (UTC)')}</th>
                    <th>{tr('委托类型 / 方向', 'Type / Side')}</th>
                    <th>{tr('委托价格', 'Price')}</th>
                    <th>{tr(`数量 (${displayBaseUnit})`, `Size (${displayBaseUnit})`)}</th>
                    <th>{tr('冻结保证金', 'Reserved Margin')}</th>
                    <th>{tr('预设止盈 / 止损', 'Preset TP / SL')}</th>
                    <th>{tr('操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {session.openOrders.map((o) => (
                    <tr key={o.id}>
                      <td>{fmtShortTime(o.createdAt)}</td>
                      <td>
                        <span
                          className={`side-pill ${o.side === 'LONG' ? 'pill-long' : 'pill-short'}`}
                        >
                          {o.triggerPrice
                            ? o.reduceOnly
                              ? o.side === 'SHORT'
                                ? tr('条件平多', 'Stop Close L')
                                : tr('条件平空', 'Stop Close S')
                              : `${
                                  o.side === 'LONG'
                                    ? o.triggerExecType === 'LIMIT'
                                      ? tr('条件限价多', 'Stop Lmt L')
                                      : tr('突破市价多', 'Stop Mkt L')
                                    : o.triggerExecType === 'LIMIT'
                                      ? tr('条件限价空', 'Stop Lmt S')
                                      : tr('破位市价空', 'Stop Mkt S')
                                } ${o.leverage}x`
                            : o.reduceOnly
                              ? o.side === 'SHORT'
                                ? tr('限价平多', 'Limit Close Long')
                                : tr('限价平空', 'Limit Close Short')
                              : `${
                                  o.side === 'LONG'
                                    ? tr('限价买多', 'Limit Long')
                                    : tr('限价卖空', 'Limit Short')
                                } ${o.leverage}x`}
                        </span>
                        {o.triggerPrice && (
                          <span className="reduce-tag is-trigger">
                            {o.triggerDirection === 'BELOW' ? '≤' : '≥'} {fmtPrice(o.triggerPrice)}
                          </span>
                        )}
                        {o.reduceOnly && (
                          <span className="reduce-tag">
                            {tr('只减仓 · Maker 0.02%', 'Reduce-Only · Maker 0.02%')}
                          </span>
                        )}
                      </td>
                      <td>
                        {o.triggerPrice && o.triggerExecType === 'MARKET'
                          ? tr(`市价 (触发 ${fmtPrice(o.triggerPrice)})`, `Market (@ ${fmtPrice(o.triggerPrice)})`)
                          : fmtPrice(o.price)}
                      </td>
                      <td>
                        {fmtQty(o.size)} {displayBaseUnit}
                      </td>
                      <td>
                        {formatUSDT(o.reservedMargin)} {assetSpec.quoteUnit}
                      </td>
                      <td>
                        {o.reduceOnly ? (
                          '--'
                        ) : (
                          <>
                            <span className="text-up">
                              {o.takeProfit
                                ? `${fmtPrice(o.takeProfit)}${
                                    o.takeProfitPct && o.takeProfitPct < 100
                                      ? ` (${o.takeProfitPct}%)`
                                      : ''
                                  }`
                                : '--'}
                            </span>
                            {' / '}
                            <span className="text-down">
                              {o.stopLoss
                                ? `${fmtPrice(o.stopLoss)}${
                                    o.stopLossPct && o.stopLossPct < 100
                                      ? ` (${o.stopLossPct}%)`
                                      : ''
                                  }`
                                : '--'}
                            </span>
                          </>
                        )}
                      </td>
                      <td>
                        <div className="order-row-actions">
                          <button
                            className="table-inline-btn"
                            title={tr('修改该限价委托的价格、数量或参数', 'Edit limit order price, size, or TP/SL')}
                            onClick={() => openEditOrderModal(o)}
                          >
                            <Edit3 size={12} /> {tr('修改', 'Edit')}
                          </button>
                          <button
                            className="table-inline-btn danger"
                            onClick={() => onCancelOrder(o.id)}
                          >
                            {tr('撤单', 'Cancel')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        {/* TAB 3: TRADE HISTORY */}
        {activeTab === 'HISTORY' && (
          <>
            {session.trades.length === 0 ? (
              <div className="table-empty">
                {tr('暂无历史成交明细', 'No executed trades yet')}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('成交时间 (UTC)', 'Time (UTC)')}</th>
                    <th>{tr('动作', 'Action')}</th>
                    <th>{tr('成交均价', 'Fill Price')}</th>
                    <th>{tr('成交数量', 'Size')}</th>
                    <th>{tr('手续费', 'Fee')}</th>
                    <th>{tr('已实现净盈亏', 'Realized PnL')}</th>
                    <th>{tr('账户余额', 'Balance')}</th>
                    <th>{tr('图表复盘', 'Chart')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...session.trades].reverse().map((t) => {
                    const isLongSide: OrderSide = t.side;
                    return (
                      <tr key={t.id}>
                        <td>{fmtTime(t.time)}</td>
                        <td>
                          <span
                            className={`side-pill ${
                              isLongSide === 'LONG' ? 'pill-long' : 'pill-short'
                            }`}
                          >
                            {tradeActionLabel(t.action, t.side, lang)}
                          </span>
                        </td>
                        <td>{fmtPrice(t.price)}</td>
                        <td>
                          {fmtQty(t.size)} {displayBaseUnit}
                        </td>
                        <td>
                          {formatUSDT(t.fee)} {assetSpec.quoteUnit}
                          {t.slippageCost && t.slippageCost >= 0.01 && (
                            <span
                              className="slip-cost-pill"
                              title={tr('波动率点差与滑点磨损', 'Volatility spread & slippage cost')}
                            >
                              {tr('滑点', 'Slip')} -{formatUSDT(t.slippageCost)}
                            </span>
                          )}
                        </td>
                        <td
                          className={
                            t.realizedPnl > 0
                              ? 'text-up'
                              : t.realizedPnl < 0
                                ? 'text-down'
                                : ''
                          }
                        >
                          {formatUSDT(t.realizedPnl, true)} {assetSpec.quoteUnit}
                        </td>
                        <td>
                          {formatUSDT(t.balanceAfter)} {assetSpec.quoteUnit}
                        </td>
                        <td>
                          <button
                            className="table-inline-btn"
                            onClick={() => onFocusTradeTime(t.time)}
                          >
                            <Crosshair size={12} /> {tr('定位K线', 'Locate')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}

        {/* TAB 4: DRAWINGS & PRICE ALERTS */}
        {activeTab === 'DRAWINGS' && (
          <>
            {session.drawings.length === 0 ? (
              <div className="table-empty">
                {tr(
                  '当前未添加画线（可使用顶栏「支撑线 / 预警线 / 趋势线 / 盈亏比」工具在图上标注）',
                  'No drawings yet — use S/R Line, Alert Line, Trendline, or R:R tools from the toolbar'
                )}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('类型', 'Type')}</th>
                    <th>{tr('关键价格点位', 'Levels')}</th>
                    <th>{tr('预警状态', 'Alert')}</th>
                    <th>{tr('操作', 'Action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {session.drawings.map((d: DrawingItem) => {
                    const isRR = d.type === 'rr_long' || d.type === 'rr_short';
                    const entryP = d.points[0]?.price ?? 0;
                    const tpP = d.points[1]?.price ?? 0;
                    const slP = d.points[2]?.price ?? 0;
                    const riskD =
                      d.type === 'rr_long' ? entryP - slP : slP - entryP;
                    const rewD =
                      d.type === 'rr_long' ? tpP - entryP : entryP - tpP;
                    const rrRatio = riskD > 0 ? rewD / riskD : 0;

                    return (
                      <tr key={d.id}>
                        <td>
                          {d.type === 'hline'
                            ? d.isAlert
                              ? tr('价格预警线', 'Price Alert')
                              : tr('水平支撑 / 阻力线', 'S/R Line')
                            : d.type === 'rr_long'
                              ? tr('多头盈亏比 (Long R:R)', 'Long R:R')
                              : d.type === 'rr_short'
                                ? tr('空头盈亏比 (Short R:R)', 'Short R:R')
                                : tr('跨周期趋势线', 'Trendline')}
                        </td>
                        <td>
                          {d.type === 'hline'
                            ? `${fmtPrice(entryP)}${isIndexed ? '' : ` ${assetSpec.quoteUnit}`}`
                            : isRR
                              ? `E ${fmtPrice(entryP)} · TP ${fmtPrice(tpP)} · SL ${fmtPrice(slP)}${rrRatio > 0 ? ` (${rrRatio.toFixed(2)}R)` : ''}`
                              : `${fmtPrice(entryP)} → ${fmtPrice(tpP)}`}
                        </td>
                        <td>
                          {d.type === 'hline' ? (
                            <button
                              className="table-inline-btn"
                              onClick={() => onToggleAlertArm(d.id)}
                            >
                              <Bell size={11} />{' '}
                              {d.isAlert
                                ? d.alertTriggered
                                  ? tr('已触发 (点击重新激活)', 'Triggered (Re-arm)')
                                  : tr('监控中 (触及暂停)', 'Armed (Auto-Pause)')
                                : tr('设为价格预警', 'Set as Alert')}
                            </button>
                          ) : (
                            '--'
                          )}
                        </td>
                        <td>
                          <button
                            className="table-inline-btn danger"
                            onClick={() => onRemoveDrawing(d.id)}
                          >
                            <Trash2 size={12} /> {tr('删除', 'Delete')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}

        {/* TAB 5: STRUCTURED ECONOMIC CALENDAR */}
        {activeTab === 'CALENDAR' && session.calendarEnabled && (
          <>
            {macroEvents.length === 0 ? (
              <div className="table-empty">
                {tr(
                  '所选历史区间附近无重点收录的美国高星级宏观事件',
                  'No major US macro releases scheduled in this window'
                )}
              </div>
            ) : (
              <table className="terminal-table">
                <thead>
                  <tr>
                    <th>{tr('公布时间 (UTC)', 'Release (UTC)')}</th>
                    <th>{tr('重要性', 'Impact')}</th>
                    <th>{tr('宏观事件', 'Event')}</th>
                    <th>{tr('前值', 'Previous')}</th>
                    <th>{tr('市场预期', 'Forecast')}</th>
                    <th>{tr('实际公布值', 'Actual')}</th>
                  </tr>
                </thead>
                <tbody>
                  {macroEvents.map((ev) => {
                    const isReleased = session.currentClock >= ev.time;
                    return (
                      <tr key={ev.id} className={isReleased ? 'macro-released-row' : ''}>
                        <td>{fmtTime(ev.time)}</td>
                        <td className="text-warn">{'★'.repeat(ev.impact)}</td>
                        <td>
                          <b>{ev.title}</b>
                        </td>
                        <td>{ev.previous}</td>
                        <td>{ev.forecast}</td>
                        <td>
                          {isReleased ? (
                            <strong className="macro-actual-badge">{ev.actual}</strong>
                          ) : (
                            <span className="macro-locked-badge">
                              <Lock size={11} /> {tr('未到公布时刻', 'Pending')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </div>
      )}

      {/* Edit TP / SL Modal (supports partial close %) */}
      {editingSide && editingPos && (
        <div className="modal-backdrop" onClick={() => setEditingSide(null)}>
          <div className="mini-modal tpsl-edit-modal" onClick={(e) => e.stopPropagation()}>
            <h3>
              {tr('设置触发式止盈止损', 'Edit Position TP / SL')} (
              {editingPos.side === 'LONG' ? tr('多仓', 'Long') : tr('空仓', 'Short')} @{' '}
              {fmtPrice(editingPos.entryPrice)})
            </h3>
            <p className="mini-modal-sub">
              {tr(
                `当前标记价：${fmtPrice(markPrice)}${isIndexed ? '' : ` ${assetSpec.quoteUnit}`} · 持仓 ${fmtQty(editingPos.size)} ${displayBaseUnit}（支持自定义止盈/止损平仓百分比）`,
                `Mark: ${fmtPrice(markPrice)}${isIndexed ? '' : ` ${assetSpec.quoteUnit}`} · Size ${fmtQty(editingPos.size)} ${displayBaseUnit} (supports partial close %)`
              )}
            </p>
            <form noValidate onSubmit={handleSaveTpSl}>
              <div className="mini-field">
                <div className="field-top">
                  <label>{tr('止盈触发价 (TP)', 'Take Profit (TP)')}</label>
                  {parseFloat(tpInput) > 0 && (() => {
                    const tpPrice = toRealPrice(parseFloat(tpInput), priceScale, session.symbol);
                    const qty = (editingPos.size * tpPctInput) / 100;
                    const dir = editingPos.side === 'LONG' ? 1 : -1;
                    const est = (tpPrice - editingPos.entryPrice) * qty * dir;
                    return (
                      <span className={est >= 0 ? 'text-up' : 'text-down'}>
                        {tr(`平 ${tpPctInput}%`, `${tpPctInput}%`)} ({fmtQty(qty)}{' '}
                        {displayBaseUnit}) · {formatUSDT(est, true)} {assetSpec.quoteUnit}
                      </span>
                    );
                  })()}
                </div>
                <input
                  type="number"
                  step="any"
                  value={tpInput}
                  onChange={(e) => {
                    setTpInput(e.target.value);
                    setEditError(null);
                  }}
                  placeholder={
                    editingPos.side === 'LONG'
                      ? tr(`需高于 ${fmtPrice(markPrice)}`, `Above ${fmtPrice(markPrice)}`)
                      : tr(`需低于 ${fmtPrice(markPrice)}`, `Below ${fmtPrice(markPrice)}`)
                  }
                />
                {parseFloat(tpInput) > 0 && (
                  <PercentSlider
                    value={tpPctInput}
                    min={1}
                    tone="tp"
                    compact
                    ariaLabel={tr('止盈平仓百分比', 'Take Profit close percentage')}
                    onChange={setTpPctInput}
                  />
                )}
              </div>
              <div className="mini-field">
                <div className="field-top">
                  <label>{tr('止损触发价 (SL)', 'Stop Loss (SL)')}</label>
                  {parseFloat(slInput) > 0 && (() => {
                    const slPrice = toRealPrice(parseFloat(slInput), priceScale, session.symbol);
                    const qty = (editingPos.size * slPctInput) / 100;
                    const dir = editingPos.side === 'LONG' ? 1 : -1;
                    const est = (slPrice - editingPos.entryPrice) * qty * dir;
                    return (
                      <span className={est >= 0 ? 'text-up' : 'text-down'}>
                        {tr(`平 ${slPctInput}%`, `${slPctInput}%`)} ({fmtQty(qty)}{' '}
                        {displayBaseUnit}) · {formatUSDT(est, true)} {assetSpec.quoteUnit}
                      </span>
                    );
                  })()}
                </div>
                <input
                  type="number"
                  step="any"
                  value={slInput}
                  onChange={(e) => {
                    setSlInput(e.target.value);
                    setEditError(null);
                  }}
                  placeholder={
                    editingPos.side === 'LONG'
                      ? tr(`需低于 ${fmtPrice(markPrice)}`, `Below ${fmtPrice(markPrice)}`)
                      : tr(`需高于 ${fmtPrice(markPrice)}`, `Above ${fmtPrice(markPrice)}`)
                  }
                />
                {parseFloat(slInput) > 0 && (
                  <PercentSlider
                    value={slPctInput}
                    min={1}
                    tone="sl"
                    compact
                    ariaLabel={tr('止损平仓百分比', 'Stop Loss close percentage')}
                    onChange={setSlPctInput}
                  />
                )}
              </div>
              {editError && <div className="order-error-msg">{editError}</div>}
              <div className="mini-modal-actions">
                <button type="button" onClick={() => setEditingSide(null)}>
                  {tr('取消', 'Cancel')}
                </button>
                <button type="submit" className="primary">
                  {tr('确认保存', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjust Open Position Leverage Modal (Binance-style dynamic margin recalc) */}
      {levEditSide && levEditPos && (() => {
        const nextMargin = (levEditPos.size * levEditPos.entryPrice) / Math.max(1, levEditVal);
        const deltaMargin = nextMargin - levEditPos.margin;
        const avail = computeAvailableBalance(session);
        const posMode = levEditPos.marginMode ?? session.marginMode ?? 'ISOLATED';
        const nextLiq =
          posMode === 'ISOLATED'
            ? computeLiquidationPrice(levEditPos.side, levEditPos.entryPrice, levEditVal, 'ISOLATED')
            : levEditPos.liquidationPrice;
        return (
          <div className="modal-backdrop" onClick={() => setLevEditSide(null)}>
            <div className="mini-modal lev-edit-modal" onClick={(e) => e.stopPropagation()}>
              <h3>
                {tr('调整持仓杠杆', 'Adjust Position Leverage')} (
                {levEditPos.side === 'LONG' ? tr('多仓', 'Long') : tr('空仓', 'Short')} ·{' '}
                {assetSpec.symbol})
              </h3>
              <p className="mini-modal-sub">
                {tr(
                  '调低杠杆将从可用余额追加保证金；调高杠杆将释放多余保证金回可用余额（强平价同步更新）。',
                  'Lowering leverage locks extra margin from available balance; raising leverage releases margin back to available balance.'
                )}
              </p>
              <form noValidate onSubmit={handleSavePositionLeverage}>
                <div className="lev-modal-stepper">
                  <button
                    type="button"
                    className="lev-step-btn"
                    disabled={levEditVal <= 1}
                    onClick={() => {
                      setLevEditVal((v) => Math.max(1, v - 1));
                      setLevEditError(null);
                    }}
                  >
                    −
                  </button>
                  <strong>{levEditVal}x</strong>
                  <button
                    type="button"
                    className="lev-step-btn"
                    disabled={levEditVal >= 100}
                    onClick={() => {
                      setLevEditVal((v) => Math.min(100, v + 1));
                      setLevEditError(null);
                    }}
                  >
                    +
                  </button>
                </div>

                <div className="lev-modal-range-box">
                  <input
                    type="range"
                    min={1}
                    max={100}
                    step={1}
                    value={levEditVal}
                    onChange={(e) => {
                      setLevEditVal(Number(e.target.value));
                      setLevEditError(null);
                    }}
                  />
                  <div className="lev-modal-quick-row">
                    {POS_LEVERAGE_TICKS.map((tk) => (
                      <button
                        key={tk}
                        type="button"
                        className={levEditVal === tk ? 'active' : ''}
                        onClick={() => {
                          setLevEditVal(tk);
                          setLevEditError(null);
                        }}
                      >
                        {tk}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lev-modal-preview">
                  <div>
                    <span>{tr('当前 / 调整后保证金', 'Margin (Before → After)')}</span>
                    <b>
                      {formatUSDT(levEditPos.margin)} → {formatUSDT(nextMargin)} {assetSpec.quoteUnit}
                    </b>
                  </div>
                  <div>
                    <span>{tr('保证金变动', 'Margin Delta')}</span>
                    <b className={deltaMargin > 0 ? 'text-warn' : deltaMargin < 0 ? 'text-up' : ''}>
                      {deltaMargin > 0
                        ? tr(
                            `需追加 +${formatUSDT(deltaMargin)}（可用 ${formatUSDT(avail)}）`,
                            `Lock +${formatUSDT(deltaMargin)} (Avail ${formatUSDT(avail)})`
                          )
                        : deltaMargin < 0
                          ? tr(
                              `释放 ${formatUSDT(Math.abs(deltaMargin))} 至可用余额`,
                              `Release +${formatUSDT(Math.abs(deltaMargin))} to available`
                            )
                          : tr('无变化', 'No change')}
                    </b>
                  </div>
                  <div>
                    <span>{tr('预计强平参考价', 'Est. Liq. Price')}</span>
                    <b className="text-warn">
                      {nextLiq > 0 ? fmtPrice(nextLiq) : tr('无强平', 'None')}
                    </b>
                  </div>
                </div>

                {levEditError && <div className="order-error-msg">{levEditError}</div>}

                <div className="mini-modal-actions">
                  <button type="button" onClick={() => setLevEditSide(null)}>
                    {tr('取消', 'Cancel')}
                  </button>
                  <button type="submit" className="primary">
                    {tr('确认调整', 'Confirm')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Edit Open Limit Order Modal (Binance-style inline order modification) */}
      {editingOrder && (() => {
        const previewPrice =
          parseFloat(editOrdPriceStr) > 0
            ? toRealPrice(parseFloat(editOrdPriceStr), priceScale, session.symbol)
            : editingOrder.price;
        const previewSize =
          parseFloat(editOrdSizeStr) > 0
            ? toRealQty(parseFloat(editOrdSizeStr), priceScale, session.symbol)
            : 0;
        const previewMargin = editingOrder.reduceOnly
          ? 0
          : (previewSize * previewPrice) / Math.max(1, editOrdLev);
        const marginDelta = previewMargin - editingOrder.reservedMargin;
        return (
          <div className="modal-backdrop" onClick={() => setEditOrderId(null)}>
            <div className="mini-modal edit-order-modal" onClick={(e) => e.stopPropagation()}>
              <h3>
                {tr('修改限价委托', 'Modify Limit Order')} (
                {editingOrder.reduceOnly
                  ? editingOrder.side === 'SHORT'
                    ? tr('限价平多', 'Limit Close Long')
                    : tr('限价平空', 'Limit Close Short')
                  : editingOrder.side === 'LONG'
                    ? tr('限价买多', 'Limit Long')
                    : tr('限价卖空', 'Limit Short')}
                )
              </h3>
              <p className="mini-modal-sub">
                {tr('当前市价', 'Mark')} <b>{fmtPrice(markPrice)}</b> ·{' '}
                {editingOrder.reduceOnly
                  ? tr(
                      `最大可设平仓量 ${fmtQty(editOrderMaxSize)} ${displayBaseUnit}`,
                      `Max closable ${fmtQty(editOrderMaxSize)} ${displayBaseUnit}`
                    )
                  : tr(
                      `原冻结保证金 ${formatUSDT(editingOrder.reservedMargin)} ${assetSpec.quoteUnit}`,
                      `Current margin ${formatUSDT(editingOrder.reservedMargin)} ${assetSpec.quoteUnit}`
                    )}
              </p>

              <form noValidate onSubmit={handleSaveEditOrder}>
                {editingOrder.triggerPrice && editingOrder.triggerPrice > 0 && (
                  <div className="mini-field">
                    <div className="field-top">
                      <label>{tr('条件触发价格', 'Trigger Price')}</label>
                      <span className="mini-field-hint">
                        {tr(`不能等于当前市价 ${fmtPrice(markPrice)}`, `Cannot equal mark ${fmtPrice(markPrice)}`)}
                      </span>
                    </div>
                    <input
                      type="number"
                      step="any"
                      value={editOrdTriggerStr}
                      onChange={(e) => {
                        setEditOrdTriggerStr(e.target.value);
                        setEditOrdError(null);
                      }}
                    />
                  </div>
                )}

                {(!editingOrder.triggerPrice || editingOrder.triggerExecType === 'LIMIT') && (
                  <div className="mini-field">
                    <div className="field-top">
                      <label>
                        {isIndexed
                          ? tr('委托价格 (等比 100)', 'Limit Price (Base 100)')
                          : tr(`委托价格 (${assetSpec.quoteUnit})`, `Limit Price (${assetSpec.quoteUnit})`)}
                      </label>
                      {!editingOrder.triggerPrice && (
                        <span className="mini-field-hint">
                          {editingOrder.side === 'LONG'
                            ? tr(`须低于 ${fmtPrice(markPrice)}`, `Below ${fmtPrice(markPrice)}`)
                            : tr(`须高于 ${fmtPrice(markPrice)}`, `Above ${fmtPrice(markPrice)}`)}
                        </span>
                      )}
                    </div>
                    <input
                      type="number"
                      step="any"
                      value={editOrdPriceStr}
                      onChange={(e) => {
                        setEditOrdPriceStr(e.target.value);
                        setEditOrdError(null);
                      }}
                    />
                  </div>
                )}

                <div className="mini-field">
                  <div className="field-top">
                    <label>{tr(`委托数量 (${displayBaseUnit})`, `Order Size (${displayBaseUnit})`)}</label>
                    <span className="mini-field-hint">
                      ≈ {formatUSDT(previewSize * previewPrice)} {assetSpec.quoteUnit}
                    </span>
                  </div>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={editOrdSizeStr}
                    onChange={(e) => {
                      setEditOrdSizeStr(e.target.value);
                      setEditOrdError(null);
                    }}
                  />
                  <PercentSlider
                    value={editOrderSliderPct}
                    min={0}
                    compact
                    disabled={editOrderMaxSize <= 0}
                    ariaLabel={tr('委托数量比例', 'Order size percentage')}
                    onChange={handleSelectEditOrderPct}
                  />
                </div>

                {!editingOrder.reduceOnly && (
                  <>
                    <div className="mini-field">
                      <div className="field-top">
                        <label>{tr('委托杠杆倍数', 'Order Leverage')}</label>
                        <div className="lev-stepper-box">
                          <button
                            type="button"
                            className="lev-step-btn"
                            disabled={editOrdLev <= 1}
                            onClick={() => setEditOrdLev((v) => Math.max(1, v - 1))}
                          >
                            −
                          </button>
                          <strong className="lev-readout">{editOrdLev}x</strong>
                          <button
                            type="button"
                            className="lev-step-btn"
                            disabled={editOrdLev >= 100}
                            onClick={() => setEditOrdLev((v) => Math.min(100, v + 1))}
                          >
                            +
                          </button>
                        </div>
                      </div>
                      <div className="lev-modal-quick-row">
                        {POS_LEVERAGE_TICKS.map((tk) => (
                          <button
                            key={tk}
                            type="button"
                            className={editOrdLev === tk ? 'active' : ''}
                            onClick={() => setEditOrdLev(tk)}
                          >
                            {tk}x
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="edit-ord-tpsl-grid">
                      <div className="mini-field">
                        <label>{tr('预设止盈 (TP)', 'Preset TP')}</label>
                        <input
                          type="number"
                          step="any"
                          value={editOrdTpStr}
                          onChange={(e) => {
                            setEditOrdTpStr(e.target.value);
                            setEditOrdError(null);
                          }}
                          placeholder={tr('选填', 'Optional')}
                        />
                        {parseFloat(editOrdTpStr) > 0 && (
                          <PercentSlider
                            value={editOrdTpPct}
                            min={1}
                            tone="tp"
                            compact
                            ariaLabel={tr('预设止盈比例', 'Preset TP %')}
                            onChange={setEditOrdTpPct}
                          />
                        )}
                      </div>
                      <div className="mini-field">
                        <label>{tr('预设止损 (SL)', 'Preset SL')}</label>
                        <input
                          type="number"
                          step="any"
                          value={editOrdSlStr}
                          onChange={(e) => {
                            setEditOrdSlStr(e.target.value);
                            setEditOrdError(null);
                          }}
                          placeholder={tr('选填', 'Optional')}
                        />
                        {parseFloat(editOrdSlStr) > 0 && (
                          <PercentSlider
                            value={editOrdSlPct}
                            min={1}
                            tone="sl"
                            compact
                            ariaLabel={tr('预设止损比例', 'Preset SL %')}
                            onChange={setEditOrdSlPct}
                          />
                        )}
                      </div>
                    </div>

                    <div className="lev-modal-preview">
                      <div>
                        <span>{tr('预计冻结保证金', 'Est. Reserved Margin')}</span>
                        <b>
                          {formatUSDT(previewMargin)} {assetSpec.quoteUnit}{' '}
                          <small className={marginDelta > 0 ? 'text-warn' : 'text-up'}>
                            ({marginDelta >= 0 ? '+' : ''}
                            {formatUSDT(marginDelta)})
                          </small>
                        </b>
                      </div>
                    </div>
                  </>
                )}

                {editOrdError && <div className="order-error-msg">{editOrdError}</div>}

                <div className="mini-modal-actions">
                  <button type="button" onClick={() => setEditOrderId(null)}>
                    {tr('取消', 'Cancel')}
                  </button>
                  <button type="submit" className="primary">
                    {tr('保存修改', 'Save Changes')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Dedicated Limit Close Order Modal */}
      {limitCloseSide && limitClosePos && (
        <div className="modal-backdrop" onClick={() => setLimitCloseSide(null)}>
          <div className="mini-modal limit-close-modal" onClick={(e) => e.stopPropagation()}>
            <h3>
              {tr('挂限价平仓单', 'Place Limit Close Order')} (
              {limitClosePos.side === 'LONG'
                ? tr('卖出平多', 'Sell Close Long')
                : tr('买入平空', 'Buy Close Short')}{' '}
              · Maker 0.02%)
            </h3>
            <p className="mini-modal-sub">
              {tr('开仓均价', 'Entry')} <b>{fmtPrice(limitClosePos.entryPrice)}</b> ·{' '}
              {tr('当前市价', 'Mark')} <b>{fmtPrice(markPrice)}</b> ·{' '}
              {tr('剩余可挂', 'Remaining')} <b>{fmtQty(maxClosableSize)} {displayBaseUnit}</b>
            </p>

            <form noValidate onSubmit={handleSubmitLimitClose}>
              <div className="mini-field">
                <div className="field-top">
                  <label>
                    {isIndexed
                      ? tr('限价平仓价格 (等比 100)', 'Close Price (Base 100)')
                      : tr(
                          `限价平仓价格 (${assetSpec.quoteUnit})`,
                          `Close Price (${assetSpec.quoteUnit})`
                        )}
                  </label>
                  <div className="quick-price-chips">
                    {limitClosePos.side === 'LONG' ? (
                      <>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(0.5)}>
                          +0.5%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(1)}>
                          +1%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(2)}>
                          +2%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(5)}>
                          +5%
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(-0.5)}>
                          -0.5%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(-1)}>
                          -1%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(-2)}>
                          -2%
                        </button>
                        <button type="button" onClick={() => handleApplyPriceOffsetPct(-5)}>
                          -5%
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <input
                  type="number"
                  step="any"
                  value={limitClosePriceStr}
                  onChange={(e) => {
                    setLimitClosePriceStr(e.target.value);
                    setLimitCloseError(null);
                  }}
                  placeholder={tr('输入目标平仓价格', 'Enter target close price')}
                />
              </div>

              <div className="mini-field">
                <label>
                  {tr(
                    `平仓数量 (${displayBaseUnit}) — 支持分批挂多笔不同价位平仓单`,
                    `Close Size (${displayBaseUnit}) — supports staggered limit close orders`
                  )}
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={limitCloseSizeStr}
                  onChange={(e) => {
                    setLimitCloseSizeStr(e.target.value);
                    setLimitClosePct(null);
                    setLimitCloseError(null);
                  }}
                  placeholder={tr(`输入平仓 ${displayBaseUnit} 数量`, `Enter ${displayBaseUnit} size`)}
                />
                <PercentSlider
                  value={
                    limitClosePct !== null
                      ? limitClosePct
                      : maxClosableSize > 0 && parseFloat(limitCloseSizeStr) > 0
                        ? Math.max(
                            0,
                            Math.min(
                              100,
                              Math.round(
                                (toRealQty(parseFloat(limitCloseSizeStr), priceScale, session.symbol) /
                                  maxClosableSize) *
                                  100
                              )
                            )
                          )
                        : 0
                  }
                  min={0}
                  compact
                  disabled={maxClosableSize <= 0}
                  ariaLabel={tr('限价平仓比例', 'Limit close percentage')}
                  onChange={handleSelectLimitClosePct}
                />
              </div>

              {limitClosePreview && (
                <div className="limit-close-preview">
                  <span>
                    {tr(
                      `预估成交净盈亏 (已扣 Maker 手续费 ${formatUSDT(limitClosePreview.fee)}):`,
                      `Est. Net PnL (after ${formatUSDT(limitClosePreview.fee)} Maker fee):`
                    )}
                  </span>
                  <strong className={limitClosePreview.net >= 0 ? 'text-up' : 'text-down'}>
                    {formatUSDT(limitClosePreview.net, true)} {assetSpec.quoteUnit}
                  </strong>
                </div>
              )}

              {limitCloseError && <div className="order-error-msg">{limitCloseError}</div>}

              <div className="mini-modal-actions">
                <button type="button" onClick={() => setLimitCloseSide(null)}>
                  {tr('取消', 'Cancel')}
                </button>
                <button type="submit" className="primary">
                  {tr('提交限价平仓挂单', 'Place Limit Close')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
