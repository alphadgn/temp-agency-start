/**
 * Indicator and cost math for the top-20 checklist. Pure. Thresholds come
 * from `SCAN_CHECKLIST`. A missing input is null, never a guessed number.
 */
import { ema, emaSeries } from "@/domain/indicators";
import { SCAN_CHECKLIST, type RewardRiskAssumption } from "@/domain/scan-checklist-config";

export interface HlBar {
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

export interface AdxReading {
  readonly adx: number;
  readonly plusDi: number;
  readonly minusDi: number;
}

/**
 * Wilder ADX. The first smooth is the sum of the first `period` true ranges
 * and directional moves. Later bars use Wilder's recurrence. ADX is the
 * Wilder smooth of the first `period` DX values, then the same recurrence.
 * Null until that many DX values exist.
 */
export function adx(
  bars: readonly HlBar[],
  period: number = SCAN_CHECKLIST.adx.period,
): AdxReading | null {
  if (period < 1 || bars.length < period * 2 + 1) return null;
  if (
    bars.some((bar) => ![bar.high, bar.low, bar.close].every(Number.isFinite) || bar.high < bar.low)
  )
    return null;
  const tr: number[] = [];
  const plus: number[] = [];
  const minus: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i]!;
    const prev = bars[i - 1]!;
    const up = cur.high - prev.high;
    const down = prev.low - cur.low;
    plus.push(up > down && up > 0 ? up : 0);
    minus.push(down > up && down > 0 ? down : 0);
    tr.push(
      Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)),
    );
  }
  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 0; i < period; i++) {
    smoothTr += tr[i]!;
    smoothPlus += plus[i]!;
    smoothMinus += minus[i]!;
  }
  const dxAt = (sTr: number, sPlus: number, sMinus: number) => {
    if (!(sTr > 0)) return null;
    const plusDi = (100 * sPlus) / sTr;
    const minusDi = (100 * sMinus) / sTr;
    const sum = plusDi + minusDi;
    const dx = sum === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / sum;
    return { dx, plusDi, minusDi };
  };
  const first = dxAt(smoothTr, smoothPlus, smoothMinus);
  if (!first) return null;
  const dxs = [first.dx];
  let last = first;
  for (let i = period; i < tr.length; i++) {
    smoothTr = smoothTr - smoothTr / period + tr[i]!;
    smoothPlus = smoothPlus - smoothPlus / period + plus[i]!;
    smoothMinus = smoothMinus - smoothMinus / period + minus[i]!;
    const next = dxAt(smoothTr, smoothPlus, smoothMinus);
    if (!next) return null;
    dxs.push(next.dx);
    last = next;
  }
  if (dxs.length < period) return null;
  let value = 0;
  for (let i = 0; i < period; i++) value += dxs[i]!;
  value /= period;
  for (let i = period; i < dxs.length; i++) value = (value * (period - 1) + dxs[i]!) / period;
  return { adx: value, plusDi: last.plusDi, minusDi: last.minusDi };
}

export interface MacdReading {
  readonly macd: number;
  readonly signal: number;
  readonly histogram: number;
}

/** MACD line is EMA(fast) minus EMA(slow). Signal is the EMA of that line. */
export function macd(
  closes: readonly number[],
  cfg: { fast: number; slow: number; signal: number } = SCAN_CHECKLIST.macd,
): MacdReading | null {
  if (cfg.fast < 1 || cfg.slow <= cfg.fast || cfg.signal < 1) return null;
  if (closes.some((close) => !Number.isFinite(close))) return null;
  const fast = emaSeries(closes, cfg.fast);
  const slow = emaSeries(closes, cfg.slow);
  const line: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    const a = fast[i];
    const b = slow[i];
    if (a == null || b == null) continue;
    line.push(a - b);
  }
  if (line.length < cfg.signal) return null;
  const signal = ema(line, cfg.signal);
  const last = line.at(-1);
  if (signal === null || last === undefined) return null;
  return { macd: last, signal, histogram: last - signal };
}

