import { mean, standardDeviation, safeDivide } from "../shared/math.js";

export function sma(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  return mean(values.slice(-period));
}

export function emaSeries(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return [];
  const k = 2 / (period + 1);
  const out = [];
  let prev = mean(values.slice(0, period));
  out[period - 1] = prev;

  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }

  return out.filter(Number.isFinite);
}

export function ema(values, period) {
  const series = emaSeries(values, period);
  return series.length ? series.at(-1) : null;
}

export function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length < period + 1) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function stochastic(candles, kPeriod = 14, dPeriod = 3) {
  if (!Array.isArray(candles) || candles.length < kPeriod + dPeriod) return null;

  const kValues = [];

  for (let i = kPeriod - 1; i < candles.length; i += 1) {
    const slice = candles.slice(i - kPeriod + 1, i + 1);
    const high = Math.max(...slice.map((c) => c.high));
    const low = Math.min(...slice.map((c) => c.low));
    const close = candles[i].close;
    const k = high === low ? 50 : ((close - low) / (high - low)) * 100;
    kValues.push(k);
  }

  return {
    k: kValues.at(-1),
    d: mean(kValues.slice(-dPeriod))
  };
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  if (!Array.isArray(values) || values.length < slow + signal) return null;

  const fastSeries = emaSeries(values, fast);
  const slowSeries = emaSeries(values, slow);
  const minLen = Math.min(fastSeries.length, slowSeries.length);

  if (minLen < signal) return null;

  const macdLine = [];
  for (let i = 0; i < minLen; i += 1) {
    macdLine.push(fastSeries[fastSeries.length - minLen + i] - slowSeries[slowSeries.length - minLen + i]);
  }

  const signalSeries = emaSeries(macdLine, signal);
  if (!signalSeries.length) return null;

  const line = macdLine.at(-1);
  const sig = signalSeries.at(-1);

  return {
    line,
    signal: sig,
    histogram: line - sig
  };
}

export function atr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;

  const trueRanges = [];

  for (let i = 1; i < candles.length; i += 1) {
    const current = candles[i];
    const prev = candles[i - 1];
    trueRanges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - prev.close),
        Math.abs(current.low - prev.close)
      )
    );
  }

  return ema(trueRanges, period);
}

export function adx(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length < period * 2 + 1) return null;

  const plusDM = [];
  const minusDM = [];
  const tr = [];

  for (let i = 1; i < candles.length; i += 1) {
    const current = candles[i];
    const prev = candles[i - 1];

    const upMove = current.high - prev.high;
    const downMove = prev.low - current.low;

    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);

    tr.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - prev.close),
        Math.abs(current.low - prev.close)
      )
    );
  }

  const atrValue = ema(tr, period);
  const plus = ema(plusDM, period);
  const minus = ema(minusDM, period);

  if (!atrValue || atrValue === 0 || plus == null || minus == null) return null;

  const plusDI = (plus / atrValue) * 100;
  const minusDI = (minus / atrValue) * 100;
  const dx = safeDivide(Math.abs(plusDI - minusDI), plusDI + minusDI, 0) * 100;

  const dxSeries = [];
  for (let i = period; i < tr.length; i += 1) {
    const trSlice = tr.slice(0, i + 1);
    const plusSlice = plusDM.slice(0, i + 1);
    const minusSlice = minusDM.slice(0, i + 1);
    const a = ema(trSlice, period);
    const p = ema(plusSlice, period);
    const m = ema(minusSlice, period);
    if (!a || p == null || m == null) continue;
    const pdi = (p / a) * 100;
    const mdi = (m / a) * 100;
    dxSeries.push(safeDivide(Math.abs(pdi - mdi), pdi + mdi, 0) * 100);
  }

  return {
    adx: ema(dxSeries, period) ?? dx,
    plusDI,
    minusDI
  };
}

