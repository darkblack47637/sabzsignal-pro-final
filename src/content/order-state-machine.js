import {
  ACCOUNT_TYPES,
  ORDER_STATUS,
  TRADE_DIRECTIONS,
  TRADE_RESULTS,
  MESSAGE_TYPES,
  LIMITS
} from "../shared/constants.js";

import {
  createMessage
} from "../shared/messages.js";

import {
  parseExpiryText,
  sleep
} from "../shared/time.js";

import {
  allVisible,
  clickElement,
  detectAccountTypeFromText,
  firstVisible,
  normalizeSymbol,
  normalizedText,
  parseCurrency,
  parseNumericText,
  setNativeInputValue,
  visibleElement,
  waitForCondition
} from "./platform.js";

const SELECTOR_REGISTRY = Object.freeze({
  amountInputs: [
    "input[data-test='amount']",
    "input[data-testid='amount']",
    "input[name='amount']",
    "input[class*='amount']",
    "input[class*='investment']",
    "input[class*='sum']",
    "[class*='amount'] input",
    "[class*='investment'] input",
    "[class*='sum'] input"
  ],

  expiryInputs: [
    "input[data-test='expiration']",
    "input[data-testid='expiration']",
    "input[name='expiration']",
    "input[class*='expiration']",
    "input[class*='expiry']",
    "input[class*='time']",
    "[class*='expiration'] input",
    "[class*='expiry'] input",
    "[class*='time'] input"
  ],

  expiryButtons: [
    "[data-test='expiration']",
    "[data-testid='expiration']",
    "[class*='expiration']",
    "[class*='expiry']",
    "[class*='time-input']",
    "[class*='timeInput']"
  ],

  expiryOptionItems: [
    "[data-test='expiration-option']",
    "[data-testid='expiration-option']",
    "[class*='expiration'] [role='option']",
    "[class*='expiry'] [role='option']",
    "[class*='time'] [role='option']",
    "[class*='expiration'] button",
    "[class*='expiry'] button",
    "[class*='time'] button",
    "[role='listbox'] [role='option']",
    "[role='menu'] button",
    "[role='menuitem']"
  ],

  callButtons: [
    "button[data-test='deal-call']",
    "button[data-testid='deal-call']",
    "button[data-test='call']",
    "button[data-testid='call']",
    "button[class*='call']",
    "button[class*='up']",
    "[role='button'][data-test='deal-call']",
    "[role='button'][data-testid='deal-call']",
    "[role='button'][class*='call']",
    "[role='button'][class*='up']"
  ],

  putButtons: [
    "button[data-test='deal-put']",
    "button[data-testid='deal-put']",
    "button[data-test='put']",
    "button[data-testid='put']",
    "button[class*='put']",
    "button[class*='down']",
    "[role='button'][data-test='deal-put']",
    "[role='button'][data-testid='deal-put']",
    "[role='button'][class*='put']",
    "[role='button'][class*='down']"
  ],

  balance: [
    "[data-test='balance']",
    "[data-testid='balance']",
    "[class*='balance-value']",
    "[class*='balanceValue']",
    "[class*='balance']"
  ],

  accountType: [
    "[data-test='account-type']",
    "[data-testid='account-type']",
    "[class*='account-type']",
    "[class*='accountType']",
    "[class*='wallet']",
    "[class*='profile'] [class*='account']"
  ],

  assetName: [
    "[data-test='asset-name']",
    "[data-testid='asset-name']",
    "[class*='asset-name']",
    "[class*='assetName']",
    "[class*='pair-name']",
    "[class*='pairName']",
    "[class*='current-symbol']",
    "[class*='currentSymbol']"
  ],

  payout: [
    "[data-test='payout']",
    "[data-testid='payout']",
    "[class*='payout']",
    "[class*='profit-percent']",
    "[class*='profitPercent']"
  ],

  openTrades: [
    "[data-test='open-trades']",
    "[data-testid='open-trades']",
    "[class*='open-trades']",
    "[class*='openTrades']",
    "[class*='deals-list']",
    "[class*='positions']",
    "[class*='orders']"
  ],

  notifications: [
    "[data-test='notification']",
    "[data-testid='notification']",
    "[class*='notification']",
    "[class*='toast']",
    "[class*='alert']",
    "[class*='snackbar']"
  ],

  historyRows: [
    "[data-test='history-row']",
    "[data-testid='history-row']",
    "[class*='history'] [class*='row']",
    "[class*='deals-history'] [class*='item']",
    "[class*='closed'] [class*='deal']",
    "[class*='transaction']"
  ]
});

