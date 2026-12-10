import {
  ACCOUNT_TYPES,
  DATA_STATUS,
  MESSAGE_TYPES,
  ORDER_STATUS,
  SIGNAL_ACTIONS,
  TRADE_DIRECTIONS,
  TRADE_RESULTS
} from "./constants.js";

import {
  DEFAULT_SETTINGS
} from "./defaults.js";

import {
  toNumber
} from "./math.js";

export class ValidationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ValidationError";
    this.details = details;
  }
}

export function assertObject(value, name = "value") {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError(`${name} must be an object`, { value });
  }

  return value;
}

export function assertString(value, name = "value", options = {}) {
  if (typeof value !== "string") {
    throw new ValidationError(`${name} must be a string`, { value });
  }

  const output = options.trim === false ? value : value.trim();

  if (options.required && !output) {
    throw new ValidationError(`${name} is required`, { value });
  }

  if (options.max && output.length > options.max) {
    throw new ValidationError(`${name} is too long`, {
      max: options.max,
      length: output.length
    });
  }

  return output;
}

export function assertNumber(value, name = "value", options = {}) {
  const number = toNumber(value, NaN);

  if (!Number.isFinite(number)) {
    throw new ValidationError(`${name} must be a finite number`, { value });
  }

  if (options.min != null && number < options.min) {
    throw new ValidationError(`${name} is below minimum`, {
      min: options.min,
      value: number
    });
  }

  if (options.max != null && number > options.max) {
    throw new ValidationError(`${name} is above maximum`, {
      max: options.max,
      value: number
    });
  }

  if (options.integer && !Number.isInteger(number)) {
    throw new ValidationError(`${name} must be an integer`, {
      value: number
    });
  }

  return number;
}

export function assertBoolean(value, name = "value") {
  if (typeof value !== "boolean") {
    throw new ValidationError(`${name} must be boolean`, { value });
  }

  return value;
}

export function assertEnum(value, allowed, name = "value") {
  const values = Array.isArray(allowed) ? allowed : Object.values(allowed);

  if (!values.includes(value)) {
    throw new ValidationError(`${name} has invalid value`, {
      value,
      allowed: values
    });
  }

  return value;
}

export function optional(value, validator, fallback) {
  if (value == null) return fallback;
  return validator(value);
}

export function validateMessage(message) {
  const object = assertObject(message, "message");

  assertString(object.namespace, "message.namespace", {
    required: true,
    max: 100
  });

  assertString(object.version, "message.version", {
    required: true,
    max: 40
  });

  assertString(object.id, "message.id", {
    required: true,
    max: 120
  });

  assertEnum(object.type, MESSAGE_TYPES, "message.type");

  if (object.payload != null) {
    assertObject(object.payload, "message.payload");
  }

  if (object.meta != null) {
    assertObject(object.meta, "message.meta");
  }

  return object;
}

