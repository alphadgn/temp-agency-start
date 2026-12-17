/**
 * One checklist for the top-20 scan. Three checks can block (4h base, spread,
 * reward:risk). The rest adjust confidence and never turn a pass into a
 * block. NO TRADE is a valid result. Nothing here places an order.
 */
import {
  assess,
  type Assessment,
  type Bar,
  type Confidence,
  type Lean,
} from "@/domain/market-conditions";
import { fibonacciZones } from "@/domain/market-overlays";
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import {
  adx,
  firstTarget,
  macd,
  rewardRiskClears,
  spreadWithinLimit,
  windowReturn,
} from "@/domain/scan-indicators";

export type CheckState = "pass" | "fail" | "na";

export interface ScanCheck {
  readonly id:
    | "base"
    | "spread"
    | "reward_risk"
    | "strength"
    | "alignment_1h"
    | "alignment_1d"
    | "adx"
    | "macd"
    | "fibonacci"
    | "futures";
  readonly label: string;
  readonly blocking: boolean;
  readonly state: CheckState;
  readonly detail: string;
}

export interface ScanChecklist {
  readonly setup: boolean;
  readonly basePassed: boolean;
  readonly baseLean: Lean;
  readonly lean: Lean;
  readonly confidence: Confidence;
  readonly reason: string;
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly price: number | null;
  readonly indicators: Assessment["indicators"];
  readonly checks: readonly ScanCheck[];
  readonly makerRatio: number | null;
  readonly takerRatio: number | null;
  readonly target: number | null;
  readonly spreadPct: number | null;
}

export interface FuturesSnapshot {
  readonly fundingRate: number | null;
  readonly openInterest: number | null;
  readonly basisPct: number | null;
}

export interface ChecklistInput {
  readonly bars4h: readonly Bar[];
  readonly bars1h: readonly Bar[];
  readonly bars1d: readonly Bar[];
  readonly bid: number | null;
  readonly ask: number | null;
  readonly isBtc: boolean;
  readonly btcReturn: number | null;
  /** `na` when Kraken lists no perpetual. `unavailable` when the read failed. */
  readonly futures: FuturesSnapshot | "na" | "unavailable";
  /**
   * Stock scan only: the baseline is SPY, `isBtc` marks the baseline symbol,
   * `btcReturn` carries the baseline's return, and there is no perpetual.
   * Absent means the Kraken scan, unchanged.
   */
  readonly venue?: "robinhood";
}

const pct = (value: number | null, digits = 2) =>
  value === null ? "unknown" : `${value.toFixed(digits)}%`;
const ratioText = (value: number | null) => (value === null ? "unknown" : `${value.toFixed(2)}:1`);

export function evaluateChecklist(input: ChecklistInput): ScanChecklist {
  const base = assess(input.bars4h);
  const basePassed = base.lean === "long" || base.lean === "short";
  const direction = basePassed ? base.lean : null;
  const spread =
    input.bid !== null && input.ask !== null
      ? spreadWithinLimit(input.bid, input.ask)
      : { pass: false, spreadPct: null };
  const fib = fibonacciZones(input.bars4h);
  const target =
    fib && direction && base.price !== null
      ? firstTarget(direction, base.price, [fib.end, ...fib.extensions.map((level) => level.price)])
      : null;
  const reward =
    direction && base.price !== null && base.invalidation !== null && target !== null
      ? rewardRiskClears({ entry: base.price, stop: base.invalidation, target, direction })
      : { pass: false, maker: null, taker: null };

  const checks: ScanCheck[] = [
    baseCheck(base, input.bars4h.length),
    spreadCheck(spread, input.bid, input.ask),
    rewardCheck(reward, direction, target),
    strengthCheck(direction, input),
    alignmentCheck("alignment_1h", "1h", input.bars1h, direction),
    alignmentCheck("alignment_1d", "Daily", input.bars1d, direction),
    adxCheck(input.bars4h, direction),
    macdCheck(input.bars4h, direction),
    fibCheck(fib, base.price, base.invalidation, direction),
    futuresCheck(input.futures, input.venue),
  ];

  const blockingFail = checks.filter((check) => check.blocking && check.state === "fail");
  const setup = blockingFail.length === 0;
  const scoreFails = basePassed
    ? checks.filter((check) => !check.blocking && check.state === "fail").length
    : 0;
  const confidence = lowerConfidence(base.confidence, scoreFails);
  const reason = setup
    ? base.reason
    : blockingFail.length
      ? `No trade: ${blockingFail.map((check) => check.detail).join(" ")}`
      : base.reason;

  return {
    setup,
    basePassed,
    baseLean: base.lean,
    lean: setup ? base.lean : "no_trade",
    confidence,
    reason,
    entryIdea: setup ? base.entryIdea : null,
    invalidation: setup ? base.invalidation : base.invalidation,
    price: base.price,
    indicators: base.indicators,
    checks,
    makerRatio: reward.maker,
    takerRatio: reward.taker,
    target,
    spreadPct: spread.spreadPct,
  };
}