export class OrderStateMachine {
  constructor(options = {}) {
    this.platform = "pocketoption";
    this.logger = options.logger || console;
    this.stateProvider = options.stateProvider || (() => null);
    this.activeOrder = null;
    this.lastClickAt = 0;
    this.resultWatchers = new Map();
  }

  async execute(request, state) {
    if (this.activeOrder) {
      return {
        ok: false,
        error: "An order is already in progress"
      };
    }

    const safeRequest = sanitizeTradeRequest(request);
    const runtimeState = state || this.stateProvider?.() || null;

    this.activeOrder = {
      ...safeRequest,
      orderId: safeRequest.id,
      status: ORDER_STATUS.PREPARING,
      startedAt: Date.now(),
      balanceBefore: null,
      clickSentAt: 0,
      confirmedAt: 0,
      settleDueAt: Date.now() + safeRequest.expirySeconds * 1000
    };

    try {
      await this.emitState(ORDER_STATUS.PREPARING, "در حال آماده‌سازی معامله", {
        request: publicRequest(safeRequest)
      });

      await this.preflight(runtimeState);

      await this.confirmSymbol(safeRequest);
      await this.emitState(ORDER_STATUS.SYMBOL_CONFIRMED, "نماد تأیید شد");

      await this.confirmAccount(safeRequest);
      await this.emitState(ORDER_STATUS.ACCOUNT_CONFIRMED, "نوع حساب تأیید شد");

      await this.setAmount(safeRequest.amount);
      await this.emitState(ORDER_STATUS.AMOUNT_CONFIRMED, "مبلغ معامله تنظیم شد", {
        amount: safeRequest.amount
      });

      await this.setExpiry(safeRequest.expirySeconds);
      await this.emitState(ORDER_STATUS.EXPIRY_CONFIRMED, "زمان انقضا تنظیم شد", {
        expirySeconds: safeRequest.expirySeconds
      });

      const before = this.readAccountSnapshot();
      this.activeOrder.balanceBefore = before.balance;

      await this.clickDirection(safeRequest.direction);
      this.activeOrder.clickSentAt = Date.now();

      await this.emitState(ORDER_STATUS.CLICK_SENT, "کلیک سفارش ارسال شد");

      const confirmation = await this.waitForOrderConfirmation(safeRequest, before);
      this.activeOrder.confirmedAt = Date.now();

      await this.emitState(ORDER_STATUS.ORDER_CONFIRMED, "ثبت سفارش تأیید شد", {
        confirmation
      });

      this.watchResult(safeRequest, before, confirmation);

      await this.emitState(ORDER_STATUS.WAITING_RESULT, "در انتظار نتیجه معامله", {
        settleDueAt: this.activeOrder.settleDueAt
      });

      return {
        ok: true,
        orderId: safeRequest.id,
        status: ORDER_STATUS.WAITING_RESULT
      };
    } catch (error) {
      await this.emitState(ORDER_STATUS.FAILED, error?.message || "اجرای سفارش ناموفق بود", {
        error: error?.message || String(error)
      });

      this.activeOrder = null;

      return {
        ok: false,
        error: error?.message || String(error)
      };
    }
  }

