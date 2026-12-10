import { APP, LIMITS, MESSAGE_TYPES } from "../shared/constants.js";
import { createDefaultState, createSessionState, structuredCloneSafe } from "../shared/defaults.js";
import { STORAGE_KEYS, makeAccountKey } from "../shared/storage-keys.js";
import { validateSettingsPatch } from "../shared/schema.js";
import { dateKey } from "../shared/time.js";
import { percentChange } from "../shared/math.js";
import { createMessage } from "../shared/messages.js";

export class StateStore {
  constructor(logger) {
    this.logger = logger;
    this.state = null;
    this.writeChain = Promise.resolve();
    this.subscribers = new Set();
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return this.getState();
    const existing = await chrome.storage.local.get(STORAGE_KEYS.STATE);
    const saved = existing?.[STORAGE_KEYS.STATE];

    if (saved && typeof saved === "object") {
      this.state = await this.normalizeState(saved);
    } else {
      this.state = createDefaultState();
      await this.persistNow();
    }

    this.initialized = true;
    return this.getState();
  }

  async normalizeState(saved) {
    const defaults = createDefaultState();
    const state = deepMerge(defaults, saved);

    state.meta.appVersion = APP.version;
    state.meta.storageVersion = Number(state.meta.storageVersion || 1);
    state.meta.updatedAt = Date.now();

    state.settings = deepMerge(defaults.settings, state.settings || {});
    state.runtime = deepMerge(defaults.runtime, state.runtime || {});
    state.diagnostics = Array.isArray(state.diagnostics) ? state.diagnostics.slice(-LIMITS.maxDiagnostics) : [];
    state.tradeHistory = Array.isArray(state.tradeHistory) ? state.tradeHistory.slice(-LIMITS.maxTradeHistory) : [];
    state.migrations = Array.isArray(state.migrations) ? state.migrations : [];

    return state;
  }

  getState() {
    return structuredCloneSafe(this.state || createDefaultState());
  }

