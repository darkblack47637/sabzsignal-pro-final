import { ACCOUNT_TYPES, MESSAGE_TYPES, ORDER_STATUS, RISK_BLOCK_REASONS } from "../shared/constants.js";
import { createMessage } from "../shared/messages.js";
import { formatDurationFa } from "../shared/time.js";

export class OverlayController {
  constructor(options = {}) {
    this.platform = options.platform || "unknown";
    this.stateProvider = options.stateProvider || (() => null);
    this.sendRuntime = options.sendRuntime || defaultSendRuntime;
    this.root = null;
    this.shadow = null;
    this.collapsed = false;
    this.visible = true;
    this.renderTimer = null;
    this.lastStateHash = "";
    this.position = loadPosition();
    this.drag = null;
  }

  start() {
    if (this.root) return;

    this.root = document.createElement("div");
    this.root.id = "ssp3-overlay-host";
    this.root.setAttribute("data-ssp3", "overlay-host");

    this.shadow = this.root.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = getShadowCss();

    const container = document.createElement("div");
    container.id = "ssp3-overlay";
    container.className = "ssp3-overlay";

    this.shadow.appendChild(style);
    this.shadow.appendChild(container);

    const mount = () => {
      if (!document.documentElement.contains(this.root)) {
        document.documentElement.appendChild(this.root);
      }

      this.applyPosition();
      this.render(true);
    };

    if (document.documentElement) mount();
    else document.addEventListener("DOMContentLoaded", mount, { once: true });

    this.renderTimer = setInterval(() => this.render(false), 1000);
    window.addEventListener("resize", () => this.keepInsideViewport());
  }

  stop() {
    clearInterval(this.renderTimer);
    this.renderTimer = null;
    this.root?.remove();
    this.root = null;
    this.shadow = null;
  }

  applyPosition() {
    if (!this.root) return;

    this.root.style.position = "fixed";
    this.root.style.left = `${this.position.x}px`;
    this.root.style.top = `${this.position.y}px`;
    this.root.style.right = "auto";
    this.root.style.zIndex = "2147483647";
    this.root.style.pointerEvents = "none";
  }

  keepInsideViewport() {
    const width = this.collapsed ? 160 : 330;
    const height = this.collapsed ? 60 : 620;

    this.position.x = Math.max(8, Math.min(window.innerWidth - width - 8, this.position.x));
    this.position.y = Math.max(8, Math.min(window.innerHeight - 60, this.position.y));

    savePosition(this.position);
    this.applyPosition();
  }

  render(force = false) {
    if (!this.shadow) return;

    const state = this.stateProvider() || {};
    const settings = state.settings || {};
    const runtime = state.runtime || {};
    const session = runtime.session || {};
    const account = runtime.currentAccount || {};
    const market = runtime.currentMarket || {};
    const signal = runtime.activeSignal || null;
    const order = runtime.activeOrder || null;

    if (settings.overlayEnabled === false || !this.visible) {
      const container = this.shadow.getElementById("ssp3-overlay");
      if (container) container.innerHTML = "";
      return;
    }

    const stateHash = JSON.stringify({
      p: runtime.paused,
      pr: runtime.pauseReason,
      lb: runtime.lastBlockReason,
      ac: account.type,
      ab: account.balance,
      ap: account.payoutPercent,
      s: market.symbol,
      px: market.price,
      tf: market.timeframeSeconds,
      ds: market.dataStatus,
      sig: signal ? [signal.action, signal.score, signal.confidence, signal.marketRegime] : null,
      o: order ? [order.status, order.direction, order.amount, order.expirySeconds] : null,
      tr: [session.trades, session.wins, session.losses, session.draws, session.realizedPnl],
      mg: runtime.martingale,
      cd: runtime.cooldown,
      c: this.collapsed
    });

    if (!force && stateHash === this.lastStateHash) return;
    this.lastStateHash = stateHash;

    const container = this.shadow.getElementById("ssp3-overlay");
    if (!container) return;

    container.className = `ssp3-overlay ${this.collapsed ? "is-collapsed" : ""}`;
    container.innerHTML = this.collapsed
      ? this.renderCollapsed(runtime, signal, order)
      : this.renderExpanded({ settings, runtime, session, account, market, signal, order });

    this.bindEvents();
  }