  async preflight(state) {
    if (!location.hostname.includes("pocketoption.com") && !location.hostname.includes("po.market")) {
      throw new Error("صفحه فعلی Pocket Option نیست");
    }

    if (!document.body) {
      throw new Error("صفحه هنوز آماده نیست");
    }

    const health = this.checkSelectorHealth();

    if (health.status === "BROKEN") {
      throw new Error(`selectorهای ضروری پیدا نشدند: ${health.brokenSelectors.join(", ")}`);
    }

    if (state?.runtime?.activeOrder && state.runtime.activeOrder.orderId !== this.activeOrder.orderId) {
      throw new Error("یک سفارش فعال دیگر در state وجود دارد");
    }

    if (Date.now() - this.lastClickAt < LIMITS.minClickIntervalMs) {
      throw new Error("فاصله زمانی کلیک‌ها بسیار کم است");
    }
  }

  checkSelectorHealth() {
    const broken = [];

    if (!this.findAmountInput()) broken.push("amountInput");
    if (!this.findDirectionButton(TRADE_DIRECTIONS.CALL)) broken.push("callButton");
    if (!this.findDirectionButton(TRADE_DIRECTIONS.PUT)) broken.push("putButton");

    const hasBalance = Boolean(firstVisible(SELECTOR_REGISTRY.balance));
    const hasAccount = Boolean(firstVisible(SELECTOR_REGISTRY.accountType));
    const hasAsset = Boolean(firstVisible(SELECTOR_REGISTRY.assetName));

    if (!hasBalance) broken.push("balance");
    if (!hasAccount) broken.push("accountType");
    if (!hasAsset) broken.push("assetName");

    let status = "OK";

    if (broken.includes("amountInput") || broken.includes("callButton") || broken.includes("putButton")) {
      status = "BROKEN";
    } else if (broken.length) {
      status = "DEGRADED";
    }

    return {
      status,
      profile: "auto",
      lastCheckedAt: Date.now(),
      brokenSelectors: broken,
      warnings: []
    };
  }

  async confirmSymbol(request) {
    const detected = this.detectSymbol();

    if (!detected) {
      throw new Error("نماد فعلی قابل تشخیص نیست");
    }

    const expected = normalizeSymbol(request.symbol);

    if (expected && detected !== expected && !symbolsEquivalent(detected, expected)) {
      throw new Error(`نماد صفحه با سیگنال یکی نیست. صفحه: ${detected}، سیگنال: ${expected}`);
    }

    return true;
  }

  async confirmAccount(request) {
    const snapshot = this.readAccountSnapshot();

    if (snapshot.type === ACCOUNT_TYPES.UNKNOWN) {
      throw new Error("نوع حساب Demo یا Real قابل تشخیص نیست");
    }

    if (snapshot.type !== request.accountType) {
      throw new Error(`نوع حساب صفحه با درخواست یکی نیست. صفحه: ${snapshot.type}، درخواست: ${request.accountType}`);
    }

    if (snapshot.currency && request.currency && snapshot.currency !== request.currency) {
      this.logger.warn?.("currency mismatch", {
        page: snapshot.currency,
        request: request.currency
      });
    }

    return true;
  }

  async setAmount(amount) {
    const input = this.findAmountInput();

    if (!input) {
      throw new Error("فیلد مبلغ پیدا نشد");
    }

    const formatted = formatAmount(amount);
    const ok = setNativeInputValue(input, formatted);

    if (!ok) {
      throw new Error("تنظیم مبلغ معامله ناموفق بود");
    }

    await sleep(120);

    const readBack = parseNumericText(input.value || input.getAttribute("value") || "");

    if (!Number.isFinite(readBack) || Math.abs(readBack - amount) > Math.max(0.01, amount * 0.01)) {
      throw new Error(`مبلغ ثبت‌شده با مبلغ موردنظر یکی نیست. ثبت‌شده: ${readBack}، موردنظر: ${amount}`);
    }
  }