export function validateSettingsPatch(patch) {
  const object = assertObject(patch, "settings patch");
  const output = {};

  const booleanKeys = new Set([
    "autoTradeEnabled",
    "paperTradingEnabled",
    "demoTradingEnabled",
    "realTradingEnabled",
    "realTradingUnlocked",

    "requireRealConfirmOnce",
    "requireAccountTypeConfirmation",
    "requireSymbolConfirmation",
    "requireExpiryConfirmation",
    "requireOrderConfirmation",

    "martingaleEnabled",
    "martingaleResetOnDraw",
    "martingaleRequireFinanceableChain",

    "dynamicSizingEnabled",
    "autoExpiryEnabled",
    "tradeOnNewCandleOnly",
    "preventDuplicateDirection",
    "preventDuplicateSymbol",

    "useTradingViewData",
    "usePocketOptionTicks",
    "rejectDataGaps",

    "autoSwitchSymbolEnabled",

    "overlayEnabled",
    "soundEnabled",
    "diagnosticsEnabled",
    "debugMode"
  ]);

  const numberRules = {
    baseAmount: {
      min: 0.01,
      max: 1000000
    },
    minAmount: {
      min: 0.01,
      max: 1000000
    },
    maxAmount: {
      min: 0.01,
      max: 10000000
    },

    riskPerTradePercent: {
      min: 0,
      max: 100
    },
    maxDailyLossPercent: {
      min: 0,
      max: 100
    },
    maxDailyLossAmount: {
      min: 0,
      max: 10000000
    },
    maxConsecutiveLosses: {
      min: 0,
      max: 100,
      integer: true
    },
    stopAfterDailyProfitPercent: {
      min: 0,
      max: 1000
    },
    stopAfterDailyProfitAmount: {
      min: 0,
      max: 10000000
    },

    martingaleMultiplier: {
      min: 1,
      max: 50
    },
    martingaleMaxSteps: {
      min: 0,
      max: 50,
      integer: true
    },

    confidenceThreshold: {
      min: 0,
      max: 100
    },
    strongConfidenceThreshold: {
      min: 0,
      max: 100
    },
    minPayoutPercent: {
      min: 0,
      max: 1000
    },
    minSignalScore: {
      min: 0,
      max: 100
    },

    dynamicSizingMinMultiplier: {
      min: 0.01,
      max: 50
    },
    dynamicSizingMaxMultiplier: {
      min: 0.01,
      max: 50
    },

    cooldownAfterTradeMs: {
      min: 0,
      max: 86400000
    },
    cooldownAfterLossMs: {
      min: 0,
      max: 86400000
    },
    cooldownAfterWinMs: {
      min: 0,
      max: 86400000
    },
    cooldownAfterSymbolSwitchMs: {
      min: 0,
      max: 86400000
    },

    timeframeSeconds: {
      min: 1,
      max: 86400,
      integer: true
    },
    expirySeconds: {
      min: 1,
      max: 86400,
      integer: true
    },
    minExpirySeconds: {
      min: 1,
      max: 86400,
      integer: true
    },
    maxExpirySeconds: {
      min: 1,
      max: 86400,
      integer: true
    },

    signalIntervalMs: {
      min: 100,
      max: 600000,
      integer: true
    },

    maxAllowedCandleGapFactor: {
      min: 1,
      max: 20
    },

    symbolSwitchCooldownMs: {
      min: 0,
      max: 86400000
    }
  };

  const stringKeys = new Set([
    "currency",
    "selectorProfile",
    "clickMode",
    "locale",
    "timezone",
    "preferredAccountType"
  ]);

  for (const [key, value] of Object.entries(object)) {
    if (!(key in DEFAULT_SETTINGS)) {
      continue;
    }

    if (booleanKeys.has(key)) {
      output[key] = assertBoolean(value, key);
      continue;
    }

    if (numberRules[key]) {
      output[key] = assertNumber(value, key, numberRules[key]);
      continue;
    }

    if (stringKeys.has(key)) {
      const max = key === "timezone" ? 120 : 80;
      output[key] = assertString(String(value), key, {
        required: true,
        max
      });

      if (key === "preferredAccountType") {
        output[key] = assertEnum(output[key], ACCOUNT_TYPES, key);
      }

      continue;
    }

    if (key === "allowedAccountTypes") {
      if (!Array.isArray(value)) {
        throw new ValidationError("allowedAccountTypes must be an array");
      }

      output[key] = value
        .map((item) => assertEnum(item, ACCOUNT_TYPES, "allowedAccountTypes item"))
        .filter((item, index, array) => array.indexOf(item) === index);

      continue;
    }

    if (key === "watchlist") {
      if (!Array.isArray(value)) {
        throw new ValidationError("watchlist must be an array");
      }

      output[key] = value
        .map((item) => String(item || "").trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 200);

      continue;
    }

    output[key] = value;
  }

  const merged = {
    ...DEFAULT_SETTINGS,
    ...output
  };

  if (merged.minAmount > merged.maxAmount) {
    throw new ValidationError("minAmount cannot be greater than maxAmount", {
      minAmount: merged.minAmount,
      maxAmount: merged.maxAmount
    });
  }

  if (merged.baseAmount < merged.minAmount || merged.baseAmount > merged.maxAmount) {
    throw new ValidationError("baseAmount must be between minAmount and maxAmount", {
      baseAmount: merged.baseAmount,
      minAmount: merged.minAmount,
      maxAmount: merged.maxAmount
    });
  }

  if (merged.dynamicSizingMinMultiplier > merged.dynamicSizingMaxMultiplier) {
    throw new ValidationError("dynamic sizing min cannot be greater than max", {
      dynamicSizingMinMultiplier: merged.dynamicSizingMinMultiplier,
      dynamicSizingMaxMultiplier: merged.dynamicSizingMaxMultiplier
    });
  }

  if (merged.minExpirySeconds > merged.maxExpirySeconds) {
    throw new ValidationError("minExpirySeconds cannot be greater than maxExpirySeconds", {
      minExpirySeconds: merged.minExpirySeconds,
      maxExpirySeconds: merged.maxExpirySeconds
    });
  }

  if (merged.confidenceThreshold > 100 || merged.minSignalScore > 100) {
    throw new ValidationError("signal thresholds cannot exceed 100");
  }

  return output;
}