/**
 * The Fact Checker replaced the price. Stop and target stay the setup's levels.
 * Reward:risk, the setup bit, and the ratios are recomputed at the corrected
 * entry. A setup that no longer clears 2:1 after costs fails.
 */
export function recomputeChecklistAfterPriceCorrection(
  checklist: ScanChecklist,
  correctedPrice: number,
  source: string,
): ScanChecklist {
  if (!(correctedPrice > 0) || !Number.isFinite(correctedPrice)) {
    return {
      ...checklist,
      setup: false,
      lean: "no_trade",
      entryIdea: null,
      reason: "No trade: the corrected price was not usable.",
    };
  }
  const direction =
    checklist.baseLean === "long" || checklist.baseLean === "short" ? checklist.baseLean : null;
  const stop = checklist.invalidation;
  const target = checklist.target;
  const reward =
    direction && stop !== null && target !== null
      ? rewardRiskClears({ entry: correctedPrice, stop, target, direction })
      : { pass: false, maker: null, taker: null };
  const checks = checklist.checks.map((check) =>
    check.id === "reward_risk" ? rewardCheck(reward, direction, target) : check,
  );
  const blockingFail = checks.filter((check) => check.blocking && check.state === "fail");
  const setup = blockingFail.length === 0;
  const note = `Fact Checker corrected the price to ${correctedPrice} from ${source} and recomputed reward to risk and sizing at that price.`;
  const reason = setup
    ? `${checklist.reason} ${note}`.trim()
    : `No trade: ${blockingFail.map((check) => check.detail).join(" ")} ${note}`.trim();
  return {
    ...checklist,
    setup,
    lean: setup ? checklist.baseLean : "no_trade",
    price: correctedPrice,
    makerRatio: reward.maker,
    takerRatio: reward.taker,
    checks,
    reason,
    entryIdea: setup ? checklist.entryIdea : null,
  };
}

function baseCheck(base: Assessment, bars: number): ScanCheck {
  const passed = base.lean === "long" || base.lean === "short";
  return {
    id: "base",
    label: "4h base",
    blocking: true,
    state: passed ? "pass" : "fail",
    detail: passed
      ? base.reason
      : bars < SCAN_CHECKLIST.base.minClosedBars
        ? `Fewer than ${SCAN_CHECKLIST.base.minClosedBars} closed 4h bars.`
        : base.reason,
  };
}

function spreadCheck(
  spread: { pass: boolean; spreadPct: number | null },
  bid: number | null,
  ask: number | null,
): ScanCheck {
  const limit = SCAN_CHECKLIST.cost.maxSpreadPct;
  const detail =
    bid === null || ask === null || spread.spreadPct === null
      ? "Bid/ask was not read, so the spread gate fails closed."
      : spread.pass
        ? `Spread ${pct(spread.spreadPct, 3)} is within ${limit}%.`
        : `Spread ${pct(spread.spreadPct, 3)} is wider than ${limit}%.`;
  return {
    id: "spread",
    label: "Spread",
    blocking: true,
    state: spread.pass ? "pass" : "fail",
    detail,
  };
}