  async setExpiry(expirySeconds) {
    const input = this.findExpiryInput();

    if (input) {
      const formatted = formatExpiry(expirySeconds);
      setNativeInputValue(input, formatted);
      await sleep(150);

      const parsed = parseExpiryText(input.value || "");

      if (parsed && Math.abs(parsed - expirySeconds) <= 5) {
        return true;
      }
    }

    const button = firstVisible(SELECTOR_REGISTRY.expiryButtons);

    if (button) {
      clickElement(button);
      await sleep(250);

      const options = allVisible(SELECTOR_REGISTRY.expiryOptionItems);

      let best = null;
      let bestDiff = Infinity;

      for (const option of options) {
        const text = normalizedText(option);
        const parsed = parseExpiryText(text);

        if (!parsed) continue;

        const diff = Math.abs(parsed - expirySeconds);

        if (diff < bestDiff) {
          best = option;
          bestDiff = diff;
        }
      }

      if (best && bestDiff <= Math.max(5, expirySeconds * 0.2)) {
        clickElement(best);
        await sleep(200);
        return true;
      }
    }

    throw new Error(`زمان انقضای ${expirySeconds} ثانیه قابل تنظیم یا تأیید نیست`);
  }

  async clickDirection(direction) {
    const button = this.findDirectionButton(direction);

    if (!button) {
      throw new Error(`دکمه ${direction} پیدا نشد`);
    }

    if (button.disabled || button.getAttribute("aria-disabled") === "true") {
      throw new Error(`دکمه ${direction} غیرفعال است`);
    }

    if (Date.now() - this.lastClickAt < LIMITS.minClickIntervalMs) {
      throw new Error("فاصله کلیک ایمن رعایت نشده است");
    }

    const ok = clickElement(button);

    if (!ok) {
      throw new Error(`کلیک روی دکمه ${direction} ناموفق بود`);
    }

    this.lastClickAt = Date.now();
  }

  async waitForOrderConfirmation(request, beforeSnapshot) {
    const startedAt = Date.now();

    return waitForCondition(() => {
      const notifications = this.readNotifications();
      const negative = notifications.find((item) =>
        /error|failed|reject|not enough|insufficient|خطا|ناموفق|رد|موجودی کافی نیست/i.test(item)
      );

      if (negative) {
        throw new Error(`سفارش رد شد: ${negative}`);
      }

      const positive = notifications.find((item) =>
        /opened|open|success|deal|trade|position|ثبت|باز شد|موفق/i.test(item)
      );

      const openTradeHit = this.detectOpenTrade(request);

      if (openTradeHit) {
        return {
          method: "open-trade-list",
          text: openTradeHit
        };
      }

      if (positive && Date.now() - startedAt > 400) {
        return {
          method: "notification",
          text: positive
        };
      }

      const after = this.readAccountSnapshot();

      if (
        Number.isFinite(beforeSnapshot.balance) &&
        Number.isFinite(after.balance) &&
        after.balance <= beforeSnapshot.balance - request.amount * 0.5
      ) {
        return {
          method: "balance-decrease",
          balanceBefore: beforeSnapshot.balance,
          balanceAfter: after.balance
        };
      }

      return false;
    }, {
      timeoutMs: LIMITS.orderConfirmTimeoutMs,
      intervalMs: 180,
      errorMessage: "ثبت سفارش در زمان مجاز تأیید نشد"
    });
  }

