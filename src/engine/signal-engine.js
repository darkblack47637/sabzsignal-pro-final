import { SIGNAL_ACTIONS, TRADE_DIRECTIONS, DATA_STATUS, MARKET_REGIME } from "../shared/constants.js";
import { uniqueId } from "../shared/time.js";
import { weightedScore, clamp } from "../shared/math.js";
import { validateCandleSeries, normalizeCandles } from "./data-validator.js";
import {
  adx,
  atr,
  bollingerBands,
  candlePattern,
  ema,
  ichimoku,
  macd,
  rsi,
  sma,
  stochastic,
  supportResistance
} from "./indicators.js";
import { detectMarketRegime } from "./market-regime.js";
import { chooseExpirySeconds } from "./expiry-engine.js";

export class SignalEngine {
  constructor(logger) {
    this.logger = logger;
    this.lastSignalCandleBySymbol = new Map();
  }

  analyze(marketData, settings) {
    const candles = normalizeCandles(marketData.candles);
    const validation = validateCandleSeries(candles, marketData.timeframeSeconds, {
      minCandles: 80,
      maxGapFactor: settings.maxAllowedCandleGapFactor
    });

    if (!validation.ok && settings.rejectDataGaps) {
      return this.waitSignal(marketData, validation.status, validation.reason);
    }

    const last = candles.at(-1);
    const key = `${marketData.platform}:${marketData.symbol}:${marketData.timeframeSeconds}`;
    const lastSignalCandle = this.lastSignalCandleBySymbol.get(key);

    if (settings.tradeOnNewCandleOnly && lastSignalCandle === last.time) {
      return this.waitSignal(marketData, DATA_STATUS.OK, "same_candle");
    }

    const closes = candles.map((c) => c.close);
    const regime = detectMarketRegime(candles);

    const indicators = {
      rsi14: rsi(closes, 14),
      stochastic: stochastic(candles, 14, 3),
      macd: macd(closes, 12, 26, 9),
      ema9: ema(closes, 9),
      ema21: ema(closes, 21),
      ema50: ema(closes, 50),
      ema100: ema(closes, 100),
      sma20: sma(closes, 20),
      atr14: atr(candles, 14),
      adx14: adx(candles, 14),
      bollinger: bollingerBands(closes, 20, 2),
      ichimoku: ichimoku(candles),
      supportResistance: supportResistance(candles, 80, 3),
      pattern: candlePattern(candles)
    };

    const call = this.scoreDirection("CALL", candles, indicators, regime);
    const put = this.scoreDirection("PUT", candles, indicators, regime);

    let action = SIGNAL_ACTIONS.WAIT;
    let direction = TRADE_DIRECTIONS.NONE;
    let score = 0;
    let reasons = [];

    if (call.score > put.score && call.score >= settings.minSignalScore) {
      action = SIGNAL_ACTIONS.CALL;
      direction = TRADE_DIRECTIONS.CALL;
      score = call.score;
      reasons = call.reasons;
    } else if (put.score > call.score && put.score >= settings.minSignalScore) {
      action = SIGNAL_ACTIONS.PUT;
      direction = TRADE_DIRECTIONS.PUT;
      score = put.score;
      reasons = put.reasons;
    }

    const confidence = this.confidenceFromScore(score, call, put, regime);

    if (action !== SIGNAL_ACTIONS.WAIT && confidence < settings.confidenceThreshold) {
      return this.waitSignal(marketData, DATA_STATUS.OK, "confidence_below_threshold", {
        score,
        confidence,
        call,
        put,
        indicators,
        marketRegime: regime.regime
      });
    }

    if (action !== SIGNAL_ACTIONS.WAIT) {
      this.lastSignalCandleBySymbol.set(key, last.time);
    }

    const expirySeconds = chooseExpirySeconds({
      settings,
      marketRegime: regime.regime,
      timeframeSeconds: marketData.timeframeSeconds,
      volatility: regime.volatility
    });

    return {
      id: uniqueId("sig"),
      createdAt: Date.now(),
      platform: marketData.platform,
      symbol: marketData.symbol,
      timeframeSeconds: marketData.timeframeSeconds,
      expirySeconds,
      action,
      direction,
      score: clamp(score, 0, 100),
      confidence: clamp(confidence, 0, 100),
      marketRegime: regime.regime,
      dataStatus: validation.status,
      reasons,
      indicators: compactIndicators(indicators, regime, call, put)
    };
  }

  waitSignal(marketData, dataStatus, reason, extra = {}) {
    return {
      id: uniqueId("wait"),
      createdAt: Date.now(),
      platform: marketData.platform,
      symbol: marketData.symbol,
      timeframeSeconds: marketData.timeframeSeconds,
      expirySeconds: marketData.expirySeconds || 60,
      action: SIGNAL_ACTIONS.WAIT,
      direction: TRADE_DIRECTIONS.NONE,
      score: 0,
      confidence: 0,
      marketRegime: MARKET_REGIME.UNKNOWN,
      dataStatus,
      reasons: [reason],
      indicators: extra
    };
  }