function rewardCheck(
  reward: { pass: boolean; maker: number | null; taker: number | null },
  direction: "long" | "short" | null,
  target: number | null,
): ScanCheck {
  const cfg = SCAN_CHECKLIST.rewardRisk;
  let detail: string;
  if (!direction) detail = "No 4h lean, so reward to risk is not a pass.";
  else if (target === null || reward.maker === null)
    detail = "No fib target beyond the entry, so reward to risk fails closed.";
  else if (reward.pass)
    detail = `Maker ${ratioText(reward.maker)} after a ${cfg.makerRoundTripPct.toFixed(2)}% round trip. Taker ${ratioText(reward.taker)} after ${cfg.takerRoundTripPct.toFixed(2)}%.`;
  else
    detail = `Maker ${ratioText(reward.maker)} is below ${cfg.minRatio}:1 after a ${cfg.makerRoundTripPct.toFixed(2)}% round trip. Taker ${ratioText(reward.taker)}.`;
  return {
    id: "reward_risk",
    label: "R:R",
    blocking: true,
    state: reward.pass ? "pass" : "fail",
    detail,
  };
}

function strengthCheck(direction: "long" | "short" | null, input: ChecklistInput): ScanCheck {
  const bench = input.venue === "robinhood" ? "SPY" : "BTC";
  const label = `vs ${bench}`;
  if (input.isBtc)
    return {
      id: "strength",
      label,
      blocking: false,
      state: "na",
      detail: `${bench} is the baseline.`,
    };
  if (!direction)
    return {
      id: "strength",
      label,
      blocking: false,
      state: "na",
      detail: `No 4h lean to compare with ${bench}.`,
    };
  const coin = windowReturn(input.bars4h.map((bar) => bar.close));
  if (coin === null || input.btcReturn === null)
    return {
      id: "strength",
      label,
      blocking: false,
      state: "na",
      detail: `Not enough closes to compare with ${bench}.`,
    };
  const relative = coin - input.btcReturn;
  const pass = direction === "long" ? relative > 0 : relative < 0;
  const detail = `${(relative * 100).toFixed(2)} percentage points versus ${bench} over ${SCAN_CHECKLIST.strength.lookbackBars} closed 4h bars.`;
  return {
    id: "strength",
    label,
    blocking: false,
    state: pass ? "pass" : "fail",
    detail,
  };
}

function alignmentCheck(
  id: "alignment_1h" | "alignment_1d",
  label: string,
  bars: readonly Bar[],
  direction: "long" | "short" | null,
): ScanCheck {
  if (!direction)
    return { id, label, blocking: false, state: "na", detail: "No 4h lean to align." };
  const trend = assess(bars).indicators.trend;
  if (trend === "unknown")
    return {
      id,
      label,
      blocking: false,
      state: "na",
      detail: `${label} trend needs more closed candles.`,
    };
  const pass =
    (direction === "long" && trend === "up") || (direction === "short" && trend === "down");
  return {
    id,
    label,
    blocking: false,
    state: pass ? "pass" : "fail",
    detail: pass
      ? `${label} trend is ${trend}, with the 4h lean.`
      : `${label} trend is ${trend}, against the 4h lean.`,
  };
}

function adxCheck(bars: readonly Bar[], direction: "long" | "short" | null): ScanCheck {
  if (!direction)
    return {
      id: "adx",
      label: "ADX",
      blocking: false,
      state: "na",
      detail: "No 4h lean to grade ADX against.",
    };
  const reading = adx(bars, SCAN_CHECKLIST.adx.period);
  if (!reading)
    return {
      id: "adx",
      label: "ADX",
      blocking: false,
      state: "na",
      detail: "Not enough 4h bars for ADX.",
    };
  const strong = reading.adx >= SCAN_CHECKLIST.adx.threshold;
  const agrees =
    direction === "long" ? reading.plusDi >= reading.minusDi : reading.minusDi >= reading.plusDi;
  const pass = strong && agrees;
  const detail = `ADX ${reading.adx.toFixed(1)} (threshold ${SCAN_CHECKLIST.adx.threshold}). +DI ${reading.plusDi.toFixed(1)}, -DI ${reading.minusDi.toFixed(1)}.`;
  return { id: "adx", label: "ADX", blocking: false, state: pass ? "pass" : "fail", detail };
}