/** Percent of the mid. Null when the quote is not a real two-sided price. */
export function bidAskSpreadPct(bid: number, ask: number): number | null {
  if (!(bid > 0) || !(ask > 0) || ask < bid || !Number.isFinite(bid) || !Number.isFinite(ask))
    return null;
  const mid = (ask + bid) / 2;
  if (!(mid > 0)) return null;
  return ((ask - bid) / mid) * 100;
}

/**
 * Passes at the limit. A millionth of a percent of slack absorbs binary
 * float noise on a spread that is exactly 0.15, and still fails 0.1501.
 */
export function spreadWithinLimit(
  bid: number,
  ask: number,
  maxPct = SCAN_CHECKLIST.cost.maxSpreadPct,
): { pass: boolean; spreadPct: number | null } {
  const spreadPct = bidAskSpreadPct(bid, ask);
  if (spreadPct === null) return { pass: false, spreadPct: null };
  return { pass: spreadPct <= maxPct + 1e-6, spreadPct };
}

export interface RewardRiskInput {
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly roundTripFeePct: number;
  readonly direction: "long" | "short";
}

/**
 * Reward:risk after a round-trip fee. Risk is the stop distance plus the
 * fee. Reward is the target distance minus the fee. Both are percents of
 * the entry. Null when the stop or the target is on the wrong side.
 */
export function rewardRiskAfterFees(input: RewardRiskInput): number | null {
  const { entry, stop, target, roundTripFeePct, direction } = input;
  if (
    !(entry > 0) ||
    !(roundTripFeePct >= 0) ||
    !Number.isFinite(stop) ||
    !Number.isFinite(target) ||
    !Number.isFinite(roundTripFeePct)
  )
    return null;
  if (direction === "long" && !(stop < entry && target > entry)) return null;
  if (direction === "short" && !(stop > entry && target < entry)) return null;
  const riskPct = (Math.abs(entry - stop) / entry) * 100;
  const rewardPct = (Math.abs(target - entry) / entry) * 100;
  const netReward = rewardPct - roundTripFeePct;
  const netRisk = riskPct + roundTripFeePct;
  if (!(netRisk > 0)) return null;
  return netReward / netRisk;
}

export function rewardRiskClears(
  input: Omit<RewardRiskInput, "roundTripFeePct">,
  assumption: RewardRiskAssumption = SCAN_CHECKLIST.rewardRisk.blockingAssumption,
): { pass: boolean; maker: number | null; taker: number | null } {
  const maker = rewardRiskAfterFees({
    ...input,
    roundTripFeePct: SCAN_CHECKLIST.rewardRisk.makerRoundTripPct,
  });
  const taker = rewardRiskAfterFees({
    ...input,
    roundTripFeePct: SCAN_CHECKLIST.rewardRisk.takerRoundTripPct,
  });
  const min = SCAN_CHECKLIST.rewardRisk.minRatio;
  const makerOk = maker !== null && maker >= min;
  const takerOk = taker !== null && taker >= min;
  const pass =
    assumption === "both" ? makerOk && takerOk : assumption === "taker" ? takerOk : makerOk;
  return { pass, maker, taker };
}

/** Nearest fib target that sits beyond the entry in the trade direction. */
export function firstTarget(
  direction: "long" | "short",
  entry: number,
  targets: readonly number[],
): number | null {
  const beyond = targets.filter(
    (price) => Number.isFinite(price) && (direction === "long" ? price > entry : price < entry),
  );
  if (!beyond.length || !(entry > 0)) return null;
  return direction === "long" ? Math.min(...beyond) : Math.max(...beyond);
}

export function windowReturn(
  closes: readonly number[],
  lookback = SCAN_CHECKLIST.strength.lookbackBars,
): number | null {
  if (lookback < 1 || closes.length <= lookback) return null;
  const then = closes[closes.length - 1 - lookback];
  const now = closes.at(-1);
  if (then === undefined || now === undefined || !(then > 0) || !Number.isFinite(now)) return null;
  return (now - then) / then;
}
