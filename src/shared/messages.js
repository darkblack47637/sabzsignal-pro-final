import { APP, MESSAGE_TYPES } from "./constants.js";
import { uniqueId } from "./time.js";

export function createMessage(type, payload = {}, meta = {}) {
  return {
    namespace: APP.id,
    version: APP.version,
    id: uniqueId("msg"),
    type,
    payload,
    meta: {
      ts: Date.now(),
      ...meta
    }
  };
}

export function isExtensionMessage(message) {
  return Boolean(
    message &&
    typeof message === "object" &&
    message.namespace === APP.id &&
    typeof message.type === "string" &&
    Object.values(MESSAGE_TYPES).includes(message.type)
  );
}

export function sendRuntimeMessage(type, payload = {}, meta = {}) {
  return chrome.runtime.sendMessage(createMessage(type, payload, meta));
}

export async function sendRuntimeMessageSafe(type, payload = {}, meta = {}) {
  try {
    return await sendRuntimeMessage(type, payload, meta);
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error)
    };
  }
}

export function sendTabMessage(tabId, type, payload = {}, meta = {}) {
  return chrome.tabs.sendMessage(tabId, createMessage(type, payload, meta));
}

export async function sendTabMessageSafe(tabId, type, payload = {}, meta = {}) {
  try {
    return await sendTabMessage(tabId, type, payload, meta);
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error)
    };
  }
}

export function addRuntimeListener(handler) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isExtensionMessage(message)) return false;

    Promise.resolve()
      .then(() => handler(message, sender))
      .then((response) => {
        sendResponse(response ?? { ok: true });
      })
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error?.message || String(error)
        });
      });

    return true;
  });
}

export function postWindowMessage(type, payload = {}, token = "") {
  window.postMessage(
    {
      namespace: APP.bridgeNamespace,
      version: APP.version,
      id: uniqueId("win"),
      type,
      token,
      payload,
      ts: Date.now()
    },
    window.location.origin
  );
}

export function isWindowBridgeMessage(event, expectedToken = "") {
  if (!event || event.source !== window) return false;
  const data = event.data;
  if (!data || typeof data !== "object") return false;
  if (data.namespace !== APP.bridgeNamespace) return false;
  if (expectedToken && data.token !== expectedToken) return false;
  if (typeof data.type !== "string") return false;
  return true;
}