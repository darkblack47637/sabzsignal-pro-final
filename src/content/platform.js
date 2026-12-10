export const ContentPlatform = Object.freeze({
  TRADING_VIEW: "tradingview",
  POCKET_OPTION: "pocketoption",
  UNKNOWN: "unknown"
});

export function detectPlatform(locationLike = window.location) {
  const hostname = String(locationLike?.hostname || "").toLowerCase();

  if (hostname === "tradingview.com" || hostname.endsWith(".tradingview.com")) {
    return ContentPlatform.TRADING_VIEW;
  }

  if (
    hostname === "pocketoption.com" ||
    hostname.endsWith(".pocketoption.com") ||
    hostname === "po.market" ||
    hostname.endsWith(".po.market")
  ) {
    return ContentPlatform.POCKET_OPTION;
  }

  return ContentPlatform.UNKNOWN;
}

export function isAllowedLocation(locationLike = window.location) {
  return detectPlatform(locationLike) !== ContentPlatform.UNKNOWN;
}

export function normalizeSymbol(rawSymbol) {
  if (!rawSymbol) return "";

  return String(rawSymbol)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/^FX:/, "")
    .replace(/^OANDA:/, "")
    .replace(/^FOREXCOM:/, "")
    .replace(/^BINANCE:/, "")
    .replace(/^COINBASE:/, "")
    .replace(/[^A-Z0-9._/-]/g, "");
}

export function detectAccountTypeFromText(text) {
  const value = String(text || "")
    .trim()
    .toLowerCase();

  if (!value) return "unknown";

  if (
    /\bdemo\b/.test(value) ||
    /\bpractice\b/.test(value) ||
    /\bvirtual\b/.test(value) ||
    /دمو|آزمایشی|تمرینی|مجازی/.test(value)
  ) {
    return "demo";
  }

  if (
    /\breal\b/.test(value) ||
    /\blive\b/.test(value) ||
    /واقعی|حقیقی/.test(value)
  ) {
    return "real";
  }

  return "unknown";
}

export function parseNumericText(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  const normalized = String(value || "")
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, "")
    .replace(/,/g, "")
    .replace(/[^\d.+-]/g, "");

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseCurrency(text) {
  const value = String(text || "").toUpperCase();

  if (value.includes("USD") || value.includes("$")) return "USD";
  if (value.includes("EUR") || value.includes("€")) return "EUR";
  if (value.includes("GBP") || value.includes("£")) return "GBP";
  if (value.includes("RUB") || value.includes("₽")) return "RUB";
  if (value.includes("IRR") || value.includes("ریال")) return "IRR";
  if (value.includes("IRT") || value.includes("تومان")) return "IRT";
  if (value.includes("USDT")) return "USDT";
  if (value.includes("BTC") || value.includes("₿")) return "BTC";

  return "USD";
}

export function visibleElement(element) {
  if (!(element instanceof Element)) return false;

  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();

  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    Number(style.opacity || 1) > 0 &&
    rect.width > 0 &&
    rect.height > 0
  );
}

export function firstVisible(selectors, root = document) {
  for (const selector of selectors) {
    let elements;

    try {
      elements = root.querySelectorAll(selector);
    } catch {
      continue;
    }

    for (const element of elements) {
      if (visibleElement(element)) return element;
    }
  }

  return null;
}

export function allVisible(selectors, root = document) {
  const result = [];
  const seen = new Set();

  for (const selector of selectors) {
    let elements;

    try {
      elements = root.querySelectorAll(selector);
    } catch {
      continue;
    }

    for (const element of elements) {
      if (!seen.has(element) && visibleElement(element)) {
        seen.add(element);
        result.push(element);
      }
    }
  }

  return result;
}

export function normalizedText(element) {
  return String(
    element?.innerText ||
    element?.textContent ||
    element?.getAttribute?.("aria-label") ||
    element?.getAttribute?.("title") ||
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function setNativeInputValue(input, value) {
  if (!(input instanceof HTMLInputElement) && !(input instanceof HTMLTextAreaElement)) {
    return false;
  }

  const prototype = input instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");

  if (descriptor?.set) {
    descriptor.set.call(input, String(value));
  } else {
    input.value = String(value);
  }

  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));

  return String(input.value).trim() === String(value).trim();
}

export function clickElement(element) {
  if (!(element instanceof Element) || !visibleElement(element)) return false;

  try {
    element.scrollIntoView({
      behavior: "instant",
      block: "center",
      inline: "center"
    });
  } catch {
    element.scrollIntoView();
  }

  element.focus?.({ preventScroll: true });

  const rect = element.getBoundingClientRect();
  const clientX = rect.left + rect.width / 2;
  const clientY = rect.top + rect.height / 2;

  const base = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    clientX,
    clientY,
    button: 0,
    buttons: 1
  };

  try {
    element.dispatchEvent(new PointerEvent("pointerover", base));
    element.dispatchEvent(new MouseEvent("mouseover", base));
    element.dispatchEvent(new PointerEvent("pointerdown", base));
    element.dispatchEvent(new MouseEvent("mousedown", base));
    element.dispatchEvent(new PointerEvent("pointerup", { ...base, buttons: 0 }));
    element.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    element.click();
    return true;
  } catch {
    try {
      element.click();
      return true;
    } catch {
      return false;
    }
  }
}

export function waitForCondition(check, options = {}) {
  const timeoutMs = Number(options.timeoutMs || 5000);
  const intervalMs = Number(options.intervalMs || 100);
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const run = async () => {
      try {
        const result = await check();

        if (result) {
          resolve(result);
          return;
        }
      } catch {
        // Continue until timeout.
      }

      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error(options.errorMessage || "Condition timeout"));
        return;
      }

      setTimeout(run, intervalMs);
    };

    run();
  });
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}