export function bollingerBands(values, period = 20, multiplier = 2) {
  if (!Array.isArray(values) || values.length < period) return null;
  const slice = values.slice(-period);
  const mid = mean(slice);
  const sd = standardDeviation(slice);

  return {
    upper: mid + sd * multiplier,
    middle: mid,
    lower: mid - sd * multiplier,
    width: mid === 0 ? 0 : ((sd * multiplier * 2) / Math.abs(mid)) * 100
  };
}

export function ichimoku(candles) {
  if (!Array.isArray(candles) || candles.length < 52) return null;

  const highLowMid = (slice) => {
    const high = Math.max(...slice.map((c) => c.high));
    const low = Math.min(...slice.map((c) => c.low));
    return (high + low) / 2;
  };

  const tenkan = highLowMid(candles.slice(-9));
  const kijun = highLowMid(candles.slice(-26));
  const spanA = (tenkan + kijun) / 2;
  const spanB = highLowMid(candles.slice(-52));
  const close = candles.at(-1).close;

  return {
    tenkan,
    kijun,
    spanA,
    spanB,
    cloudTop: Math.max(spanA, spanB),
    cloudBottom: Math.min(spanA, spanB),
    aboveCloud: close > Math.max(spanA, spanB),
    belowCloud: close < Math.min(spanA, spanB)
  };
}

export function supportResistance(candles, lookback = 80, pivotWindow = 3) {
  if (!Array.isArray(candles) || candles.length < lookback) return { support: null, resistance: null };

  const slice = candles.slice(-lookback);
  const supports = [];
  const resistances = [];

  for (let i = pivotWindow; i < slice.length - pivotWindow; i += 1) {
    const current = slice[i];
    const left = slice.slice(i - pivotWindow, i);
    const right = slice.slice(i + 1, i + pivotWindow + 1);

    if (left.every((c) => c.low >= current.low) && right.every((c) => c.low >= current.low)) {
      supports.push(current.low);
    }

    if (left.every((c) => c.high <= current.high) && right.every((c) => c.high <= current.high)) {
      resistances.push(current.high);
    }
  }

  const close = slice.at(-1).close;
  const support = supports.filter((x) => x <= close).sort((a, b) => b - a)[0] ?? Math.min(...slice.map((c) => c.low));
  const resistance = resistances.filter((x) => x >= close).sort((a, b) => a - b)[0] ?? Math.max(...slice.map((c) => c.high));

  return {
    support,
    resistance,
    distanceToSupportPercent: close ? ((close - support) / close) * 100 : 0,
    distanceToResistancePercent: close ? ((resistance - close) / close) * 100 : 0
  };
}

export function candlePattern(candles) {
  if (!Array.isArray(candles) || candles.length < 3) {
    return { bullish: false, bearish: false, name: "none", strength: 0 };
  }

  const c = candles.at(-1);
  const p = candles.at(-2);
  const body = Math.abs(c.close - c.open);
  const range = c.high - c.low || 1;
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;

  const bullishEngulfing = c.close > c.open && p.close < p.open && c.close > p.open && c.open < p.close;
  const bearishEngulfing = c.close < c.open && p.close > p.open && c.open > p.close && c.close < p.open;
  const hammer = lowerWick > body * 2 && upperWick < body && c.close > c.open;
  const shootingStar = upperWick > body * 2 && lowerWick < body && c.close < c.open;
  const strongBull = c.close > c.open && body / range > 0.65;
  const strongBear = c.close < c.open && body / range > 0.65;

  if (bullishEngulfing) return { bullish: true, bearish: false, name: "bullish_engulfing", strength: 82 };
  if (bearishEngulfing) return { bullish: false, bearish: true, name: "bearish_engulfing", strength: 82 };
  if (hammer) return { bullish: true, bearish: false, name: "hammer", strength: 68 };
  if (shootingStar) return { bullish: false, bearish: true, name: "shooting_star", strength: 68 };
  if (strongBull) return { bullish: true, bearish: false, name: "strong_bull", strength: 58 };
  if (strongBear) return { bullish: false, bearish: true, name: "strong_bear", strength: 58 };

  return { bullish: false, bearish: false, name: "neutral", strength: 0 };
}