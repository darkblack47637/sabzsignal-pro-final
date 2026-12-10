import {
  DATA_STATUS,
  LIMITS
} from "../shared/constants.js";

const MIN_VALID_TIMESTAMP_MS =
  946684800000;

const MAX_FUTURE_TIMESTAMP_MS =
  24 * 60 * 60 * 1000;

const DEFAULT_MAX_GAP_FACTOR =
  2.5;

const DEFAULT_MAX_DUPLICATE_RATIO =
  0.1;

const DEFAULT_MAX_FLAT_RATIO =
  0.98;

export function validateCandleSeries(
  candles,
  timeframeSeconds,
  options = {}
) {
  const minCandles =
    positiveInteger(
      options.minCandles,
      LIMITS.minCandlesForSignal
    );

  const maxGapFactor =
    finitePositive(
      options.maxGapFactor,
      DEFAULT_MAX_GAP_FACTOR
    );

  const rejectStale =
    options.rejectStale !== false;

  const allowOpenCurrentCandle =
    options.allowOpenCurrentCandle !== false;

  const normalizedTimeframe =
    normalizeTimeframe(
      timeframeSeconds
    );

  if (!normalizedTimeframe) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "invalid_timeframe",
      {
        timeframeSeconds
      }
    );
  }

  if (!Array.isArray(candles)) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "candles_not_array",
      {}
    );
  }

  if (
    candles.length <
    minCandles
  ) {
    return invalidResult(
      DATA_STATUS.WARMING_UP,
      "not_enough_candles",
      {
        count:
          candles.length,
        minCandles
      }
    );
  }

  const normalized =
    normalizeCandles(
      candles,
      Math.max(
        minCandles,
        LIMITS.maxCandlesPerSymbol
      )
    );

  if (
    normalized.length <
    minCandles
  ) {
    return invalidResult(
      DATA_STATUS.WARMING_UP,
      "not_enough_valid_candles",
      {
        originalCount:
          candles.length,
        validCount:
          normalized.length,
        minCandles
      }
    );
  }

  const duplicateRatio =
    calculateDuplicateRatio(
      candles
    );

  if (
    duplicateRatio >
    (
      options.maxDuplicateRatio ??
      DEFAULT_MAX_DUPLICATE_RATIO
    )
  ) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "too_many_duplicate_timestamps",
      {
        duplicateRatio
      }
    );
  }

  const timeframeMs =
    normalizedTimeframe * 1000;

  const recentStart =
    Math.max(
      1,
      normalized.length -
        150
    );

  let largestGap = 0;
  let largestGapIndex = -1;
  let backwardsCount = 0;

  for (
    let index =
      recentStart;
    index < normalized.length;
    index += 1
  ) {
    const previous =
      normalized[index - 1];

    const current =
      normalized[index];

    if (
      current.time <=
      previous.time
    ) {
      backwardsCount += 1;
      continue;
    }

    const gap =
      current.time -
      previous.time;

    if (
      gap > largestGap
    ) {
      largestGap = gap;
      largestGapIndex =
        index;
    }

    if (
      gap >
      timeframeMs *
        maxGapFactor
    ) {
      return invalidResult(
        DATA_STATUS.DATA_GAP,
        "time_gap",
        {
          index,
          previousTime:
            previous.time,
          currentTime:
            current.time,
          gapMs:
            gap,
          expectedMs:
            timeframeMs,
          maxGapFactor
        }
      );
    }
  }

  if (
    backwardsCount > 0
  ) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "non_monotonic_time",
      {
        backwardsCount
      }
    );
  }

  const last =
    normalized.at(-1);

  const now =
    Date.now();

  const currentBucket =
    Math.floor(
      now /
      timeframeMs
    ) *
    timeframeMs;

  const lastBucket =
    Math.floor(
      last.time /
      timeframeMs
    ) *
    timeframeMs;

  const staleAllowance =
    allowOpenCurrentCandle
      ? Math.max(
          LIMITS.staleMarketDataMs,
          timeframeMs * 2.2
        )
      : Math.max(
          LIMITS.staleMarketDataMs,
          timeframeMs * 1.2
        );

  const age =
    now - last.time;

  if (
    rejectStale &&
    (
      age >
        staleAllowance ||
      lastBucket <
        currentBucket -
          timeframeMs * 2
    )
  ) {
    return invalidResult(
      DATA_STATUS.STALE,
      "stale_data",
      {
        lastTime:
          last.time,
        ageMs:
          age,
        staleAllowance,
        timeframeMs
      }
    );
  }

  const flatRatio =
    calculateFlatRatio(
      normalized.slice(-100)
    );

  if (
    flatRatio >
    (
      options.maxFlatRatio ??
      DEFAULT_MAX_FLAT_RATIO
    )
  ) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "series_is_almost_entirely_flat",
      {
        flatRatio
      }
    );
  }

  const priceOutlier =
    detectRecentPriceOutlier(
      normalized
    );

  if (priceOutlier) {
    return invalidResult(
      DATA_STATUS.INVALID,
      "recent_price_outlier",
      priceOutlier
    );
  }

  return {
    status:
      DATA_STATUS.OK,

    ok:
      true,

    reason:
      "ok",

    details: {
      count:
        normalized.length,
      timeframeSeconds:
        normalizedTimeframe,
      largestGapMs:
        largestGap,
      largestGapIndex,
      ageMs:
        age,
      flatRatio,
      duplicateRatio
    },

    candles:
      normalized
  };
}

