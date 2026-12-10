import { MESSAGE_TYPES } from "../shared/constants.js";
import { Logger } from "../shared/logger.js";
import { addRuntimeListener, sendTabMessageSafe } from "../shared/messages.js";
import { validateMessage } from "../shared/schema.js";
import { StateStore } from "./state-store.js";
import { migrateStateIfNeeded } from "./migrations.js";
import { CommandRouter } from "./command-router.js";
import { SignalEngine } from "../engine/signal-engine.js";

const logger = new Logger("background", { debug: false });
const store = new StateStore(logger.child("store"));
const signalEngine = new SignalEngine(logger.child("signal"));
const router = new CommandRouter({ store, logger: logger.child("router"), signalEngine });

chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    await store.init();
    await migrateStateIfNeeded(store, logger.child("migration"));

    if (details.reason === "install") {
      logger.info("extension installed");
    } else if (details.reason === "update") {
      logger.info("extension updated", { previousVersion: details.previousVersion });
    }
  } catch (error) {
    logger.error("onInstalled failed", { error: error?.message || String(error) });
  }
});

chrome.runtime.onStartup.addListener(async () => {
  try {
    await store.init();
    await migrateStateIfNeeded(store, logger.child("migration"));
    await store.updateRuntime(
      {
        bridgeConnected: false,
        pageConnected: false,
        activeOrder: null
      },
      "startup"
    );
  } catch (error) {
    logger.error("startup failed", { error: error?.message || String(error) });
  }
});

addRuntimeListener(async (message, sender) => {
  try {
    validateMessage(message);
    await store.init();
    return await router.handle(message, sender);
  } catch (error) {
    logger.error("message handling failed", {
      type: message?.type,
      error: error?.message || String(error),
      details: error?.details || {}
    });

    try {
      await store.addDiagnostic({
        level: "ERROR",
        scope: "background:message",
        message: error?.message || String(error),
        data: {
          type: message?.type,
          details: error?.details || {}
        }
      });
    } catch {
      // ignore
    }

    return {
      ok: false,
      error: error?.message || String(error),
      details: error?.details || {}
    };
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" && !changeInfo.url) return;

  try {
    await store.init();
    const url = changeInfo.url || tab?.url || "";
    const state = store.getState();

    if (state.runtime.activeTabId === tabId) {
      await store.updateRuntime(
        {
          activeUrl: url,
          bridgeConnected: false,
          pageConnected: false,
          activeOrder: null
        },
        "tabUpdated"
      );
    }
  } catch (error) {
    logger.warn("tab update handling failed", { error: error?.message || String(error) });
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  try {
    await store.init();
    const state = store.getState();
    if (state.runtime.activeTabId === tabId) {
      await store.updateRuntime(
        {
          activeTabId: null,
          activeUrl: "",
          bridgeConnected: false,
          pageConnected: false,
          activeOrder: null
        },
        "activeTabRemoved"
      );
    }
  } catch (error) {
    logger.warn("tab remove handling failed", { error: error?.message || String(error) });
  }
});

store.subscribe((state, reason) => {
  if (!state?.runtime?.activeTabId) return;
  sendTabMessageSafe(state.runtime.activeTabId, MESSAGE_TYPES.STATE_CHANGED, { state, reason }).catch(() => {});
});

await bootstrap();

async function bootstrap() {
  try {
    await store.init();
    await migrateStateIfNeeded(store, logger.child("migration"));
    logger.info("service worker ready");
  } catch (error) {
    logger.error("bootstrap failed", { error: error?.message || String(error) });
  }
}