  watchResult(request, beforeSnapshot, confirmation) {
    const orderId = request.id;
    const timeoutMs = request.expirySeconds * 1000 + LIMITS.resultTimeoutExtraMs;

    if (this.resultWatchers.has(orderId)) {
      clearTimeout(this.resultWatchers.get(orderId));
    }

    const startedAt = Date.now();

    const loop = async () => {
      if (!this.activeOrder || this.activeOrder.orderId !== orderId) return;

      try {
        const result = this.detectTradeResult(request, beforeSnapshot, confirmation);

        if (result) {
          await this.emitResult(result);
          await this.emitState(ORDER_STATUS.SETTLED, "معامله تسویه شد", result);
          this.activeOrder = null;
          this.clearWatcher(orderId);
          return;
        }

        if (Date.now() - startedAt >= timeoutMs) {
          const fallback = this.resultFromBalanceDelta(request, beforeSnapshot, true);
          await this.emitResult(fallback);
          await this.emitState(ORDER_STATUS.SETTLED, "معامله با fallback موجودی تسویه شد", fallback);
          this.activeOrder = null;
          this.clearWatcher(orderId);
          return;
        }

        const timer = setTimeout(loop, 1000);
        this.resultWatchers.set(orderId, timer);
      } catch (error) {
        await this.emitState(ORDER_STATUS.FAILED, "خطا در تشخیص نتیجه معامله", {
          error: error?.message || String(error)
        });

        this.activeOrder = null;
        this.clearWatcher(orderId);
      }
    };

    const firstTimer = setTimeout(loop, Math.max(1000, request.expirySeconds * 1000 - 2500));
    this.resultWatchers.set(orderId, firstTimer);
  }

  detectTradeResult(request, beforeSnapshot) {
    const historyResult = this.detectHistoryResult(request);

    if (historyResult) return historyResult;

    const now = Date.now();

    if (now < this.activeOrder.settleDueAt - 1200) {
      return null;
    }

    return this.resultFromBalanceDelta(request, beforeSnapshot, false);
  }

  detectHistoryResult(request) {
    const rows = allVisible(SELECTOR_REGISTRY.historyRows);

    for (const row of rows.slice(0, 15)) {
      const text = normalizedText(row);

      if (!text) continue;

      const hasSymbol = !request.symbol || text.toUpperCase().includes(normalizeSymbol(request.symbol).replace("/", ""));
      const hasAmount = text.includes(String(request.amount)) || Math.abs((parseNumericText(text) || 0) - request.amount) < request.amount * 2;

      if (!hasSymbol && !hasAmount) continue;

      const profit = extractProfitFromText(text);

      if (profit == null) continue;

      let result = TRADE_RESULTS.DRAW;

      if (profit > 0) result = TRADE_RESULTS.WIN;
      if (profit < 0) result = TRADE_RESULTS.LOSS;

      return {
        orderId: request.id,
        result,
        settledAt: Date.now(),
        amount: request.amount,
        profit,
        balanceBefore: this.activeOrder.balanceBefore,
        balanceAfter: this.readAccountSnapshot().balance,
        raw: {
          method: "history-row",
          text: text.slice(0, 500)
        }
      };
    }

    return null;
  }

  resultFromBalanceDelta(request, beforeSnapshot, allowUnknown) {
    const after = this.readAccountSnapshot();
    const before = beforeSnapshot.balance;

    if (!Number.isFinite(before) || !Number.isFinite(after.balance)) {
      if (!allowUnknown) return null;

      return {
        orderId: request.id,
        result: TRADE_RESULTS.UNKNOWN,
        settledAt: Date.now(),
        amount: request.amount,
        profit: 0,
        balanceBefore: Number.isFinite(before) ? before : null,
        balanceAfter: Number.isFinite(after.balance) ? after.balance : null,
        raw: {
          method: "unknown-balance"
        }
      };
    }

    const delta = after.balance - before;
    let result = TRADE_RESULTS.DRAW;

    if (delta > request.amount * 0.05) result = TRADE_RESULTS.WIN;
    if (delta < -request.amount * 0.05) result = TRADE_RESULTS.LOSS;

    return {
      orderId: request.id,
      result,
      settledAt: Date.now(),
      amount: request.amount,
      profit: Number(delta.toFixed(8)),
      balanceBefore: before,
      balanceAfter: after.balance,
      raw: {
        method: "balance-delta"
      }
    };
  }

