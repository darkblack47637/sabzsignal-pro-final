import { ACCOUNT_TYPES, DATA_STATUS, RISK_BLOCK_REASONS, SIGNAL_ACTIONS } from "../shared/constants.js";

export function calculateRiskDecision({ state, signal, marketData, account }) {
  const settings = state.settings;
  const runtime = state.runtime;
  const session = runtime.session;

  if (runtime.paused) {
    return block(RISK_BLOCK_REASONS.GLOBAL_PAUSED, { pauseReason: runtime.pauseReason });
  }

  if (!settings.autoTradeEnabled) {
    return block(RISK_BLOCK_REASONS.AUTO_TRADE_DISABLED);
  }

  if (!signal || signal.action === SIGNAL_ACTIONS.WAIT) {
    return block(RISK_BLOCK_REASONS.SIGNAL_TOO_WEAK);
  }

  if (signal.confidence < settings.confidenceThreshold || signal.score < settings.minSignalScore) {
    return block(RISK_BLOCK_REASONS.SIGNAL_TOO_WEAK, {
      confidence: signal.confidence,
      score: signal.score
    });
  }

  if (settings.rejectDataGaps && marketData.dataStatus !== DATA_STATUS.OK) {
    return block(RISK_BLOCK_REASONS.MARKET_DATA_INVALID, { dataStatus: marketData.dataStatus });
  }

  if (!account || account.type === ACCOUNT_TYPES.UNKNOWN) {
    return block(RISK_BLOCK_REASONS.ACCOUNT_UNKNOWN);
  }

  if (!settings.allowedAccountTypes.includes(account.type)) {
    return block(RISK_BLOCK_REASONS.ACCOUNT_NOT_ALLOWED, { accountType: account.type });
  }

  if (account.type === ACCOUNT_TYPES.DEMO && !settings.demoTradingEnabled) {
    return block(RISK_BLOCK_REASONS.ACCOUNT_NOT_ALLOWED, { accountType: account.type });
  }

  if (account.type === ACCOUNT_TYPES.REAL) {
    if (!settings.realTradingEnabled) {
      return block(RISK_BLOCK_REASONS.ACCOUNT_NOT_ALLOWED, { accountType: account.type });
    }

    if (settings.requireRealConfirmOnce && !settings.realTradingUnlocked) {
      return block(RISK_BLOCK_REASONS.REAL_TRADING_LOCKED);
    }
  }

  if (!marketData.symbol) {
    return block(RISK_BLOCK_REASONS.SYMBOL_UNKNOWN);
  }

  if (runtime.activeOrder) {
    return block(RISK_BLOCK_REASONS.ORDER_IN_PROGRESS, { orderId: runtime.activeOrder.id || runtime.activeOrder.orderId });
  }

  if (runtime.cooldown?.until && Date.now() < runtime.cooldown.until) {
    return block(RISK_BLOCK_REASONS.COOLDOWN_ACTIVE, {
      until: runtime.cooldown.until,
      reason: runtime.cooldown.reason
    });
  }

  if (account.payoutPercent != null && account.payoutPercent < settings.minPayoutPercent) {
    return block(RISK_BLOCK_REASONS.SIGNAL_TOO_WEAK, {
      payoutPercent: account.payoutPercent,
      minPayoutPercent: settings.minPayoutPercent
    });
  }

  if (settings.maxConsecutiveLosses > 0 && session.consecutiveLosses >= settings.maxConsecutiveLosses) {
    return block(RISK_BLOCK_REASONS.MAX_CONSECUTIVE_LOSSES_HIT, {
      consecutiveLosses: session.consecutiveLosses
    });
  }

  if (settings.maxDailyLossAmount > 0 && session.realizedPnl <= -Math.abs(settings.maxDailyLossAmount)) {
    return block(RISK_BLOCK_REASONS.DAILY_STOP_LOSS_HIT, {
      realizedPnl: session.realizedPnl,
      maxDailyLossAmount: settings.maxDailyLossAmount
    });
  }

  if (settings.maxDailyLossPercent > 0 && session.realizedPnlPercent <= -Math.abs(settings.maxDailyLossPercent)) {
    return block(RISK_BLOCK_REASONS.DAILY_STOP_LOSS_HIT, {
      realizedPnlPercent: session.realizedPnlPercent,
      maxDailyLossPercent: settings.maxDailyLossPercent
    });
  }

  if (runtime.selectorHealth?.status === "BROKEN") {
    return block(RISK_BLOCK_REASONS.SELECTOR_UNHEALTHY, {
      brokenSelectors: runtime.selectorHealth.brokenSelectors
    });
  }

  return {
    allowed: true,
    reason: RISK_BLOCK_REASONS.NONE,
    details: {}
  };
}

function block(reason, details = {}) {
  return {
    allowed: false,
    reason,
    details
  };
}