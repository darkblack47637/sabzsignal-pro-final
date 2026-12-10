import { SUPPORTED_EXPIRIES_SECONDS } from "../shared/constants.js";

export function chooseExpirySeconds({ settings, marketRegime, timeframeSeconds, volatility }) {
  if (!settings.autoExpiryEnabled) {
    return clampExpiry(settings.expirySeconds, settings.minExpirySeconds, settings.maxExpirySeconds);
  }

  let target = timeframeSeconds;

  if (marketRegime === "TREND_UP" || marketRegime === "TREND_DOWN") {
    target = timeframeSeconds * 2;
  } else if (marketRegime === "RANGE") {
    target = timeframeSeconds;
  } else if (marketRegime === "COMPRESSED") {
    target = timeframeSeconds * 2;
  } else if (marketRegime === "VOLATILE") {
    target = Math.max(30, timeframeSeconds);
  } else if (marketRegime === "CHOPPY") {
    target = timeframeSeconds;
  }

  if (volatility > 0.5) target = Math.max(30, timeframeSeconds);
  if (volatility < 0.08) target = Math.max(target, timeframeSeconds * 2);

  return nearestSupportedExpiry(
    clampExpiry(target, settings.minExpirySeconds, settings.maxExpirySeconds)
  );
}

export function nearestSupportedExpiry(seconds) {
  const s = Number(seconds) || 60;
  let best = SUPPORTED_EXPIRIES_SECONDS[0];
  let bestDiff = Math.abs(best - s);

  for (const item of SUPPORTED_EXPIRIES_SECONDS) {
    const diff = Math.abs(item - s);
    if (diff < bestDiff) {
      best = item;
      bestDiff = diff;
    }
  }

  return best;
}

function clampExpiry(value, min, max) {
  const n = Number(value) || 60;
  return Math.min(Math.max(n, min || 5), max || 3600);
}