  renderCollapsed(runtime, signal, order) {
    const statusClass = runtime.paused ? "bad" : order ? "warn" : signal?.action && signal.action !== "WAIT" ? "good" : "neutral";
    const label = runtime.paused ? "متوقف" : order ? "معامله فعال" : signal?.action && signal.action !== "WAIT" ? signal.action : "در انتظار";

    return `
      <button class="ssp3-mini ${statusClass}" data-action="expand" data-drag-handle="1" title="SabzSignal Pro">
        <span class="dot"></span>
        <span>${escapeHtml(label)}</span>
      </button>
    `;
  }

  renderExpanded(ctx) {
    const { settings, runtime, session, account, market, signal, order } = ctx;

    const paused = Boolean(runtime.paused);
    const accountClass = account.type === ACCOUNT_TYPES.REAL ? "bad" : account.type === ACCOUNT_TYPES.DEMO ? "good" : "warn";
    const autoTradeClass = settings.autoTradeEnabled ? "good" : "bad";
    const realClass = settings.realTradingEnabled && settings.realTradingUnlocked ? "bad" : settings.realTradingEnabled ? "warn" : "neutral";
    const signalClass = signal?.action === "CALL" ? "good" : signal?.action === "PUT" ? "bad" : "neutral";
    const orderClass = order?.status === ORDER_STATUS.WAITING_RESULT || order?.status === ORDER_STATUS.ORDER_CONFIRMED ? "warn" : order?.status === ORDER_STATUS.FAILED ? "bad" : order ? "neutral" : "good";

    const cooldownRemaining = runtime.cooldown?.until && runtime.cooldown.until > Date.now()
      ? Math.ceil((runtime.cooldown.until - Date.now()) / 1000)
      : 0;

    return `
      <div class="ssp3-card">
        <div class="ssp3-header" data-drag-handle="1" title="برای جابه‌جایی بکش">
          <div>
            <div class="ssp3-title">SabzSignal Pro 3.0</div>
            <div class="ssp3-subtitle">${escapeHtml(this.platform)} · ${new Date().toLocaleTimeString("fa-IR")}</div>
          </div>
          <div class="ssp3-header-actions">
            <button class="ssp3-icon-btn" data-action="toggle-pause" title="${paused ? "ادامه" : "توقف"}">${paused ? "▶" : "⏸"}</button>
            <button class="ssp3-icon-btn danger" data-action="emergency-stop" title="توقف اضطراری">■</button>
            <button class="ssp3-icon-btn" data-action="collapse" title="کوچک کردن">−</button>
          </div>
        </div>

        <div class="ssp3-grid">
          ${metric("وضعیت", paused ? "متوقف" : "فعال", paused ? "bad" : "good")}
          ${metric("Auto", settings.autoTradeEnabled ? "روشن" : "خاموش", autoTradeClass)}
          ${metric("Real", settings.realTradingUnlocked ? "Unlocked" : "Locked", realClass)}
          ${metric("حساب", accountLabel(account), accountClass)}
          ${metric("موجودی", money(account.balance, account.currency), "neutral")}
          ${metric("Payout", percent(account.payoutPercent), account.payoutPercent >= settings.minPayoutPercent ? "good" : "warn")}
        </div>

        <div class="ssp3-section">
          <div class="ssp3-section-title">بازار</div>
          ${row("نماد", market.symbol || "نامشخص")}
          ${row("قیمت", numberText(market.price))}
          ${row("تایم‌فریم", formatDurationFa(market.timeframeSeconds || settings.timeframeSeconds || 60))}
          ${row("داده", market.dataStatus || "نامشخص", market.dataStatus === "OK" ? "good-text" : "warn-text")}
        </div>

        <div class="ssp3-section">
          <div class="ssp3-section-title">سیگنال</div>
          <div class="ssp3-signal ${signalClass}">
            <div class="ssp3-signal-action">${escapeHtml(signal?.action || "WAIT")}</div>
            <div class="ssp3-signal-score">
              <span>Score: ${numberText(signal?.score)}</span>
              <span>Confidence: ${numberText(signal?.confidence)}</span>
            </div>
          </div>
          ${row("رژیم بازار", signal?.marketRegime || "UNKNOWN")}
          <div class="ssp3-reasons">${(signal?.reasons || []).slice(0, 4).map((r) => `<span>${escapeHtml(r)}</span>`).join("")}</div>
        </div>

        <div class="ssp3-section">
          <div class="ssp3-section-title">معامله</div>
          <div class="ssp3-order ${orderClass}">
            ${
              order
                ? `${row("وضعیت", order.status || "PREPARING")}
                   ${row("جهت / مبلغ", `${order.direction || ""} · ${money(order.amount, order.currency || account.currency)}`)}
                   ${row("انقضا", formatDurationFa(order.expirySeconds || 0))}`
                : `<div class="ssp3-empty">سفارش فعالی وجود ندارد</div>`
            }
          </div>
        </div>

        <div class="ssp3-grid small">
          ${metric("Trades", session.trades ?? 0, "neutral")}
          ${metric("Wins", session.wins ?? 0, "good")}
          ${metric("Losses", session.losses ?? 0, "bad")}
          ${metric("Draws", session.draws ?? 0, "neutral")}
          ${metric("PnL", money(session.realizedPnl, account.currency), session.realizedPnl >= 0 ? "good" : "bad")}
          ${metric("L-Streak", session.consecutiveLosses ?? 0, session.consecutiveLosses > 0 ? "bad" : "good")}
        </div>

        <div class="ssp3-section">
          ${row("مارتینگل", runtime.martingale?.active ? `Step ${runtime.martingale.step} · Next ${numberText(runtime.martingale.nextAmount)}` : "غیرفعال")}
          ${row("Cooldown", cooldownRemaining ? `${cooldownRemaining}s` : "ندارد")}
          ${row("Block", runtime.lastBlockReason || "NONE", runtime.lastBlockReason && runtime.lastBlockReason !== RISK_BLOCK_REASONS.NONE ? "warn-text" : "good-text")}
        </div>

        <div class="ssp3-actions">
          <button data-action="reset-session">ریست سشن</button>
          <button data-action="reset-martingale">ریست مارتینگل</button>
          <button data-action="unlock-real" class="danger-soft">فعال‌سازی Real</button>
        </div>
      </div>
    `;
  }

