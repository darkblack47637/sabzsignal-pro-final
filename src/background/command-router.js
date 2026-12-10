import {
  ACCOUNT_TYPES,
  DATA_STATUS,
  HOST_PATTERNS,
  LIMITS,
  MESSAGE_TYPES,
  PLATFORMS,
  RISK_BLOCK_REASONS,
  SELECTOR_HEALTH
} from "../shared/constants.js";

import {
  validateMarketData,
  validateSignal,
  validateTradeRequest,
  validateTradeResult,
  validateTradeState
} from "../shared/schema.js";

import {
  sendTabMessageSafe
} from "../shared/messages.js";

import {
  makeAccountKey
} from "../shared/storage-keys.js";

import {
  dateKey
} from "../shared/time.js";

import {
  calculateRiskDecision
} from "../risk/risk-manager.js";

import {
  calculatePositionSize
} from "../risk/position-sizing.js";

export class CommandRouter {
  constructor({ store, logger, signalEngine }) {
    if (!store) {
      throw new Error("CommandRouter requires a state store");
    }

    if (!signalEngine) {
      throw new Error("CommandRouter requires a signal engine");
    }

    this.store = store;
    this.logger = logger || console;
    this.signalEngine = signalEngine;

    this.lastOrderAttemptAt = 0;
    this.orderAttemptByTab = new Map();
    this.lastMarketUpdateByTab = new Map();
  }

  async handle(message, sender) {
    const type = message?.type;
    const payload =
      message?.payload &&
      typeof message.payload === "object"
        ? message.payload
        : {};

    this.assertTrustedSender(type, sender);

    switch (type) {
      case MESSAGE_TYPES.PING:
        return {
          ok: true,
          type: MESSAGE_TYPES.PONG,
          ts: Date.now()
        };

      case MESSAGE_TYPES.GET_STATE:
        return {
          ok: true,
          state: this.store.getState()
        };

      case MESSAGE_TYPES.UPDATE_SETTINGS:
        return {
          ok: true,
          settings: await this.store.updateSettings(
            payload.patch || payload
          )
        };

      case MESSAGE_TYPES.RESET_ALL:
        return {
          ok: true,
          state: await this.store.resetAll()
        };

      case MESSAGE_TYPES.RESET_SESSION:
        return {
          ok: true,
          session: await this.store.resetSession()
        };

      case MESSAGE_TYPES.RESET_MARTINGALE:
        return {
          ok: true,
          martingale:
            await this.store.resetMartingale()
        };

      case MESSAGE_TYPES.SET_PAUSED:
        return {
          ok: true,
          paused: await this.store.setPaused(
            Boolean(payload.paused),
            String(payload.reason || "manual").slice(0, 200)
          )
        };

      case MESSAGE_TYPES.SET_REAL_TRADING_UNLOCKED:
        return {
          ok: true,
          unlocked:
            await this.store.setRealTradingUnlocked(
              Boolean(payload.unlocked)
            )
        };

      case MESSAGE_TYPES.CONTENT_READY:
        return this.handleContentReady(
          payload,
          sender
        );

      case MESSAGE_TYPES.PAGE_EVENT:
        return this.handlePageEvent(
          payload,
          sender
        );

      case MESSAGE_TYPES.MARKET_DATA:
        return this.handleMarketData(
          payload,
          sender
        );

      case MESSAGE_TYPES.TRADE_STATE:
        return this.handleTradeState(
          payload,
          sender
        );

      case MESSAGE_TYPES.TRADE_RESULT:
        return this.handleTradeResult(
          payload,
          sender
        );

      case MESSAGE_TYPES.DIAGNOSTIC_EVENT:
        return this.handleDiagnosticEvent(
          payload,
          sender
        );

      case MESSAGE_TYPES.GET_ACTIVE_TAB_STATUS:
        return this.handleGetActiveTabStatus();

      case MESSAGE_TYPES.FORCE_SYMBOL_SWITCH:
        return this.forwardToActiveTab(
          MESSAGE_TYPES.FORCE_SYMBOL_SWITCH,
          payload
        );

      default:
        return {
          ok: false,
          error: `Unsupported message type: ${String(type)}`
        };
    }
  }

