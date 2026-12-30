import { floorAssetQty, getAssetSpec, roundAssetPrice } from '../data/assets';
import { MarketSymbol, OrderSide } from '../types/trading';
import { TAKER_FEE_RATE } from './matchingEngine';

export type RiskInputMode = 'PCT' | 'FIXED';

export type RiskSizingInvalidReason =
  | 'MISSING_ENTRY'
  | 'MISSING_RISK'
  | 'MISSING_SL'
  | 'SL_EQUALS_ENTRY'
  | 'SL_WRONG_SIDE'
  | 'SIZE_TOO_SMALL'
  | 'NO_MARGIN';

export interface RiskSizingParams {
  symbol: MarketSymbol;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  /** Optional explicit direction check (used on submit); omitted during live preview to auto-infer from SL vs entry */
  side?: OrderSide;
  riskMode: RiskInputMode;
  /** Percentage of equityBase (e.g. 1 = 1%) when riskMode === 'PCT', or fixed quote amount when 'FIXED' */
  riskValue: number;
  /** Account equity base (walletBalance + unrealizedPnl, floored at availableBalance) */
  equityBase: number;
  /** Available margin for leverage cap check */
  availableBalance: number;
  leverage: number;
  openFeeRate: number;
  closeFeeRate?: number;
  /** Optional expected adverse slippage ratio (e.g. 0.002 = 0.2%) reserved in max-leverage margin cap */
  adverseSlippagePct?: number;
}

export interface RiskSizingResult {
  valid: boolean;
  inferredSide: OrderSide | null;
  invalidReason?: RiskSizingInvalidReason;
  requestedRiskUsd: number;
  requestedRiskPct: number;
  unitRisk: number;
  rawTargetSize: number;
  maxLeverageSize: number;
  targetSize: number;
  clampedByLeverage: boolean;
  actualRiskUsd: number;
  actualRiskPct: number;
  estTpNetUsd: number | null;
  rrRatio: number | null;
}

/**
 * Computes fee-inclusive, risk-based position size with leverage margin clamping.
 *
 * Formula:
 *   unitRisk = |entryPrice - stopLoss| + entryPrice * openFeeRate + stopLoss * closeFeeRate
 *   rawTargetSize = floorAssetQty(riskAmount / unitRisk, symbol)
 */
export function computeRiskBasedOrderSize(params: RiskSizingParams): RiskSizingResult {
  const {
    symbol,
    entryPrice,
    stopLoss,
    takeProfit,
    side,
    riskMode,
    riskValue,
    equityBase,
    availableBalance,
    leverage,
    openFeeRate,
    closeFeeRate = TAKER_FEE_RATE,
    adverseSlippagePct = 0,
  } = params;

  const safeEquity = Number.isFinite(equityBase) && equityBase > 0 ? equityBase : 0;
  const safeAvail = Number.isFinite(availableBalance) && availableBalance > 0 ? availableBalance : 0;
  const safeLev = Math.max(1, Number.isFinite(leverage) ? leverage : 1);

  const requestedRiskUsd =
    riskMode === 'PCT'
      ? safeEquity * (Math.max(0, Number.isFinite(riskValue) ? riskValue : 0) / 100)
      : Math.max(0, Number.isFinite(riskValue) ? riskValue : 0);
  const requestedRiskPct =
    safeEquity > 0 ? (requestedRiskUsd / safeEquity) * 100 : riskMode === 'PCT' ? Math.max(0, riskValue) : 0;

  const empty = (
    invalidReason: RiskSizingInvalidReason,
    inferredSide: OrderSide | null = null,
    unitRisk = 0,
    maxLeverageSize = 0
  ): RiskSizingResult => ({
    valid: false,
    inferredSide,
    invalidReason,
    requestedRiskUsd,
    requestedRiskPct,
    unitRisk,
    rawTargetSize: 0,
    maxLeverageSize,
    targetSize: 0,
    clampedByLeverage: false,
    actualRiskUsd: 0,
    actualRiskPct: 0,
    estTpNetUsd: null,
    rrRatio: null,
  });

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return empty('MISSING_ENTRY');
  }
  if (!Number.isFinite(requestedRiskUsd) || requestedRiskUsd <= 0) {
    return empty('MISSING_RISK');
  }
  if (!stopLoss || !Number.isFinite(stopLoss) || stopLoss <= 0) {
    return empty('MISSING_SL');
  }
  if (Math.abs(entryPrice - stopLoss) <= 1e-12) {
    return empty('SL_EQUALS_ENTRY');
  }

  const inferredSide: OrderSide = stopLoss < entryPrice ? 'LONG' : 'SHORT';
  if (side && side !== inferredSide) {
    return empty('SL_WRONG_SIDE', inferredSide);
  }

  const unitRisk =
    Math.abs(entryPrice - stopLoss) + entryPrice * openFeeRate + stopLoss * closeFeeRate;
  if (!Number.isFinite(unitRisk) || unitRisk <= 0) {
    return empty('SL_EQUALS_ENTRY', inferredSide);
  }

  const safeSlip = Number.isFinite(adverseSlippagePct) && adverseSlippagePct > 0 ? adverseSlippagePct : 0;
  const effectiveMarginEntry = entryPrice * (1 + safeSlip * 1.05);
  const usableForMargin = safeAvail / (1 + safeLev * openFeeRate * 1.05);
  const maxLeverageSize = floorAssetQty((usableForMargin * safeLev) / effectiveMarginEntry, symbol);
  if (safeAvail <= 0 || maxLeverageSize <= 0) {
    return empty('NO_MARGIN', inferredSide, unitRisk, 0);
  }

  const rawTargetSize = floorAssetQty(requestedRiskUsd / unitRisk, symbol);
  if (rawTargetSize <= 0) {
    return empty('SIZE_TOO_SMALL', inferredSide, unitRisk, maxLeverageSize);
  }

  const clampedByLeverage = rawTargetSize > maxLeverageSize;
  const targetSize = clampedByLeverage ? maxLeverageSize : rawTargetSize;
  const actualRiskUsd = targetSize * unitRisk;
  const actualRiskPct = safeEquity > 0 ? (actualRiskUsd / safeEquity) * 100 : 0;

  let estTpNetUsd: number | null = null;
  let rrRatio: number | null = null;
  if (takeProfit && Number.isFinite(takeProfit) && takeProfit > 0) {
    const tpValidForSide =
      (inferredSide === 'LONG' && takeProfit > entryPrice) ||
      (inferredSide === 'SHORT' && takeProfit < entryPrice);
    if (tpValidForSide) {
      const grossTp = Math.abs(takeProfit - entryPrice) * targetSize;
      const tpFees = (entryPrice * openFeeRate + takeProfit * closeFeeRate) * targetSize;
      estTpNetUsd = Math.max(0, grossTp - tpFees);
      rrRatio = actualRiskUsd > 0 ? estTpNetUsd / actualRiskUsd : null;
    }
  }

  return {
    valid: true,
    inferredSide,
    requestedRiskUsd,
    requestedRiskPct,
    unitRisk,
    rawTargetSize,
    maxLeverageSize,
    targetSize,
    clampedByLeverage,
    actualRiskUsd,
    actualRiskPct,
    estTpNetUsd,
    rrRatio,
  };
}

