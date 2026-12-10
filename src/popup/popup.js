import { ACCOUNT_TYPES, APP, MESSAGE_TYPES, PLATFORMS } from "../shared/constants.js";
import { createMessage, isExtensionMessage } from "../shared/messages.js";

const FIELD_IDS = [
  "autoTradeEnabled",
  "demoTradingEnabled",
  "realTradingEnabled",
  "paperTradingEnabled",
  "baseAmount",
  "minAmount",
  "maxAmount",
  "riskPerTradePercent",
  "maxDailyLossPercent",
  "maxConsecutiveLosses",
  "confidenceThreshold",
  "minSignalScore",
  "minPayoutPercent",
  "timeframeSeconds",
  "expirySeconds",
  "signalIntervalMs",
  "autoExpiryEnabled",
  "tradeOnNewCandleOnly",
  "rejectDataGaps",
  "martingaleEnabled",
  "martingaleRequireFinanceableChain",
  "martingaleMultiplier",
  "martingaleMaxSteps",
  "overlayEnabled",
  "soundEnabled",
  "diagnosticsEnabled",
  "debugMode"
];

const NUMERIC_FIELDS = new Set([
  "baseAmount",
  "minAmount",
  "maxAmount",
  "riskPerTradePercent",
  "maxDailyLossPercent",
  "maxConsecutiveLosses",
  "confidenceThreshold",
  "minSignalScore",
  "minPayoutPercent",
  "timeframeSeconds",
  "expirySeconds",
  "signalIntervalMs",
  "martingaleMultiplier",
  "martingaleMaxSteps"
]);

const INTEGER_FIELDS = new Set([
  "maxConsecutiveLosses",
  "confidenceThreshold",
  "minSignalScore",
  "minPayoutPercent",
  "timeframeSeconds",
  "expirySeconds",
  "signalIntervalMs",
  "martingaleMaxSteps"
]);

let currentState = null;
let activeTabStatus = null;
let refreshTimer = null;
let destroyed = false;
let isSaving = false;

document.addEventListener("DOMContentLoaded", init, { once: true });
window.addEventListener("unload", destroy, { once: true });

async function init() {
  bindEvents();
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  await refresh({ silent: false, preserveDirtyFields: false });

  refreshTimer = setInterval(() => {
    refresh({ silent: true, preserveDirtyFields: true });
  }, 2000);
}

function destroy() {
  destroyed = true;
  if (refreshTimer) clearInterval(refreshTimer);
  chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
}

function handleRuntimeMessage(message) {
  if (!isExtensionMessage(message)) return false;

  if (message.type === MESSAGE_TYPES.STATE_CHANGED) {
    currentState = message.payload?.state || currentState;
    render({ preserveDirtyFields: true });
  }

  return false;
}

function bindEvents() {
  bindButton("saveBtn", saveSettings);
  bindButton("refreshBtn", () => refresh({ silent: false, preserveDirtyFields: false }));
  bindButton("pauseBtn", togglePause);
  bindButton("emergencyBtn", emergencyStop);
  bindButton("unlockRealBtn", toggleRealUnlock);
  bindButton("resetSessionBtn", resetSession);
  bindButton("resetMartingaleBtn", resetMartingale);
  bindButton("resetAllBtn", resetAll);

  for (const id of FIELD_IDS) {
    const element = byId(id);
    if (!element) continue;

    element.addEventListener("input", () => {
      element.dataset.dirty = "1";
    });

    element.addEventListener("change", () => {
      element.dataset.dirty = "1";
    });
  }
}

function bindButton(id, handler) {
  const button = byId(id);
  if (!button) return;

  button.addEventListener("click", async (event) => {
    event.preventDefault();

    try {
      await handler();
    } catch (error) {
      alert(error?.message || String(error));
    }
  });
}

async function refresh(options = {}) {
  if (destroyed) return;

  const silent = Boolean(options.silent);

  try {
    const [stateResponse, tabResponse] = await Promise.all([
      send(MESSAGE_TYPES.GET_STATE, {}),
      send(MESSAGE_TYPES.GET_ACTIVE_TAB_STATUS, {})
    ]);

    if (stateResponse?.ok) currentState = stateResponse.state;
    else if (!silent) throw new Error(stateResponse?.error || "دریافت وضعیت افزونه ناموفق بود");

    if (tabResponse?.ok) activeTabStatus = tabResponse;

    render({
      preserveDirtyFields: Boolean(options.preserveDirtyFields)
    });
  } catch (error) {
    if (!silent) alert(error?.message || String(error));
    setText("connection", "خطای اتصال");
    setStatusDot("bad");
  }
}