  assertTrustedSender(type, sender) {
    if (sender?.id && sender.id !== chrome.runtime.id) {
      throw new Error("Rejected message from foreign extension");
    }

    const tabUrl = sender?.tab?.url || "";

    if (!tabUrl) {
      return;
    }

    const platform = platformFromUrl(tabUrl);

    if (platform === PLATFORMS.UNKNOWN) {
      throw new Error(
        `Rejected message from unsupported host: ${safeHostname(tabUrl)}`
      );
    }

    const tabOnlyMessages = new Set([
      MESSAGE_TYPES.CONTENT_READY,
      MESSAGE_TYPES.PAGE_EVENT,
      MESSAGE_TYPES.MARKET_DATA,
      MESSAGE_TYPES.TRADE_STATE,
      MESSAGE_TYPES.TRADE_RESULT,
      MESSAGE_TYPES.DIAGNOSTIC_EVENT
    ]);

    if (
      tabOnlyMessages.has(type) &&
      !Number.isInteger(sender?.tab?.id)
    ) {
      throw new Error(
        `Message ${type} requires a valid sender tab`
      );
    }
  }

  async handleContentReady(payload, sender) {
    const url =
      sender?.tab?.url ||
      String(payload?.href || "");

    const platform = platformFromUrl(url);
    const tabId = sender?.tab?.id ?? null;

    if (
      platform === PLATFORMS.UNKNOWN ||
      !Number.isInteger(tabId)
    ) {
      return {
        ok: false,
        error: "Content script is running on an unsupported page"
      };
    }

    await this.store.updateRuntime(
      {
        activePlatform: platform,
        activeTabId: tabId,
        activeUrl: String(url).slice(0, 2000),
        bridgeConnected: true,
        pageConnected: false,
        activeOrder: null
      },
      "contentReady"
    );

    this.logger.info?.("content script connected", {
      tabId,
      platform,
      hostname: safeHostname(url)
    });

    return {
      ok: true,
      state: this.store.getState()
    };
  }

  async handlePageEvent(payload, sender) {
    const type = String(payload?.type || "");
    const state = this.store.getState();
    const tabId =
      sender?.tab?.id ??
      state.runtime.activeTabId;

    if (!Number.isInteger(tabId)) {
      return {
        ok: false,
        error: "Page event does not have a valid tab"
      };
    }

    const senderUrl =
      sender?.tab?.url ||
      state.runtime.activeUrl ||
      "";

    const senderPlatform =
      platformFromUrl(senderUrl);

    if (senderPlatform === PLATFORMS.UNKNOWN) {
      return {
        ok: false,
        error: "Page event came from an unsupported host"
      };
    }

    if (type === "ACCOUNT_CHANGED") {
      return this.handleAccountChanged(
        payload.account,
        tabId,
        senderPlatform,
        senderUrl
      );
    }

    if (type === "POCKET_SNAPSHOT") {
      return this.handlePocketSnapshot(
        payload.snapshot,
        tabId,
        senderPlatform,
        senderUrl
      );
    }

    if (type === "MARKET_CHANGED") {
      return this.handleMarketChanged(
        payload.market,
        tabId,
        senderPlatform
      );
    }

    if (
      type === "DOM_READY" ||
      type === "HOOK_READY" ||
      type === "URL_CHANGED"
    ) {
      const href = String(
        payload?.href ||
        senderUrl ||
        state.runtime.activeUrl ||
        ""
      ).slice(0, 2000);

      await this.store.updateRuntime(
        {
          activeTabId: tabId,
          activePlatform: senderPlatform,
          pageConnected: true,
          bridgeConnected: true,
          activeUrl: href
        },
        "pageConnected"
      );

      return {
        ok: true,
        type,
        tabId
      };
    }

    if (
      type === "WS_OPEN" ||
      type === "WS_CLOSE" ||
      type === "WS_ERROR"
    ) {
      await this.store.updateRuntime(
        {
          activeTabId: tabId,
          activePlatform: senderPlatform,
          pageConnected: true
        },
        "webSocketStatus"
      );

      return {
        ok: true,
        type,
        ignoredPayload: true
      };
    }

    return {
      ok: true,
      ignored: true,
      type
    };
  }

