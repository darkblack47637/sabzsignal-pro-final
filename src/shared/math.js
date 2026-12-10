export function toNumber(value, fallback = null) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const normalized = value
      .replace(/[,\s]/g, "")
      .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

export function clamp(value, min, max) {
  const n = toNumber(value, min);
  return Math.min(Math.max(n, min), max);
}

export function roundToStep(value, step = 0.01) {
  const n = toNumber(value, 0);
  const s = toNumber(step, 0.01);
  if (!Number.isFinite(s) || s <= 0) return n;
  const precision = decimalPlaces(s);
  return Number((Math.round(n / s) * s).toFixed(precision));
}

export function decimalPlaces(value) {
  const str = String(value);
  if (!str.includes(".")) return 0;
  return str.split(".")[1].length;
}

export function percentChange(start, current) {
  const a = toNumber(start, null);
  const b = toNumber(current, null);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return 0;
  return ((b - a) / Math.abs(a)) * 100;
}

export function safeDivide(a, b, fallback = 0) {
  const x = toNumber(a, null);
  const y = toNumber(b, null);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y === 0) return fallback;
  return x / y;
}

export function mean(values) {
  const nums = values.filter(Number.isFinite);
  if (!nums.length) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

export function sum(values) {
  return values.filter(Number.isFinite).reduce((acc, n) => acc + n, 0);
}

export function standardDeviation(values) {
  const nums = values.filter(Number.isFinite);
  if (nums.length < 2) return 0;
  const avg = mean(nums);
  const variance = mean(nums.map((n) => (n - avg) ** 2));
  return Math.sqrt(variance);
}

export function median(values) {
  const nums = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!nums.length) return 0;
  const mid = Math.floor(nums.length / 2);
  if (nums.length % 2) return nums[mid];
  return (nums[mid - 1] + nums[mid]) / 2;
}

export function normalizeScore(value, min, max) {
  const n = toNumber(value, 0);
  if (max === min) return 0;
  return clamp(((n - min) / (max - min)) * 100, 0, 100);
}

export function weightedScore(items) {
  let totalWeight = 0;
  let total = 0;
  for (const item of items) {
    const score = clamp(item.score, 0, 100);
    const weight = Math.max(0, toNumber(item.weight, 0));
    total += score * weight;
    totalWeight += weight;
  }
  if (totalWeight <= 0) return 0;
  return clamp(total / totalWeight, 0, 100);
}

export function isNearlyEqual(a, b, tolerance = 0.0000001) {
  const x = toNumber(a, null);
  const y = toNumber(b, null);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Math.abs(x - y) <= tolerance;
}