export function normalizeCandles(
  candles,
  max =
    LIMITS.maxCandlesPerSymbol
) {
  if (!Array.isArray(candles)) {
    return [];
  }

  const byTime =
    new Map();

  for (
    const input
    of candles
  ) {
    const normalized =
      normalizeSingleCandle(
        input
      );

    if (!normalized) {
      continue;
    }

    const existing =
      byTime.get(
        normalized.time
      );

    if (!existing) {
      byTime.set(
        normalized.time,
        normalized
      );

      continue;
    }

    byTime.set(
      normalized.time,
      mergeDuplicateCandles(
        existing,
        normalized
      )
    );
  }

  return Array.from(
    byTime.values()
  )
    .sort(
      (a, b) =>
        a.time - b.time
    )
    .slice(
      -Math.max(
        1,
        Number(max) ||
          LIMITS.maxCandlesPerSymbol
      )
    );
}

export function normalizeSingleCandle(
  input
) {
  if (
    !input ||
    typeof input !==
      "object"
  ) {
    return null;
  }

  const time =
    normalizeTimestamp(
      input.time ??
      input.timestamp ??
      input.ts
    );

  const open =
    finiteNumber(
      input.open ??
      input.o
    );

  const high =
    finiteNumber(
      input.high ??
      input.h
    );

  const low =
    finiteNumber(
      input.low ??
      input.l
    );

  const close =
    finiteNumber(
      input.close ??
      input.c
    );

  const volume =
    finiteNumber(
      input.volume ??
      input.vol ??
      input.v ??
      0
    );

  if (
    !time ||
    ![
      open,
      high,
      low,
      close
    ].every(
      (value) =>
        Number.isFinite(value) &&
        value > 0
    )
  ) {
    return null;
  }

  if (
    high < low ||
    high <
      Math.max(open, close) ||
    low >
      Math.min(open, close)
  ) {
    return null;
  }

  return {
    time,
    open,
    high,
    low,
    close,

    volume:
      Number.isFinite(volume)
        ? Math.max(0, volume)
        : 0
  };
}

export function inspectCandleContinuity(
  candles,
  timeframeSeconds,
  maxGapFactor =
    DEFAULT_MAX_GAP_FACTOR
) {
  const normalized =
    normalizeCandles(
      candles
    );

  const timeframe =
    normalizeTimeframe(
      timeframeSeconds
    );

  if (
    !timeframe ||
    normalized.length < 2
  ) {
    return {
      ok:
        false,
      gaps:
        [],
      reason:
        "not_enough_data"
    };
  }

  const expectedMs =
    timeframe * 1000;

  const gaps = [];

  for (
    let index = 1;
    index < normalized.length;
    index += 1
  ) {
    const previous =
      normalized[index - 1];

    const current =
      normalized[index];

    const gapMs =
      current.time -
      previous.time;

    if (
      gapMs >
      expectedMs *
        maxGapFactor
    ) {
      gaps.push({
        index,
        previousTime:
          previous.time,
        currentTime:
          current.time,
        gapMs,
        expectedMs
      });
    }
  }

  return {
    ok:
      gaps.length === 0,
    gaps,
    reason:
      gaps.length
        ? "data_gap"
        : "ok"
  };
}

export function detectRecentPriceOutlier(
  candles
) {
  if (
    !Array.isArray(candles) ||
    candles.length < 10
  ) {
    return null;
  }

  const recent =
    candles.slice(-30);

  const closes =
    recent
      .map(
        (candle) =>
          candle.close
      )
      .filter(
        (value) =>
          Number.isFinite(value) &&
          value > 0
      );

  if (
    closes.length < 10
  ) {
    return null;
  }

  const previous =
    closes.slice(
      0,
      -1
    );

  const last =
    closes.at(-1);

  const median =
    calculateMedian(
      previous
    );

  if (
    !Number.isFinite(median) ||
    median <= 0
  ) {
    return null;
  }

  const deviations =
    previous.map(
      (value) =>
        Math.abs(
          value - median
        )
    );

  const medianDeviation =
    calculateMedian(
      deviations
    );

  const relativeChange =
    Math.abs(
      last - median
    ) / median;

  const adaptiveThreshold =
    medianDeviation > 0
      ? Math.max(
          0.08,
          (
            medianDeviation /
            median
          ) * 20
        )
      : 0.08;

  if (
    relativeChange >
    Math.min(
      0.5,
      adaptiveThreshold
    )
  ) {
    return {
      last,
      median,
      relativeChange,
      adaptiveThreshold,
      medianDeviation
    };
  }

  return null;
}

