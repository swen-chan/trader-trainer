import React, { useEffect, useMemo, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { MacroModalViewId, MacroMonitorWidget } from './MacroMonitorWidget';
import { PercentSlider } from './PercentSlider';
import {
  MAKER_FEE_RATE,
  TAKER_FEE_RATE,
  VolatilityExecutionQuote,
  computeAccountEquity,
  computeAvailableBalance,
  computeLiquidationPrice,
  getActivePositions,
  getPendingReduceOnlySize,
  getPositionBySide,
  getPositionMode,
} from '../engine/matchingEngine';
import { RiskInputMode, computeRiskBasedOrderSize } from '../engine/riskTools';
import { MarginMode, OrderSide, OrderType, ReplaySession, TriggerExecType } from '../types/trading';
import { floorAssetQty, getAssetSpec } from '../data/assets';
import { formatUSDT } from '../utils/format';
import {
  formatDisplayPrice,
  formatDisplayPriceRaw,
  formatDisplayQty,
  getDisplayBaseUnit,
  getDisplayPriceDecimals,
  isIndexedScale,
  toRealPrice,
  toRealQty,
} from '../utils/priceScale';

export interface OrderPrefillRequest {
  seq: number;
  side: OrderSide;
  entryPrice?: number;
  takeProfit?: number;
  stopLoss?: number;
}

type OrderSizeUnit = 'USDT' | 'BASE' | 'RISK';

const RISK_PCT_PRESETS = [0.5, 1, 2, 3, 5];

interface OrderPanelProps {
  session: ReplaySession;
  markPrice: number;
  currentClock: number;
  widthPx: number;
  isMobileSheet?: boolean;
  disabled: boolean;
  volQuote?: VolatilityExecutionQuote | null;
  /** Display scale factor for Indexed Price mode (1 when real prices, 100/anchor when indexed) */
  priceScale?: number;
  /** Hides macro monitor widget during unrevealed Blind Reveal / Daily Challenge runs */
  maskBlindDates?: boolean;
  prefillOrder?: OrderPrefillRequest | null;
  onInspectMacro: (viewId: MacroModalViewId) => void;
  onChangeMarginMode: (mode: MarginMode) => string | undefined;
  onAdjustPositionLeverage?: (side: OrderSide, newLeverage: number) => string | undefined;
  onSubmitMarket: (params: {
    side: OrderSide;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
  }) => string | undefined;
  onSubmitLimit: (params: {
    side: OrderSide;
    price: number;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
  }) => string | undefined;
  onSubmitConditional?: (params: {
    side: OrderSide;
    triggerPrice: number;
    execType: TriggerExecType;
    limitPrice?: number;
    size: number;
    leverage: number;
    takeProfit?: number;
    takeProfitPct?: number;
    stopLoss?: number;
    stopLossPct?: number;
    reduceOnly?: boolean;
    positionSide?: OrderSide;
  }) => string | undefined;
}

const LEVERAGE_TICKS = [1, 3, 5, 10, 25, 50, 100];
const SLIDER_MAX = 600; // 6 equal visual segments (10x sits at exact 50% center, linear within every segment)

function leverageToSlider(lev: number): number {
  const clamped = Math.max(1, Math.min(100, lev));
  const segCount = LEVERAGE_TICKS.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = LEVERAGE_TICKS[i];
    const b = LEVERAGE_TICKS[i + 1];
    if (clamped <= b) {
      const frac = (clamped - a) / (b - a);
      return Math.round(((i + frac) / segCount) * SLIDER_MAX);
    }
  }
  return SLIDER_MAX;
}

function sliderToLeverage(pos: number): number {
  const clampedPos = Math.max(0, Math.min(SLIDER_MAX, pos));
  const segCount = LEVERAGE_TICKS.length - 1;
  const scaled = (clampedPos / SLIDER_MAX) * segCount;
  const i = Math.min(segCount - 1, Math.floor(scaled));
  const frac = scaled - i;
  const a = LEVERAGE_TICKS[i];
  const b = LEVERAGE_TICKS[i + 1];
  return Math.max(1, Math.min(100, Math.round(a + frac * (b - a))));
}

