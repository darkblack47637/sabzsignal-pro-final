import {
  normalizeSymbol,
  parseNumericText
} from "./platform.js";

const TIMEFRAME_MAP = Object.freeze({
  "1S": 1,
  "5S": 5,
  "10S": 10,
  "15S": 15,
  "30S": 30,
  "1": 60,
  "1M": 60,
  "2": 120,
  "2M": 120,
  "3": 180,
  "3M": 180,
  "5": 300,
  "5M": 300,
  "10": 600,
  "10M": 600,
  "15": 900,
  "15M": 900,
  "30": 1800,
  "30M": 1800,
  "45": 2700,
  "45M": 2700,
  "60": 3600,
  "1H": 3600,
  "120": 7200,
  "2H": 7200,
  "240": 14400,
  "4H": 14400,
  "1D": 86400
});

export class TradingViewAdapter {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.onMarketData = options.onMarketData || (() => {});
    this.sessionSymbols = new Map();
    this.series = new Map();
    this.activeSessionId = "";
    this.activeSeriesId = "";
    this.lastEmitAt = 0;
    this.emitTimer = null;
  }

  handlePageEvent(event) {
    if (event.type !== "WS_MESSAGE") return;
    if (event.payload?.direction !== "incoming") return;

    const messages = splitTradingViewFrames(event.payload.text);

    for (const raw of messages) {
      this.parseMessage(raw);
    }
  }

  parseMessage(raw) {
    if (!raw || raw === "~m~1~m~~h~") return;

    let message;

    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    const method = String(message.m || "");
    const params = Array.isArray(message.p) ? message.p : [];

    if (method === "symbol_resolved") {
      this.handleSymbolResolved(params);
      return;
    }

    if (method === "timescale_update" || method === "du") {
      this.handleTimescaleUpdate(params);
      return;
    }

    if (method === "series_loading" || method === "series_completed") {
      const sessionId = String(params[0] || "");
      const seriesId = String(params[1] || "");

      if (sessionId) this.activeSessionId = sessionId;
      if (seriesId) this.activeSeriesId = seriesId;
    }
  }

  handleSymbolResolved(params) {
    const sessionId = String(params[0] || "");
    const symbolId = String(params[1] || "");
    const info = params[2];

    if (!sessionId || !symbolId || !info || typeof info !== "object") return;

    const rawSymbol =
      info["listed_exchange"] && info.name
        ? `${info.listed_exchange}:${info.name}`
        : info.full_name || info.pro_name || info.name || "";

    const symbol = normalizeSymbol(rawSymbol);

    this.sessionSymbols.set(`${sessionId}:${symbolId}`, {
      symbol,
      rawSymbol,
      description: String(info.description || ""),
      pricescale: Number(info.pricescale || 1),
      currency: String(info.currency_code || info.currency || ""),
      sessionId,
      symbolId
    });

    this.activeSessionId = sessionId;
  }

  handleTimescaleUpdate(params) {
    const sessionId = String(params[0] || "");
    const updates = params[1];

    if (!sessionId || !updates || typeof updates !== "object") return;

    this.activeSessionId = sessionId;

    for (const [seriesId, update] of Object.entries(updates)) {
      const parsed = parseSeriesUpdate(update);

      if (!parsed.candles.length) continue;

      const current = this.series.get(`${sessionId}:${seriesId}`) || {
        candles: new Map(),
        symbolId: "",
        timeframeSeconds: 60,
        lastUpdatedAt: 0
      };

      if (parsed.symbolId) current.symbolId = parsed.symbolId;
      if (parsed.timeframeSeconds) current.timeframeSeconds = parsed.timeframeSeconds;

      for (const candle of parsed.candles) {
        current.candles.set(candle.time, candle);
      }

      if (current.candles.size > 1000) {
        const entries = Array.from(current.candles.entries())
          .sort((a, b) => a[0] - b[0])
          .slice(-800);

        current.candles = new Map(entries);
      }

      current.lastUpdatedAt = Date.now();

      this.series.set(`${sessionId}:${seriesId}`, current);
      this.activeSeriesId = seriesId;
    }

    this.scheduleEmit();
  }

  scheduleEmit() {
    if (this.emitTimer) return;

    const delay = Math.max(0, 250 - (Date.now() - this.lastEmitAt));

    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitMarketData();
    }, delay);
  }

  emitMarketData() {
    const selected = this.selectBestSeries();

    if (!selected) return;

    const candles = Array.from(selected.context.candles.values())
      .sort((a, b) => a.time - b.time)
      .slice(-800);

    if (!candles.length) return;

    const symbolInfo = this.resolveSymbolInfo(
      selected.sessionId,
      selected.context.symbolId
    );

    const symbol =
      symbolInfo?.symbol ||
      detectSymbolFromDocument() ||
      "UNKNOWN";

    this.lastEmitAt = Date.now();

    this.onMarketData({
      platform: "tradingview",
      symbol,
      normalizedSymbol: normalizeSymbol(symbol),
      timeframeSeconds:
        selected.context.timeframeSeconds ||
        detectTimeframeFromDocument() ||
        60,
      updatedAt: Date.now(),
      dataStatus: "OK",
      source: "tradingview-websocket",
      price: candles.at(-1).close,
      candles
    });
  }

  selectBestSeries() {
    const candidates = [];

    for (const [key, context] of this.series.entries()) {
      const [sessionId, seriesId] = key.split(":");
      const candles = Array.from(context.candles.values());

      if (candles.length < 2) continue;

      let score = Math.min(100, candles.length);

      if (sessionId === this.activeSessionId) score += 50;
      if (seriesId === this.activeSeriesId) score += 30;
      if (context.symbolId) score += 20;
      if (Date.now() - context.lastUpdatedAt < 10000) score += 25;
      if (looksLikeOhlcSeries(candles)) score += 100;

      candidates.push({
        sessionId,
        seriesId,
        context,
        score
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates[0] || null;
  }

  resolveSymbolInfo(sessionId, symbolId) {
    if (symbolId) {
      const direct = this.sessionSymbols.get(`${sessionId}:${symbolId}`);
      if (direct) return direct;
    }

    const candidates = Array.from(this.sessionSymbols.values())
      .filter((item) => item.sessionId === sessionId);

    return candidates.at(-1) || null;
  }
}

function splitTradingViewFrames(text) {
  const source = String(text || "");
  const output = [];

  if (!source.includes("~m~")) {
    return [source];
  }

  let cursor = 0;

  while (cursor < source.length) {
    const marker = source.indexOf("~m~", cursor);

    if (marker < 0) break;

    const lengthEnd = source.indexOf("~m~", marker + 3);

    if (lengthEnd < 0) break;

    const lengthText = source.slice(marker + 3, lengthEnd);
    const length = Number(lengthText);

    if (!Number.isInteger(length) || length < 0) {
      cursor = lengthEnd + 3;
      continue;
    }

    const payloadStart = lengthEnd + 3;
    const payload = source.slice(payloadStart, payloadStart + length);

    if (payload.length === length) output.push(payload);

    cursor = payloadStart + length;
  }

  return output;
}

function parseSeriesUpdate(update) {
  const result = {
    candles: [],
    symbolId: "",
    timeframeSeconds: null
  };

  if (!update || typeof update !== "object") return result;

  const metadata = [
    update.ns,
    update.node,
    update.status,
    update.symbol,
    update.symbol_id,
    update.interval,
    update.resolution
  ];

  for (const item of metadata) {
    if (typeof item !== "string") continue;

    if (!result.symbolId && /^sds_sym_|^symbol_/i.test(item)) {
      result.symbolId = item;
    }

    const tf = parseTimeframe(item);
    if (tf) result.timeframeSeconds = tf;
  }

  const candidates = [];

  collectObjects(update, candidates, 0);

  for (const candidate of candidates) {
    const candle = parseCandleCandidate(candidate);

    if (candle) result.candles.push(candle);

    if (!result.symbolId) {
      const candidateSymbolId =
        candidate.symbol_id ||
        candidate.symbolId ||
        candidate.ns;

      if (typeof candidateSymbolId === "string") {
        result.symbolId = candidateSymbolId;
      }
    }

    if (!result.timeframeSeconds) {
      const candidateTf =
        candidate.interval ||
        candidate.resolution ||
        candidate.timeframe;

      result.timeframeSeconds = parseTimeframe(candidateTf);
    }
  }

  const deduped = new Map();

  for (const candle of result.candles) {
    deduped.set(candle.time, candle);
  }

  result.candles = Array.from(deduped.values())
    .sort((a, b) => a.time - b.time);

  return result;
}

function collectObjects(value, output, depth) {
  if (depth > 8 || value == null) return;

  if (Array.isArray(value)) {
    if (value.length >= 5 && value.every((item, index) => index > 6 || typeof item !== "object")) {
      output.push(value);
    }

    for (const item of value) {
      collectObjects(item, output, depth + 1);
    }

    return;
  }

  if (typeof value === "object") {
    output.push(value);

    for (const child of Object.values(value)) {
      collectObjects(child, output, depth + 1);
    }
  }
}

function parseCandleCandidate(value) {
  if (Array.isArray(value)) {
    return candleFromArray(value);
  }

  if (!value || typeof value !== "object") return null;

  if (Array.isArray(value.v)) {
    const candle = candleFromArray(value.v);
    if (candle) return candle;
  }

  const time = normalizeTimestamp(
    value.time ??
    value.timestamp ??
    value.t
  );

  const open = parseNumericText(value.open ?? value.o);
  const high = parseNumericText(value.high ?? value.h);
  const low = parseNumericText(value.low ?? value.l);
  const close = parseNumericText(value.close ?? value.c);
  const volume = parseNumericText(value.volume ?? value.v) ?? 0;

  return buildCandle(time, open, high, low, close, volume);
}

function candleFromArray(value) {
  if (value.length < 5) return null;

  const offsets = [
    [0, 1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5, 6]
  ];

  for (const [ti, oi, hi, li, ci, vi] of offsets) {
    const time = normalizeTimestamp(value[ti]);
    const open = parseNumericText(value[oi]);
    const high = parseNumericText(value[hi]);
    const low = parseNumericText(value[li]);
    const close = parseNumericText(value[ci]);
    const volume = parseNumericText(value[vi]) ?? 0;

    const candle = buildCandle(time, open, high, low, close, volume);
    if (candle) return candle;
  }

  return null;
}

function buildCandle(time, open, high, low, close, volume) {
  if (![time, open, high, low, close].every(Number.isFinite)) return null;
  if (time < 946684800000 || time > Date.now() + 86400000) return null;
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0) return null;
  if (high < low) return null;
  if (high < Math.max(open, close)) return null;
  if (low > Math.min(open, close)) return null;

  return {
    time,
    open,
    high,
    low,
    close,
    volume: Number.isFinite(volume) ? Math.max(0, volume) : 0
  };
}

function normalizeTimestamp(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) return null;

  if (number > 1000000000000) return Math.round(number);
  if (number > 1000000000) return Math.round(number * 1000);

  return null;
}