  async handleAccountChanged(
    accountPayload,
    tabId,
    platform,
    senderUrl
  ) {
    if (
      !accountPayload ||
      typeof accountPayload !== "object" ||
      Array.isArray(accountPayload)
    ) {
      return {
        ok: false,
        error: "Invalid account payload"
      };
    }

    const allowedTypes = new Set([
      ACCOUNT_TYPES.DEMO,
      ACCOUNT_TYPES.REAL,
      ACCOUNT_TYPES.UNKNOWN
    ]);

    const accountType =
      allowedTypes.has(accountPayload.type)
        ? accountPayload.type
        : ACCOUNT_TYPES.UNKNOWN;

    const balance =
      nullableFiniteNumber(accountPayload.balance);

    const payoutPercent =
      nullableFiniteNumber(
        accountPayload.payoutPercent
      );

    const account = {
      type: accountType,
      id: String(
        accountPayload.id || ""
      ).slice(0, 100),

      currency: sanitizeCurrency(
        accountPayload.currency
      ),

      balance,

      payoutPercent:
        payoutPercent != null &&
        payoutPercent >= 0 &&
        payoutPercent <= 1000
          ? payoutPercent
          : null,

      rawLabel: String(
        accountPayload.rawLabel || ""
      ).slice(0, 200),

      updatedAt: Date.now()
    };

    await this.store.updateRuntime(
      {
        activeTabId: tabId,
        activePlatform: platform,
        activeUrl: String(senderUrl || "").slice(0, 2000),
        pageConnected: true,
        currentAccount: account
      },
      "accountChanged"
    );

    return {
      ok: true,
      account
    };
  }

  async handlePocketSnapshot(
    snapshotPayload,
    tabId,
    platform,
    senderUrl
  ) {
    if (platform !== PLATFORMS.POCKET_OPTION) {
      return {
        ok: false,
        error:
          "Pocket Option snapshot was received from a non-Pocket Option tab"
      };
    }

    const snapshot =
      snapshotPayload &&
      typeof snapshotPayload === "object" &&
      !Array.isArray(snapshotPayload)
        ? snapshotPayload
        : {};

    const state = this.store.getState();

    const patch = {
      activeTabId: tabId,
      activePlatform: platform,
      activeUrl: String(senderUrl || "").slice(0, 2000),
      pageConnected: true,
      bridgeConnected: true
    };

    if (
      snapshot.account &&
      typeof snapshot.account === "object" &&
      !Array.isArray(snapshot.account)
    ) {
      const incomingBalance =
        nullableFiniteNumber(
          snapshot.account.balance
        );

      const incomingPayout =
        nullableFiniteNumber(
          snapshot.account.payoutPercent
        );

      const incomingType =
        Object.values(ACCOUNT_TYPES).includes(
          snapshot.account.type
        )
          ? snapshot.account.type
          : ACCOUNT_TYPES.UNKNOWN;

      patch.currentAccount = {
        ...state.runtime.currentAccount,
        type: incomingType,
        id: String(
          snapshot.account.id || ""
        ).slice(0, 100),
        currency: sanitizeCurrency(
          snapshot.account.currency ||
          state.runtime.currentAccount.currency
        ),
        balance: incomingBalance,
        payoutPercent:
          incomingPayout != null &&
          incomingPayout >= 0 &&
          incomingPayout <= 1000
            ? incomingPayout
            : null,
        rawLabel: String(
          snapshot.account.rawLabel || ""
        ).slice(0, 200),
        updatedAt: Date.now()
      };
    }

    if (
      snapshot.market &&
      typeof snapshot.market === "object" &&
      !Array.isArray(snapshot.market)
    ) {
      const timeframeSeconds =
        positiveIntegerOrFallback(
          snapshot.market.timeframeSeconds,
          state.runtime.currentMarket.timeframeSeconds ||
          state.settings.timeframeSeconds ||
          60
        );

      const price =
        nullableFiniteNumber(
          snapshot.market.price
        );

      patch.currentMarket = {
        ...state.runtime.currentMarket,
        symbol: sanitizeSymbol(
          snapshot.market.symbol ||
          state.runtime.currentMarket.symbol
        ),
        normalizedSymbol: sanitizeSymbol(
          snapshot.market.normalizedSymbol ||
          snapshot.market.symbol ||
          state.runtime.currentMarket.normalizedSymbol
        ),
        timeframeSeconds,
        expirySeconds:
          state.runtime.currentMarket.expirySeconds ||
          state.settings.expirySeconds,
        price,
        updatedAt: Date.now()
      };
    }

    if (
      snapshot.selectorHealth &&
      typeof snapshot.selectorHealth === "object" &&
      !Array.isArray(snapshot.selectorHealth)
    ) {
      patch.selectorHealth =
        sanitizeSelectorHealth(
          snapshot.selectorHealth
        );
    }

    await this.store.updateRuntime(
      patch,
      "pocketSnapshot"
    );

    return {
      ok: true
    };
  }