export function validateCandle(candle) {
  const object = assertObject(candle, "candle");

  const time = assertNumber(object.time, "candle.time", {
    min: 0
  });

  const open = assertNumber(object.open, "candle.open");
  const high = assertNumber(object.high, "candle.high");
  const low = assertNumber(object.low, "candle.low");
  const close = assertNumber(object.close, "candle.close");

  const volume = optional(
    object.volume,
    (value) => assertNumber(value, "candle.volume", {
      min: 0
    }),
    0
  );

  if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) {
    throw new ValidationError("candle OHLC is inconsistent", {
      candle
    });
  }

  return {
    time,
    open,
    high,
    low,
    close,
    volume
  };
}

export function validateMarketData(payload) {
  const object = assertObject(payload, "marketData");

  const platform = assertString(object.platform, "marketData.platform", {
    required: true,
    max: 40
  });

  const symbol = assertString(object.symbol, "marketData.symbol", {
    required: true,
    max: 80
  });

  const timeframeSeconds = assertNumber(object.timeframeSeconds, "marketData.timeframeSeconds", {
    min: 1,
    max: 86400,
    integer: true
  });

  const updatedAt = assertNumber(object.updatedAt, "marketData.updatedAt", {
    min: 0
  });

  const dataStatus = assertEnum(
    object.dataStatus || DATA_STATUS.OK,
    DATA_STATUS,
    "marketData.dataStatus"
  );

  if (!Array.isArray(object.candles)) {
    throw new ValidationError("marketData.candles must be array");
  }

  const candles = object.candles
    .slice(-1000)
    .map(validateCandle);

  return {
    platform,
    symbol,
    normalizedSymbol: assertString(object.normalizedSymbol || symbol, "marketData.normalizedSymbol", {
      required: true,
      max: 80
    }),
    timeframeSeconds,
    updatedAt,
    dataStatus,
    candles,
    source: assertString(object.source || "unknown", "marketData.source", {
      max: 100
    }),
    price: optional(
      object.price,
      (value) => assertNumber(value, "marketData.price", {
        min: 0
      }),
      candles.at(-1)?.close ?? null
    )
  };
}

export function validateSignal(signal) {
  const object = assertObject(signal, "signal");

  const action = assertEnum(object.action, SIGNAL_ACTIONS, "signal.action");

  let direction = object.direction || action;

  if (action === SIGNAL_ACTIONS.WAIT) {
    direction = TRADE_DIRECTIONS.NONE;
  }

  return {
    id: assertString(object.id, "signal.id", {
      required: true,
      max: 100
    }),
    createdAt: assertNumber(object.createdAt, "signal.createdAt", {
      min: 0
    }),
    platform: assertString(object.platform, "signal.platform", {
      required: true,
      max: 40
    }),
    symbol: assertString(object.symbol, "signal.symbol", {
      required: true,
      max: 80
    }),
    timeframeSeconds: assertNumber(object.timeframeSeconds, "signal.timeframeSeconds", {
      min: 1,
      max: 86400,
      integer: true
    }),
    expirySeconds: assertNumber(object.expirySeconds, "signal.expirySeconds", {
      min: 1,
      max: 86400,
      integer: true
    }),
    action,
    direction: assertEnum(direction, TRADE_DIRECTIONS, "signal.direction"),
    score: assertNumber(object.score, "signal.score", {
      min: 0,
      max: 100
    }),
    confidence: assertNumber(object.confidence, "signal.confidence", {
      min: 0,
      max: 100
    }),
    marketRegime: assertString(object.marketRegime || "UNKNOWN", "signal.marketRegime", {
      max: 50
    }),
    reasons: Array.isArray(object.reasons)
      ? object.reasons.map((item) => String(item).slice(0, 250)).slice(0, 30)
      : [],
    indicators: object.indicators && typeof object.indicators === "object"
      ? object.indicators
      : {}
  };
}

