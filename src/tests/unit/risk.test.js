import {
  ACCOUNT_TYPES,
  DATA_STATUS,
  RISK_BLOCK_REASONS,
  SIGNAL_ACTIONS,
  TRADE_DIRECTIONS
} from "../../src/shared/constants.js";

import {
  createDefaultState
} from "../../src/shared/defaults.js";

import {
  calculateRiskDecision
} from "../../src/risk/risk-manager.js";

import {
  calculatePositionSize
} from "../../src/risk/position-sizing.js";

import {
  martingaleNextAmountIsFinanceable
} from "../../src/risk/martingale-policy.js";

function baseSignal() {
  return {
    id: "sig_test",
    createdAt: Date.now(),
    platform: "pocketoption",
    symbol: "EURUSD",
    timeframeSeconds: 60,
    expirySeconds: 60,
    action: SIGNAL_ACTIONS.CALL,
    direction: TRADE_DIRECTIONS.CALL,
    score: 80,
    confidence: 82,
    marketRegime: "TREND_UP",
    reasons: [],
    indicators: {}
  };
}

function baseMarketData() {
  return {
    platform: "pocketoption",
    symbol: "EURUSD",
    normalizedSymbol: "EURUSD",
    timeframeSeconds: 60,
    updatedAt: Date.now(),
    dataStatus: DATA_STATUS.OK,
    candles: [],
    price: 1.1
  };
}

test("Risk allows valid demo trade", () => {
  const state = createDefaultState();
  state.runtime.currentAccount = {
    type: ACCOUNT_TYPES.DEMO,
    id: "demo",
    currency: "USD",
    balance: 1000,
    payoutPercent: 90,
    rawLabel: "Demo $1000",
    updatedAt: Date.now()
  };

  const decision = calculateRiskDecision({
    state,
    signal: baseSignal(),
    marketData: baseMarketData(),
    account: state.runtime.currentAccount
  });

  assert(decision.allowed, `Expected trade to be allowed, got ${decision.reason}`);
});

test("Risk blocks locked real trade", () => {
  const state = createDefaultState();
  state.runtime.currentAccount = {
    type: ACCOUNT_TYPES.REAL,
    id: "real",
    currency: "USD",
    balance: 1000,
    payoutPercent: 90,
    rawLabel: "Real $1000",
    updatedAt: Date.now()
  };

  state.settings.realTradingEnabled = true;
  state.settings.realTradingUnlocked = false;

  const decision = calculateRiskDecision({
    state,
    signal: baseSignal(),
    marketData: baseMarketData(),
    account: state.runtime.currentAccount
  });

  assertEqual(decision.allowed, false);
  assertEqual(decision.reason, RISK_BLOCK_REASONS.REAL_TRADING_LOCKED);
});

test("Risk allows unlocked real trade", () => {
  const state = createDefaultState();
  state.runtime.currentAccount = {
    type: ACCOUNT_TYPES.REAL,
    id: "real",
    currency: "USD",
    balance: 1000,
    payoutPercent: 90,
    rawLabel: "Real $1000",
    updatedAt: Date.now()
  };

  state.settings.realTradingEnabled = true;
  state.settings.realTradingUnlocked = true;

  const decision = calculateRiskDecision({
    state,
    signal: baseSignal(),
    marketData: baseMarketData(),
    account: state.runtime.currentAccount
  });

  assert(decision.allowed, `Expected real trade to be allowed, got ${decision.reason}`);
});

test("Risk blocks weak signal", () => {
  const state = createDefaultState();
  state.runtime.currentAccount.type = ACCOUNT_TYPES.DEMO;
  state.runtime.currentAccount.balance = 1000;
  state.runtime.currentAccount.payoutPercent = 90;

  const signal = baseSignal();
  signal.confidence = 20;
  signal.score = 20;

  const decision = calculateRiskDecision({
    state,
    signal,
    marketData: baseMarketData(),
    account: state.runtime.currentAccount
  });

  assertEqual(decision.allowed, false);
  assertEqual(decision.reason, RISK_BLOCK_REASONS.SIGNAL_TOO_WEAK);
});

test("Position size respects risk per trade", () => {
  const state = createDefaultState();
  state.settings.baseAmount = 50;
  state.settings.minAmount = 1;
  state.settings.maxAmount = 100;
  state.settings.riskPerTradePercent = 1;

  const sizing = calculatePositionSize({
    settings: state.settings,
    runtime: state.runtime,
    signal: baseSignal(),
    balance: 1000
  });

  assertEqual(sizing.allowed, false);
  assertEqual(sizing.reason, RISK_BLOCK_REASONS.RISK_PER_TRADE_EXCEEDED);
});

test("Position size allows safe base amount", () => {
  const state = createDefaultState();
  state.settings.baseAmount = 5;
  state.settings.minAmount = 1;
  state.settings.maxAmount = 100;
  state.settings.riskPerTradePercent = 1;
  state.settings.dynamicSizingEnabled = false;

  const sizing = calculatePositionSize({
    settings: state.settings,
    runtime: state.runtime,
    signal: baseSignal(),
    balance: 1000
  });

  assert(sizing.allowed, `Expected sizing allowed, got ${sizing.reason}`);
  assertEqual(sizing.amount, 5);
});

test("Martingale chain financeable returns true for enough balance", () => {
  const result = martingaleNextAmountIsFinanceable({
    balance: 1000,
    baseAmount: 5,
    currentStep: 0,
    maxSteps: 2,
    multiplier: 2,
    maxAmount: 100
  });

  assert(result.allowed, "Expected martingale chain to be financeable");
});

test("Martingale chain blocks amount above max", () => {
  const result = martingaleNextAmountIsFinanceable({
    balance: 1000,
    baseAmount: 50,
    currentStep: 0,
    maxSteps: 3,
    multiplier: 3,
    maxAmount: 100
  });

  assertEqual(result.allowed, false);
  assertEqual(result.details.reason, "amount_above_max");
});