  detectOpenTrade(request) {
    const roots = allVisible(SELECTOR_REGISTRY.openTrades);

    for (const root of roots) {
      const text = normalizedText(root);

      if (!text) continue;

      const upper = text.toUpperCase();
      const expectedSymbol = normalizeSymbol(request.symbol);

      const symbolOk =
        !expectedSymbol ||
        upper.includes(expectedSymbol) ||
        upper.includes(expectedSymbol.replace("/", ""));

      const directionOk =
        request.direction === TRADE_DIRECTIONS.CALL
          ? /call|up|higher|خرید|بالا/i.test(text)
          : /put|down|lower|فروش|پایین/i.test(text);

      if (symbolOk && directionOk) {
        return text.slice(0, 500);
      }
    }

    return "";
  }

  readNotifications() {
    return allVisible(SELECTOR_REGISTRY.notifications)
      .map(normalizedText)
      .filter(Boolean)
      .slice(0, 20);
  }

  readAccountSnapshot() {
    const accountText = allVisible(SELECTOR_REGISTRY.accountType)
      .map(normalizedText)
      .join(" ");

    let balance = null;
    let balanceRaw = "";

    for (const element of allVisible(SELECTOR_REGISTRY.balance)) {
      const text = normalizedText(element);
      const value = parseNumericText(text);

      if (Number.isFinite(value)) {
        balance = value;
        balanceRaw = text;
        break;
      }
    }

    const combined = `${accountText} ${balanceRaw}`.trim();

    return {
      type: detectAccountTypeFromText(combined),
      currency: parseCurrency(combined),
      balance,
      raw: combined
    };
  }

  detectSymbol() {
    for (const element of allVisible(SELECTOR_REGISTRY.assetName)) {
      const value =
        element.getAttribute("data-symbol") ||
        element.getAttribute("title") ||
        element.getAttribute("aria-label") ||
        normalizedText(element);

      const symbol = normalizeSymbol(value);

      if (symbol.length >= 3) return symbol;
    }

    return "";
  }

  findAmountInput() {
    const candidates = allVisible(SELECTOR_REGISTRY.amountInputs);

    for (const item of candidates) {
      if (item instanceof HTMLInputElement || item instanceof HTMLTextAreaElement) {
        return item;
      }

      const nested = item.querySelector?.("input, textarea");

      if (nested && visibleElement(nested)) return nested;
    }

    return null;
  }

  findExpiryInput() {
    const candidates = allVisible(SELECTOR_REGISTRY.expiryInputs);

    for (const item of candidates) {
      if (item instanceof HTMLInputElement || item instanceof HTMLTextAreaElement) {
        return item;
      }

      const nested = item.querySelector?.("input, textarea");

      if (nested && visibleElement(nested)) return nested;
    }

    return null;
  }

  findDirectionButton(direction) {
    const selectors =
      direction === TRADE_DIRECTIONS.CALL
        ? SELECTOR_REGISTRY.callButtons
        : SELECTOR_REGISTRY.putButtons;

    const candidates = allVisible(selectors);

    const keywords =
      direction === TRADE_DIRECTIONS.CALL
        ? /call|up|higher|buy|خرید|بالا/i
        : /put|down|lower|sell|فروش|پایین/i;

    for (const candidate of candidates) {
      const text = normalizedText(candidate);
      const aria = candidate.getAttribute("aria-label") || "";
      const cls = candidate.getAttribute("class") || "";

      if (keywords.test(`${text} ${aria} ${cls}`)) {
        return candidate;
      }
    }

    return candidates[0] || null;
  }

  async emitState(status, message, details = {}) {
    if (!this.activeOrder) return;

    this.activeOrder.status = status;
    this.activeOrder.updatedAt = Date.now();

    await chrome.runtime.sendMessage(
      createMessage(MESSAGE_TYPES.TRADE_STATE, {
        orderId: this.activeOrder.orderId,
        status,
        updatedAt: Date.now(),
        message,
        details
      })
    );
  }