function normalizeTimestamp(
  value
) {
  if (
    value == null ||
    value === ""
  ) {
    return null;
  }

  if (
    typeof value === "string"
  ) {
    const trimmed =
      value.trim();

    if (
      /^\d+(?:\.\d+)?$/.test(
        trimmed
      )
    ) {
      return normalizeTimestamp(
        Number(trimmed)
      );
    }

    const parsed =
      Date.parse(trimmed);

    if (
      Number.isFinite(parsed) &&
      parsed >=
        MIN_VALID_TIMESTAMP_MS &&
      parsed <=
        Date.now() +
          MAX_FUTURE_TIMESTAMP_MS
    ) {
      return parsed;
    }

    return null;
  }

  const numeric =
    Number(value);

  if (
    !Number.isFinite(numeric)
  ) {
    return null;
  }

  let milliseconds =
    numeric;

  if (
    numeric >= 1_000_000_000 &&
    numeric < 100_000_000_000
  ) {
    milliseconds =
      numeric * 1000;
  } else if (
    numeric >=
      1_000_000_000_000_000
  ) {
    milliseconds =
      numeric / 1000;
  }

  if (
    milliseconds <
      MIN_VALID_TIMESTAMP_MS ||
    milliseconds >
      Date.now() +
        MAX_FUTURE_TIMESTAMP_MS
  ) {
    return null;
  }

  return Math.round(
    milliseconds
  );
}

function mergeDuplicateCandles(
  first,
  second
) {
  return {
    time:
      first.time,

    open:
      first.open,

    high:
      Math.max(
        first.high,
        second.high
      ),

    low:
      Math.min(
        first.low,
        second.low
      ),

    close:
      second.close,

    volume:
      Math.max(
        0,
        Number(
          first.volume || 0
        )
      ) +
      Math.max(
        0,
        Number(
          second.volume || 0
        )
      )
  };
}

function calculateDuplicateRatio(
  candles
) {
  if (
    !Array.isArray(candles) ||
    candles.length === 0
  ) {
    return 0;
  }

  const validTimes =
    candles
      .map(
        (candle) =>
          normalizeTimestamp(
            candle?.time ??
            candle?.timestamp ??
            candle?.ts
          )
      )
      .filter(Boolean);

  if (!validTimes.length) {
    return 0;
  }

  const unique =
    new Set(validTimes);

  return (
    (
      validTimes.length -
      unique.size
    ) /
    validTimes.length
  );
}

function calculateFlatRatio(
  candles
) {
  if (
    !Array.isArray(candles) ||
    candles.length === 0
  ) {
    return 0;
  }

  let flat = 0;

  for (const candle of candles) {
    const range =
      candle.high -
      candle.low;

    const body =
      Math.abs(
        candle.close -
        candle.open
      );

    const tolerance =
      Math.max(
        Math.abs(
          candle.close
        ) * 1e-10,
        Number.EPSILON
      );

    if (
      range <= tolerance &&
      body <= tolerance
    ) {
      flat += 1;
    }
  }

  return (
    flat /
    candles.length
  );
}

function calculateMedian(
  values
) {
  const normalized =
    values
      .filter(
        Number.isFinite
      )
      .sort(
        (a, b) =>
          a - b
      );

  if (!normalized.length) {
    return null;
  }

  const middle =
    Math.floor(
      normalized.length / 2
    );

  if (
    normalized.length % 2
  ) {
    return normalized[middle];
  }

  return (
    normalized[middle - 1] +
    normalized[middle]
  ) / 2;
}

function normalizeTimeframe(
  value
) {
  const numeric =
    Number(value);

  if (
    !Number.isInteger(numeric) ||
    numeric < 1 ||
    numeric > 86400
  ) {
    return null;
  }

  return numeric;
}

function finiteNumber(
  value
) {
  const numeric =
    Number(value);

  return Number.isFinite(numeric)
    ? numeric
    : null;
}

function finitePositive(
  value,
  fallback
) {
  const numeric =
    Number(value);

  return (
    Number.isFinite(numeric) &&
    numeric > 0
  )
    ? numeric
    : fallback;
}

function positiveInteger(
  value,
  fallback
) {
  const numeric =
    Number(value);

  return (
    Number.isInteger(numeric) &&
    numeric > 0
  )
    ? numeric
    : fallback;
}

function invalidResult(
  status,
  reason,
  details
) {
  return {
    status,
    ok:
      false,
    reason,
    details,
    candles:
      []
  };
}