  bindEvents() {
    if (!this.shadow) return;

    for (const button of this.shadow.querySelectorAll("[data-action]")) {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        await this.handleAction(button.getAttribute("data-action"));
      });
    }

    for (const handle of this.shadow.querySelectorAll("[data-drag-handle='1']")) {
      handle.addEventListener("pointerdown", (event) => this.startDrag(event));
    }
  }

  startDrag(event) {
    if (event.button !== 0) return;

    if (event.target?.closest?.("button[data-action]")) return;

    event.preventDefault();

    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: this.position.x,
      originY: this.position.y
    };

    const move = (e) => this.moveDrag(e);
    const up = (e) => {
      this.endDrag(e);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };

    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
  }

  moveDrag(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;

    this.position.x = this.drag.originX + event.clientX - this.drag.startX;
    this.position.y = this.drag.originY + event.clientY - this.drag.startY;

    this.keepInsideViewport();
  }

  endDrag(event) {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;

    this.drag = null;
    savePosition(this.position);
  }

  async handleAction(action) {
    if (action === "collapse") {
      this.collapsed = true;
      this.render(true);
      return;
    }

    if (action === "expand") {
      this.collapsed = false;
      this.render(true);
      return;
    }

    if (action === "toggle-pause") {
      const state = this.stateProvider() || {};
      const paused = Boolean(state.runtime?.paused);

      await this.sendRuntime(MESSAGE_TYPES.SET_PAUSED, {
        paused: !paused,
        reason: !paused ? "overlay_manual_pause" : ""
      });

      return;
    }

    if (action === "emergency-stop") {
      await this.sendRuntime(MESSAGE_TYPES.SET_PAUSED, {
        paused: true,
        reason: "emergency_stop"
      });

      return;
    }

    if (action === "reset-session") {
      await this.sendRuntime(MESSAGE_TYPES.RESET_SESSION, {});
      return;
    }

    if (action === "reset-martingale") {
      await this.sendRuntime(MESSAGE_TYPES.RESET_MARTINGALE, {});
      return;
    }

    if (action === "unlock-real") {
      const confirmed = window.confirm("فعال‌سازی حساب Real یعنی افزونه اجازه دارد روی حساب واقعی معامله بزند. تأیید می‌کنی؟");
      if (!confirmed) return;

      await this.sendRuntime(MESSAGE_TYPES.SET_REAL_TRADING_UNLOCKED, {
        unlocked: true
      });
    }
  }
}

