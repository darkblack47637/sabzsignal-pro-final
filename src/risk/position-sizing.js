import { RISK_BLOCK_REASONS } from "../shared/constants.js";
import { clamp, roundToStep } from "../shared/math.js";
import { martingaleNextAmountIsFinanceable } from "./martingale-policy.js";

export function calculatePositionSize({ settings, runtime, signal, balance }) {
  const base = Number(settings.baseAmount);
  const min = Number(settings.minAmount);
  const max = Number(settings.maxAmount);

  if (!Number.isFinite(base) || base < min) {
    return {
      allowed: false,
      reason: RISK_BLOCK_REASONS.AMOUNT_TOO_LOW,
      details: { base, min }
    };
  }

  let amount = base;

  if (settings.dynamicSizingEnabled) {
    const t = Math.max(0, Math.min(1, (signal.confidence - settings.confidenceThreshold) / Math.max(1, 100 - settings.confidenceThreshold)));
    const multiplier = settings.dynamicSizingMinMultiplier + t * (settings.dynamicSizingMaxMultiplier - settings.dynamicSizingMinMultiplier);
    amount *= multiplier;
  }

  if (settings.martingaleEnabled && runtime.martingale?.active && runtime.martingale.nextAmount > 0) {
    amount = runtime.martingale.nextAmount;
  }

  amount = roundToStep(clamp(amount, min, max), 0.01);

  if (amount < min) {
    return {
      allowed: false,
      reason: RISK_BLOCK_REASONS.AMOUNT_TOO_LOW,
      details: { amount, min }
    };
  }

  if (amount > max) {
    return {
      allowed: false,
      reason: RISK_BLOCK_REASONS.AMOUNT_TOO_HIGH,
      details: { amount, max }
    };
  }

  if (Number.isFinite(balance) && balance > 0) {
    if (amount > balance) {
      return {
        allowed: false,
        reason: RISK_BLOCK_REASONS.BALANCE_TOO_LOW,
        details: { amount, balance }
      };
    }

    const riskAmount = balance * (settings.riskPerTradePercent / 100);
    if (settings.riskPerTradePercent > 0 && amount > riskAmount) {
      return {
        allowed: false,
        reason: RISK_BLOCK_REASONS.RISK_PER_TRADE_EXCEEDED,
        details: { amount, riskAmount, balance }
      };
    }

    if (settings.martingaleEnabled && settings.martingaleRequireFinanceableChain) {
      const financeable = martingaleNextAmountIsFinanceable({
        balance,
        baseAmount: runtime.martingale?.active ? runtime.martingale.baseAmount || amount : amount,
        currentStep: runtime.martingale?.active ? runtime.martingale.step : 0,
        maxSteps: settings.martingaleMaxSteps,
        multiplier: settings.martingaleMultiplier,
        maxAmount: settings.maxAmount
      });

      if (!financeable.allowed) {
        return {
          allowed: false,
          reason: RISK_BLOCK_REASONS.MARTINGALE_CHAIN_NOT_FINANCEABLE,
          details: financeable.details
        };
      }
    }
  }

  return {
    allowed: true,
    amount,
    details: {
      base,
      dynamicSizing: settings.dynamicSizingEnabled,
      martingale: Boolean(settings.martingaleEnabled && runtime.martingale?.active)
    }
  };
}