export function validateTradeRequest(request) {
  const object = assertObject(request, "tradeRequest");

  return {
    id: assertString(object.id, "tradeRequest.id", {
      required: true,
      max: 120
    }),
    createdAt: assertNumber(object.createdAt, "tradeRequest.createdAt", {
      min: 0
    }),
    accountKey: assertString(object.accountKey || "", "tradeRequest.accountKey", {
      max: 250
    }),
    accountType: assertEnum(object.accountType, ACCOUNT_TYPES, "tradeRequest.accountType"),
    accountId: assertString(object.accountId || "", "tradeRequest.accountId", {
      max: 120
    }),
    currency: assertString(object.currency || "USD", "tradeRequest.currency", {
      required: true,
      max: 30
    }),
    platform: assertString(object.platform, "tradeRequest.platform", {
      required: true,
      max: 40
    }),
    symbol: assertString(object.symbol, "tradeRequest.symbol", {
      required: true,
      max: 80
    }),
    direction: assertEnum(object.direction, TRADE_DIRECTIONS, "tradeRequest.direction"),
    amount: assertNumber(object.amount, "tradeRequest.amount", {
      min: 0.01,
      max: 10000000
    }),
    expirySeconds: assertNumber(object.expirySeconds, "tradeRequest.expirySeconds", {
      min: 1,
      max: 86400,
      integer: true
    }),
    signalId: assertString(object.signalId || "", "tradeRequest.signalId", {
      max: 120
    }),
    expectedPayoutPercent: optional(
      object.expectedPayoutPercent,
      (value) => assertNumber(value, "tradeRequest.expectedPayoutPercent", {
        min: 0,
        max: 1000
      }),
      null
    )
  };
}

export function validateTradeState(state) {
  const object = assertObject(state, "tradeState");

  return {
    orderId: assertString(object.orderId, "tradeState.orderId", {
      required: true,
      max: 120
    }),
    status: assertEnum(object.status, ORDER_STATUS, "tradeState.status"),
    updatedAt: assertNumber(object.updatedAt, "tradeState.updatedAt", {
      min: 0
    }),
    message: assertString(object.message || "", "tradeState.message", {
      max: 800
    }),
    details: object.details && typeof object.details === "object"
      ? object.details
      : {}
  };
}

export function validateTradeResult(result) {
  const object = assertObject(result, "tradeResult");

  return {
    orderId: assertString(object.orderId, "tradeResult.orderId", {
      required: true,
      max: 120
    }),
    result: assertEnum(object.result, TRADE_RESULTS, "tradeResult.result"),
    settledAt: assertNumber(object.settledAt, "tradeResult.settledAt", {
      min: 0
    }),
    amount: assertNumber(object.amount, "tradeResult.amount", {
      min: 0
    }),
    profit: assertNumber(object.profit, "tradeResult.profit"),
    balanceBefore: optional(
      object.balanceBefore,
      (value) => assertNumber(value, "tradeResult.balanceBefore"),
      null
    ),
    balanceAfter: optional(
      object.balanceAfter,
      (value) => assertNumber(value, "tradeResult.balanceAfter"),
      null
    ),
    raw: object.raw && typeof object.raw === "object"
      ? object.raw
      : {}
  };
}

export function safeValidate(validator, value) {
  try {
    return {
      ok: true,
      value: validator(value)
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      details: error?.details || {}
    };
  }
}