async function defaultSendRuntime(type, payload) {
  return chrome.runtime.sendMessage(createMessage(type, payload));
}

function loadPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem("ssp3-overlay-position") || "null");

    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      return saved;
    }
  } catch {
    // ignore
  }

  return {
    x: Math.max(8, window.innerWidth - 350),
    y: 160
  };
}

function savePosition(position) {
  try {
    localStorage.setItem("ssp3-overlay-position", JSON.stringify(position));
  } catch {
    // ignore
  }
}

function metric(label, value, tone = "neutral") {
  return `
    <div class="ssp3-metric ${tone}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(String(value ?? "-"))}</strong>
    </div>
  `;
}

function row(label, value, cls = "") {
  return `
    <div class="ssp3-row">
      <span>${escapeHtml(label)}</span>
      <strong class="${escapeHtml(cls)}">${escapeHtml(String(value ?? "-"))}</strong>
    </div>
  `;
}

function accountLabel(account) {
  if (!account?.type || account.type === ACCOUNT_TYPES.UNKNOWN) return "نامشخص";
  return account.type === ACCOUNT_TYPES.REAL ? "Real" : "Demo";
}

function money(value, currency = "USD") {
  if (!Number.isFinite(Number(value))) return "-";
  return `${Number(value).toFixed(2)} ${currency || ""}`.trim();
}

function percent(value) {
  if (!Number.isFinite(Number(value))) return "-";
  return `${Number(value).toFixed(0)}%`;
}