  async handleMarketChanged(
    marketPayload,
    tabId,
    platform
  ) {
    if (
      !marketPayload ||
      typeof marketPayload !== "object" ||
      Array.isArray(marketPayload)
    ) {
      return {
        ok: false,
        error: "Invalid market payload"
      };
    }

    const state = this.store.getState();

    const symbol = sanitizeSymbol(
      marketPayload.symbol
    );

    const timeframeSeconds =
      positiveIntegerOrFallback(
        marketPayload.timeframeSeconds,
        state.settings.timeframeSeconds
      );

    const price =
      nullableFiniteNumber(
        marketPayload.price
      );

    await this.store.updateRuntime(
      {
        activeTabId: tabId,
        activePlatform: platform,
        currentMarket: {
          ...state.runtime.currentMarket,
          symbol,
          normalizedSymbol: sanitizeSymbol(
            marketPayload.normalizedSymbol ||
            symbol
          ),
          timeframeSeconds,
          price,
          updatedAt: Date.now()
        }
      },
      "marketChanged"
    );

    return {
      ok: true
    };
  }

  async handleMarketData(payload, sender) {
    const marketData =
      validateMarketData(payload);

    const tabId = sender?.tab?.id;

    if (!Number.isInteger(tabId)) {
      return {
        ok: false,
        error: "Market data requires a valid tab"
      };
    }

    const senderPlatform =
      platformFromUrl(
        sender?.tab?.url || ""
      );

    if (
      senderPlatform === PLATFORMS.UNKNOWN ||
      marketData.platform !== senderPlatform
    ) {
      return {
        ok: false,
        error:
          "Market-data platform does not match sender host"
      };
    }

    if (
      this.isOutOfOrderMarketData(
        tabId,
        marketData.updatedAt
      )
    ) {
      return {
        ok: true,
        ignored: true,
        reason: "out_of_order_market_data"
      };
    }

    this.lastMarketUpdateByTab.set(
      tabId,
      marketData.updatedAt
    );

    const previousState =
      this.store.getState();

    const marketPatch = {
      activePlatform: marketData.platform,
      activeTabId: tabId,
      activeUrl:
        sender?.tab?.url ||
        previousState.runtime.activeUrl,
      bridgeConnected: true,
      pageConnected: true,
      currentMarket: {
        symbol: sanitizeSymbol(
          marketData.symbol
        ),
        normalizedSymbol: sanitizeSymbol(
          marketData.normalizedSymbol
        ),
        timeframeSeconds:
          marketData.timeframeSeconds,
        expirySeconds:
          previousState.settings.expirySeconds,
        price: marketData.price,
        candleTime:
          marketData.candles.at(-1)?.time ||
          null,
        dataStatus: marketData.dataStatus,
        updatedAt: marketData.updatedAt
      }
    };

    await this.store.updateRuntime(
      marketPatch,
      "marketData"
    );

    const freshState =
      this.store.getState();

    let signal;

    try {
      signal = this.signalEngine.analyze(
        marketData,
        freshState.settings
      );
    } catch (error) {
      this.logger.error?.(
        "signal engine failed",
        {
          tabId,
          symbol: marketData.symbol,
          error:
            error?.message ||
            String(error)
        }
      );

      await this.store.updateRuntime(
        {
          lastBlockReason:
            RISK_BLOCK_REASONS.MARKET_DATA_INVALID
        },
        "signalEngineFailure"
      );

      return {
        ok: false,
        error:
          error?.message ||
          "Signal engine failed"
      };
    }

    if (
      !signal ||
      signal.action === "WAIT"
    ) {
      await this.store.updateRuntime(
        {
          activeSignal: signal || null
        },
        "signalWait"
      );

      return {
        ok: true,
        signal: signal || null
      };
    }

    const cleanSignal =
      validateSignal(signal);

    await this.store.updateRuntime(
      {
        activeSignal: cleanSignal
      },
      "signalCreated"
    );

    const stateForTrade =
      this.store.getState();

    const tradePlan =
      this.buildTradePlan(
        cleanSignal,
        stateForTrade,
        marketData
      );

    if (!tradePlan.ok) {
      await this.store.updateRuntime(
        {
          lastBlockReason:
            tradePlan.reason
        },
        "tradeBlocked"
      );

      return {
        ok: true,
        signal: cleanSignal,
        trade: tradePlan
      };
    }

    return this.tryExecuteTrade(
      tradePlan.request,
      tabId
    );
  }

