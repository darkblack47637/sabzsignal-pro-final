import {
  ACCOUNT_TYPES,
  MESSAGE_TYPES,
  SIGNAL_ACTIONS,
  TRADE_DIRECTIONS
} from "../../src/shared/constants.js";

import {
  validateMessage,
  validateSettingsPatch,
  validateSignal,
  validateTradeRequest,
  ValidationError
} from "../../src/shared/schema.js";

test("validateMessage accepts valid extension message", () => {
  const message = validateMessage({
    namespace: "sabzsignal-pro",
    version: "3.0.0",
    id: "msg_1",
    type: MESSAGE_TYPES.GET_STATE,
    payload: {},
    meta: {}
  });

  assertEqual(message.type, MESSAGE_TYPES.GET_STATE);
});

test("validateMessage rejects invalid type", () => {
  let failed = false;

  try {
    validateMessage({
      namespace: "sabzsignal-pro",
      version: "3.0.0",
      id: "msg_1",
      type: "BAD_TYPE",
      payload: {}
    });
  } catch (error) {
    failed = error instanceof ValidationError;
  }

  assert(failed, "Expected ValidationError");
});

test("validateSettingsPatch sanitizes allowed values", () => {
  const patch = validateSettingsPatch({
    autoTradeEnabled: true,
    baseAmount: 2,
    maxAmount: 20,
    minAmount: 1,
    confidenceThreshold: 75,
    allowedAccountTypes: [ACCOUNT_TYPES.DEMO, ACCOUNT_TYPES.REAL]
  });

  assertEqual(patch.autoTradeEnabled, true);
  assertEqual(patch.baseAmount, 2);
  assertEqual(patch.confidenceThreshold, 75);
});

test("validateSettingsPatch rejects bad min/max", () => {
  let failed = false;

  try {
    validateSettingsPatch({
      minAmount: 10,
      maxAmount: 1
    });
  } catch (error) {
    failed = error instanceof ValidationError;
  }

  assert(failed, "Expected ValidationError");
});

test("validateSignal accepts a valid CALL signal", () => {
  const signal = validateSignal({
    id: "sig_1",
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
    reasons: ["test"],
    indicators: {}
  });

  assertEqual(signal.action, SIGNAL_ACTIONS.CALL);
  assertEqual(signal.direction, TRADE_DIRECTIONS.CALL);
});

test("validateTradeRequest accepts valid request", () => {
  const request = validateTradeRequest({
    id: "order_1",
    createdAt: Date.now(),
    accountType: ACCOUNT_TYPES.DEMO,
    accountId: "demo",
    currency: "USD",
    platform: "pocketoption",
    symbol: "EURUSD",
    direction: TRADE_DIRECTIONS.CALL,
    amount: 1,
    expirySeconds: 60,
    signalId: "sig_1",
    expectedPayoutPercent: 90
  });

  assertEqual(request.id, "order_1");
  assertEqual(request.amount, 1);
});