export const OrderPanel: React.FC<OrderPanelProps> = ({
  session,
  markPrice,
  currentClock,
  widthPx,
  isMobileSheet = false,
  disabled,
  volQuote,
  priceScale = 1,
  maskBlindDates = false,
  prefillOrder,
  onInspectMacro,
  onChangeMarginMode,
  onAdjustPositionLeverage,
  onSubmitMarket,
  onSubmitLimit,
  onSubmitConditional,
}) => {
  const { tr } = useI18n();
  const assetSpec = getAssetSpec(session.symbol);
  const isIndexed = isIndexedScale(priceScale);
  const displayBaseUnit = getDisplayBaseUnit(session.symbol, priceScale);
  const fmtPrice = (realP: number) => formatDisplayPrice(realP, session.symbol, priceScale);
  const fmtPriceRaw = (realP: number) => formatDisplayPriceRaw(realP, session.symbol, priceScale);
  const fmtQty = (realQ: number) => formatDisplayQty(realQ, session.symbol, priceScale);
  const [orderIntent, setOrderIntent] = useState<'OPEN' | 'CLOSE'>('OPEN');
  const [closePctTarget, setClosePctTarget] = useState<OrderSide>('LONG');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [leverage, setLeverage] = useState<number>(
    getActivePositions(session)[0]?.leverage ?? 10
  );
  const [limitPriceStr, setLimitPriceStr] = useState<string>('');
  const [triggerPriceStr, setTriggerPriceStr] = useState<string>('');
  const [triggerExecType, setTriggerExecType] = useState<TriggerExecType>('MARKET');
  const [sizeUnit, setSizeUnit] = useState<OrderSizeUnit>(() => {
    try {
      const saved = localStorage.getItem('trader_trainer_size_unit');
      if (saved === 'USDT' || saved === 'BASE' || saved === 'RISK') return saved;
    } catch {
      // ignore
    }
    return 'USDT';
  });
  const [riskMode, setRiskMode] = useState<RiskInputMode>(() => {
    try {
      const saved = localStorage.getItem('trader_trainer_risk_mode');
      if (saved === 'PCT' || saved === 'FIXED') return saved;
    } catch {
      // ignore
    }
    return 'PCT';
  });
  const [riskInputStr, setRiskInputStr] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('trader_trainer_risk_val');
      if (saved && parseFloat(saved) > 0) return saved;
    } catch {
      // ignore
    }
    return '1';
  });
  const [sizeInputStr, setSizeInputStr] = useState<string>('');
  const [activePct, setActivePct] = useState<number | null>(null);
  const [withTpSl, setWithTpSl] = useState<boolean>(() => {
    try {
      return localStorage.getItem('trader_trainer_size_unit') === 'RISK';
    } catch {
      return false;
    }
  });
  const [tpStr, setTpStr] = useState<string>('');
  const [tpPct, setTpPct] = useState<number>(100);
  const [slStr, setSlStr] = useState<string>('');
  const [slPct, setSlPct] = useState<number>(100);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reduceOnly = orderIntent === 'CLOSE';
  const positionMode = getPositionMode(session);
  const longPos = getPositionBySide(session, 'LONG');
  const shortPos = getPositionBySide(session, 'SHORT');
  const hasAnyPosition = Boolean(longPos || shortPos);

  const effectiveCloseTarget: OrderSide =
    longPos && shortPos ? closePctTarget : longPos ? 'LONG' : 'SHORT';

  const prevScaleRef = useRef<number>(priceScale);

  // Convert any typed price/qty inputs smoothly when user toggles Indexed Price (Base 100) live
  useEffect(() => {
    const prev = prevScaleRef.current;
    if (Math.abs(prev - priceScale) <= 1e-12) return;
    const ratio = priceScale / prev;
    const nextDec = getDisplayPriceDecimals(session.symbol, priceScale);
    const rescaleStr = (s: string) => {
      const n = parseFloat(s);
      return Number.isFinite(n) && n > 0 ? (n * ratio).toFixed(nextDec) : s;
    };
    setLimitPriceStr((s) => rescaleStr(s));
    setTriggerPriceStr((s) => rescaleStr(s));
    setTpStr((s) => rescaleStr(s));
    setSlStr((s) => rescaleStr(s));
    if (sizeUnit === 'BASE') {
      setSizeInputStr((s) => {
        const n = parseFloat(s);
        if (!Number.isFinite(n) || n <= 0) return s;
        const realQ = toRealQty(n, prev, session.symbol);
        return formatDisplayQty(realQ, session.symbol, priceScale);
      });
    }
    prevScaleRef.current = priceScale;
  }, [priceScale, session.symbol, sizeUnit]);

  // Sync from on-chart R:R tool "Fill Order" action
  useEffect(() => {
    if (!prefillOrder) return;
    setOrderIntent('OPEN');
    setErrorMsg(null);
    if (prefillOrder.entryPrice && prefillOrder.entryPrice > 0) {
      const diffPct =
        markPrice > 0 ? Math.abs(prefillOrder.entryPrice - markPrice) / markPrice : 1;
      if (diffPct > 0.001) {
        setOrderType('LIMIT');
        setLimitPriceStr(fmtPriceRaw(prefillOrder.entryPrice));
      } else {
        setOrderType('MARKET');
      }
    }
    if (prefillOrder.takeProfit || prefillOrder.stopLoss) {
      setWithTpSl(true);
      setTpStr(prefillOrder.takeProfit ? fmtPriceRaw(prefillOrder.takeProfit) : '');
      setSlStr(prefillOrder.stopLoss ? fmtPriceRaw(prefillOrder.stopLoss) : '');
      setSlPct(100);
    }
  }, [prefillOrder?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  const marginMode: MarginMode = session.marginMode ?? 'ISOLATED';
  const availableBalance = useMemo(() => computeAvailableBalance(session), [session]);
  const accountEquity = useMemo(
    () => computeAccountEquity(session, markPrice),
    [session, markPrice]
  );
  const equityBase = Math.max(availableBalance, accountEquity);
  const effectiveSizeUnit: OrderSizeUnit = reduceOnly && sizeUnit === 'RISK' ? 'USDT' : sizeUnit;
  const parsedLimitDisplay = parseFloat(limitPriceStr) > 0 ? parseFloat(limitPriceStr) : 0;
  const realLimitPrice =
    parsedLimitDisplay > 0 ? toRealPrice(parsedLimitDisplay, priceScale, session.symbol) : 0;
  const parsedTriggerDisplay = parseFloat(triggerPriceStr) > 0 ? parseFloat(triggerPriceStr) : 0;
  const realTriggerPrice =
    parsedTriggerDisplay > 0 ? toRealPrice(parsedTriggerDisplay, priceScale, session.symbol) : 0;
  const execPrice =
    orderType === 'LIMIT' && realLimitPrice > 0
      ? realLimitPrice
      : orderType === 'TRIGGER'
        ? triggerExecType === 'LIMIT' && realLimitPrice > 0
          ? realLimitPrice
          : realTriggerPrice > 0
            ? realTriggerPrice
            : markPrice
        : markPrice;

  const tpVal =
    withTpSl && parseFloat(tpStr) > 0
      ? toRealPrice(parseFloat(tpStr), priceScale, session.symbol)
      : undefined;
  const slVal =
    withTpSl && parseFloat(slStr) > 0
      ? toRealPrice(parseFloat(slStr), priceScale, session.symbol)
      : undefined;

  const isLimitStyleOrder =
    orderType === 'LIMIT' || (orderType === 'TRIGGER' && triggerExecType === 'LIMIT');
  const feeRate = isLimitStyleOrder ? MAKER_FEE_RATE : TAKER_FEE_RATE;
  const marketAdverseSlipPct =
    !isLimitStyleOrder && session.volatilitySlippageEnabled && volQuote
      ? volQuote.totalAdversePct
      : 0;

  const riskValueNum = parseFloat(riskInputStr) > 0 ? parseFloat(riskInputStr) : 0;
  const riskCalc = useMemo(
    () =>
      computeRiskBasedOrderSize({
        symbol: session.symbol,
        entryPrice: execPrice,
        stopLoss: slVal,
        takeProfit: tpVal,
        riskMode,
        riskValue: riskValueNum,
        equityBase,
        availableBalance,
        leverage,
        openFeeRate: feeRate,
        closeFeeRate: TAKER_FEE_RATE,
        adverseSlippagePct: marketAdverseSlipPct,
      }),
    [
      session.symbol,
      execPrice,
      slVal,
      tpVal,
      riskMode,
      riskValueNum,
      equityBase,
      availableBalance,
      leverage,
      feeRate,
      marketAdverseSlipPct,
    ]
  );

  const rawInputNum = parseFloat(sizeInputStr) > 0 ? parseFloat(sizeInputStr) : 0;
  const maxClosableLong = useMemo(() => {
    if (!longPos) return 0;
    const pending = getPendingReduceOnlySize(session, 'LONG');
    return Math.max(0, Number((longPos.size - pending).toFixed(6)));
  }, [longPos, session]);

  const maxClosableShort = useMemo(() => {
    if (!shortPos) return 0;
    const pending = getPendingReduceOnlySize(session, 'SHORT');
    return Math.max(0, Number((shortPos.size - pending).toFixed(6)));
  }, [shortPos, session]);

  const maxReduceOnlyBtc =
    effectiveCloseTarget === 'LONG' ? maxClosableLong : maxClosableShort;

  const sizeBtc = useMemo(() => {
    if (effectiveSizeUnit === 'RISK') {
      return riskCalc.valid ? riskCalc.targetSize : 0;
    }
    if (rawInputNum <= 0) return 0;
    if (reduceOnly && activePct === 100 && maxReduceOnlyBtc > 0) {
      return maxReduceOnlyBtc;
    }
    if (effectiveSizeUnit === 'BASE') {
      return toRealQty(rawInputNum, priceScale, session.symbol);
    }
    if (execPrice <= 0) return 0;
    return floorAssetQty(rawInputNum / execPrice, session.symbol);
  }, [
    effectiveSizeUnit,
    riskCalc.valid,
    riskCalc.targetSize,
    rawInputNum,
    execPrice,
    reduceOnly,
    activePct,
    maxReduceOnlyBtc,
    priceScale,
    session.symbol,
  ]);

  const notionalUsdt = effectiveSizeUnit === 'USDT' ? rawInputNum : sizeBtc * execPrice;
  const estMargin = leverage > 0 ? (sizeBtc * execPrice) / leverage : 0;
  const estFee = sizeBtc * execPrice * feeRate;

  const handleToggleSizeUnit = (nextUnit: OrderSizeUnit) => {
    if (nextUnit === effectiveSizeUnit) return;
    setErrorMsg(null);
    if (nextUnit === 'RISK') {
      setWithTpSl(true);
      setSlPct(100);
      setActivePct(null);
    } else if (sizeBtc > 0 && execPrice > 0) {
      if (nextUnit === 'USDT') {
        setSizeInputStr((sizeBtc * execPrice).toFixed(2));
      } else {
        setSizeInputStr(fmtQty(sizeBtc));
      }
    }
    setSizeUnit(nextUnit);
    try {
      localStorage.setItem('trader_trainer_size_unit', nextUnit);
    } catch {
      // ignore
    }
  };

  const handleSwitchRiskMode = (nextMode: RiskInputMode) => {
    if (nextMode === riskMode) return;
    setErrorMsg(null);
    setRiskMode(nextMode);
    if (nextMode === 'FIXED') {
      const estUsd =
        riskValueNum > 0 && equityBase > 0 ? (equityBase * riskValueNum) / 100 : 100;
      const nextStr = String(Math.max(1, Math.round(estUsd)));
      setRiskInputStr(nextStr);
      try {
        localStorage.setItem('trader_trainer_risk_mode', nextMode);
        localStorage.setItem('trader_trainer_risk_val', nextStr);
      } catch {
        // ignore
      }
    } else {
      const estPct =
        riskValueNum > 0 && equityBase > 0
          ? Number(((riskValueNum / equityBase) * 100).toFixed(2))
          : 1;
      const nextStr = String(estPct > 0 ? estPct : 1);
      setRiskInputStr(nextStr);
      try {
        localStorage.setItem('trader_trainer_risk_mode', nextMode);
        localStorage.setItem('trader_trainer_risk_val', nextStr);
      } catch {
        // ignore
      }
    }
  };

  const handleUpdateRiskInput = (val: string, forceMode?: RiskInputMode) => {
    if (forceMode && forceMode !== riskMode) {
      setRiskMode(forceMode);
      try {
        localStorage.setItem('trader_trainer_risk_mode', forceMode);
      } catch {
        // ignore
      }
    }
    setRiskInputStr(val);
    setErrorMsg(null);
    try {
      localStorage.setItem('trader_trainer_risk_val', val);
    } catch {
      // ignore
    }
  };

  const handleSwitchMode = (mode: MarginMode) => {
    setErrorMsg(null);
    const err = onChangeMarginMode(mode);
    if (err) {
      setErrorMsg(err);
    }
  };

  const computeOrderInputForPct = (pct: number, targetLev: number): string => {
    if (pct <= 0) return '';
    if (reduceOnly) {
      const maxRem = maxReduceOnlyBtc;
      if (maxRem <= 0) return '';
      const targetQty = pct >= 100 ? maxRem : floorAssetQty((maxRem * pct) / 100, session.symbol);
      if (effectiveSizeUnit === 'USDT') {
        return targetQty > 0 && execPrice > 0 ? (targetQty * execPrice).toFixed(2) : '';
      }
      return targetQty > 0 ? (pct >= 100 && !isIndexed ? String(targetQty) : fmtQty(targetQty)) : '';
    }
    if (execPrice <= 0) return '';
    const effectiveMarginPrice = execPrice * (1 + marketAdverseSlipPct * 1.05);
    const usableForMargin = availableBalance / (1 + targetLev * feeRate * 1.05);
    const targetMargin = (usableForMargin * pct) / 100;
    const qty = floorAssetQty((targetMargin * targetLev) / effectiveMarginPrice, session.symbol);
    if (effectiveSizeUnit === 'USDT') {
      return qty > 0 ? (qty * execPrice).toFixed(2) : '';
    }
    return qty > 0 ? fmtQty(qty) : '';
  };

  const handleSelectPct = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    setActivePct(clamped > 0 ? clamped : null);
    setErrorMsg(null);
    setSizeInputStr(computeOrderInputForPct(clamped, leverage));
  };

  const sliderDisplayPct = useMemo(() => {
    if (activePct !== null) return activePct;
    if (sizeBtc <= 0) return 0;
    if (reduceOnly) {
      if (maxReduceOnlyBtc <= 0) return 0;
      return Math.max(0, Math.min(100, Math.round((sizeBtc / maxReduceOnlyBtc) * 100)));
    }
    if (execPrice <= 0 || availableBalance <= 0) return 0;
    const usableForMargin = availableBalance / (1 + leverage * TAKER_FEE_RATE * 1.05);
    if (usableForMargin <= 0) return 0;
    const estM = (sizeBtc * execPrice) / Math.max(1, leverage);
    return Math.max(0, Math.min(100, Math.round((estM / usableForMargin) * 100)));
  }, [activePct, sizeBtc, reduceOnly, maxReduceOnlyBtc, execPrice, availableBalance, leverage]);

  const handlePlace = (side: OrderSide) => {
    setErrorMsg(null);
    if (effectiveSizeUnit === 'RISK') {
      const checked = computeRiskBasedOrderSize({
        symbol: session.symbol,
        entryPrice: execPrice,
        stopLoss: slVal,
        takeProfit: tpVal,
        side,
        riskMode,
        riskValue: riskValueNum,
        equityBase,
        availableBalance,
        leverage,
        openFeeRate: feeRate,
        closeFeeRate: TAKER_FEE_RATE,
      });
      if (!checked.valid) {
        if (checked.invalidReason === 'SL_WRONG_SIDE') {
          setErrorMsg(
            side === 'LONG'
              ? tr('做多止损价必须低于开仓价，请调整止损或改开空单', 'Long Stop Loss must be below entry price')
              : tr('做空止损价必须高于开仓价，请调整止损或改开多单', 'Short Stop Loss must be above entry price')
          );
        } else if (checked.invalidReason === 'MISSING_SL' || checked.invalidReason === 'SL_EQUALS_ENTRY') {
          setErrorMsg(
            tr('按风险算仓需在下方填写有效的止损价 (SL)', 'Enter a valid Stop Loss (SL) below to size by risk')
          );
        } else if (checked.invalidReason === 'MISSING_RISK') {
          setErrorMsg(
            tr('请输入大于 0 的单笔风险比例或金额', 'Enter a risk percentage or amount greater than 0')
          );
        } else if (checked.invalidReason === 'NO_MARGIN') {
          setErrorMsg(tr('当前可用保证金不足', 'Insufficient available margin'));
        } else {
          setErrorMsg(
            tr('按当前风险与止损距离算出的仓位小于最小下单精度', 'Calculated size is below minimum order precision')
          );
        }
        return;
      }
    }
    if (sizeBtc <= 0) {
      setErrorMsg(tr('请输入下单数量或拖动仓位比例滑轴', 'Enter order size or drag the size slider'));
      return;
    }
    const targetPosSide: OrderSide = reduceOnly ? (side === 'SHORT' ? 'LONG' : 'SHORT') : side;
    if (orderType === 'MARKET') {
      const err = onSubmitMarket({
        side,
        size: sizeBtc,
        leverage,
        takeProfit: reduceOnly ? undefined : tpVal,
        takeProfitPct: reduceOnly || !tpVal ? undefined : tpPct,
        stopLoss: reduceOnly ? undefined : slVal,
        stopLossPct: reduceOnly || !slVal ? undefined : slPct,
        reduceOnly,
        positionSide: targetPosSide,
      });
      if (err) {
        setErrorMsg(err);
      } else {
        setSizeInputStr('');
        setActivePct(null);
      }
    } else if (orderType === 'TRIGGER') {
      if (!(realTriggerPrice > 0)) {
        setErrorMsg(tr('请输入有效的条件触发价格', 'Enter a valid trigger price'));
        return;
      }
      if (triggerExecType === 'LIMIT' && !(realLimitPrice > 0)) {
        setErrorMsg(tr('请输入有效的触发后限价委托价格', 'Enter a valid execution limit price'));
        return;
      }
      const err = onSubmitConditional?.({
        side,
        triggerPrice: realTriggerPrice,
        execType: triggerExecType,
        limitPrice: triggerExecType === 'LIMIT' ? realLimitPrice : undefined,
        size: sizeBtc,
        leverage,
        takeProfit: reduceOnly ? undefined : tpVal,
        takeProfitPct: reduceOnly || !tpVal ? undefined : tpPct,
        stopLoss: reduceOnly ? undefined : slVal,
        stopLossPct: reduceOnly || !slVal ? undefined : slPct,
        reduceOnly,
        positionSide: targetPosSide,
      });
      if (err) {
        setErrorMsg(err);
      } else {
        setSizeInputStr('');
        setActivePct(null);
      }
    } else {
      if (!(realLimitPrice > 0)) {
        setErrorMsg(tr('请输入有效的限价委托价格', 'Enter a valid limit order price'));
        return;
      }
      const err = onSubmitLimit({
        side,
        price: realLimitPrice,
        size: sizeBtc,
        leverage,
        takeProfit: reduceOnly ? undefined : tpVal,
        takeProfitPct: reduceOnly || !tpVal ? undefined : tpPct,
        stopLoss: reduceOnly ? undefined : slVal,
        stopLossPct: reduceOnly || !slVal ? undefined : slPct,
        reduceOnly,
        positionSide: targetPosSide,
      });
      if (err) {
        setErrorMsg(err);
      } else {
        setSizeInputStr('');
        setActivePct(null);
      }
    }
  };

  const tpSlPreview = useMemo(() => {
    if (!withTpSl || execPrice <= 0 || sizeBtc <= 0) return null;
    const tpDiff = tpVal ? Math.abs(tpVal - execPrice) * sizeBtc * (tpPct / 100) : null;
    const slDiff = slVal ? Math.abs(execPrice - slVal) * sizeBtc * (slPct / 100) : null;
    const fullTpDiff = tpVal ? Math.abs(tpVal - execPrice) * sizeBtc : null;
    const fullSlDiff = slVal ? Math.abs(execPrice - slVal) * sizeBtc : null;
    const rr = fullTpDiff && fullSlDiff && fullSlDiff > 0 ? fullTpDiff / fullSlDiff : null;
    return { tpDiff, slDiff, rr };
  }, [withTpSl, execPrice, sizeBtc, tpVal, slVal, tpPct, slPct]);

  const lockedOrderMargin = useMemo(
    () => session.openOrders.reduce((acc, o) => acc + o.reservedMargin, 0),
    [session.openOrders]
  );
  const crossBacking = Math.max(0, session.walletBalance - lockedOrderMargin - estFee);

  const longLiq =
    execPrice > 0
      ? computeLiquidationPrice('LONG', execPrice, leverage, marginMode, sizeBtc, crossBacking)
      : 0;
  const shortLiq =
    execPrice > 0
      ? computeLiquidationPrice('SHORT', execPrice, leverage, marginMode, sizeBtc, crossBacking)
      : 0;

  const sliderPos = leverageToSlider(leverage);
  const sliderFillPct = (sliderPos / SLIDER_MAX) * 100;
  const levRiskClass = leverage >= 50 ? 'risk-high' : leverage >= 20 ? 'risk-mid' : '';

  const applyLeverage = (nextLev: number) => {
    const clamped = Math.max(1, Math.min(100, Math.round(nextLev)));
    setLeverage(clamped);
    setErrorMsg(null);
    // If user picked a % via the slider, recalculate notional for the new leverage (Binance behavior);
    // if user typed a fixed value/size manually, keep it fixed so Initial Margin dynamically updates!
    if (!reduceOnly && activePct !== null && activePct > 0) {
      setSizeInputStr(computeOrderInputForPct(activePct, clamped));
    }
  };

  const activePositions = getActivePositions(session);
  const diffLeveragePositions = activePositions.filter((p) => p.leverage !== leverage);

  const handleSyncLeverageToPositions = (targetSide: OrderSide) => {
    if (!onAdjustPositionLeverage) return;
    setErrorMsg(null);
    const err = onAdjustPositionLeverage(targetSide, leverage);
    if (err) {
      setErrorMsg(err);
    }
  };

  return (
    <aside
      className={`order-panel ${isMobileSheet ? 'mobile-sheet-panel' : ''}`}
      style={isMobileSheet ? { width: '100%' } : { width: `${widthPx}px` }}
    >
      {/* Top-Right Compact Collapsible Macro Environment (hidden in blind/Daily runs to prevent date/price spoilers) */}
      {!isMobileSheet && !maskBlindDates && (
        <MacroMonitorWidget
          currentClock={currentClock}
          symbol={assetSpec.symbol}
          onInspectView={onInspectMacro}
        />
      )}

      <div className="order-panel-header">
        <div className="margin-mode-switcher">
          <button
            type="button"
            className={marginMode === 'ISOLATED' ? 'active' : ''}
            onClick={() => handleSwitchMode('ISOLATED')}
          >
            {tr('逐仓', 'Isolated')}
          </button>
          <button
            type="button"
            className={marginMode === 'CROSS' ? 'active' : ''}
            onClick={() => handleSwitchMode('CROSS')}
          >
            {tr('全仓', 'Cross')}
          </button>
          <span
            className="mode-help-trigger"
            tabIndex={0}
            aria-label={tr('查看逐仓与全仓区别', 'Isolated vs Cross margin info')}
          >
            <HelpCircle size={13} />
            <div className="margin-help-tooltip" role="tooltip">
              <div>
                {tr(
                  '逐仓 (Isolated)：仅锁定本单保证金，极端行情强平时最多只亏光本单保证金，不影响账户其余余额。',
                  'Isolated: Margin is locked per position. Liquidation loss is capped at this position’s margin only.'
                )}
              </div>
              <div>
                {tr(
                  '全仓 (Cross)：账户全部可用余额共享抗风险，轻仓时强平价更远，但若不设止损死扛到底，强平会亏光全部账户余额。',
                  'Cross: Entire available balance backs the position (further liquidation), but a full liquidation wipes the whole account.'
                )}
              </div>
            </div>
          </span>
          <span
            className={`pos-mode-pill ${positionMode === 'ONE_WAY' ? 'is-one-way' : 'is-hedge'}`}
            title={
              positionMode === 'ONE_WAY'
                ? tr(
                    '单向持仓纪律：禁止多空对锁，同一时间仅持单向仓位',
                    'One-Way Discipline: No hedging lock — one direction at a time'
                  )
                : tr(
                    '双向持仓模式：允许同时持有一多一空并分别调节仓位',
                    'Hedge Mode: Hold Long and Short positions simultaneously'
                  )
            }
          >
            {positionMode === 'ONE_WAY'
              ? tr('仅允许单向持仓', 'One-Way Only')
              : tr('允许双向交易', 'Long & Short')}
          </span>
        </div>
        <span className="fee-hint-tag">0.02% / 0.05%</span>
      </div>

      {/* Open / Close Intent Switcher (Binance / OKX Hedge-friendly UX) */}
      <div className="order-intent-tabs" role="tablist" aria-label={tr('开仓或平仓', 'Open or Close')}>
        <button
          type="button"
          role="tab"
          aria-selected={orderIntent === 'OPEN'}
          className={orderIntent === 'OPEN' ? 'active is-open' : ''}
          onClick={() => {
            setOrderIntent('OPEN');
            setActivePct(null);
            setErrorMsg(null);
          }}
        >
          {tr('开仓', 'Open')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={orderIntent === 'CLOSE'}
          className={orderIntent === 'CLOSE' ? 'active is-close' : ''}
          onClick={() => {
            setOrderIntent('CLOSE');
            setWithTpSl(false);
            setActivePct(null);
            setErrorMsg(null);
          }}
        >
          {tr('平仓', 'Close')}
          {hasAnyPosition && (
            <span className="intent-pos-dot">
              {(longPos ? 1 : 0) + (shortPos ? 1 : 0)}
            </span>
          )}
        </button>
      </div>

      {/* Non-Linear Piecewise-Linear Leverage Slider (only shown in Open mode) */}
      {!reduceOnly && (
      <div className="leverage-section">
        <div className="sec-label-row">
          <span>{tr('合约杠杆', 'Leverage')}</span>
          <div className="lev-stepper-box">
            <button
              type="button"
              className="lev-step-btn"
              onClick={() => applyLeverage(leverage - 1)}
              disabled={leverage <= 1}
              aria-label={tr('降低杠杆', 'Decrease leverage')}
            >
              −
            </button>
            <strong className={`lev-readout ${levRiskClass}`}>{leverage}x</strong>
            <button
              type="button"
              className="lev-step-btn"
              onClick={() => applyLeverage(leverage + 1)}
              disabled={leverage >= 100}
              aria-label={tr('提高杠杆', 'Increase leverage')}
            >
              +
            </button>
          </div>
        </div>

        <div className="lev-slider-wrap">
          <div className="lev-rail-area">
            <div className="lev-track-bg">
              <div
                className={`lev-track-fill ${levRiskClass}`}
                style={{ width: `${sliderFillPct}%` }}
              />
            </div>
            <div
              className={`lev-custom-thumb ${levRiskClass}`}
              style={{ left: `${sliderFillPct}%` }}
              aria-hidden="true"
            />
            <input
              type="range"
              min={0}
              max={SLIDER_MAX}
              step={1}
              value={sliderPos}
              onChange={(e) => applyLeverage(sliderToLeverage(Number(e.target.value)))}
              onMouseUp={(e) => e.currentTarget.blur()}
              onTouchEnd={(e) => e.currentTarget.blur()}
              className={`lev-range-input ${levRiskClass}`}
              aria-label="调节合约杠杆倍数"
            />
          </div>
          <div className="lev-ticks-bar">
            {LEVERAGE_TICKS.map((tk, idx) => {
              const pct = (idx / (LEVERAGE_TICKS.length - 1)) * 100;
              return (
                <button
                  type="button"
                  key={tk}
                  className={`lev-tick-mark ${leverage === tk ? 'active' : ''}`}
                  style={{ left: `${pct}%` }}
                  onClick={(e) => {
                    applyLeverage(tk);
                    e.currentTarget.blur();
                  }}
                >
                  <span className="lev-tick-dot" />
                  <span>{tk}x</span>
                </button>
              );
            })}
          </div>
        </div>
        {onAdjustPositionLeverage && diffLeveragePositions.length > 0 && (
          <div className="lev-sync-pos-bar">
            {diffLeveragePositions.map((pos) => {
              const newM = (pos.size * pos.entryPrice) / leverage;
              const delta = newM - pos.margin;
              return (
                <button
                  key={pos.side}
                  type="button"
                  className="lev-sync-pos-btn"
                  onClick={() => handleSyncLeverageToPositions(pos.side)}
                  title={tr(
                    `将当前${pos.side === 'LONG' ? '多仓' : '空仓'}杠杆从 ${pos.leverage}x 调为 ${leverage}x，保证金 ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} ${assetSpec.quoteUnit}`,
                    `Adjust ${pos.side} position leverage ${pos.leverage}x → ${leverage}x (margin ${delta >= 0 ? '+' : ''}${delta.toFixed(2)} ${assetSpec.quoteUnit})`
                  )}
                >
                  <span>
                    {tr(
                      `同步${pos.side === 'LONG' ? '多仓' : '空仓'}至 ${leverage}x`,
                      `Apply ${leverage}x to ${pos.side}`
                    )}
                  </span>
                  <small className={delta > 0 ? 'text-warn' : 'text-up'}>
                    {tr('保证金', 'Margin')} {delta >= 0 ? '+' : ''}
                    {formatUSDT(delta)}
                  </small>
                </button>
              );
            })}
          </div>
        )}
      </div>
      )}

      {/* Order Type Tabs */}
      <div className="order-type-tabs is-three">
        <button
          type="button"
          className={orderType === 'MARKET' ? 'active' : ''}
          onClick={() => {
            setOrderType('MARKET');
            setErrorMsg(null);
          }}
        >
          {tr('市价', 'Market')}
        </button>
        <button
          type="button"
          className={orderType === 'LIMIT' ? 'active' : ''}
          onClick={() => {
            setOrderType('LIMIT');
            if (!limitPriceStr && markPrice > 0) {
              setLimitPriceStr(fmtPriceRaw(markPrice));
            }
            setErrorMsg(null);
          }}
        >
          {tr('限价', 'Limit')}
        </button>
        <button
          type="button"
          className={orderType === 'TRIGGER' ? 'active' : ''}
          onClick={() => {
            setOrderType('TRIGGER');
            if (!triggerPriceStr && markPrice > 0) {
              setTriggerPriceStr(fmtPriceRaw(markPrice * 1.01));
            }
            setErrorMsg(null);
          }}
          title={tr(
            '计划委托（突破追多 / 破位追空）：价格突破设定触发位后自动以市价或限价成交',
            'Conditional / Breakout Trigger Order: fires Market or Limit order once price crosses your trigger level'
          )}
        >
          {tr('条件单', 'Stop')}
        </button>
      </div>

      {reduceOnly ? (
        <div className="close-target-strip">
          <span>{tr('可平持仓', 'Closable')}</span>
          {longPos && shortPos ? (
            <div className="close-side-pills" role="group" aria-label={tr('选择按哪侧仓位计算比例', 'Close % side')}>
              <button
                type="button"
                className={effectiveCloseTarget === 'LONG' ? 'active-long' : ''}
                onClick={() => {
                  setClosePctTarget('LONG');
                  setActivePct(null);
                }}
              >
                {tr('多', 'L')} {fmtQty(maxClosableLong)}
              </button>
              <button
                type="button"
                className={effectiveCloseTarget === 'SHORT' ? 'active-short' : ''}
                onClick={() => {
                  setClosePctTarget('SHORT');
                  setActivePct(null);
                }}
              >
                {tr('空', 'S')} {fmtQty(maxClosableShort)}
              </button>
            </div>
          ) : (
            <strong>
              {longPos
                ? `${tr('多仓', 'Long')} ${fmtQty(maxClosableLong)} ${displayBaseUnit}`
                : shortPos
                  ? `${tr('空仓', 'Short')} ${fmtQty(maxClosableShort)} ${displayBaseUnit}`
                  : tr('当前无持仓', 'No open position')}
            </strong>
          )}
        </div>
      ) : (
        <div className="avail-row">
          <span>{tr('可用保证金', 'Available Margin')}</span>
          <strong>
            {formatUSDT(availableBalance)} {assetSpec.quoteUnit}
          </strong>
        </div>
      )}

      {/* Price Inputs: Limit / Conditional Trigger / Market */}
      {orderType === 'LIMIT' ? (
        <div className="order-field">
          <div className="field-top">
            <label>
              {isIndexed
                ? tr('委托价格 (等比 100)', 'Limit Price (Base 100)')
                : tr(`委托价格 (${assetSpec.quoteUnit})`, `Limit Price (${assetSpec.quoteUnit})`)}
            </label>
            <button
              type="button"
              className="link-mini-btn"
              onClick={() => setLimitPriceStr(fmtPriceRaw(markPrice))}
            >
              {tr('填入最新价', 'Last')} {fmtPrice(markPrice)}
            </button>
          </div>
          <input
            type="number"
            step="any"
            value={limitPriceStr}
            onChange={(e) => {
              setLimitPriceStr(e.target.value);
              setErrorMsg(null);
            }}
            placeholder={tr('输入委托价', 'Enter price')}
          />
        </div>
      ) : orderType === 'TRIGGER' ? (
        <>
          <div className="order-field">
            <div className="field-top">
              <label>
                {tr('触发价格', 'Trigger Price')}
                {realTriggerPrice > 0 && markPrice > 0 && Math.abs(realTriggerPrice - markPrice) > 1e-8 && (
                  <span
                    className={`trigger-dir-tag ${realTriggerPrice > markPrice ? 'is-up' : 'is-down'}`}
                  >
                    {realTriggerPrice > markPrice
                      ? tr('↑ 突破触发', '↑ Cross Above')
                      : tr('↓ 跌破触发', '↓ Cross Below')}
                  </span>
                )}
              </label>
              <div className="trigger-quick-offsets">
                <button
                  type="button"
                  className="link-mini-btn"
                  onClick={() => setTriggerPriceStr(fmtPriceRaw(markPrice * 1.01))}
                >
                  +1%
                </button>
                <button
                  type="button"
                  className="link-mini-btn"
                  onClick={() => setTriggerPriceStr(fmtPriceRaw(markPrice * 0.99))}
                >
                  -1%
                </button>
              </div>
            </div>
            <input
              type="number"
              step="any"
              value={triggerPriceStr}
              onChange={(e) => {
                setTriggerPriceStr(e.target.value);
                setErrorMsg(null);
              }}
              placeholder={tr('输入突破/跌破触发价', 'Enter breakout / stop trigger price')}
            />
          </div>
          <div className="order-field">
            <div className="field-top">
              <label>{tr('触发后执行', 'Execute As')}</label>
              <div className="size-unit-toggle" role="group" aria-label={tr('触发后执行方式', 'Trigger execution type')}>
                <button
                  type="button"
                  className={triggerExecType === 'MARKET' ? 'active' : ''}
                  onClick={() => setTriggerExecType('MARKET')}
                >
                  {tr('市价', 'Market')}
                </button>
                <button
                  type="button"
                  className={triggerExecType === 'LIMIT' ? 'active' : ''}
                  onClick={() => {
                    setTriggerExecType('LIMIT');
                    if (!limitPriceStr && triggerPriceStr) {
                      setLimitPriceStr(triggerPriceStr);
                    }
                  }}
                >
                  {tr('限价', 'Limit')}
                </button>
              </div>
            </div>
            {triggerExecType === 'LIMIT' ? (
              <input
                type="number"
                step="any"
                value={limitPriceStr}
                onChange={(e) => {
                  setLimitPriceStr(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder={tr('输入触发后的限价挂单价', 'Limit price after trigger')}
              />
            ) : (
              <input
                type="text"
                value={tr('触发后按市价立即吃单（支持动态滑点）', 'Fills immediately as Market upon trigger')}
                disabled
                className="disabled-market-input"
              />
            )}
          </div>
        </>
      ) : (
        <div className="order-field">
          <div className="field-top">
            <label>{tr('成交价格', 'Execution Price')}</label>
            <span className="mark-price-inline">
              {tr('当前市价', 'Mark')} ≈ {fmtPrice(markPrice)}
            </span>
          </div>
          <input
            type="text"
            value={tr('以当前最优市价立即成交', 'Executes immediately at mark price')}
            disabled
            className="disabled-market-input"
          />
        </div>
      )}

      {/* Quantity Input + Quote/Base/Risk Unit Switcher + Percentage Buttons */}
      <div className="order-field">
        <div className="field-top">
          <div className="size-label-group">
            <label>
              {effectiveSizeUnit === 'RISK'
                ? tr('单笔风险', 'Risk')
                : effectiveSizeUnit === 'USDT'
                  ? tr('仓位价值', 'Value')
                  : tr('数量', 'Size')}
            </label>
            <div className="size-unit-toggle" role="group" aria-label={tr('切换下单计价单位', 'Order size unit')}>
              <button
                type="button"
                className={effectiveSizeUnit === 'USDT' ? 'active' : ''}
                onClick={() => handleToggleSizeUnit('USDT')}
              >
                {assetSpec.quoteUnit}
              </button>
              <button
                type="button"
                className={effectiveSizeUnit === 'BASE' ? 'active' : ''}
                onClick={() => handleToggleSizeUnit('BASE')}
              >
                {displayBaseUnit}
              </button>
              {!reduceOnly && (
                <button
                  type="button"
                  className={effectiveSizeUnit === 'RISK' ? 'active' : ''}
                  onClick={() => handleToggleSizeUnit('RISK')}
                  title={tr(
                    '按单笔最大可承受亏损额（含开平仓双边手续费）结合止损位自动反推仓位',
                    'Auto-size position from max loss budget (incl. open & SL close fees) and Stop Loss distance'
                  )}
                >
                  {tr('按风险', 'Risk%')}
                </button>
              )}
            </div>
          </div>
          <span className="notional-hint">
            {effectiveSizeUnit === 'RISK'
              ? tr(`净值 ${formatUSDT(equityBase)}`, `Eq ${formatUSDT(equityBase)}`)
              : effectiveSizeUnit === 'USDT'
                ? `≈ ${sizeBtc > 0 ? fmtQty(sizeBtc) : (0).toFixed(isIndexed ? 2 : assetSpec.qtyDecimals)} ${displayBaseUnit}`
                : `≈ ${formatUSDT(notionalUsdt)} ${assetSpec.quoteUnit}`}
          </span>
        </div>

        {effectiveSizeUnit === 'RISK' ? (
          <div className="risk-sizing-box">
            <div className="risk-input-row">
              <div className="size-input-wrap">
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={riskInputStr}
                  onChange={(e) => handleUpdateRiskInput(e.target.value)}
                  placeholder={riskMode === 'PCT' ? '1' : '100'}
                />
                <div className="risk-mode-subtoggle" role="group" aria-label={tr('风险输入单位', 'Risk input unit')}>
                  <button
                    type="button"
                    className={riskMode === 'PCT' ? 'active' : ''}
                    onClick={() => handleSwitchRiskMode('PCT')}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    className={riskMode === 'FIXED' ? 'active' : ''}
                    onClick={() => handleSwitchRiskMode('FIXED')}
                  >
                    {assetSpec.quoteUnit}
                  </button>
                </div>
              </div>
            </div>

            <div className="risk-preset-chips">
              {RISK_PCT_PRESETS.map((pct) => {
                const isActive = riskMode === 'PCT' && Math.abs(riskValueNum - pct) < 1e-6;
                return (
                  <button
                    key={pct}
                    type="button"
                    className={isActive ? 'active' : ''}
                    onClick={() => handleUpdateRiskInput(String(pct), 'PCT')}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>

            {riskCalc.valid ? (
              <div className="risk-result-summary">
                <div className="risk-result-row">
                  <span>
                    {riskCalc.inferredSide === 'LONG'
                      ? tr('建议多仓', 'Long Size')
                      : tr('建议空仓', 'Short Size')}
                  </span>
                  <strong>
                    {fmtQty(riskCalc.targetSize)} {displayBaseUnit}{' '}
                    <small>(≈ {formatUSDT(notionalUsdt)} {assetSpec.quoteUnit})</small>
                  </strong>
                </div>
                <div className="risk-result-metrics">
                  <span className="text-down">
                    {tr('含费止损', 'Est. SL')} -{formatUSDT(riskCalc.actualRiskUsd)} ({riskCalc.actualRiskPct.toFixed(2)}%)
                  </span>
                  {riskCalc.estTpNetUsd !== null && (
                    <span className="text-up">
                      {tr('净止盈', 'Est. TP')} +{formatUSDT(riskCalc.estTpNetUsd)}
                      {riskCalc.rrRatio !== null ? ` · ${riskCalc.rrRatio.toFixed(2)}R` : ''}
                    </span>
                  )}
                </div>
                {riskCalc.clampedByLeverage && (
                  <div className="risk-clamp-warn">
                    {tr(
                      `已受当前 ${leverage}x 杠杆上限截断（当前实际最大风险约 $${riskCalc.actualRiskUsd.toFixed(2)} / ${riskCalc.actualRiskPct.toFixed(2)}%）`,
                      `Clamped by ${leverage}x leverage cap (actual max risk ≈ $${riskCalc.actualRiskUsd.toFixed(2)} / ${riskCalc.actualRiskPct.toFixed(2)}%)`
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="risk-invalid-hint">
                {riskCalc.invalidReason === 'MISSING_SL'
                  ? tr('请在下方填写止损价 (SL)，即可按当前净值与双边手续费自动算仓', 'Enter a Stop Loss (SL) below to auto-size from equity & fees')
                  : riskCalc.invalidReason === 'SL_EQUALS_ENTRY'
                    ? tr('止损价不能等于开仓参考价', 'Stop Loss cannot equal entry price')
                    : riskCalc.invalidReason === 'MISSING_RISK'
                      ? tr('请输入大于 0 的风险比例或金额', 'Enter a risk % or amount greater than 0')
                      : riskCalc.invalidReason === 'NO_MARGIN'
                        ? tr('当前可用保证金不足，无法按风险算仓', 'Insufficient available margin')
                        : tr('按当前风险与止损距离算出的仓位小于最小下单精度', 'Calculated size is below minimum order precision')}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="size-input-wrap">
              <input
                type="number"
                step="any"
                min="0"
                value={sizeInputStr}
                onChange={(e) => {
                  setSizeInputStr(e.target.value);
                  setActivePct(null);
                  setErrorMsg(null);
                }}
                placeholder={effectiveSizeUnit === 'USDT' ? '1000.00' : (0).toFixed(isIndexed ? 2 : assetSpec.qtyDecimals)}
              />
              <span className="size-input-suffix">
                {effectiveSizeUnit === 'USDT' ? assetSpec.quoteUnit : displayBaseUnit}
              </span>
            </div>
            <PercentSlider
              value={sliderDisplayPct}
              min={0}
              disabled={reduceOnly ? maxReduceOnlyBtc <= 0 : availableBalance <= 0}
              ariaLabel={tr('拖动选择下单仓位比例', 'Drag to adjust order size percentage')}
              onChange={handleSelectPct}
            />
          </>
        )}
      </div>

      {/* TP / SL Toggle (Open mode only) */}
      {!reduceOnly && (
        <div className="tpsl-toggle-block">
          <label className="inline-check">
            <input
              type="checkbox"
              checked={withTpSl}
              onChange={(e) => setWithTpSl(e.target.checked)}
            />
            <span>{tr('止盈 / 止损 (TP/SL)', 'Take Profit / Stop Loss')}</span>
          </label>
        </div>
      )}

      {withTpSl && !reduceOnly && (
        <div className="tpsl-inputs-box">
          <div className="tpsl-stack">
            <div className="tpsl-leg-row">
              <div className="field-top">
                <label>{tr('止盈触发价 (TP)', 'Take Profit (TP)')}</label>
                {tpVal && (
                  <span className="tpsl-pct-hint text-up">
                    {tr(`平仓 ${tpPct}%`, `Close ${tpPct}%`)}
                  </span>
                )}
              </div>
              <input
                type="number"
                step="any"
                value={tpStr}
                onChange={(e) => setTpStr(e.target.value)}
                placeholder={tr('选填', 'Optional')}
              />
              {tpVal && (
                <PercentSlider
                  value={tpPct}
                  min={1}
                  tone="tp"
                  compact
                  ariaLabel={tr('止盈平仓比例', 'Take Profit close percentage')}
                  onChange={setTpPct}
                />
              )}
            </div>
            <div className="tpsl-leg-row">
              <div className="field-top">
                <label>{tr('止损触发价 (SL)', 'Stop Loss (SL)')}</label>
                {slVal && (
                  <span className="tpsl-pct-hint text-down">
                    {tr(`平仓 ${slPct}%`, `Close ${slPct}%`)}
                  </span>
                )}
              </div>
              <input
                type="number"
                step="any"
                value={slStr}
                onChange={(e) => setSlStr(e.target.value)}
                placeholder={tr('选填', 'Optional')}
              />
              {slVal && effectiveSizeUnit !== 'RISK' && (
                <PercentSlider
                  value={slPct}
                  min={1}
                  tone="sl"
                  compact
                  ariaLabel={tr('止损平仓比例', 'Stop Loss close percentage')}
                  onChange={setSlPct}
                />
              )}
            </div>
          </div>
          {tpSlPreview && (tpSlPreview.tpDiff || tpSlPreview.slDiff) && (
            <div className="tpsl-preview-line">
              {tpSlPreview.tpDiff !== null && (
                <span className="text-up">
                  {tr('预计止盈', 'Est. TP')} +{formatUSDT(tpSlPreview.tpDiff)}
                </span>
              )}
              {tpSlPreview.slDiff !== null && (
                <span className="text-down">
                  {tr('预计止损', 'Est. SL')} -{formatUSDT(tpSlPreview.slDiff)}
                </span>
              )}
              {tpSlPreview.rr !== null && (
                <span>
                  {tr('盈亏比', 'R:R')} {tpSlPreview.rr.toFixed(2)}:1
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {errorMsg && <div className="order-error-msg">{errorMsg}</div>}

      {/* Open Long/Short OR Close Short/Long Action Buttons */}
      <div className="order-submit-btns">
        <button
          type="button"
          className={`btn-buy-long ${
            effectiveSizeUnit === 'RISK' && riskCalc.inferredSide === 'SHORT' ? 'is-risk-mismatch' : ''
          }`}
          disabled={disabled || (reduceOnly && maxClosableShort <= 0)}
          onClick={() => handlePlace('LONG')}
        >
          <span>
            {reduceOnly
              ? tr('平空', 'Close Short')
              : longPos
                ? tr('加多', 'Add Long')
                : tr('开多', 'Open Long')}
          </span>
          <small>
            {reduceOnly
              ? shortPos
                ? `${tr('可平', 'Avail')} ${fmtQty(maxClosableShort)}`
                : tr('无空仓', 'No Short')
              : effectiveSizeUnit === 'RISK' && riskCalc.inferredSide === 'SHORT'
                ? tr('当前止损为空单方向', 'SL set for Short')
                : positionMode === 'ONE_WAY' && shortPos
                  ? tr('单向需先平空', 'Close Short first')
                  : `${tr('强平', 'Liq.')} ${
                      marginMode === 'CROSS' && sizeBtc <= 0
                        ? tr('输数量预估', 'Enter size')
                        : longLiq > 0
                          ? fmtPrice(longLiq)
                          : tr('无强平', 'None')
                    }`}
          </small>
        </button>
        <button
          type="button"
          className={`btn-sell-short ${
            effectiveSizeUnit === 'RISK' && riskCalc.inferredSide === 'LONG' ? 'is-risk-mismatch' : ''
          }`}
          disabled={disabled || (reduceOnly && maxClosableLong <= 0)}
          onClick={() => handlePlace('SHORT')}
        >
          <span>
            {reduceOnly
              ? tr('平多', 'Close Long')
              : shortPos
                ? tr('加空', 'Add Short')
                : tr('开空', 'Open Short')}
          </span>
          <small>
            {reduceOnly
              ? longPos
                ? `${tr('可平', 'Avail')} ${fmtQty(maxClosableLong)}`
                : tr('无多仓', 'No Long')
              : effectiveSizeUnit === 'RISK' && riskCalc.inferredSide === 'LONG'
                ? tr('当前止损为多单方向', 'SL set for Long')
                : positionMode === 'ONE_WAY' && longPos
                  ? tr('单向需先平多', 'Close Long first')
                  : `${tr('强平', 'Liq.')} ${
                      marginMode === 'CROSS' && sizeBtc <= 0
                        ? tr('输数量预估', 'Enter size')
                        : shortLiq > 0
                          ? fmtPrice(shortLiq)
                          : '--'
                    }`}
          </small>
        </button>
      </div>

      <div className="order-cost-summary">
        <div>
          <span>{tr('保证金模式', 'Margin Mode')}</span>
          <b>
            {marginMode === 'CROSS'
              ? tr('全仓共享', 'Cross')
              : tr('逐仓隔离', 'Isolated')}
          </b>
        </div>
        <div>
          <span>{tr('起始保证金', 'Initial Margin')}</span>
          <b>
            {formatUSDT(reduceOnly ? 0 : estMargin)} {assetSpec.quoteUnit}
          </b>
        </div>
        <div>
          <span>{tr('预估手续费', 'Est. Fee')}</span>
          <b>
            {formatUSDT(estFee)} {assetSpec.quoteUnit}
          </b>
        </div>
        {session.volatilitySlippageEnabled && volQuote && (
          <div
            className={`order-slippage-row ${volQuote.isHighVol || volQuote.isMacroShock ? 'is-hot' : ''}`}
            title={
              isLimitStyleOrder
                ? tr(
                    '限价单不吃不利滑点，但需 K 线穿透半个动态点差（买单 Ask≤挂单 / 卖单 Bid≥挂单）才成交，模拟数据窗口擦边未成交',
                    'Limit orders incur zero adverse slippage, but require Bid/Ask half-spread penetration (Ask ≤ Buy Limit / Bid ≥ Sell Limit) to fill — modeling touch-without-fill on spikes'
                  )
                : tr(
                    '市价单与止损触发将按当前 1m 波动率及宏观数据窗口放大点差与滑点',
                    'Market orders and stop-loss fills incur dynamic spread & slippage scaled by 1m volatility and macro release windows'
                  )
            }
          >
            <span>
              {isLimitStyleOrder
                ? volQuote.isMacroShock
                  ? tr('数据窗口穿价缓冲', 'Macro Limit Buffer')
                  : tr('限价穿价缓冲', 'Limit Penetration')
                : volQuote.isMacroShock
                  ? tr('数据窗口点差/滑点', 'Macro Shock Spread')
                  : tr('动态点差 / 滑点', 'Dynamic Spread / Slip')}
            </span>
            <b>
              {isLimitStyleOrder
                ? `${volQuote.multiplier.toFixed(1)}x (±${(volQuote.halfSpreadPct * 100).toFixed(3)}%)`
                : `${volQuote.multiplier.toFixed(1)}x (${(volQuote.totalAdversePct * 100).toFixed(3)}%)`}
            </b>
          </div>
        )}
      </div>
    </aside>
  );
};