export type BreakevenDisabledReason = 'NOT_IN_PROFIT' | 'ALREADY_AT_BE';

export interface BreakevenSlParams {
  symbol: MarketSymbol;
  side: OrderSide;
  entryPrice: number;
  markPrice: number;
  currentStopLoss?: number;
  /** Defaults to TAKER_FEE_RATE so net PnL >= 0 even for Market opens */
  openFeeRate?: number;
  /** Defaults to TAKER_FEE_RATE because stop-loss fills execute as Market Taker */
  closeFeeRate?: number;
}

export interface BreakevenSlResult {
  breakevenPrice: number;
  canMove: boolean;
  reason?: BreakevenDisabledReason;
}

/**
 * Computes the fee-covering breakeven stop-loss price rounded away from loss
 * to the asset's price precision so triggering SL yields net realized PnL >= 0.
 *
 * - LONG:  ceil(entryPrice * (1 + openFeeRate) / (1 - closeFeeRate))
 * - SHORT: floor(entryPrice * (1 - openFeeRate) / (1 + closeFeeRate))
 */
export function computeBreakevenStopLoss(params: BreakevenSlParams): BreakevenSlResult {
  const {
    symbol,
    side,
    entryPrice,
    markPrice,
    currentStopLoss,
    openFeeRate = TAKER_FEE_RATE,
    closeFeeRate = TAKER_FEE_RATE,
  } = params;

  const decimals = getAssetSpec(symbol).priceDecimals;
  const factor = Math.pow(10, decimals);

  let rawBe: number;
  let breakevenPrice: number;
  if (side === 'LONG') {
    rawBe = (entryPrice * (1 + openFeeRate)) / (1 - closeFeeRate);
    breakevenPrice = roundAssetPrice(Math.ceil(rawBe * factor - 1e-9) / factor, symbol);
  } else {
    rawBe = (entryPrice * (1 - openFeeRate)) / (1 + closeFeeRate);
    breakevenPrice = roundAssetPrice(Math.floor(rawBe * factor + 1e-9) / factor, symbol);
  }

  const alreadyAtBe =
    currentStopLoss !== undefined &&
    Number.isFinite(currentStopLoss) &&
    Math.abs(currentStopLoss - breakevenPrice) <= 0.5 / factor;

  if (alreadyAtBe) {
    return { breakevenPrice, canMove: false, reason: 'ALREADY_AT_BE' };
  }

  const beyondBe = side === 'LONG' ? markPrice > breakevenPrice : markPrice < breakevenPrice;
  if (!beyondBe) {
    return { breakevenPrice, canMove: false, reason: 'NOT_IN_PROFIT' };
  }

  return { breakevenPrice, canMove: true };
}
