import { APP } from "./constants.js";

export const STORAGE_KEYS = Object.freeze({
  STATE: `${APP.id}:state`,
  SETTINGS: `${APP.id}:settings`,
  RUNTIME: `${APP.id}:runtime`,
  DIAGNOSTICS: `${APP.id}:diagnostics`,
  TRADE_HISTORY: `${APP.id}:trade-history`,
  MARKET_CONTEXTS: `${APP.id}:market-contexts`,
  INSTALLATION_ID: `${APP.id}:installation-id`,
  MIGRATION_LOCK: `${APP.id}:migration-lock`
});

export function makeAccountKey(platform, accountType, accountId, currency, dateKey) {
  const clean = [
    platform || "unknown-platform",
    accountType || "unknown-account",
    accountId || "unknown-id",
    currency || "unknown-currency",
    dateKey || "unknown-date"
  ].map((part) => String(part).trim().toLowerCase().replace(/\s+/g, "-"));
  return clean.join(":");
}

export function makeMarketKey(platform, symbol, timeframeSeconds) {
  const cleanPlatform = String(platform || "unknown").trim().toLowerCase();
  const cleanSymbol = String(symbol || "unknown").trim().toUpperCase().replace(/\s+/g, "");
  const cleanTf = Number.isFinite(timeframeSeconds) ? String(timeframeSeconds) : "unknown";
  return `${cleanPlatform}:${cleanSymbol}:${cleanTf}`;
}

export function makeOrderKey(accountKey, symbol, direction, createdAt) {
  const timePart = Number.isFinite(createdAt) ? Math.floor(createdAt) : Date.now();
  const cleanSymbol = String(symbol || "unknown").trim().toUpperCase().replace(/\s+/g, "");
  const cleanDirection = String(direction || "NONE").trim().toUpperCase();
  return `${accountKey}:${cleanSymbol}:${cleanDirection}:${timePart}`;
}