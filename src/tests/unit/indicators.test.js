import candlesTrendUp from "../fixtures/candles-trend-up.json" assert { type: "json" };
import candlesChoppy from "../fixtures/candles-choppy.json" assert { type: "json" };

import {
  adx,
  atr,
  bollingerBands,
  candlePattern,
  ema,
  macd,
  rsi,
  sma,
  stochastic,
  supportResistance
} from "../../src/engine/indicators.js";

import {
  detectMarketRegime
} from "../../src/engine/market-regime.js";

test("SMA calculates average of the last period", () => {
  assertEqual(sma([1, 2, 3, 4, 5], 3), 4);
});

test("EMA returns a finite number for valid input", () => {
  const value = ema([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5);
  assert(Number.isFinite(value), "EMA should be finite");
  assert(value > 5, "EMA should be above 5 for rising sequence");
});

test("RSI returns high value in rising market", () => {
  const closes = candlesTrendUp.map((c) => c.close);
  const value = rsi(closes, 14);
  assert(Number.isFinite(value), "RSI should be finite");
  assert(value > 55, "RSI should be above 55 in trend-up fixture");
});

test("Stochastic returns k and d", () => {
  const value = stochastic(candlesTrendUp, 14, 3);
  assert(value, "Stochastic should exist");
  assert(Number.isFinite(value.k), "K should be finite");
  assert(Number.isFinite(value.d), "D should be finite");
});

test("MACD returns line, signal and histogram", () => {
  const closes = candlesTrendUp.map((c) => c.close);
  const value = macd(closes, 12, 26, 9);
  assert(value, "MACD should exist");
  assert(Number.isFinite(value.line), "MACD line should be finite");
  assert(Number.isFinite(value.signal), "MACD signal should be finite");
  assert(Number.isFinite(value.histogram), "MACD histogram should be finite");
});

test("ATR returns positive value", () => {
  const value = atr(candlesTrendUp, 14);
  assert(Number.isFinite(value), "ATR should be finite");
  assert(value > 0, "ATR should be positive");
});

test("ADX returns valid structure", () => {
  const value = adx(candlesTrendUp, 14);
  assert(value, "ADX should exist");
  assert(Number.isFinite(value.adx), "ADX should be finite");
  assert(Number.isFinite(value.plusDI), "plusDI should be finite");
  assert(Number.isFinite(value.minusDI), "minusDI should be finite");
});

test("Bollinger bands wrap recent prices", () => {
  const closes = candlesChoppy.map((c) => c.close);
  const value = bollingerBands(closes, 20, 2);
  assert(value, "Bands should exist");
  assert(value.upper > value.middle, "Upper should be above middle");
  assert(value.lower < value.middle, "Lower should be below middle");
});

test("Support resistance returns levels", () => {
  const value = supportResistance(candlesChoppy, 30, 2);
  assert(Number.isFinite(value.support), "Support should be finite");
  assert(Number.isFinite(value.resistance), "Resistance should be finite");
  assert(value.resistance >= value.support, "Resistance should be above support");
});

test("Candle pattern returns a normalized result", () => {
  const value = candlePattern(candlesTrendUp);
  assert(typeof value.name === "string", "Pattern name should be string");
  assert(typeof value.bullish === "boolean", "bullish should be boolean");
  assert(typeof value.bearish === "boolean", "bearish should be boolean");
});

test("Market regime detects a known regime", () => {
  const value = detectMarketRegime(candlesTrendUp);
  assert(typeof value.regime === "string", "Regime should be string");
  assert(Number.isFinite(value.trendStrength), "Trend strength should be finite");
});