function numberText(value) {
  if (!Number.isFinite(Number(value))) return "-";
  const number = Number(value);
  if (Math.abs(number) >= 100) return number.toFixed(2);
  if (Math.abs(number) >= 1) return number.toFixed(5);
  return number.toFixed(8);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getShadowCss() {
  return `
    :host {
      all: initial;
      font-family: Tahoma, Arial, sans-serif;
      direction: rtl;
    }

    .ssp3-overlay {
      color: #e5f4ec;
      font-family: Tahoma, Arial, sans-serif;
      direction: rtl;
      width: 320px;
      pointer-events: auto;
      user-select: none;
    }

    .ssp3-card {
      background: rgba(8, 17, 14, 0.94);
      border: 1px solid rgba(71, 255, 164, 0.24);
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.42);
      border-radius: 16px;
      overflow: hidden;
      backdrop-filter: blur(14px);
    }

    .ssp3-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px;
      background: linear-gradient(135deg, rgba(17, 120, 74, 0.35), rgba(11, 24, 20, 0.95));
      border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      cursor: move;
    }

    .ssp3-title {
      font-size: 14px;
      font-weight: 800;
      color: #7cffbd;
    }

    .ssp3-subtitle {
      margin-top: 3px;
      font-size: 11px;
      color: #a3b7ae;
      direction: ltr;
      text-align: right;
    }

    .ssp3-header-actions {
      display: flex;
      gap: 6px;
    }

    button {
      font-family: Tahoma, Arial, sans-serif;
      cursor: pointer;
    }

    .ssp3-icon-btn {
      width: 28px;
      height: 28px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #eafff4;
      background: rgba(255, 255, 255, 0.07);
      border-radius: 8px;
      font-size: 13px;
      cursor: pointer;
    }

    .ssp3-icon-btn.danger {
      color: #ffd2d2;
      background: rgba(255, 59, 59, 0.18);
      border-color: rgba(255, 59, 59, 0.35);
    }

    .ssp3-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      padding: 10px 12px 4px;
    }

    .ssp3-grid.small {
      grid-template-columns: repeat(3, 1fr);
      padding-top: 8px;
    }

    .ssp3-metric {
      min-width: 0;
      background: rgba(255, 255, 255, 0.055);
      border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 10px;
      padding: 7px;
    }

    .ssp3-metric span {
      display: block;
      font-size: 10px;
      color: #93a69d;
      white-space: nowrap;
    }

    .ssp3-metric strong {
      display: block;
      margin-top: 4px;
      font-size: 12px;
      color: #f2fff8;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      direction: ltr;
      text-align: right;
    }

    .ssp3-metric.good {
      border-color: rgba(75, 255, 162, 0.28);
      background: rgba(38, 194, 116, 0.10);
    }

    .ssp3-metric.bad {
      border-color: rgba(255, 83, 83, 0.35);
      background: rgba(255, 83, 83, 0.10);
    }

    .ssp3-metric.warn {
      border-color: rgba(255, 196, 87, 0.35);
      background: rgba(255, 196, 87, 0.10);
    }

    .ssp3-section {
      margin: 8px 12px;
      padding: 9px;
      border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.035);
    }

    .ssp3-section-title {
      font-size: 11px;
      font-weight: 700;
      color: #7cffbd;
      margin-bottom: 7px;
    }

    .ssp3-row {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      padding: 4px 0;
      font-size: 11px;
      color: #a7bbb1;
    }

    .ssp3-row strong {
      color: #effff7;
      direction: ltr;
      text-align: left;
      max-width: 170px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .good-text {
      color: #7cffbd !important;
    }

    .warn-text {
      color: #ffd174 !important;
    }

    .ssp3-signal {
      padding: 8px;
      border-radius: 10px;
      margin-bottom: 7px;
      border: 1px solid rgba(255,255,255,0.08);
      background: rgba(255,255,255,0.04);
    }

    .ssp3-signal.good {
      background: rgba(38, 194, 116, 0.12);
      border-color: rgba(75, 255, 162, 0.28);
    }

    .ssp3-signal.bad {
      background: rgba(255, 83, 83, 0.11);
      border-color: rgba(255, 83, 83, 0.28);
    }

    .ssp3-signal-action {
      font-size: 18px;
      font-weight: 900;
      direction: ltr;
      text-align: center;
    }

    .ssp3-signal-score {
      margin-top: 5px;
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #a7bbb1;
      direction: ltr;
    }

    .ssp3-reasons {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 6px;
    }

    .ssp3-reasons span {
      font-size: 10px;
      color: #c7dbd1;
      background: rgba(255,255,255,0.06);
      border-radius: 999px;
      padding: 3px 6px;
    }

    .ssp3-empty {
      color: #98aaa2;
      font-size: 11px;
      text-align: center;
      padding: 8px;
    }

    .ssp3-actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 7px;
      padding: 4px 12px 12px;
    }

    .ssp3-actions button {
      border: 1px solid rgba(255,255,255,0.1);
      background: rgba(255,255,255,0.06);
      color: #effff7;
      border-radius: 10px;
      padding: 8px 6px;
      font-size: 11px;
    }

    .ssp3-actions .danger-soft {
      grid-column: span 2;
      border-color: rgba(255, 83, 83, 0.28);
      background: rgba(255, 83, 83, 0.10);
      color: #ffd7d7;
    }

    .ssp3-mini {
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid rgba(124,255,189,0.25);
      background: rgba(8, 17, 14, 0.94);
      color: #effff7;
      border-radius: 999px;
      padding: 9px 12px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.35);
      font-size: 12px;
      cursor: move;
    }

    .ssp3-mini .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #aaa;
    }

    .ssp3-mini.good .dot {
      background: #4bffa2;
    }

    .ssp3-mini.bad .dot {
      background: #ff6c6c;
    }

    .ssp3-mini.warn .dot {
      background: #ffd174;
    }
  `;
}