  buildTradePlan(
    signal,
    state,
    marketData
  ) {
    const account =
      state.runtime.currentAccount;

    const accountType =
      account?.type ||
      ACCOUNT_TYPES.UNKNOWN;

    const riskDecision =
      calculateRiskDecision({
        state,
        signal,
        marketData,
        account
      });

    if (!riskDecision.allowed) {
      return {
        ok: false,
        reason: riskDecision.reason,
        details:
          riskDecision.details || {}
      };
    }

    const sizing =
      calculatePositionSize({
        settings: state.settings,
        runtime: state.runtime,
        signal,
        balance: account.balance
      });

    if (!sizing.allowed) {
      return {
        ok: false,
        reason: sizing.reason,
        details: sizing.details || {}
      };
    }

    const today = dateKey(
      Date.now(),
      state.settings.timezone
    );

    const accountKey =
      makeAccountKey(
        state.runtime.activePlatform,
        accountType,
        account.id ||
          account.rawLabel ||
          "default",
        account.currency ||
          state.settings.currency,
        today
      );

    const request = validateTradeRequest({
      id:
        `order_${Date.now()}_` +
        Math.random()
          .toString(36)
          .slice(2, 10),

      createdAt: Date.now(),
      accountKey,
      accountType,
      accountId:
        account.id || "",

      currency:
        account.currency ||
        state.settings.currency,

      platform:
        state.runtime.activePlatform,

      symbol:
        signal.symbol,

      direction:
        signal.direction,

      amount:
        sizing.amount,

      expirySeconds:
        signal.expirySeconds,

      signalId:
        signal.id,

      expectedPayoutPercent:
        account.payoutPercent
    });

    return {
      ok: true,
      request
    };
  }