function render(options = {}) {
  if (!currentState) return;

  const state = currentState;
  const settings = state.settings || {};
  const runtime = state.runtime || {};
  const session = runtime.session || {};
  const account = runtime.currentAccount || {};
  const market = runtime.currentMarket || {};
  const martingale = runtime.martingale || {};
  const platform = runtime.activePlatform || activeTabStatus?.tab?.platform || PLATFORMS.UNKNOWN;

  setText("subtitle", `نسخه ${state.meta?.appVersion || APP.version}`);
  setText("platform", platformLabel(platform));
  setText("connection", runtime.bridgeConnected ? "متصل" : "نامتصل");
  setText("account", accountLabel(account.type));
  setText("balance", money(account.balance, account.currency || settings.currency));
  setText("symbol", market.symbol || "-");
  setText("payout", percent(account.payoutPercent));

  setStatusDot(statusTone(runtime, account, platform));

  const pauseBtn = byId("pauseBtn");
  if (pauseBtn) pauseBtn.textContent = runtime.paused ? "ادامه فعالیت" : "توقف";

  const realWarning = byId("realWarning");
  if (realWarning) {
    realWarning.hidden = !(settings.realTradingEnabled && settings.realTradingUnlocked);
  }

  setText("realLockText", settings.realTradingUnlocked ? "قفل Real باز است" : "Real قفل است");

  const unlockRealBtn = byId("unlockRealBtn");
  if (unlockRealBtn) {
    unlockRealBtn.textContent = settings.realTradingUnlocked ? "قفل‌کردن Real" : "فعال‌سازی Real";
  }

  for (const id of FIELD_IDS) {
    const element = byId(id);
    if (!element) continue;

    if (options.preserveDirtyFields && element.dataset.dirty === "1") continue;

    if (element.type === "checkbox") element.checked = Boolean(settings[id]);
    else element.value = settings[id] ?? "";

    element.dataset.dirty = "0";
  }

  setText("trades", session.trades ?? 0);
  setText("wins", session.wins ?? 0);
  setText("losses", session.losses ?? 0);
  setText("draws", session.draws ?? 0);
  setText("pnl", money(session.realizedPnl, account.currency || settings.currency));
  setText("lossStreak", session.consecutiveLosses ?? 0);

  setText(
    "martingaleState",
    martingale.active
      ? `active=true | step=${martingale.step} | next=${martingale.nextAmount} | loss=${martingale.accumulatedLoss}`
      : "active=false"
  );

  renderDiagnostics(state.diagnostics || []);
}

async function saveSettings() {
  if (isSaving) return;

  isSaving = true;

  const button = byId("saveBtn");
  const original = button?.textContent || "ذخیره تنظیمات";

  if (button) {
    button.disabled = true;
    button.textContent = "در حال ذخیره...";
  }

  try {
    const patch = collectSettingsPatch();
    const response = await send(MESSAGE_TYPES.UPDATE_SETTINGS, { patch }, 8000);

    if (!response?.ok) {
      throw new Error(response?.error || "ذخیره تنظیمات ناموفق بود");
    }

    for (const id of FIELD_IDS) {
      const element = byId(id);
      if (element) element.dataset.dirty = "0";
    }

    await refresh({ silent: true, preserveDirtyFields: false });

    if (button) button.textContent = "ذخیره شد";

    setTimeout(() => {
      if (button) button.textContent = original;
    }, 900);
  } catch (error) {
    if (button) button.textContent = original;
    throw error;
  } finally {
    isSaving = false;
    if (button) button.disabled = false;
  }
}

function collectSettingsPatch() {
  const patch = {};

  for (const id of FIELD_IDS) {
    const element = byId(id);
    if (!element) continue;

    if (element.type === "checkbox") {
      patch[id] = Boolean(element.checked);
      continue;
    }

    if (NUMERIC_FIELDS.has(id)) {
      const value = Number(String(element.value).trim());

      if (!Number.isFinite(value)) throw new Error(`${id} عدد معتبر نیست`);
      if (INTEGER_FIELDS.has(id) && !Number.isInteger(value)) throw new Error(`${id} باید عدد صحیح باشد`);

      patch[id] = value;
      continue;
    }

    patch[id] = String(element.value || "");
  }

  if (patch.minAmount <= 0) throw new Error("حداقل مبلغ باید بیشتر از صفر باشد");
  if (patch.maxAmount < patch.minAmount) throw new Error("حداکثر مبلغ نمی‌تواند کمتر از حداقل مبلغ باشد");
  if (patch.baseAmount < patch.minAmount || patch.baseAmount > patch.maxAmount) throw new Error("مبلغ پایه باید بین حداقل و حداکثر باشد");

  return patch;
}

async function togglePause() {
  const paused = Boolean(currentState?.runtime?.paused);

  const response = await send(MESSAGE_TYPES.SET_PAUSED, {
    paused: !paused,
    reason: !paused ? "popup_manual_pause" : ""
  });

  if (!response?.ok) throw new Error(response?.error || "تغییر وضعیت توقف ناموفق بود");

  await refresh({ silent: true, preserveDirtyFields: true });
}