function macdCheck(bars: readonly Bar[], direction: "long" | "short" | null): ScanCheck {
  if (!direction)
    return {
      id: "macd",
      label: "MACD",
      blocking: false,
      state: "na",
      detail: "No 4h lean for MACD to confirm.",
    };
  const reading = macd(bars.map((bar) => bar.close));
  if (!reading)
    return {
      id: "macd",
      label: "MACD",
      blocking: false,
      state: "na",
      detail: "Not enough 4h closes for MACD 12/26/9.",
    };
  const pass = direction === "long" ? reading.histogram >= 0 : reading.histogram <= 0;
  return {
    id: "macd",
    label: "MACD",
    blocking: false,
    state: pass ? "pass" : "fail",
    detail: `MACD ${reading.macd.toFixed(4)}, signal ${reading.signal.toFixed(4)}, histogram ${reading.histogram.toFixed(4)}. Confirmation only.`,
  };
}

function fibCheck(
  fib: ReturnType<typeof fibonacciZones>,
  price: number | null,
  stop: number | null,
  direction: "long" | "short" | null,
): ScanCheck {
  if (!direction)
    return {
      id: "fibonacci",
      label: "Fib",
      blocking: false,
      state: "na",
      detail: "No 4h lean for the retracement zone.",
    };
  if (!fib || price === null)
    return {
      id: "fibonacci",
      label: "Fib",
      blocking: false,
      state: "na",
      detail: "No confirmed swing leg on the 4h chart.",
    };
  const zoneLow = fib.levels.find(
    (level) => level.ratio === SCAN_CHECKLIST.fibonacci.entryLow,
  )?.price;
  const zoneHigh = fib.levels.find(
    (level) => level.ratio === SCAN_CHECKLIST.fibonacci.entryHigh,
  )?.price;
  const stopLevel = fib.levels.find(
    (level) => level.ratio === SCAN_CHECKLIST.fibonacci.stopBeyond,
  )?.price;
  if (zoneLow === undefined || zoneHigh === undefined || stopLevel === undefined) {
    return {
      id: "fibonacci",
      label: "Fib",
      blocking: false,
      state: "na",
      detail: "Fibonacci levels are incomplete.",
    };
  }
  const aligned =
    (direction === "long" && fib.direction === "up") ||
    (direction === "short" && fib.direction === "down");
  const lo = Math.min(zoneLow, zoneHigh);
  const hi = Math.max(zoneLow, zoneHigh);
  const inZone = aligned && price >= lo && price <= hi;
  const stopOk =
    aligned && stop !== null && (fib.direction === "up" ? stop <= stopLevel : stop >= stopLevel);
  const pass = inZone && stopOk;
  const detail = !aligned
    ? `The confirmed swing is ${fib.direction}, against the 4h lean.`
    : `Price ${inZone ? "is" : "is not"} in the 38.2–61.8% zone (${lo.toFixed(4)}–${hi.toFixed(4)}). Stop ${stopOk ? "is" : "is not"} beyond 78.6% at ${stopLevel.toFixed(4)}.`;
  return { id: "fibonacci", label: "Fib", blocking: false, state: pass ? "pass" : "fail", detail };
}

function futuresCheck(futures: ChecklistInput["futures"], venue?: "robinhood"): ScanCheck {
  if (futures === "na")
    return {
      id: "futures",
      label: "Futures",
      blocking: false,
      state: "na",
      detail: venue === "robinhood" ? "Stocks and ETFs have no perpetual futures to read." : "No Kraken futures contract for this pair.",
    };
  if (futures === "unavailable")
    return {
      id: "futures",
      label: "Futures",
      blocking: false,
      state: "na",
      detail: "Kraken futures was not read.",
    };
  const funding =
    futures.fundingRate === null ? "unknown" : `${(futures.fundingRate * 100).toFixed(4)}%`;
  const basis = pct(futures.basisPct, 3);
  const oi =
    futures.openInterest === null ? "unknown" : futures.openInterest.toLocaleString("en-US");
  return {
    id: "futures",
    label: "Futures",
    blocking: false,
    state: "pass",
    detail: `Funding ${funding}, open interest ${oi}, basis ${basis}.`,
  };
}

function lowerConfidence(start: Confidence, steps: number): Confidence {
  const order: Confidence[] = ["low", "medium", "high"];
  const index = Math.max(0, order.indexOf(start) - Math.max(0, steps));
  return order[index] ?? "low";
}
