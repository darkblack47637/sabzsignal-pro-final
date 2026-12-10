import {
  allVisible,
  detectAccountTypeFromText,
  normalizeSymbol,
  normalizedText,
  parseCurrency,
  parseNumericText
} from "./platform.js";

const PLATFORM = "pocketoption";
const DEFAULT_TIMEFRAME_SECONDS = 60;
const MAX_CANDLES = 1000;
const MAX_CONTEXTS = 30;
const EMIT_INTERVAL_MS = 200;
const ACCOUNT_SCAN_INTERVAL_MS = 1500;
const DOM_SCAN_INTERVAL_MS = 750;
const MARKET_STALE_MS = 15_000;
const MAX_SERVER_CLOCK_DRIFT_MS = 5 * 60 * 1000;
const MAX_ACCEPTED_PRICE_CHANGE_PERCENT = 20;
const ACTIVE_TICK_ADOPTION_COUNT = 3;
const ACTIVE_TICK_ADOPTION_STALE_MS = 1200;
const ACTIVE_TICK_CANDIDATE_TTL_MS = 3000;

const SELECTORS = Object.freeze({
  account: [
    "[data-account-type]",
    "[data-test='account-type']",
    "[data-testid='account-type']",
    "[class*='account-type']",
    "[class*='accountType']",
    "[class*='balance-info']",
    "[class*='wallet']",
    "[class*='profile']"
  ],

  balance: [
    "[data-balance]",
    "[data-test='balance']",
    "[data-testid='balance']",
    ".balance-info-block__balance",
    ".balance-info__balance",
    "[class*='balance-value']",
    "[class*='balanceValue']",
    "[class*='balance-info']"
  ],

  symbol: [
    "[data-symbol]",
    "[data-asset]",
    "[data-test='asset-name']",
    "[data-testid='asset-name']",
    "[data-testid*='asset' i]",
    "[aria-label*='asset' i]",
    "[aria-label*='pair' i]",
    "[aria-label*='symbol' i]",
    ".current-symbol",
    ".assets-block__selected",
    ".currencies-block__title",
    ".asset-info__name",
    ".asset-select__button",
    ".assets-select__button",
    "[class*='current-symbol']",
    "[class*='asset-name']",
    "[class*='assetName']",
    "[class*='asset-select']",
    "[class*='assets-select']",
    "[class*='pair-name']",
    "[class*='pairName']",
    "[class*='symbol']"
  ],

  payout: [
    "[data-payout]",
    "[data-test='payout']",
    "[data-testid='payout']",
    ".profit-percent",
    ".current-symbol__profit",
    "[class*='payout']",
    "[class*='profit-percent']",
    "[class*='profitPercent']"
  ],

  timeframe: [
    "[data-timeframe]",
    "[data-interval]",
    "[data-resolution]",
    "[data-period]",
    "[data-time-frame]",
    "[data-test='timeframe']",
    "[data-testid='timeframe']",
    "[data-test*='timeframe' i]",
    "[data-testid*='timeframe' i]",
    "[data-test*='interval' i]",
    "[data-testid*='interval' i]",
    "[aria-label*='timeframe' i]",
    "[aria-label*='time frame' i]",
    "[aria-label*='interval' i]",
    "[aria-label*='period' i]",
    "[aria-label*='chart period' i]",
    "[class*='timeframe']",
    "[class*='time-frame']",
    "[class*='chart-period']",
    "[class*='chartPeriod']",
    "[class*='period-select']",
    "[class*='periodSelect']",
    "[class*='interval']"
  ]
});

export class PocketOptionAdapter {
  constructor(options = {}) {
    this.logger = options.logger || console;
    this.onMarketData = options.onMarketData || (() => {});
    this.onAccount = options.onAccount || (() => {});
    this.onMarket = options.onMarket || (() => {});

    this.contexts = new Map();
    this.socketStates = new Map();
    this.lastPriceBySymbol = new Map();

    this.currentRawSymbol = "";
    this.currentSymbol = "";
    this.currentPrice = null;

    this.timeframeSeconds = DEFAULT_TIMEFRAME_SECONDS;
    this.timeframeSource = "default";

    this.lastAcceptedTickAt = 0;
    this.lastEmitAt = 0;
    this.lastAccountHash = "";
    this.lastMarketHash = "";

    this.activeTickCandidate = {
      normalizedSymbol: "",
      rawSymbol: "",
      displaySymbol: "",
      count: 0,
      firstSeenAt: 0,
      lastSeenAt: 0
    };

    this.emitTimer = null;
    this.accountTimer = null;
    this.domTimer = null;
    this.observer = null;
    this.pendingDomScan = null;

    this.stats = {
      framesReceived: 0,
      marketFramesReceived: 0,
      ticksAccepted: 0,
      ticksRejected: 0,
      symbolChanges: 0,
      timeframeChanges: 0,
      payoutUpdates: 0,
      lastValidTickAt: 0,
      lastRejectedReason: "",
      lastRawTick: null
    };
  }

