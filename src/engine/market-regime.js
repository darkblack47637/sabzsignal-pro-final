import { MARKET_REGIME } from "../shared/constants.js";
import { adx, atr, bollingerBands, ema, supportResistance } from "./indicators.js";
import { safeDivide } from "../shared/math.js";

export function detectMarketRegime(candles) {
  if (!Array.isArray(candles) || candles.length < 80) {
    return {
      regime: MARKET_REGIME.UNKNOWN,
      trendStrength: 0,
      volatility: 0,
      compression: 0
    };
  }

  const closes = candles.map((c) => c.close);
  const close = closes.at(-1);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema100 = ema(closes, 100) ?? ema50;
  const atr14 = atr(candles, 14) || 0;
  const adx14 = adx(candles, 14);
  const bands = bollingerBands(closes, 20, 2);
  const sr = supportResistance(candles, 80, 3);

  const atrPercent = close ? (atr14 / close) * 100 : 0;
  const trendScore = adx14?.adx || 0;
  const bandWidth = bands?.width || 0;
  const rangePercent = close && sr.support && sr.resistance ? ((sr.resistance - sr.support) / close) * 100 : 0;

  const upStack = ema20 != null && ema50 != null && ema100 != null && close > ema20 && ema20 > ema50 && ema50 >= ema100;
  const downStack = ema20 != null && ema50 != null && ema100 != null && close < ema20 && ema20 < ema50 && ema50 <= ema100;

  const compression = bandWidth < 0.18 || safeDivide(atrPercent, Math.max(rangePercent, 0.0001), 0) < 0.08;
  const volatile = atrPercent > 0.45 || bandWidth > 1.2;
  const trendStrong = trendScore >= 22;

  let regime = MARKET_REGIME.RANGE;

  if (compression) regime = MARKET_REGIME.COMPRESSED;
  else if (volatile && !trendStrong) regime = MARKET_REGIME.VOLATILE;
  else if (trendStrong && upStack) regime = MARKET_REGIME.TREND_UP;
  else if (trendStrong && downStack) regime = MARKET_REGIME.TREND_DOWN;
  else if (trendScore < 16 && rangePercent < 0.8) regime = MARKET_REGIME.CHOPPY;
  else if (trendScore >= 18 && !upStack && !downStack) regime = MARKET_REGIME.TRANSITION;

  return {
    regime,
    trendStrength: Math.min(100, trendScore),
    volatility: atrPercent,
    compression: compression ? 100 - Math.min(100, bandWidth * 100) : 0,
    ema20,
    ema50,
    ema100,
    atr: atr14,
    atrPercent,
    adx: adx14,
    bollinger: bands,
    supportResistance: sr
  };
}