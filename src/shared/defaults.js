import { ACCOUNT_TYPES, APP, RISK_BLOCK_REASONS } from "./constants.js";

export const DEFAULT_SETTINGS = Object.freeze({
  appVersion: APP.version,
  storageVersion: APP.storageVersion,

  autoTradeEnabled: true,
  paperTradingEnabled: false,
  demoTradingEnabled: true,
  realTradingEnabled: true,
  realTradingUnlocked: false,

  requireRealConfirmOnce: true,
  requireAccountTypeConfirmation: true,
  requireSymbolConfirmation: true,
  requireExpiryConfirmation: true,
  requireOrderConfirmation: true,

  preferredAccountType: ACCOUNT_TYPES.DEMO,
  allowedAccountTypes: [ACCOUNT_TYPES.DEMO, ACCOUNT_TYPES.REAL],

  baseAmount: 1,
  minAmount: 1,
  maxAmount: 50,
  currency: "USD",

  riskPerTradePercent: 1,
  maxDailyLossPercent: 5,
  maxDailyLossAmount: 0,
  maxConsecutiveLosses: 3,
  stopAfterDailyProfitPercent: 0,
  stopAfterDailyProfitAmount: 0,

  martingaleEnabled: true,
  martingaleMultiplier: 2.15,
  martingaleMaxSteps: 2,
  martingaleResetOnDraw: false,
  martingaleRequireFinanceableChain: true,

  confidenceThreshold: 72,
  strongConfidenceThreshold: 84,
  minPayoutPercent: 70,
  minSignalScore: 70,

  dynamicSizingEnabled: true,
  dynamicSizingMinMultiplier: 0.75,
  dynamicSizingMaxMultiplier: 1.5,

  cooldownAfterTradeMs: 12000,
  cooldownAfterLossMs: 25000,
  cooldownAfterWinMs: 8000,
  cooldownAfterSymbolSwitchMs: 20000,

  timeframeSeconds: 60,
  expirySeconds: 60,
  autoExpiryEnabled: true,
  minExpirySeconds: 30,
  maxExpirySeconds: 300,

  signalIntervalMs: 1000,
  tradeOnNewCandleOnly: true,
  preventDuplicateDirection: true,
  preventDuplicateSymbol: true,

  useTradingViewData: true,
  usePocketOptionTicks: true,
  rejectDataGaps: true,
  maxAllowedCandleGapFactor: 2.5,

  autoSwitchSymbolEnabled: false,
  symbolSwitchCooldownMs: 180000,
  watchlist: [],

  overlayEnabled: true,
  soundEnabled: true,
  diagnosticsEnabled: true,
  debugMode: false,

  selectorProfile: "auto",
  clickMode: "trusted-dom-events",

  locale: "fa-IR",
  timezone: "Asia/Tehran"
});

export const DEFAULT_RUNTIME = Object.freeze({
  paused: false,
  pauseReason: "",
  lastBlockReason: RISK_BLOCK_REASONS.NONE,

  activePlatform: "unknown",
  activeTabId: null,
  activeUrl: "",
  bridgeConnected: false,
  pageConnected: false,

  currentAccount: {
    type: ACCOUNT_TYPES.UNKNOWN,
    id: "",
    currency: "USD",
    balance: null,
    payoutPercent: null,
    rawLabel: "",
    updatedAt: 0
  },

  currentMarket: {
    symbol: "",
    normalizedSymbol: "",
    timeframeSeconds: 60,
    expirySeconds: 60,
    price: null,
    candleTime: null,
    dataStatus: "WARMING_UP",
    updatedAt: 0
  },

  activeSignal: null,
  activeOrder: null,

  selectorHealth: {
    status: "UNKNOWN",
    profile: "auto",
    lastCheckedAt: 0,
    brokenSelectors: [],
    warnings: []
  },

  session: {
    dateKey: "",
    accountKey: "",
    startBalance: null,
    currentBalance: null,
    realizedPnl: 0,
    realizedPnlPercent: 0,
    trades: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    lastTradeAt: 0,
    lastResultAt: 0
  },

  martingale: {
    active: false,
    step: 0,
    baseAmount: 0,
    nextAmount: 0,
    accumulatedLoss: 0,
    chainId: "",
    startedAt: 0,
    lastUpdatedAt: 0
  },

  cooldown: {
    until: 0,
    reason: ""
  }
});

export function createDefaultState() {
  const now = Date.now();
  return {
    meta: {
      appVersion: APP.version,
      storageVersion: APP.storageVersion,
      installedAt: now,
      updatedAt: now
    },
    settings: structuredCloneSafe(DEFAULT_SETTINGS),
    runtime: structuredCloneSafe(DEFAULT_RUNTIME),
    diagnostics: [],
    tradeHistory: [],
    migrations: []
  };
}

export function createSessionState(dateKey, accountKey, balance) {
  return {
    dateKey,
    accountKey,
    startBalance: Number.isFinite(balance) ? balance : null,
    currentBalance: Number.isFinite(balance) ? balance : null,
    realizedPnl: 0,
    realizedPnlPercent: 0,
    trades: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    lastTradeAt: 0,
    lastResultAt: 0
  };
}

export function structuredCloneSafe(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}