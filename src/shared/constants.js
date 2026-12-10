export const APP = Object.freeze({
  id: "sabzsignal-pro",
  name: "SabzSignal Pro",
  version: "3.0.0",
  storageVersion: 3,
  bridgeNamespace: "__SSP3_BRIDGE__",
  pageNamespace: "__SSP3_PAGE__",
  wsNamespace: "__SSP3_WS__"
});

export const PLATFORMS = Object.freeze({
  TRADING_VIEW: "tradingview",
  POCKET_OPTION: "pocketoption",
  UNKNOWN: "unknown"
});

export const ACCOUNT_TYPES = Object.freeze({
  DEMO: "demo",
  REAL: "real",
  UNKNOWN: "unknown"
});

export const TRADE_DIRECTIONS = Object.freeze({
  CALL: "CALL",
  PUT: "PUT",
  NONE: "NONE"
});

export const SIGNAL_ACTIONS = Object.freeze({
  CALL: "CALL",
  PUT: "PUT",
  WAIT: "WAIT"
});

export const ORDER_STATUS = Object.freeze({
  IDLE: "IDLE",
  PREPARING: "PREPARING",
  SYMBOL_CONFIRMED: "SYMBOL_CONFIRMED",
  ACCOUNT_CONFIRMED: "ACCOUNT_CONFIRMED",
  AMOUNT_CONFIRMED: "AMOUNT_CONFIRMED",
  EXPIRY_CONFIRMED: "EXPIRY_CONFIRMED",
  CLICK_SENT: "CLICK_SENT",
  ORDER_CONFIRMED: "ORDER_CONFIRMED",
  WAITING_RESULT: "WAITING_RESULT",
  SETTLED: "SETTLED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED"
});

export const TRADE_RESULTS = Object.freeze({
  WIN: "WIN",
  LOSS: "LOSS",
  DRAW: "DRAW",
  UNKNOWN: "UNKNOWN"
});

export const MARKET_REGIME = Object.freeze({
  TREND_UP: "TREND_UP",
  TREND_DOWN: "TREND_DOWN",
  RANGE: "RANGE",
  CHOPPY: "CHOPPY",
  VOLATILE: "VOLATILE",
  COMPRESSED: "COMPRESSED",
  TRANSITION: "TRANSITION",
  UNKNOWN: "UNKNOWN"
});

export const DATA_STATUS = Object.freeze({
  OK: "OK",
  WARMING_UP: "WARMING_UP",
  DATA_GAP: "DATA_GAP",
  STALE: "STALE",
  INVALID: "INVALID"
});

export const MESSAGE_TYPES = Object.freeze({
  GET_STATE: "GET_STATE",
  STATE_CHANGED: "STATE_CHANGED",
  UPDATE_SETTINGS: "UPDATE_SETTINGS",
  RESET_ALL: "RESET_ALL",
  RESET_SESSION: "RESET_SESSION",
  RESET_MARTINGALE: "RESET_MARTINGALE",
  SET_PAUSED: "SET_PAUSED",
  SET_REAL_TRADING_UNLOCKED: "SET_REAL_TRADING_UNLOCKED",
  CONTENT_READY: "CONTENT_READY",
  PAGE_EVENT: "PAGE_EVENT",
  WS_FRAME: "WS_FRAME",
  MARKET_DATA: "MARKET_DATA",
  SIGNAL_CREATED: "SIGNAL_CREATED",
  EXECUTE_TRADE: "EXECUTE_TRADE",
  TRADE_STATE: "TRADE_STATE",
  TRADE_RESULT: "TRADE_RESULT",
  DIAGNOSTIC_EVENT: "DIAGNOSTIC_EVENT",
  FORCE_SYMBOL_SWITCH: "FORCE_SYMBOL_SWITCH",
  GET_ACTIVE_TAB_STATUS: "GET_ACTIVE_TAB_STATUS",
  ACTIVE_TAB_STATUS: "ACTIVE_TAB_STATUS",
  PING: "PING",
  PONG: "PONG"
});

export const PAGE_EVENT_TYPES = Object.freeze({
  WS_OPEN: "WS_OPEN",
  WS_CLOSE: "WS_CLOSE",
  WS_ERROR: "WS_ERROR",
  WS_MESSAGE: "WS_MESSAGE",
  URL_CHANGED: "URL_CHANGED",
  DOM_READY: "DOM_READY",
  ACCOUNT_CHANGED: "ACCOUNT_CHANGED",
  SYMBOL_CHANGED: "SYMBOL_CHANGED",
  EXPIRY_CHANGED: "EXPIRY_CHANGED",
  BALANCE_CHANGED: "BALANCE_CHANGED",
  ORDER_PANEL_CHANGED: "ORDER_PANEL_CHANGED"
});