  async emitResult(result) {
    await chrome.runtime.sendMessage(
      createMessage(MESSAGE_TYPES.TRADE_RESULT, result)
    );
  }

  clearWatcher(orderId) {
    const timer = this.resultWatchers.get(orderId);

    if (timer) clearTimeout(timer);

    this.resultWatchers.delete(orderId);
  }
}

function sanitizeTradeRequest(request) {
  if (!request || typeof request !== "object") {
    throw new Error("درخواست معامله نامعتبر است");
  }

  const id = String(request.id || "").slice(0, 100);

  if (!id) throw new Error("شناسه سفارش خالی است");

  const direction = String(request.direction || "").toUpperCase();

  if (![TRADE_DIRECTIONS.CALL, TRADE_DIRECTIONS.PUT].includes(direction)) {
    throw new Error("جهت معامله نامعتبر است");
  }

  const amount = Number(request.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("مبلغ معامله نامعتبر است");
  }

  const expirySeconds = Number(request.expirySeconds);

  if (!Number.isFinite(expirySeconds) || expirySeconds <= 0) {
    throw new Error("زمان انقضا نامعتبر است");
  }

  const accountType = String(request.accountType || ACCOUNT_TYPES.UNKNOWN);

  if (![ACCOUNT_TYPES.DEMO, ACCOUNT_TYPES.REAL].includes(accountType)) {
    throw new Error("نوع حساب برای معامله باید Demo یا Real باشد");
  }

  return {
    id,
    createdAt: Number(request.createdAt) || Date.now(),
    accountType,
    accountId: String(request.accountId || "").slice(0, 100),
    currency: String(request.currency || "USD").slice(0, 20),
    platform: String(request.platform || "pocketoption").slice(0, 50),
    symbol: normalizeSymbol(request.symbol),
    direction,
    amount,
    expirySeconds,
    signalId: String(request.signalId || "").slice(0, 100),
    expectedPayoutPercent:
      Number.isFinite(Number(request.expectedPayoutPercent))
        ? Number(request.expectedPayoutPercent)
        : null
  };
}

function publicRequest(request) {
  return {
    id: request.id,
    accountType: request.accountType,
    symbol: request.symbol,
    direction: request.direction,
    amount: request.amount,
    expirySeconds: request.expirySeconds,
    signalId: request.signalId
  };
}

function formatAmount(amount) {
  const n = Number(amount);

  if (!Number.isFinite(n)) return "0";

  return Number(n.toFixed(2)).toString();
}

function formatExpiry(seconds) {
  const s = Math.max(1, Math.round(Number(seconds) || 60));

  if (s < 60) return `00:${String(s).padStart(2, "0")}`;

  const minutes = Math.floor(s / 60);
  const rem = s % 60;

  if (minutes < 60) {
    return `${String(minutes).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;

  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function symbolsEquivalent(a, b) {
  const x = normalizeSymbol(a).replace(/[/_.:-]/g, "");
  const y = normalizeSymbol(b).replace(/[/_.:-]/g, "");

  return x === y || x.includes(y) || y.includes(x);
}

function extractProfitFromText(text) {
  const raw = String(text || "");

  const signedMatches = raw.match(/[+-]\s*[$€£₽]?\s*\d+(?:[.,]\d+)?/g);

  if (signedMatches?.length) {
    const last = signedMatches.at(-1);
    const value = parseNumericText(last);

    if (Number.isFinite(value)) return value;
  }

  if (/win|profit|برد|سود/i.test(raw)) {
    const value = parseNumericText(raw);
    if (Number.isFinite(value)) return Math.abs(value);
  }

  if (/loss|lose|ضرر|باخت/i.test(raw)) {
    const value = parseNumericText(raw);
    if (Number.isFinite(value)) return -Math.abs(value);
  }

  if (/draw|return|برگشت|مساوی/i.test(raw)) {
    return 0;
  }

  return null;
}