  getUnsafeStateRef() {
    return this.state;
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  async update(mutator, reason = "update") {
    await this.init();

    this.writeChain = this.writeChain.then(async () => {
      const beforeVersion = this.state.meta.updatedAt;
      const result = await mutator(this.state);

      this.state.meta.appVersion = APP.version;
      this.state.meta.updatedAt = Date.now();
      this.trimState();

      await this.persistNow();
      this.notify(reason, beforeVersion);

      return result;
    });

    return this.writeChain;
  }

  async replaceAll(nextState, reason = "replaceAll") {
    this.writeChain = this.writeChain.then(async () => {
      this.state = await this.normalizeState(nextState);
      this.state.meta.updatedAt = Date.now();
      this.trimState();
      await this.persistNow();
      this.notify(reason, 0);
      return this.getState();
    });

    return this.writeChain;
  }

  async resetAll() {
    const fresh = createDefaultState();
    await chrome.storage.local.clear();
    this.state = fresh;
    await this.persistNow();
    this.notify("resetAll", 0);
    return this.getState();
  }

  async updateSettings(patch) {
    const cleanPatch = validateSettingsPatch(patch);

    return this.update((state) => {
      state.settings = {
        ...state.settings,
        ...cleanPatch
      };

      if (state.settings.minAmount > state.settings.maxAmount) {
        state.settings.maxAmount = state.settings.minAmount;
      }

      if (state.settings.baseAmount < state.settings.minAmount) {
        state.settings.baseAmount = state.settings.minAmount;
      }

      if (state.settings.baseAmount > state.settings.maxAmount) {
        state.settings.baseAmount = state.settings.maxAmount;
      }

      return state.settings;
    }, "updateSettings");
  }

  async setPaused(paused, reason = "") {
    return this.update((state) => {
      state.runtime.paused = Boolean(paused);
      state.runtime.pauseReason = Boolean(paused) ? String(reason || "manual") : "";
      return state.runtime.paused;
    }, "setPaused");
  }

  async setRealTradingUnlocked(unlocked) {
    return this.update((state) => {
      state.settings.realTradingUnlocked = Boolean(unlocked);
      return state.settings.realTradingUnlocked;
    }, "setRealTradingUnlocked");
  }

  async resetSession() {
    return this.update((state) => {
      const account = state.runtime.currentAccount;
      const key = this.makeCurrentAccountKey(state);
      const today = dateKey(Date.now(), state.settings.timezone);
      state.runtime.session = createSessionState(today, key, account.balance);
      state.runtime.cooldown = { until: 0, reason: "" };
      state.runtime.lastBlockReason = "NONE";
      return state.runtime.session;
    }, "resetSession");
  }

  async resetMartingale() {
    return this.update((state) => {
      state.runtime.martingale = {
        active: false,
        step: 0,
        baseAmount: 0,
        nextAmount: 0,
        accumulatedLoss: 0,
        chainId: "",
        startedAt: 0,
        lastUpdatedAt: Date.now()
      };
      return state.runtime.martingale;
    }, "resetMartingale");
  }

  async addDiagnostic(entry) {
    return this.update((state) => {
      state.diagnostics.push({
        id: entry.id || `diag_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        ts: entry.ts || Date.now(),
        level: entry.level || "INFO",
        scope: entry.scope || "unknown",
        message: String(entry.message || ""),
        data: entry.data || {}
      });
      state.diagnostics = state.diagnostics.slice(-LIMITS.maxDiagnostics);
    }, "addDiagnostic");
  }

  async updateRuntime(patch, reason = "updateRuntime") {
    return this.update((state) => {
      state.runtime = deepMerge(state.runtime, patch);
      this.ensureSessionForCurrentAccount(state);
      return state.runtime;
    }, reason);
  }

  async recordTradeState(tradeState) {
    return this.update((state) => {
      state.runtime.activeOrder = {
        ...(state.runtime.activeOrder || {}),
        ...tradeState,
        updatedAt: tradeState.updatedAt || Date.now()
      };
      return state.runtime.activeOrder;
    }, "recordTradeState");
  }

  async recordTradeResult(result) {
    return this.update((state) => {
      const session = state.runtime.session;
      const profit = Number(result.profit || 0);

      session.trades += 1;
      session.currentBalance = Number.isFinite(result.balanceAfter) ? result.balanceAfter : session.currentBalance;
      session.realizedPnl += profit;
      session.realizedPnlPercent = percentChange(session.startBalance, session.currentBalance);

      if (result.result === "WIN") {
        session.wins += 1;
        session.consecutiveWins += 1;
        session.consecutiveLosses = 0;
      } else if (result.result === "LOSS") {
        session.losses += 1;
        session.consecutiveLosses += 1;
        session.consecutiveWins = 0;
      } else {
        session.draws += 1;
      }

      session.lastResultAt = result.settledAt || Date.now();

      state.tradeHistory.push({
        ...result,
        accountType: state.runtime.currentAccount.type,
        accountId: state.runtime.currentAccount.id,
        symbol: state.runtime.currentMarket.symbol,
        timeframeSeconds: state.runtime.currentMarket.timeframeSeconds
      });
      state.tradeHistory = state.tradeHistory.slice(-LIMITS.maxTradeHistory);

      this.updateMartingaleAfterResult(state, result);

      state.runtime.activeOrder = null;

      return session;
    }, "recordTradeResult");
  }

  updateMartingaleAfterResult(state, result) {
    const mg = state.runtime.martingale;
    const settings = state.settings;

    if (!settings.martingaleEnabled) {
      mg.active = false;
      mg.step = 0;
      mg.nextAmount = 0;
      mg.accumulatedLoss = 0;
      mg.lastUpdatedAt = Date.now();
      return;
    }

    if (result.result === "WIN") {
      mg.active = false;
      mg.step = 0;
      mg.baseAmount = 0;
      mg.nextAmount = 0;
      mg.accumulatedLoss = 0;
      mg.chainId = "";
      mg.lastUpdatedAt = Date.now();
      return;
    }

    if (result.result === "DRAW" && !settings.martingaleResetOnDraw) {
      mg.lastUpdatedAt = Date.now();
      return;
    }

    if (result.result === "DRAW" && settings.martingaleResetOnDraw) {
      mg.active = false;
      mg.step = 0;
      mg.nextAmount = 0;
      mg.accumulatedLoss = 0;
      mg.lastUpdatedAt = Date.now();
      return;
    }

    if (result.result === "LOSS") {
      const lossAmount = Math.abs(Number(result.amount || 0));
      if (!mg.active) {
        mg.active = true;
        mg.step = 1;
        mg.baseAmount = lossAmount || settings.baseAmount;
        mg.accumulatedLoss = lossAmount;
        mg.chainId = `mg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        mg.startedAt = Date.now();
      } else {
        mg.step += 1;
        mg.accumulatedLoss += lossAmount;
      }

      if (mg.step > settings.martingaleMaxSteps) {
        mg.active = false;
        mg.step = 0;
        mg.nextAmount = 0;
      } else {
        mg.nextAmount = Math.min(settings.maxAmount, mg.baseAmount * Math.pow(settings.martingaleMultiplier, mg.step));
      }
      mg.lastUpdatedAt = Date.now();
    }
  }

  ensureSessionForCurrentAccount(state) {
    const account = state.runtime.currentAccount;
    const today = dateKey(Date.now(), state.settings.timezone);
    const accountKey = this.makeCurrentAccountKey(state);

    if (!state.runtime.session?.dateKey || state.runtime.session.dateKey !== today || state.runtime.session.accountKey !== accountKey) {
      state.runtime.session = createSessionState(today, accountKey, account.balance);
    }
  }

  makeCurrentAccountKey(state) {
    const account = state.runtime.currentAccount;
    const today = dateKey(Date.now(), state.settings.timezone);
    return makeAccountKey(
      state.runtime.activePlatform,
      account.type,
      account.id || account.rawLabel || "default",
      account.currency || state.settings.currency,
      today
    );
  }

  trimState() {
    if (!this.state) return;
    this.state.diagnostics = (this.state.diagnostics || []).slice(-LIMITS.maxDiagnostics);
    this.state.tradeHistory = (this.state.tradeHistory || []).slice(-LIMITS.maxTradeHistory);
  }

  async persistNow() {
    await chrome.storage.local.set({
      [STORAGE_KEYS.STATE]: this.state
    });
  }

  notify(reason, previousUpdatedAt) {
    const snapshot = this.getState();

    for (const fn of this.subscribers) {
      try {
        fn(snapshot, reason, previousUpdatedAt);
      } catch (error) {
        this.logger?.warn?.("state subscriber failed", { error: error?.message || String(error) });
      }
    }

    chrome.runtime
      .sendMessage(createMessage(MESSAGE_TYPES.STATE_CHANGED, { state: snapshot, reason }))
      .catch(() => {});
  }
}

export function deepMerge(base, patch) {
  if (!patch || typeof patch !== "object") return structuredCloneSafe(base);
  if (Array.isArray(base) || Array.isArray(patch)) return structuredCloneSafe(patch);

  const out = structuredCloneSafe(base || {});
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = structuredCloneSafe(value);
    }
  }
  return out;
}