async function emergencyStop() {
  const response = await send(MESSAGE_TYPES.SET_PAUSED, {
    paused: true,
    reason: "popup_emergency_stop"
  });

  if (!response?.ok) throw new Error(response?.error || "توقف اضطراری ناموفق بود");

  await refresh({ silent: true, preserveDirtyFields: true });
}

async function toggleRealUnlock() {
  const unlocked = Boolean(currentState?.settings?.realTradingUnlocked);

  if (!unlocked) {
    const confirm1 = window.confirm("با بازکردن قفل Real، افزونه می‌تواند روی حساب واقعی معامله کند. قبول داری؟");
    if (!confirm1) return;

    const confirm2 = window.prompt("برای تأیید نهایی عبارت REAL را وارد کن:");
    if (String(confirm2 || "").trim().toUpperCase() !== "REAL") {
      throw new Error("تأیید Real انجام نشد");
    }
  }

  const response = await send(MESSAGE_TYPES.SET_REAL_TRADING_UNLOCKED, {
    unlocked: !unlocked
  });

  if (!response?.ok) throw new Error(response?.error || "تغییر قفل Real ناموفق بود");

  await refresh({ silent: true, preserveDirtyFields: true });
}

async function resetSession() {
  if (!window.confirm("آمار سشن پاک شود؟")) return;

  const response = await send(MESSAGE_TYPES.RESET_SESSION, {});
  if (!response?.ok) throw new Error(response?.error || "ریست سشن ناموفق بود");

  await refresh({ silent: true, preserveDirtyFields: true });
}

async function resetMartingale() {
  if (!window.confirm("مارتینگل ریست شود؟")) return;

  const response = await send(MESSAGE_TYPES.RESET_MARTINGALE, {});
  if (!response?.ok) throw new Error(response?.error || "ریست مارتینگل ناموفق بود");

  await refresh({ silent: true, preserveDirtyFields: true });
}

async function resetAll() {
  if (!window.confirm("همه تنظیمات و آمار پاک شود؟")) return;

  const text = window.prompt("برای تأیید RESET را وارد کن:");
  if (String(text || "").trim().toUpperCase() !== "RESET") return;

  const response = await send(MESSAGE_TYPES.RESET_ALL, {});
  if (!response?.ok) throw new Error(response?.error || "ریست کامل ناموفق بود");

  await refresh({ silent: false, preserveDirtyFields: false });
}

async function send(type, payload = {}, timeoutMs = 5000) {
  const message = createMessage(type, payload, {
    source: "popup",
    ts: Date.now()
  });

  return Promise.race([
    chrome.runtime.sendMessage(message),
    new Promise((resolve) => {
      setTimeout(() => {
        resolve({
          ok: false,
          error: "Service worker پاسخ نداد. در chrome://extensions خطاهای افزونه را بررسی کن."
        });
      }, timeoutMs);
    })
  ]).catch((error) => ({
    ok: false,
    error: error?.message || String(error)
  }));
}

function renderDiagnostics(items) {
  const root = byId("diagnostics");
  if (!root) return;

  const diagnostics = Array.isArray(items) ? items.slice(-15).reverse() : [];

  if (!diagnostics.length) {
    root.innerHTML = `<div class="diag INFO"><span class="level">INFO</span><span>خطایی ثبت نشده است</span></div>`;
    return;
  }

  root.innerHTML = diagnostics.map((item) => `
    <div class="diag ${escapeHtml(item.level || "INFO")}">
      <span class="level">${escapeHtml(item.level || "INFO")}</span>
      <span>${escapeHtml(item.message || "")}</span>
      <small>${new Date(item.ts || Date.now()).toLocaleTimeString("fa-IR")}</small>
    </div>
  `).join("");
}

function statusTone(runtime, account, platform) {
  if (runtime.paused) return "bad";
  if (platform === PLATFORMS.UNKNOWN) return "warn";
  if (!runtime.bridgeConnected) return "warn";
  if (account.type === ACCOUNT_TYPES.UNKNOWN) return "warn";
  if (runtime.selectorHealth?.status === "BROKEN") return "bad";
  return "good";
}

function platformLabel(value) {
  if (value === PLATFORMS.TRADING_VIEW) return "TradingView";
  if (value === PLATFORMS.POCKET_OPTION) return "Pocket Option";
  return "نامشخص";
}

function accountLabel(value) {
  if (value === ACCOUNT_TYPES.DEMO) return "Demo";
  if (value === ACCOUNT_TYPES.REAL) return "Real";
  return "نامشخص";
}

function money(value, currency = "USD") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return `${number.toFixed(2)} ${String(currency || "").toUpperCase()}`.trim();
}

function percent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return `${number.toFixed(0)}%`;
}

function setStatusDot(tone) {
  const dot = byId("statusDot");
  if (dot) dot.className = `status-dot ${tone}`;
}

function setText(id, value) {
  const element = byId(id);
  if (element) element.textContent = String(value ?? "");
}

function byId(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}