function parseTimeframe(value) {
  if (value == null) return null;

  const raw = String(value)
    .trim()
    .toUpperCase();

  if (TIMEFRAME_MAP[raw]) return TIMEFRAME_MAP[raw];

  const seconds = raw.match(/^(\d+)S$/);
  if (seconds) return Number(seconds[1]);

  const minutes = raw.match(/^(\d+)(?:MIN|M)$/);
  if (minutes) return Number(minutes[1]) * 60;

  const hours = raw.match(/^(\d+)H$/);
  if (hours) return Number(hours[1]) * 3600;

  const days = raw.match(/^(\d+)D$/);
  if (days) return Number(days[1]) * 86400;

  if (/^\d+$/.test(raw)) return Number(raw) * 60;

  return null;
}

function detectSymbolFromDocument() {
  const selectors = [
    "[data-symbol-full]",
    "[data-symbol]",
    "[data-name='legend-source-title']",
    "[class*='symbolTitle']",
    "[class*='symbol-title']"
  ];

  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (!element) continue;

    const value =
      element.getAttribute("data-symbol-full") ||
      element.getAttribute("data-symbol") ||
      element.textContent ||
      "";

    const symbol = normalizeSymbol(value);
    if (symbol.length >= 3) return symbol;
  }

  const titleMatch = document.title.match(
    /(?:^|\s)([A-Z0-9]{3,15}(?:\/[A-Z0-9]{3,15})?)(?:\s|$)/
  );

  return normalizeSymbol(titleMatch?.[1] || "");
}

function detectTimeframeFromDocument() {
  const selectors = [
    "[data-name='date-ranges-tabs'] button[aria-pressed='true']",
    "button[data-value][aria-pressed='true']",
    "[class*='interval'] button[aria-pressed='true']"
  ];

  for (const selector of selectors) {
    const element = document.querySelector(selector);
    if (!element) continue;

    const value =
      element.getAttribute("data-value") ||
      element.textContent ||
      "";

    const timeframe = parseTimeframe(value);
    if (timeframe) return timeframe;
  }

  return null;
}

function looksLikeOhlcSeries(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return false;

  const sample = candles.slice(-20);

  return sample.every((candle) => (
    Number.isFinite(candle.time) &&
    Number.isFinite(candle.open) &&
    Number.isFinite(candle.high) &&
    Number.isFinite(candle.low) &&
    Number.isFinite(candle.close) &&
    candle.high >= candle.low &&
    candle.high >= Math.max(candle.open, candle.close) &&
    candle.low <= Math.min(candle.open, candle.close)
  ));
}