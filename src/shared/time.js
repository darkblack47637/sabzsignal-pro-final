export function nowMs() {
  return Date.now();
}

export function dateKey(timestamp = Date.now(), timezone = "Asia/Tehran") {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    });
    return formatter.format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toISOString().slice(0, 10);
  }
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function secondsToMs(seconds) {
  return Math.max(0, Number(seconds) || 0) * 1000;
}

export function msToSeconds(ms) {
  return Math.max(0, Number(ms) || 0) / 1000;
}

export function floorToTimeframe(timestamp, timeframeSeconds) {
  const tfMs = secondsToMs(timeframeSeconds);
  if (!tfMs) return timestamp;
  return Math.floor(timestamp / tfMs) * tfMs;
}

export function nextCandleTime(timestamp, timeframeSeconds) {
  const base = floorToTimeframe(timestamp, timeframeSeconds);
  return base + secondsToMs(timeframeSeconds);
}

export function ageMs(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return Infinity;
  return Date.now() - timestamp;
}

export function isFresh(timestamp, maxAgeMs) {
  return ageMs(timestamp) <= maxAgeMs;
}

export function parseExpiryText(text) {
  if (!text) return null;
  const raw = String(text)
    .trim()
    .toLowerCase()
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

  const colonMatch = raw.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (colonMatch) {
    const a = Number(colonMatch[1]);
    const b = Number(colonMatch[2]);
    const c = colonMatch[3] == null ? null : Number(colonMatch[3]);
    if (c == null) return a * 60 + b;
    return a * 3600 + b * 60 + c;
  }

  let total = 0;
  const unitMatches = raw.matchAll(/(\d+(?:\.\d+)?)\s*(seconds?|secs?|sec|s|ثانیه|دقیقه|minutes?|mins?|min|m|ساعت|hours?|hrs?|h)/gi);
  for (const match of unitMatches) {
    const value = Number(match[1]);
    const unit = String(match[2]).toLowerCase();
    if (!Number.isFinite(value)) continue;
    if (/ثانیه|seconds?|secs?|sec|s/.test(unit)) total += value;
    else if (/دقیقه|minutes?|mins?|min|m/.test(unit)) total += value * 60;
    else if (/ساعت|hours?|hrs?|h/.test(unit)) total += value * 3600;
  }

  if (total > 0) return Math.round(total);
  const numeric = Number(raw.replace(/[^\d.]/g, ""));
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  return null;
}

export function formatDurationFa(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} ثانیه`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem ? `${m} دقیقه و ${rem} ثانیه` : `${m} دقیقه`;
  }
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m ? `${h} ساعت و ${m} دقیقه` : `${h} ساعت`;
}

export function uniqueId(prefix = "id") {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}