  async tryExecuteTrade(
    requestPayload,
    tabId
  ) {
    const request =
      validateTradeRequest(
        requestPayload
      );

    const now = Date.now();
    const state =
      this.store.getState();

    const targetTabId =
      Number.isInteger(tabId)
        ? tabId
        : state.runtime.activeTabId;

    if (!Number.isInteger(targetTabId)) {
      return {
        ok: false,
        error:
          "No valid Pocket Option tab is available for trade execution"
      };
    }

    const targetTab =
      await this.getTabSafe(targetTabId);

    if (
      !targetTab ||
      platformFromUrl(targetTab.url || "") !==
        PLATFORMS.POCKET_OPTION
    ) {
      return {
        ok: false,
        error:
          "Trade target tab is not a Pocket Option page"
      };
    }

    const tabLastAttempt =
      this.orderAttemptByTab.get(
        targetTabId
      ) || 0;

    if (
      now - this.lastOrderAttemptAt <
        LIMITS.duplicateOrderWindowMs ||
      now - tabLastAttempt <
        LIMITS.duplicateOrderWindowMs
    ) {
      await this.store.updateRuntime(
        {
          lastBlockReason:
            RISK_BLOCK_REASONS.ORDER_IN_PROGRESS
        },
        "duplicateBlocked"
      );

      return {
        ok: true,
        trade: {
          ok: false,
          reason:
            RISK_BLOCK_REASONS.ORDER_IN_PROGRESS
        }
      };
    }

    if (state.runtime.activeOrder) {
      await this.store.updateRuntime(
        {
          lastBlockReason:
            RISK_BLOCK_REASONS.ORDER_IN_PROGRESS
        },
        "activeOrderBlocked"
      );

      return {
        ok: true,
        trade: {
          ok: false,
          reason:
            RISK_BLOCK_REASONS.ORDER_IN_PROGRESS
        }
      };
    }

    if (
      request.accountType ===
        ACCOUNT_TYPES.REAL &&
      (
        !state.settings.realTradingEnabled ||
        (
          state.settings.requireRealConfirmOnce &&
          !state.settings.realTradingUnlocked
        )
      )
    ) {
      await this.store.updateRuntime(
        {
          lastBlockReason:
            RISK_BLOCK_REASONS.REAL_TRADING_LOCKED
        },
        "realTradeBlocked"
      );

      return {
        ok: true,
        trade: {
          ok: false,
          reason:
            RISK_BLOCK_REASONS.REAL_TRADING_LOCKED
        }
      };
    }

    if (
      request.accountType ===
        ACCOUNT_TYPES.DEMO &&
      !state.settings.demoTradingEnabled
    ) {
      return {
        ok: true,
        trade: {
          ok: false,
          reason:
            RISK_BLOCK_REASONS.ACCOUNT_NOT_ALLOWED
        }
      };
    }

    this.lastOrderAttemptAt = now;

    this.orderAttemptByTab.set(
      targetTabId,
      now
    );

    await this.store.updateRuntime(
      {
        activeOrder: {
          ...request,
          orderId: request.id,
          status: "PREPARING",
          tabId: targetTabId,
          updatedAt: now
        },
        lastBlockReason:
          RISK_BLOCK_REASONS.NONE
      },
      "tradeRequested"
    );

    const response =
      await sendTabMessageSafe(
        targetTabId,
        MESSAGE_TYPES.EXECUTE_TRADE,
        {
          request
        }
      );

    if (!response?.ok) {
      await this.store.updateRuntime(
        {
          activeOrder: null,
          lastBlockReason:
            RISK_BLOCK_REASONS.SELECTOR_UNHEALTHY
        },
        "tradeDispatchFailed"
      );

      this.logger.error?.(
        "trade dispatch failed",
        {
          targetTabId,
          orderId: request.id,
          error:
            response?.error ||
            "Unknown dispatch error"
        }
      );

      return {
        ok: false,
        error:
          response?.error ||
          "Trade dispatch failed"
      };
    }

    return {
      ok: true,
      trade: {
        ok: true,
        request,
        response
      }
    };
  }

  async handleTradeState(
    payload,
    sender
  ) {
    const tradeState =
      validateTradeState(payload);

    const state =
      this.store.getState();

    const activeOrder =
      state.runtime.activeOrder;

    if (!activeOrder) {
      return {
        ok: false,
        error:
          "Trade-state update received without an active order"
      };
    }

    const expectedOrderId =
      activeOrder.orderId ||
      activeOrder.id;

    if (
      tradeState.orderId !==
      expectedOrderId
    ) {
      return {
        ok: false,
        error:
          "Trade-state order ID does not match the active order"
      };
    }

    if (
      Number.isInteger(activeOrder.tabId) &&
      Number.isInteger(sender?.tab?.id) &&
      activeOrder.tabId !==
        sender.tab.id
    ) {
      return {
        ok: false,
        error:
          "Trade-state update came from the wrong tab"
      };
    }

    await this.store.recordTradeState({
      ...tradeState,
      tabId:
        sender?.tab?.id ??
        activeOrder.tabId
    });

    return {
      ok: true
    };
  }