  scoreDirection(direction, candles, ind, regime) {
    const close = candles.at(-1).close;
    const prev = candles.at(-2).close;
    const bullish = direction === "CALL";
    const items = [];
    const reasons = [];

    const add = (name, condition, score, weight) => {
      if (condition) {
        items.push({ score, weight });
        reasons.push(name);
      } else {
        items.push({ score: 30, weight: weight * 0.35 });
      }
    };

    if (ind.rsi14 != null) {
      add("RSI momentum", bullish ? ind.rsi14 > 52 && ind.rsi14 < 76 : ind.rsi14 < 48 && ind.rsi14 > 24, 74, 1.1);
      add("RSI reversal", bullish ? ind.rsi14 < 32 : ind.rsi14 > 68, 66, 0.65);
    }

    if (ind.stochastic) {
      add("Stochastic confirmation", bullish ? ind.stochastic.k > ind.stochastic.d && ind.stochastic.k < 85 : ind.stochastic.k < ind.stochastic.d && ind.stochastic.k > 15, 70, 0.9);
    }

    if (ind.macd) {
      add("MACD momentum", bullish ? ind.macd.histogram > 0 && ind.macd.line > ind.macd.signal : ind.macd.histogram < 0 && ind.macd.line < ind.macd.signal, 78, 1.2);
    }

    if (ind.ema9 != null && ind.ema21 != null && ind.ema50 != null) {
      add("EMA stack", bullish ? close > ind.ema9 && ind.ema9 > ind.ema21 && ind.ema21 >= ind.ema50 : close < ind.ema9 && ind.ema9 < ind.ema21 && ind.ema21 <= ind.ema50, 82, 1.4);
      add("EMA pullback", bullish ? close > ind.ema21 && prev < ind.ema21 : close < ind.ema21 && prev > ind.ema21, 64, 0.7);
    }

    if (ind.bollinger) {
      add("Bollinger position", bullish ? close > ind.bollinger.middle && close < ind.bollinger.upper : close < ind.bollinger.middle && close > ind.bollinger.lower, 68, 0.8);
      add("Bollinger reversal edge", bullish ? close <= ind.bollinger.lower : close >= ind.bollinger.upper, 63, 0.5);
    }

    if (ind.ichimoku) {
      add("Ichimoku cloud", bullish ? ind.ichimoku.aboveCloud && ind.ichimoku.tenkan > ind.ichimoku.kijun : ind.ichimoku.belowCloud && ind.ichimoku.tenkan < ind.ichimoku.kijun, 80, 1.1);
    }

    if (ind.supportResistance) {
      add("Support resistance room", bullish ? ind.supportResistance.distanceToResistancePercent > ind.supportResistance.distanceToSupportPercent * 0.8 : ind.supportResistance.distanceToSupportPercent > ind.supportResistance.distanceToResistancePercent * 0.8, 61, 0.45);
    }

    if (ind.pattern) {
      add("Candle pattern", bullish ? ind.pattern.bullish : ind.pattern.bearish, ind.pattern.strength || 50, 0.65);
    }

    if (regime.regime === MARKET_REGIME.TREND_UP) {
      add("Regime trend up", bullish, 82, 1.15);
    } else if (regime.regime === MARKET_REGIME.TREND_DOWN) {
      add("Regime trend down", !bullish, 82, 1.15);
    } else if (regime.regime === MARKET_REGIME.CHOPPY || regime.regime === MARKET_REGIME.VOLATILE) {
      items.push({ score: 35, weight: 1.2 });
      reasons.push("Market regime penalty");
    } else if (regime.regime === MARKET_REGIME.COMPRESSED) {
      items.push({ score: 50, weight: 0.8 });
      reasons.push("Compression caution");
    }

    return {
      score: weightedScore(items),
      reasons
    };
  }

  confidenceFromScore(score, call, put, regime) {
    const separation = Math.abs(call.score - put.score);
    let confidence = score * 0.78 + Math.min(22, separation * 0.45);

    if (regime.regime === MARKET_REGIME.CHOPPY) confidence -= 10;
    if (regime.regime === MARKET_REGIME.VOLATILE) confidence -= 8;
    if (regime.regime === MARKET_REGIME.TREND_UP || regime.regime === MARKET_REGIME.TREND_DOWN) confidence += 5;

    return clamp(confidence, 0, 100);
  }
}

function compactIndicators(ind, regime, call, put) {
  return {
    rsi14: round(ind.rsi14),
    stochastic: ind.stochastic ? { k: round(ind.stochastic.k), d: round(ind.stochastic.d) } : null,
    macd: ind.macd ? { line: round(ind.macd.line), signal: round(ind.macd.signal), histogram: round(ind.macd.histogram) } : null,
    ema9: round(ind.ema9),
    ema21: round(ind.ema21),
    ema50: round(ind.ema50),
    atr14: round(ind.atr14),
    adx14: ind.adx14 ? { adx: round(ind.adx14.adx), plusDI: round(ind.adx14.plusDI), minusDI: round(ind.adx14.minusDI) } : null,
    bollinger: ind.bollinger ? { upper: round(ind.bollinger.upper), middle: round(ind.bollinger.middle), lower: round(ind.bollinger.lower), width: round(ind.bollinger.width) } : null,
    market: {
      regime: regime.regime,
      trendStrength: round(regime.trendStrength),
      volatility: round(regime.volatility),
      compression: round(regime.compression)
    },
    directionScores: {
      call: round(call.score),
      put: round(put.score)
    }
  };
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toFixed(6)) : null;
}