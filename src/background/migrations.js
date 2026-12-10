import { APP } from "../shared/constants.js";
import { createDefaultState, structuredCloneSafe } from "../shared/defaults.js";
import { deepMerge } from "./state-store.js";

export async function migrateStateIfNeeded(store, logger) {
  await store.init();
  const state = store.getUnsafeStateRef();
  const current = Number(state.meta?.storageVersion || 1);

  if (current >= APP.storageVersion) {
    return store.getState();
  }

  logger.info("migration started", { from: current, to: APP.storageVersion });

  let migrated = structuredCloneSafe(state);

  if (current < 2) {
    migrated = migrateToV2(migrated);
  }

  if (current < 3) {
    migrated = migrateToV3(migrated);
  }

  migrated.meta.storageVersion = APP.storageVersion;
  migrated.meta.appVersion = APP.version;
  migrated.meta.updatedAt = Date.now();
  migrated.migrations = Array.isArray(migrated.migrations) ? migrated.migrations : [];
  migrated.migrations.push({
    from: current,
    to: APP.storageVersion,
    at: Date.now()
  });

  await store.replaceAll(migrated, "migration");
  logger.info("migration completed", { from: current, to: APP.storageVersion });

  return store.getState();
}

function migrateToV2(oldState) {
  const defaults = createDefaultState();
  const state = deepMerge(defaults, oldState || {});

  const legacySettings = oldState?.settings || oldState?.config || {};
  const mapped = {};

  if (legacySettings.amount != null) mapped.baseAmount = Number(legacySettings.amount);
  if (legacySettings.baseAmount != null) mapped.baseAmount = Number(legacySettings.baseAmount);
  if (legacySettings.maxAmount != null) mapped.maxAmount = Number(legacySettings.maxAmount);
  if (legacySettings.minAmount != null) mapped.minAmount = Number(legacySettings.minAmount);
  if (legacySettings.martingale != null) mapped.martingaleEnabled = Boolean(legacySettings.martingale);
  if (legacySettings.martingaleEnabled != null) mapped.martingaleEnabled = Boolean(legacySettings.martingaleEnabled);
  if (legacySettings.martingaleSteps != null) mapped.martingaleMaxSteps = Number(legacySettings.martingaleSteps);
  if (legacySettings.maxLosses != null) mapped.maxConsecutiveLosses = Number(legacySettings.maxLosses);
  if (legacySettings.autoTrade != null) mapped.autoTradeEnabled = Boolean(legacySettings.autoTrade);
  if (legacySettings.autoTradeEnabled != null) mapped.autoTradeEnabled = Boolean(legacySettings.autoTradeEnabled);
  if (legacySettings.realTradingEnabled != null) mapped.realTradingEnabled = Boolean(legacySettings.realTradingEnabled);
  if (legacySettings.demoTradingEnabled != null) mapped.demoTradingEnabled = Boolean(legacySettings.demoTradingEnabled);

  state.settings = {
    ...state.settings,
    ...mapped
  };

  state.meta.storageVersion = 2;
  return state;
}

function migrateToV3(oldState) {
  const defaults = createDefaultState();
  const state = deepMerge(defaults, oldState || {});

  state.settings.realTradingUnlocked = Boolean(oldState?.settings?.realTradingUnlocked);
  state.settings.requireRealConfirmOnce = true;
  state.settings.requireOrderConfirmation = true;
  state.settings.rejectDataGaps = true;

  state.runtime.activeOrder = null;
  state.runtime.bridgeConnected = false;
  state.runtime.pageConnected = false;
  state.runtime.selectorHealth = {
    status: "UNKNOWN",
    profile: state.settings.selectorProfile || "auto",
    lastCheckedAt: 0,
    brokenSelectors: [],
    warnings: []
  };

  state.meta.storageVersion = 3;
  return state;
}