  async handleTradeResult(
    payload,
    sender
  ) {
    const result =
      validateTradeResult(payload);

    const state =
      this.store.getState();

    const activeOrder =
      state.runtime.activeOrder;

    if (!activeOrder) {
      return {
        ok: false,
        error:
          "Trade result received without an active order"
      };
    }

    const expectedOrderId =
      activeOrder.orderId ||
      activeOrder.id;

    if (
      result.orderId !==
      expectedOrderId
    ) {
      return {
        ok: false,
        error:
          "Trade-result order ID does not match the active order"
      };
    }

    if (
      Number.isInteger(activeOrder.tabId) &&
      Number.isInteger(sender?.tab?.id) &&
      activeOrder.tabId !==
        sender.tab.id
    ) {
      return {
        ok: false,
        error:
          "Trade result came from the wrong tab"
      };
    }

    await this.store.recordTradeResult(
      result
    );

    const updatedState =
      this.store.getState();

    let cooldownMs =
      updatedState.settings
        .cooldownAfterTradeMs;

    if (result.result === "LOSS") {
      cooldownMs = Math.max(
        cooldownMs,
        updatedState.settings
          .cooldownAfterLossMs
      );
    }

    if (result.result === "WIN") {
      cooldownMs = Math.max(
        cooldownMs,
        updatedState.settings
          .cooldownAfterWinMs
      );
    }

    await this.store.updateRuntime(
      {
        cooldown: {
          until:
            Date.now() +
            Math.max(0, cooldownMs),
          reason:
            `after_${String(result.result).toLowerCase()}`
        },
        lastBlockReason:
          RISK_BLOCK_REASONS.NONE
      },
      "cooldownAfterResult"
    );

    return {
      ok: true
    };
  }

  async handleDiagnosticEvent(
    payload,
    sender
  ) {
    const sourceUrl =
      sender?.tab?.url || "";

    const entry =
      payload?.entry &&
      typeof payload.entry === "object"
        ? payload.entry
        : payload;

    await this.store.addDiagnostic({
      id: String(
        entry?.id ||
        `diag_${Date.now()}_${Math.random()
          .toString(36)
          .slice(2, 8)}`
      ).slice(0, 100),

      ts:
        nullableFiniteNumber(entry?.ts) ||
        Date.now(),

      level: sanitizeDiagnosticLevel(
        entry?.level
      ),

      scope: String(
        entry?.scope ||
        "content"
      ).slice(0, 100),

      message: String(
        entry?.message || ""
      ).slice(0, 1000),

      data: {
        ...sanitizeDiagnosticData(
          entry?.data
        ),
        tabId:
          sender?.tab?.id ?? null,
        hostname:
          safeHostname(sourceUrl)
      }
    });

    return {
      ok: true
    };
  }

  async handleGetActiveTabStatus() {
    const tabs =
      await chrome.tabs.query({
        active: true,
        currentWindow: true
      });

    const tab =
      tabs?.[0] || null;

    return {
      ok: true,
      tab: tab
        ? {
            id: tab.id,
            url: tab.url,
            title: tab.title,
            platform:
              platformFromUrl(
                tab.url || ""
              )
          }
        : null,
      state: this.store.getState()
    };
  }

  async forwardToActiveTab(
    type,
    payload
  ) {
    const state =
      this.store.getState();

    const tabId =
      state.runtime.activeTabId;

    if (!Number.isInteger(tabId)) {
      return {
        ok: false,
        error: "No active content tab"
      };
    }

    const tab =
      await this.getTabSafe(tabId);

    if (
      !tab ||
      platformFromUrl(tab.url || "") ===
        PLATFORMS.UNKNOWN
    ) {
      return {
        ok: false,
        error:
          "Active tab is not on a supported platform"
      };
    }

    return sendTabMessageSafe(
      tabId,
      type,
      payload
    );
  }

  isOutOfOrderMarketData(
    tabId,
    updatedAt
  ) {
    const previous =
      this.lastMarketUpdateByTab.get(
        tabId
      );

    if (!Number.isFinite(previous)) {
      return false;
    }

    return (
      updatedAt <
      previous - LIMITS.maxClockSkewMs
    );
  }

  async getTabSafe(tabId) {
    try {
      return await chrome.tabs.get(
        tabId
      );
    } catch {
      return null;
    }
  }
}