export const DIAGNOSTIC_LEVELS = Object.freeze({
  DEBUG: "DEBUG",
  INFO: "INFO",
  WARN: "WARN",
  ERROR: "ERROR",
  CRITICAL: "CRITICAL"
});

export const RISK_BLOCK_REASONS = Object.freeze({
  NONE: "NONE",
  GLOBAL_PAUSED: "GLOBAL_PAUSED",
  AUTO_TRADE_DISABLED: "AUTO_TRADE_DISABLED",
  REAL_TRADING_LOCKED: "REAL_TRADING_LOCKED",
  ACCOUNT_UNKNOWN: "ACCOUNT_UNKNOWN",
  ACCOUNT_NOT_ALLOWED: "ACCOUNT_NOT_ALLOWED",
  SYMBOL_UNKNOWN: "SYMBOL_UNKNOWN",
  MARKET_DATA_INVALID: "MARKET_DATA_INVALID",
  SIGNAL_TOO_WEAK: "SIGNAL_TOO_WEAK",
  DAILY_STOP_LOSS_HIT: "DAILY_STOP_LOSS_HIT",
  MAX_CONSECUTIVE_LOSSES_HIT: "MAX_CONSECUTIVE_LOSSES_HIT",
  AMOUNT_TOO_LOW: "AMOUNT_TOO_LOW",
  AMOUNT_TOO_HIGH: "AMOUNT_TOO_HIGH",
  BALANCE_TOO_LOW: "BALANCE_TOO_LOW",
  RISK_PER_TRADE_EXCEEDED: "RISK_PER_TRADE_EXCEEDED",
  MARTINGALE_CHAIN_NOT_FINANCEABLE: "MARTINGALE_CHAIN_NOT_FINANCEABLE",
  ORDER_IN_PROGRESS: "ORDER_IN_PROGRESS",
  COOLDOWN_ACTIVE: "COOLDOWN_ACTIVE",
  SELECTOR_UNHEALTHY: "SELECTOR_UNHEALTHY",
  EXPIRY_UNSUPPORTED: "EXPIRY_UNSUPPORTED"
});

export const TIMEFRAMES = Object.freeze({
  S5: 5,
  S10: 10,
  S15: 15,
  S30: 30,
  M1: 60,
  M2: 120,
  M3: 180,
  M5: 300,
  M10: 600,
  M15: 900,
  M30: 1800,
  H1: 3600
});

export const SUPPORTED_EXPIRIES_SECONDS = Object.freeze([
  5,
  10,
  15,
  30,
  60,
  120,
  180,
  300,
  600,
  900,
  1800,
  3600
]);

export const LIMITS = Object.freeze({
  maxWsFrameChars: 500000,
  maxWsFramesPerSecond: 80,
  maxCandlesPerSymbol: 800,
  minCandlesForSignal: 80,
  maxDiagnostics: 500,
  maxTradeHistory: 300,
  maxSymbolContexts: 50,
  maxStorageWriteQueue: 100,
  staleMarketDataMs: 15000,
  orderPrepareTimeoutMs: 8000,
  orderConfirmTimeoutMs: 10000,
  resultTimeoutExtraMs: 30000,
  duplicateOrderWindowMs: 5000,
  minClickIntervalMs: 900,
  maxClockSkewMs: 5000
});

export const ALLOWED_HOSTS = Object.freeze([
  "tradingview.com",
  "www.tradingview.com",
  "pocketoption.com",
  "www.pocketoption.com",
  "po.market",
  "www.po.market"
]);

export const HOST_PATTERNS = Object.freeze({
  tradingview: /(^|\.)tradingview\.com$/i,
  pocketoption: /(^|\.)pocketoption\.com$|(^|\.)po\.market$/i
});

export const SELECTOR_HEALTH = Object.freeze({
  OK: "OK",
  DEGRADED: "DEGRADED",
  BROKEN: "BROKEN",
  UNKNOWN: "UNKNOWN"
});

export const STORAGE_AREAS = Object.freeze({
  LOCAL: "local",
  SESSION: "session"
});