  start() {
    this.scanDomMetadata();
    this.emitAccountSnapshot();

    this.accountTimer = setInterval(() => {
      this.emitAccountSnapshot();
    }, ACCOUNT_SCAN_INTERVAL_MS);

    this.domTimer = setInterval(() => {
      this.scanDomMetadata();
      this.emitMarketSnapshot();
    }, DOM_SCAN_INTERVAL_MS);

    this.observer = new MutationObserver(() => {
      this.scheduleDomScan();
    });

    if (document.documentElement) {
      this.observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          "class",
          "data-symbol",
          "data-asset",
          "data-timeframe",
          "data-time-frame",
          "data-interval",
          "data-resolution",
          "data-period",
          "data-account-type",
          "data-balance",
          "data-payout",
          "aria-label",
          "aria-selected",
          "aria-pressed",
          "title"
        ]
      });
    }
  }

  stop() {
    clearInterval(this.accountTimer);
    clearInterval(this.domTimer);
    clearTimeout(this.emitTimer);
    clearTimeout(this.pendingDomScan);

    this.observer?.disconnect();

    this.accountTimer = null;
    this.domTimer = null;
    this.emitTimer = null;
    this.pendingDomScan = null;
    this.observer = null;
  }

  handlePageEvent(event) {
    const type = String(event?.type || "");
    const payload = event?.payload || {};

    if (type === "WS_OPEN") {
      this.handleSocketOpen(payload);
      return;
    }

    if (type === "WS_CLOSE" || type === "WS_ERROR") {
      this.handleSocketClose(payload);
      return;
    }

    if (type !== "WS_MESSAGE") {
      return;
    }

    this.stats.framesReceived += 1;

    if (!isPocketMarketSocket(payload.url)) {
      return;
    }

    this.stats.marketFramesReceived += 1;

    const direction = String(payload.direction || "");
    const text = String(payload.text || "").trim();

    if (!text) {
      return;
    }

    const socketState = this.getSocketState(payload);

    if (direction === "outgoing") {
      this.handleOutgoingMarketFrame(text, socketState, payload);
      return;
    }

    if (direction !== "incoming") {
      return;
    }

    this.handleIncomingMarketFrame(text, socketState, payload);
  }

  handleSocketOpen(payload) {
    const socketId = String(payload?.socketId || "");

    if (!socketId) {
      return;
    }

    this.socketStates.set(socketId, {
      socketId,
      url: String(payload?.url || ""),
      isMarketSocket: isPocketMarketSocket(payload?.url),
      pendingBinaryEvent: "",
      pendingBinaryAt: 0,
      serverClockOffsetMs: null,
      lastFrameNumber: 0,
      lastIncomingAt: 0,
      lastValidTickAt: 0
    });
  }

  handleSocketClose(payload) {
    const socketId = String(payload?.socketId || "");
    const state = this.socketStates.get(socketId);

    if (state) {
      state.closedAt = Date.now();
      state.pendingBinaryEvent = "";
      state.pendingBinaryAt = 0;
    }
  }

  getSocketState(payload) {
    const socketId = String(payload?.socketId || "");

    let state = this.socketStates.get(socketId);

    if (!state) {
      state = {
        socketId,
        url: String(payload?.url || ""),
        isMarketSocket: isPocketMarketSocket(payload?.url),
        pendingBinaryEvent: "",
        pendingBinaryAt: 0,
        serverClockOffsetMs: null,
        lastFrameNumber: 0,
        lastIncomingAt: 0,
        lastValidTickAt: 0
      };

      this.socketStates.set(socketId, state);
    }

    state.lastFrameNumber = Number(payload?.frameNumber || 0);
    state.lastIncomingAt = Date.now();

    return state;
  }

  handleOutgoingMarketFrame(text, socketState, payload) {
    const packet = parseSocketIoTextPacket(text);

    if (!packet) {
      return;
    }

    const eventName = packet.eventName;
    const data = packet.data;

    if (eventName === "changeSymbol") {
      this.applyChangeSymbolPayload(data, "websocket-outgoing");
      return;
    }

    if (
      eventName === "subfor" ||
      eventName === "subscribe" ||
      eventName === "subscribeSymbol"
    ) {
      const rawSymbol =
        typeof data === "string"
          ? data
          : data?.asset || data?.symbol || data?.pair;

      this.setActiveSymbol(rawSymbol, "websocket-subscription");
      return;
    }

    if (
      eventName === "changePeriod" ||
      eventName === "setPeriod" ||
      eventName === "changeTimeframe"
    ) {
      const period =
        data?.period ??
        data?.timeframe ??
        data?.interval ??
        data?.resolution ??
        data;

      this.setTimeframeSeconds(period, "websocket-outgoing");
    }
  }

  handleIncomingMarketFrame(text, socketState, payload) {
    const binaryEvent = parseBinaryPlaceholderEvent(text);

    if (binaryEvent) {
      socketState.pendingBinaryEvent = binaryEvent;
      socketState.pendingBinaryAt = Date.now();
      return;
    }

    if (payload.dataType === "string") {
      const packet = parseSocketIoTextPacket(text);

      if (packet) {
        this.handleIncomingTextEvent(
          packet.eventName,
          packet.data,
          socketState,
          payload
        );

        return;
      }
    }

    const decoded = safeJsonParse(text);

    if (decoded == null) {
      return;
    }

    const eventName =
      socketState.pendingBinaryEvent &&
      Date.now() - socketState.pendingBinaryAt <= 3000
        ? socketState.pendingBinaryEvent
        : "";

    socketState.pendingBinaryEvent = "";
    socketState.pendingBinaryAt = 0;

    this.handleDecodedMarketPayload(
      eventName,
      decoded,
      socketState,
      payload
    );
  }

  handleIncomingTextEvent(eventName, data, socketState, payload) {
    if (eventName === "changeSymbol") {
      this.applyChangeSymbolPayload(data, "websocket-incoming");
      return;
    }

    if (
      eventName === "updateStream" ||
      eventName === "updateHistory"
    ) {
      this.handleDecodedMarketPayload(
        eventName,
        data,
        socketState,
        payload
      );

      return;
    }

    if (eventName === "chafor") {
      this.handlePayoutPayload(data);
    }
  }

  handleDecodedMarketPayload(eventName, decoded, socketState, payload) {
    if (eventName === "updateStream") {
      const ticks = extractPocketTicks(decoded);

      for (const tick of ticks) {
        this.acceptMarketTick(tick, socketState, payload);
      }

      return;
    }

    if (
      eventName === "updateHistory" ||
      eventName === "loadHistory"
    ) {
      const ticks = extractPocketTicks(decoded);

      for (const tick of ticks) {
        this.acceptMarketTick(tick, socketState, payload);
      }

      return;
    }

    if (eventName === "chafor") {
      this.handlePayoutPayload(decoded);
      return;
    }

    /*
     * A binary attachment can occasionally arrive after its placeholder
     * was dropped by throttling. The strict tuple shape still lets us
     * recognise a real market tick safely:
     *
     * [["AUDCHF_otc", 1796932714.113, 0.54682]]
     */
    const ticks = extractPocketTicks(decoded);

    for (const tick of ticks) {
      this.acceptMarketTick(tick, socketState, payload);
    }
  }

  applyChangeSymbolPayload(data, source) {
    if (!data) {
      return;
    }

    const rawSymbol =
      typeof data === "string"
        ? data
        : data.asset || data.symbol || data.pair || data.name;

    const period =
      typeof data === "object"
        ? data.period ??
          data.timeframe ??
          data.interval ??
          data.resolution
        : null;

    this.setActiveSymbol(rawSymbol, source);

    if (period != null) {
      this.setTimeframeSeconds(period, source);
    }
  }

  setActiveSymbol(rawSymbol, source = "unknown") {
    const parsed = parsePocketSymbol(rawSymbol);

    if (!parsed) {
      return false;
    }

    const symbolChanged = parsed.normalized !== this.currentSymbol;

    this.currentRawSymbol = parsed.raw;
    this.currentSymbol = parsed.normalized;

    if (symbolChanged) {
      this.currentPrice = null;
      this.lastAcceptedTickAt = 0;
      this.stats.symbolChanges += 1;
      this.resetActiveTickCandidate();

      /*
       * Keep old contexts for diagnostics/history, but never show their
       * price for the newly selected asset.
       */
      this.lastMarketHash = "";

      this.emitMarketSnapshot(true);

      this.logger.debug?.("Pocket Option active symbol updated", {
        source,
        rawSymbol: parsed.raw,
        normalizedSymbol: parsed.normalized,
        changed: symbolChanged
      });
    }

    return true;
  }

  setTimeframeSeconds(value, source = "settings") {
    const seconds = parseTimeframeSeconds(value);

    if (!seconds) {
      return false;
    }

    const changed = seconds !== this.timeframeSeconds;

    this.timeframeSeconds = seconds;
    this.timeframeSource = source || this.timeframeSource;

    if (changed) {
      this.stats.timeframeChanges += 1;
      this.lastMarketHash = "";
      this.emitMarketSnapshot(true);
      this.scheduleEmit();

      this.logger.debug?.("Pocket Option timeframe updated", {
        source,
        timeframeSeconds: seconds
      });
    }

    return true;
  }

  acceptMarketTick(tick, socketState, payload) {
    const parsedSymbol = parsePocketSymbol(tick.rawSymbol);

    if (!parsedSymbol) {
      this.rejectTick("invalid_symbol", tick);
      return false;
    }

    const price = Number(tick.price);
    const serverTimestampMs = normalizePocketServerTimestamp(tick.timestamp);

    if (!Number.isFinite(price) || price <= 0) {
      this.rejectTick("invalid_price", tick);
      return false;
    }

    if (!serverTimestampMs) {
      this.rejectTick("invalid_timestamp", tick);
      return false;
    }

    /*
     * The captured data proves that Pocket Option's server timestamp may
     * differ from the browser clock by many hours. Candle validation must
     * use a clock-corrected timestamp, not reject it as "future data".
     */
    const receivedAt = Number(payload?.receivedAt || Date.now());

    const correctedTime = correctServerTimestamp(
      serverTimestampMs,
      receivedAt,
      socketState
    );

    if (!this.currentSymbol) {
      this.setActiveSymbol(parsedSymbol.raw, "first-valid-tick");
    }

    if (parsedSymbol.normalized !== this.currentSymbol) {
      if (this.shouldAdoptIncomingTick(parsedSymbol, receivedAt)) {
        this.setActiveSymbol(parsedSymbol.raw, "websocket-active-stream");
      } else {
        this.rejectTick("inactive_symbol", tick);
        return false;
      }
    }

    if (!this.isPlausiblePrice(parsedSymbol.normalized, price)) {
      this.rejectTick("implausible_price_jump", tick);
      return false;
    }

    const normalizedTick = {
      rawSymbol: parsedSymbol.raw,
      symbol: parsedSymbol.normalized,
      displaySymbol: parsedSymbol.display,
      price,
      serverTimestampMs,
      time: correctedTime,
      receivedAt,
      source: "pocketoption-updateStream"
    };

    this.currentRawSymbol = parsedSymbol.raw;
    this.currentSymbol = parsedSymbol.normalized;
    this.currentPrice = price;
    this.lastAcceptedTickAt = receivedAt;

    this.lastPriceBySymbol.set(parsedSymbol.normalized, {
      price,
      time: correctedTime,
      receivedAt
    });

    socketState.lastValidTickAt = receivedAt;

    this.stats.ticksAccepted += 1;
    this.stats.lastValidTickAt = receivedAt;
    this.stats.lastRawTick = {
      symbol: parsedSymbol.raw,
      serverTimestamp: tick.timestamp,
      correctedTime,
      price
    };

    this.addTickToCandle(normalizedTick);
    this.emitMarketSnapshot();
    this.scheduleEmit();

    return true;
  }

  shouldAdoptIncomingTick(parsedSymbol, receivedAt) {
    const now = Number(receivedAt || Date.now());
    const candidate = this.activeTickCandidate;
    const sameCandidate =
      candidate.normalizedSymbol === parsedSymbol.normalized &&
      now - candidate.lastSeenAt <= ACTIVE_TICK_CANDIDATE_TTL_MS;

    if (sameCandidate) {
      candidate.count += 1;
      candidate.lastSeenAt = now;
    } else {
      candidate.normalizedSymbol = parsedSymbol.normalized;
      candidate.rawSymbol = parsedSymbol.raw;
      candidate.displaySymbol = parsedSymbol.display;
      candidate.count = 1;
      candidate.firstSeenAt = now;
      candidate.lastSeenAt = now;
    }

    const currentStreamIsStale =
      !Number.isFinite(this.currentPrice) ||
      !this.lastAcceptedTickAt ||
      now - this.lastAcceptedTickAt >= ACTIVE_TICK_ADOPTION_STALE_MS;

    return (
      currentStreamIsStale &&
      candidate.count >= ACTIVE_TICK_ADOPTION_COUNT
    );
  }

  resetActiveTickCandidate() {
    this.activeTickCandidate = {
      normalizedSymbol: "",
      rawSymbol: "",
      displaySymbol: "",
      count: 0,
      firstSeenAt: 0,
      lastSeenAt: 0
    };
  }

  isPlausiblePrice(symbol, price) {
    const previous = this.lastPriceBySymbol.get(symbol);

    if (!previous) {
      return price > 0 && price < 100_000_000;
    }

    if (!Number.isFinite(previous.price) || previous.price <= 0) {
      return true;
    }

    const changePercent =
      Math.abs((price - previous.price) / previous.price) * 100;

    return changePercent <= MAX_ACCEPTED_PRICE_CHANGE_PERCENT;
  }

  rejectTick(reason, tick) {
    this.stats.ticksRejected += 1;
    this.stats.lastRejectedReason = reason;

    if (this.stats.ticksRejected % 100 === 1) {
      this.logger.debug?.("Pocket Option tick rejected", {
        reason,
        tick
      });
    }
  }

  addTickToCandle(tick) {
    const timeframeSeconds =
      parseTimeframeSeconds(this.timeframeSeconds) ||
      DEFAULT_TIMEFRAME_SECONDS;

    const context = this.getOrCreateContext(
      tick.symbol,
      tick.rawSymbol,
      tick.displaySymbol,
      timeframeSeconds
    );

    const timeframeMs = timeframeSeconds * 1000;
    const bucketTime =
      Math.floor(tick.time / timeframeMs) * timeframeMs;

    const candle = context.candles.get(bucketTime);

    if (!candle) {
      context.candles.set(bucketTime, {
        time: bucketTime,
        open: tick.price,
        high: tick.price,
        low: tick.price,
        close: tick.price,
        volume: 0
      });
    } else {
      candle.high = Math.max(candle.high, tick.price);
      candle.low = Math.min(candle.low, tick.price);
      candle.close = tick.price;
    }

    context.lastPrice = tick.price;
    context.lastTickAt = tick.time;
    context.lastReceivedAt = tick.receivedAt;
    context.updatedAt = Date.now();
    context.source = tick.source;

    this.trimContext(context);
  }

  getOrCreateContext(
    normalizedSymbol,
    rawSymbol,
    displaySymbol,
    timeframeSeconds
  ) {
    const key = `${normalizedSymbol}:${timeframeSeconds}`;

    let context = this.contexts.get(key);

    if (!context) {
      context = {
        key,
        symbol: normalizedSymbol,
        rawSymbol,
        displaySymbol,
        timeframeSeconds,
        candles: new Map(),
        lastPrice: null,
        lastTickAt: 0,
        lastReceivedAt: 0,
        updatedAt: Date.now(),
        source: "pocketoption-updateStream"
      };

      this.contexts.set(key, context);
      this.trimContexts();
    }

    return context;
  }

  trimContext(context) {
    if (context.candles.size <= MAX_CANDLES) {
      return;
    }

    const entries = Array.from(context.candles.entries())
      .sort((a, b) => a[0] - b[0])
      .slice(-MAX_CANDLES);

    context.candles = new Map(entries);
  }

  trimContexts() {
    if (this.contexts.size <= MAX_CONTEXTS) {
      return;
    }

    const sorted = Array.from(this.contexts.entries())
      .sort((a, b) => a[1].updatedAt - b[1].updatedAt);

    while (sorted.length && this.contexts.size > MAX_CONTEXTS) {
      const [key] = sorted.shift();
      this.contexts.delete(key);
    }
  }

  selectCurrentContext() {
    if (!this.currentSymbol) {
      return null;
    }

    const exactKey = `${this.currentSymbol}:${this.timeframeSeconds}`;
    const exact = this.contexts.get(exactKey);

    if (exact) {
      return exact;
    }

    const candidates = Array.from(this.contexts.values())
      .filter((context) => context.symbol === this.currentSymbol)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    return candidates[0] || null;
  }

  scheduleEmit() {
    if (this.emitTimer) {
      return;
    }

    const delay = Math.max(
      0,
      EMIT_INTERVAL_MS - (Date.now() - this.lastEmitAt)
    );

    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emitMarketData();
    }, delay);
  }

  emitMarketData() {
    const context = this.selectCurrentContext();

    if (!context || !Number.isFinite(context.lastPrice)) {
      return;
    }

    const candles = Array.from(context.candles.values())
      .sort((a, b) => a.time - b.time)
      .slice(-MAX_CANDLES);

    if (!candles.length) {
      return;
    }

    this.lastEmitAt = Date.now();

    this.onMarketData({
      platform: PLATFORM,
      symbol: context.displaySymbol,
      normalizedSymbol: context.symbol,
      timeframeSeconds: context.timeframeSeconds,
      updatedAt: Date.now(),
      dataStatus:
        Date.now() - context.lastReceivedAt <= MARKET_STALE_MS
          ? "OK"
          : "STALE",
      source: context.source,
      price: context.lastPrice,
      candles
    });
  }

  handlePayoutPayload(decoded) {
    const payout = extractPayoutForSymbol(decoded, this.currentSymbol);

    if (!Number.isFinite(payout)) {
      return;
    }

    this.stats.payoutUpdates += 1;

    /*
     * chafor data such as [["AUDCHF_otc", 83]] is payout percentage.
     * It must never be interpreted as price or timeframe.
     */
    const account = this.detectAccount();
    account.payoutPercent = payout;

    this.onAccount(account);
  }

  scanDomMetadata() {
    /*
     * DOM is used only for active metadata. Price itself is still taken
     * from Pocket Option's market websocket, because the chart price is
     * rendered on canvas and is not reliably readable from the DOM.
     */
    const rawSymbol = this.detectDomSymbol();

    if (rawSymbol) {
      this.setActiveSymbol(rawSymbol, "dom-active-symbol");
    }

    /*
     * Always refresh the active chart timeframe. The previous version only
     * used this as a fallback while timeframeSource was "settings", which
     * caused the UI to stay fixed on 1 minute after the chart changed.
     */
    const timeframe = this.detectDomTimeframe();

    if (timeframe) {
      this.setTimeframeSeconds(timeframe, "dom-active-timeframe");
    }
  }

  detectDomSymbol() {
    const candidates = [];

    for (const element of allVisible(SELECTORS.symbol)) {
      const values = [
        element.getAttribute("data-symbol"),
        element.getAttribute("data-asset"),
        element.getAttribute("title"),
        element.getAttribute("aria-label"),
        normalizedText(element)
      ];

      for (const value of values) {
        const parsed = parsePocketSymbol(value);

        if (!parsed) {
          continue;
        }

        let score = 1;
        const className = String(element.className || "");
        const ariaLabel = String(element.getAttribute("aria-label") || "");
        const text = normalizedText(element);

        if (
          element.hasAttribute("data-symbol") ||
          element.hasAttribute("data-asset")
        ) {
          score += 30;
        }

        if (/selected|active|current|opened|chosen/i.test(className)) {
          score += 25;
        }

        if (
          element.getAttribute("aria-selected") === "true" ||
          element.getAttribute("aria-pressed") === "true"
        ) {
          score += 25;
        }

        if (/current|selected|active|asset|pair|symbol/i.test(ariaLabel)) {
          score += 8;
        }

        if (/%/.test(text)) {
          score += 2;
        }

        if (text.length > 80) {
          score -= 10;
        }

        candidates.push({
          rawSymbol: parsed.raw,
          score
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    return candidates[0]?.rawSymbol || "";
  }

  detectDomTimeframe() {
    const candidates = [];

    for (const element of allVisible(SELECTORS.timeframe)) {
      const values = [
        element.getAttribute("data-timeframe"),
        element.getAttribute("data-time-frame"),
        element.getAttribute("data-interval"),
        element.getAttribute("data-resolution"),
        element.getAttribute("data-period"),
        element.getAttribute("title"),
        element.getAttribute("aria-label"),
        normalizedText(element)
      ];

      for (const value of values) {
        const seconds = parseTimeframeSeconds(value);

        if (!seconds) {
          continue;
        }

        let score = 1;
        const className = String(element.className || "");
        const ariaLabel = String(element.getAttribute("aria-label") || "");
        const text = normalizedText(element);

        if (
          element.hasAttribute("data-timeframe") ||
          element.hasAttribute("data-time-frame") ||
          element.hasAttribute("data-interval") ||
          element.hasAttribute("data-resolution") ||
          element.hasAttribute("data-period")
        ) {
          score += 35;
        }

        if (/selected|active|current|opened|chosen/i.test(className)) {
          score += 25;
        }

        if (
          element.getAttribute("aria-selected") === "true" ||
          element.getAttribute("aria-pressed") === "true"
        ) {
          score += 25;
        }

        if (/timeframe|time frame|interval|period|chart/i.test(ariaLabel)) {
          score += 10;
        }

        if (/timeframe|time-frame|interval|period|chart-period/i.test(className)) {
          score += 10;
        }

        /*
         * Pocket Option also shows trade expiration/countdown timers.
         * Those can look like "00:42" and must not override the chart
         * timeframe unless the element itself looks like a timeframe control.
         */
        if (
          /(?:^|\D)\d{1,2}:\d{2}(?::\d{2})?(?:\D|$)/.test(String(value)) &&
          !/timeframe|time frame|interval|period|chart/i.test(
            `${className} ${ariaLabel}`
          )
        ) {
          score -= 30;
        }

        if (text.length > 80) {
          score -= 10;
        }

        if (score <= 0) {
          continue;
        }

        candidates.push({
          seconds,
          score
        });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    return candidates[0]?.seconds || null;
  }

  detectAccount() {
    const accountTexts = allVisible(SELECTORS.account)
      .map(normalizedText)
      .filter(Boolean)
      .slice(0, 30);

    const balance = this.detectBalance();
    const domPayout = this.detectDomPayout();

    const combined = [
      ...accountTexts,
      balance.raw
    ]
      .filter(Boolean)
      .join(" ")
      .slice(0, 1500);

    return {
      type: detectAccountTypeFromText(combined),
      id: this.detectAccountId(),
      currency: parseCurrency(combined),
      balance: balance.value,
      payoutPercent: domPayout,
      rawLabel: combined.slice(0, 200),
      updatedAt: Date.now()
    };
  }

  detectBalance() {
    let best = null;

    for (const element of allVisible(SELECTORS.balance)) {
      const raw = normalizedText(element);

      if (!raw || raw.length > 120) {
        continue;
      }

      const value = parseNumericText(raw);

      if (
        !Number.isFinite(value) ||
        value < 0 ||
        value > 1_000_000_000
      ) {
        continue;
      }

      let score = 1;

      if (/balance|موجودی/i.test(raw)) {
        score += 10;
      }

      if (/[$€£₽]|\bUSD\b|\bEUR\b|\bGBP\b|\bUSDT\b/i.test(raw)) {
        score += 5;
      }

      if (
        element.matches(
          "[data-balance], [data-test='balance'], [data-testid='balance']"
        )
      ) {
        score += 20;
      }

      if (!best || score > best.score) {
        best = {
          value,
          raw,
          score
        };
      }
    }

    return best || {
      value: null,
      raw: "",
      score: 0
    };
  }

  detectAccountId() {
    const element = document.querySelector(
      [
        "[data-account-id]",
        "[data-user-id]",
        "[data-testid='user-id']"
      ].join(",")
    );

    if (!element) {
      return "";
    }

    return String(
      element.getAttribute("data-account-id") ||
      element.getAttribute("data-user-id") ||
      normalizedText(element)
    )
      .trim()
      .slice(0, 100);
  }

  detectDomPayout() {
    let best = null;

    for (const element of allVisible(SELECTORS.payout)) {
      const raw = normalizedText(element);

      if (!raw || !raw.includes("%") || raw.length > 100) {
        continue;
      }

      const match = raw.match(/(\d+(?:[.,]\d+)?)\s*%/);

      if (!match) {
        continue;
      }

      const value = Number(match[1].replace(",", "."));

      if (!Number.isFinite(value) || value < 0 || value > 200) {
        continue;
      }

      let score = 1;

      if (
        element.matches(
          "[data-payout], [data-test='payout'], [data-testid='payout']"
        )
      ) {
        score += 20;
      }

      if (/payout|profit|سود/i.test(raw)) {
        score += 5;
      }

      if (!best || score > best.score) {
        best = {
          value,
          score
        };
      }
    }

    return best?.value ?? null;
  }

  emitAccountSnapshot() {
    try {
      const account = this.detectAccount();
      const hash = JSON.stringify([
        account.type,
        account.id,
        account.currency,
        account.balance,
        account.payoutPercent
      ]);

      if (hash === this.lastAccountHash) {
        return;
      }

      this.lastAccountHash = hash;
      this.onAccount(account);
    } catch (error) {
      this.logger.warn?.("Pocket Option account scan failed", {
        error: error?.message || String(error)
      });
    }
  }

  emitMarketSnapshot(force = false) {
    const market = this.getMarketSnapshot();

    const hash = JSON.stringify([
      market.symbol,
      market.price,
      market.timeframeSeconds,
      market.dataStatus
    ]);

    if (!force && hash === this.lastMarketHash) {
      return;
    }

    this.lastMarketHash = hash;
    this.onMarket(market);
  }

  getMarketSnapshot() {
    const parsed = parsePocketSymbol(this.currentRawSymbol);

    return {
      symbol:
        parsed?.display ||
        displayPocketSymbol(this.currentSymbol) ||
        "",
      normalizedSymbol: this.currentSymbol,
      timeframeSeconds: this.timeframeSeconds,
      price: this.currentPrice,
      dataStatus:
        Number.isFinite(this.currentPrice) &&
        Date.now() - this.lastAcceptedTickAt <= MARKET_STALE_MS
          ? "OK"
          : Number.isFinite(this.currentPrice)
            ? "STALE"
            : "WARMING_UP",
      updatedAt: Date.now()
    };
  }

  getSnapshot() {
    const market = this.getMarketSnapshot();
    const context = this.selectCurrentContext();

    const broken = [];

    if (!market.normalizedSymbol) {
      broken.push("active-symbol");
    }

    if (!Number.isFinite(market.price)) {
      broken.push("updateStream-price");
    }

    if (
      !Array.from(this.socketStates.values()).some(
        (socket) => socket.isMarketSocket
      )
    ) {
      broken.push("po-market-websocket");
    }

    return {
      account: this.detectAccount(),
      market,

      selectorHealth: {
        status:
          broken.includes("updateStream-price") ||
          broken.includes("po-market-websocket")
            ? "BROKEN"
            : broken.length
              ? "DEGRADED"
              : "OK",

        profile: "pocketoption-updateStream-v5",
        lastCheckedAt: Date.now(),
        brokenSelectors: broken,

        warnings: [
          context && context.candles.size < 2
            ? `warming-up:${context.candles.size}`
            : null
        ].filter(Boolean)
      },

      diagnostics: {
        ...this.stats,
        currentRawSymbol: this.currentRawSymbol,
        currentSymbol: this.currentSymbol,
        currentPrice: this.currentPrice,
        timeframeSeconds: this.timeframeSeconds,
        timeframeSource: this.timeframeSource,
        activeTickCandidate: this.activeTickCandidate,
        contexts: this.contexts.size,
        sockets: Array.from(this.socketStates.values()).map((socket) => ({
          socketId: socket.socketId,
          url: socket.url,
          isMarketSocket: socket.isMarketSocket,
          pendingBinaryEvent: socket.pendingBinaryEvent,
          serverClockOffsetMs: socket.serverClockOffsetMs,
          lastValidTickAt: socket.lastValidTickAt
        }))
      }
    };
  }
}

function isPocketMarketSocket(url) {
  const value = String(url || "").toLowerCase();

  return (
    value.includes("po.market") &&
    value.includes("socket.io")
  );
}

function parseSocketIoTextPacket(text) {
  const raw = String(text || "").trim();

  if (!raw) {
    return null;
  }

  let jsonText = "";

  const eventMatch = raw.match(
    /^(?:42|43)(?:\/[^,]+,)?(\[.*\])$/s
  );

  if (eventMatch) {
    jsonText = eventMatch[1];
  } else if (raw.startsWith("[") && raw.endsWith("]")) {
    jsonText = raw;
  } else {
    return null;
  }

  const parsed = safeJsonParse(jsonText);

  if (
    !Array.isArray(parsed) ||
    typeof parsed[0] !== "string"
  ) {
    return null;
  }

  return {
    eventName: parsed[0],
    data: parsed[1]
  };
}

function parseBinaryPlaceholderEvent(text) {
  const raw = String(text || "").trim();

  const match = raw.match(
    /^45\d*-\["([^"]+)",\{"_placeholder":true,"num":\d+\}\]$/
  );

  return match?.[1] || "";
}

function extractPocketTicks(payload) {
  const output = [];
  const visited = new Set();

  walk(payload, 0);

  return output;

  function walk(value, depth) {
    if (depth > 8 || value == null) {
      return;
    }

    if (typeof value !== "object") {
      return;
    }

    if (visited.has(value)) {
      return;
    }

    visited.add(value);

    if (Array.isArray(value)) {
      if (isStrictPocketTickTuple(value)) {
        output.push({
          rawSymbol: value[0],
          timestamp: value[1],
          price: value[2]
        });

        return;
      }

      for (const child of value.slice(0, 5000)) {
        walk(child, depth + 1);
      }

      return;
    }

    const rawSymbol =
      value.asset ??
      value.symbol ??
      value.pair ??
      value.instrument;

    const timestamp =
      value.time ??
      value.timestamp ??
      value.ts;

    const price =
      value.price ??
      value.quote ??
      value.last ??
      value.close;

    if (
      rawSymbol != null &&
      timestamp != null &&
      price != null &&
      parsePocketSymbol(rawSymbol) &&
      normalizePocketServerTimestamp(timestamp) &&
      Number.isFinite(Number(price))
    ) {
      output.push({
        rawSymbol,
        timestamp,
        price
      });
    }

    for (const child of Object.values(value).slice(0, 500)) {
      walk(child, depth + 1);
    }
  }
}

function isStrictPocketTickTuple(value) {
  if (!Array.isArray(value) || value.length < 3) {
    return false;
  }

  const symbol = parsePocketSymbol(value[0]);
  const timestamp = normalizePocketServerTimestamp(value[1]);
  const price = Number(value[2]);

  return Boolean(
    symbol &&
    timestamp &&
    Number.isFinite(price) &&
    price > 0
  );
}

function extractPayoutForSymbol(payload, currentSymbol) {
  if (!Array.isArray(payload)) {
    return null;
  }

  for (const item of payload) {
    if (!Array.isArray(item) || item.length < 2) {
      continue;
    }

    const parsed = parsePocketSymbol(item[0]);
    const payout = Number(item[1]);

    if (
      parsed &&
      parsed.normalized === currentSymbol &&
      Number.isFinite(payout) &&
      payout >= 0 &&
      payout <= 200
    ) {
      return payout;
    }
  }

  return null;
}

function parsePocketSymbol(value) {
  if (typeof value !== "string") {
    return null;
  }

  const original = value.trim();

  if (!original || original.length > 160) {
    return null;
  }

  const normalizedInput = normalizeSymbol(original);

  const compact = normalizedInput
    .toUpperCase()
    .replace(/^(?:FX|FOREX|OTC|PO|POCKETOPTION):/, "")
    .replace(/[^A-Z0-9]/g, "");

  const exactOtc = compact.endsWith("OTC");
  const exactWithoutOtc = exactOtc
    ? compact.slice(0, -3)
    : compact;

  if (/^[A-Z]{6}$/.test(exactWithoutOtc)) {
    return buildPocketSymbol(
      exactWithoutOtc.slice(0, 3),
      exactWithoutOtc.slice(3, 6),
      exactOtc
    );
  }

  /*
   * DOM labels often contain extra text, for example:
   * "EUR/USD OTC 92%" or "Asset: AUD/CHF OTC".
   * The old parser rejected those labels and then the extension kept
   * showing the previous pair's price.
   */
  const upper = original
    .toUpperCase()
    .replace(/^(?:FX|FOREX|OTC|PO|POCKETOPTION):/, " ");

  const explicitMatch = upper.match(
    /(?:^|[^A-Z])([A-Z]{3})\s*[\/._-]\s*([A-Z]{3})(?:\s*[_\/.\-\s]?\s*(OTC))?(?:[^A-Z]|$)/
  );

  if (explicitMatch) {
    const afterPair = upper.slice(explicitMatch.index || 0);
    const otc = Boolean(explicitMatch[3]) || /\bOTC\b/.test(afterPair.slice(0, 30));

    return buildPocketSymbol(
      explicitMatch[1],
      explicitMatch[2],
      otc
    );
  }

  const compactMatch = upper.match(
    /(?:^|[^A-Z])([A-Z]{6})(?:\s*[_\/.\-\s]?\s*(OTC))?(?:[^A-Z]|$)/
  );

  if (compactMatch) {
    const afterPair = upper.slice(compactMatch.index || 0);
    const otc = Boolean(compactMatch[2]) || /\bOTC\b/.test(afterPair.slice(0, 30));

    return buildPocketSymbol(
      compactMatch[1].slice(0, 3),
      compactMatch[1].slice(3, 6),
      otc
    );
  }

  return null;
}

function buildPocketSymbol(base, quote, otc = false) {
  const cleanBase = String(base || "").toUpperCase();
  const cleanQuote = String(quote || "").toUpperCase();

  if (!/^[A-Z]{3}$/.test(cleanBase) || !/^[A-Z]{3}$/.test(cleanQuote)) {
    return null;
  }

  const normalized = `${cleanBase}${cleanQuote}${otc ? "OTC" : ""}`;

  return {
    raw: `${cleanBase}${cleanQuote}${otc ? "_otc" : ""}`,
    normalized,
    display: `${cleanBase}/${cleanQuote}${otc ? " OTC" : ""}`
  };
}

function displayPocketSymbol(normalized) {
  const raw = String(normalized || "").toUpperCase();
  const otc = raw.endsWith("OTC");
  const pair = otc ? raw.slice(0, -3) : raw;

  if (!/^[A-Z]{6}$/.test(pair)) {
    return "";
  }

  return `${pair.slice(0, 3)}/${pair.slice(3, 6)}${otc ? " OTC" : ""}`;
}

function normalizePocketServerTimestamp(value) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }

  /*
   * Captured Pocket Option values:
   * 1796932714.113 means Unix seconds with millisecond fraction.
   */
  if (numeric >= 1_000_000_000 && numeric < 100_000_000_000) {
    return Math.round(numeric * 1000);
  }

  if (numeric >= 1_000_000_000_000 && numeric < 100_000_000_000_000) {
    return Math.round(numeric);
  }

  return null;
}

function correctServerTimestamp(
  serverTimestampMs,
  receivedAt,
  socketState
) {
  const observedOffset = receivedAt - serverTimestampMs;

  if (!Number.isFinite(socketState.serverClockOffsetMs)) {
    socketState.serverClockOffsetMs = observedOffset;
  } else {
    /*
     * Smooth the offset to avoid candle jitter while still allowing
     * small clock corrections.
     */
    socketState.serverClockOffsetMs =
      socketState.serverClockOffsetMs * 0.98 +
      observedOffset * 0.02;
  }

  let corrected =
    serverTimestampMs +
    socketState.serverClockOffsetMs;

  /*
   * Never let a bad server clock create future/stale candles.
   */
  if (
    corrected > receivedAt + MAX_SERVER_CLOCK_DRIFT_MS ||
    corrected < receivedAt - MAX_SERVER_CLOCK_DRIFT_MS
  ) {
    corrected = receivedAt;
  }

  return Math.round(corrected);
}

function parseTimeframeSeconds(value) {
  if (value == null || value === "") {
    return null;
  }

  if (typeof value === "number") {
    if (
      Number.isInteger(value) &&
      value >= 1 &&
      value <= 86_400
    ) {
      return value;
    }

    return null;
  }

  const raw = normalizeDigits(String(value))
    .replace(/\u200e|\u200f/g, "")
    .trim()
    .toUpperCase();

  if (!raw) {
    return null;
  }

  if (/^\d+$/.test(raw)) {
    const numeric = Number(raw);

    return numeric >= 1 && numeric <= 86_400
      ? numeric
      : null;
  }

  const colonMatch = raw.match(
    /(?:^|[^\d])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[^\d]|$)/
  );

  if (colonMatch) {
    const hasHours = colonMatch[1] != null;
    const hours = hasHours ? Number(colonMatch[1]) : 0;
    const minutes = Number(colonMatch[2]);
    const seconds = Number(colonMatch[3]);
    const total = hours * 3600 + minutes * 60 + seconds;

    if (
      Number.isInteger(total) &&
      total >= 1 &&
      total <= 86_400
    ) {
      return total;
    }
  }

  let match = raw.match(
    /^(?:S|SEC|SECOND|SECONDS)\s*(\d+)$/
  ) || raw.match(
    /^(\d+)\s*(?:S|SEC|SECOND|SECONDS|ثانیه|ثانيه|ث)$/
  );

  if (match) {
    const seconds = Number(match[1]);

    return seconds >= 1 && seconds <= 86_400
      ? seconds
      : null;
  }

  match = raw.match(
    /^(?:M|MIN|MINS|MINUTE|MINUTES)\s*(\d+)$/
  ) || raw.match(
    /^(\d+)\s*(?:M|MIN|MINS|MINUTE|MINUTES|دقیقه|دقيقه|د)$/
  );

  if (match) {
    const seconds = Number(match[1]) * 60;

    return seconds >= 1 && seconds <= 86_400
      ? seconds
      : null;
  }

  match = raw.match(
    /^(?:H|HR|HRS|HOUR|HOURS)\s*(\d+)$/
  ) || raw.match(
    /^(\d+)\s*(?:H|HR|HRS|HOUR|HOURS|ساعت)$/
  );

  if (match) {
    const seconds = Number(match[1]) * 3600;

    return seconds >= 1 && seconds <= 86_400
      ? seconds
      : null;
  }

  match = raw.match(
    /(?:^|[^A-Z0-9])(?:TIMEFRAME|TIME FRAME|INTERVAL|PERIOD|CHART PERIOD)\s*[:\-]?\s*(\d+)\s*(S|SEC|SECOND|SECONDS|M|MIN|MINUTE|MINUTES|H|HR|HOUR|HOURS)(?:[^A-Z0-9]|$)/
  );

  if (match) {
    const amount = Number(match[1]);
    const unit = match[2];

    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    if (/^S|SEC|SECOND/.test(unit)) {
      return amount <= 86_400 ? amount : null;
    }

    if (/^M|MIN|MINUTE/.test(unit)) {
      const seconds = amount * 60;
      return seconds <= 86_400 ? seconds : null;
    }

    if (/^H|HR|HOUR/.test(unit)) {
      const seconds = amount * 3600;
      return seconds <= 86_400 ? seconds : null;
    }
  }

  return null;
}

function normalizeDigits(value) {
  return String(value)
    .replace(/[۰-۹]/g, (digit) => {
      return String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit));
    })
    .replace(/[٠-٩]/g, (digit) => {
      return String("٠١٢٣٤٥٦٧٨٩".indexOf(digit));
    });
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}