export function platformFromUrl(url) {
  try {
    const parsed =
      new URL(url);

    const hostname =
      parsed.hostname
        .toLowerCase()
        .replace(/\.$/, "");

    if (
      HOST_PATTERNS.tradingview.test(
        hostname
      )
    ) {
      return PLATFORMS.TRADING_VIEW;
    }

    if (
      HOST_PATTERNS.pocketoption.test(
        hostname
      )
    ) {
      return PLATFORMS.POCKET_OPTION;
    }

    return PLATFORMS.UNKNOWN;
  } catch {
    return PLATFORMS.UNKNOWN;
  }
}

function safeHostname(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function nullableFiniteNumber(value) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const number =
    Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function positiveIntegerOrFallback(
  value,
  fallback
) {
  const number =
    Number(value);

  if (
    Number.isInteger(number) &&
    number > 0 &&
    number <= 86400
  ) {
    return number;
  }

  const fallbackNumber =
    Number(fallback);

  if (
    Number.isInteger(fallbackNumber) &&
    fallbackNumber > 0 &&
    fallbackNumber <= 86400
  ) {
    return fallbackNumber;
  }

  return 60;
}

function sanitizeCurrency(value) {
  const currency =
    String(value || "USD")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 20);

  return currency || "USD";
}

function sanitizeSymbol(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9._:/-]/g, "")
    .slice(0, 60);
}

function sanitizeSelectorHealth(
  value
) {
  const allowedStatuses =
    new Set(
      Object.values(SELECTOR_HEALTH)
    );

  const status =
    allowedStatuses.has(value.status)
      ? value.status
      : SELECTOR_HEALTH.UNKNOWN;

  const brokenSelectors =
    Array.isArray(
      value.brokenSelectors
    )
      ? value.brokenSelectors
          .map((item) =>
            String(item).slice(0, 200)
          )
          .slice(0, 50)
      : [];

  const warnings =
    Array.isArray(value.warnings)
      ? value.warnings
          .map((item) =>
            String(item).slice(0, 300)
          )
          .slice(0, 50)
      : [];

  return {
    status,
    profile: String(
      value.profile || "auto"
    ).slice(0, 80),
    lastCheckedAt:
      nullableFiniteNumber(
        value.lastCheckedAt
      ) || Date.now(),
    brokenSelectors,
    warnings
  };
}

function sanitizeDiagnosticLevel(
  value
) {
  const allowed =
    new Set([
      "DEBUG",
      "INFO",
      "WARN",
      "ERROR",
      "CRITICAL"
    ]);

  const level =
    String(value || "INFO")
      .trim()
      .toUpperCase();

  return allowed.has(level)
    ? level
    : "INFO";
}

function sanitizeDiagnosticData(
  value,
  depth = 0
) {
  if (depth > 4) {
    return {
      truncated: true
    };
  }

  if (
    value === null ||
    value === undefined
  ) {
    return {};
  }

  if (
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {
      value: String(value).slice(
        0,
        1000
      )
    };
  }

  const output = {};

  for (
    const [key, item]
    of Object.entries(value).slice(
      0,
      60
    )
  ) {
    if (
      /password|token|secret|authorization|cookie/i.test(
        key
      )
    ) {
      output[key] = "[redacted]";
      continue;
    }

    if (
      item === null ||
      typeof item === "boolean" ||
      typeof item === "number"
    ) {
      output[key] = item;
      continue;
    }

    if (
      typeof item === "string"
    ) {
      output[key] =
        item.slice(0, 1000);
      continue;
    }

    if (Array.isArray(item)) {
      output[key] = item
        .slice(0, 30)
        .map((child) => {
          if (
            child === null ||
            typeof child === "boolean" ||
            typeof child === "number"
          ) {
            return child;
          }

          if (
            typeof child === "string"
          ) {
            return child.slice(
              0,
              500
            );
          }

          return sanitizeDiagnosticData(
            child,
            depth + 1
          );
        });

      continue;
    }

    output[key] =
      sanitizeDiagnosticData(
        item,
        depth + 1
      );
  }

  return output;
}