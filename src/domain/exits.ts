import { averageVolume, isToppingTail, type Candle } from "./indicators";

/**
 * The exit decider. Pure: no I/O, no clock read, no trading state.
 *
 * It only ever sells what the app opened: every quantity it returns is capped
 * at the position's remaining quantity. The holder's kill switch is not an
 * input on purpose: pausing or stopping blocks new entries, never a
 * protective exit.
 */

export interface PositionState {
  readonly openedQty: number;
  readonly remainingQty: number;
  readonly entry: number;
  readonly stop: number;
  readonly target: number | null;
  /** The high the next breakout has to clear: the prior high of day or swing high. */
  readonly lastBreakoutHigh: number | null;
  readonly trimsDone: number;
  readonly openedAt: number;
}

export interface ExitParams {
  readonly trim_pct: number;
  readonly topping_tail_wick_ratio: number;
  readonly exit_at_target: boolean;
  readonly max_hold_hours: number;
  /** Candles averaged for "above-average volume" on a topping tail; absent = 20. */
  readonly avg_volume_period?: number;
}

export type ExitAction =
  | { readonly kind: "sell_all"; readonly reason: "stop" | "topping_tail" | "target" | "max_hold" | "rsi_overbought"; readonly qty: number; readonly detail: string }
  | { readonly kind: "trim"; readonly qty: number; readonly newStop: number; readonly newBreakoutHigh: number; readonly detail: string }
  | { readonly kind: "raise_stop"; readonly newStop: number; readonly newBreakoutHigh: number; readonly detail: string }
  | { readonly kind: "hold"; readonly detail: string };

/** The stop only ratchets up. */
export function ratchetStop(current: number, proposed: number): number {
  return proposed > current ? proposed : current;
}

/** Never more than the app opened and still holds. */
export function capSellQty(qty: number, remainingQty: number): number {
  if (!(qty > 0) || !(remainingQty > 0)) return 0;
  return Math.min(qty, remainingQty);
}

/** Initial stop: the bottom of the trigger wick minus the buffer. */
export function initialStop(triggerLow: number, bufferPct: number): number {
  return triggerLow * (1 - bufferPct / 100);
}

/**
 * Decide on the latest closed candle. `orderMin` is the venue's smallest
 * order in base units: a trim below it is skipped (the trail still moves).
 */
export function decideExit(args: {
  readonly position: PositionState;
  readonly candles: readonly Candle[];
  readonly params: ExitParams;
  readonly orderMin: number;
  readonly now: number;
}): ExitAction {
  const { position: p, candles, params, orderMin, now } = args;
  const last = candles.at(-1);
  if (!(p.remainingQty > 0)) return { kind: "hold", detail: "nothing left to sell" };
  const all = (reason: "stop" | "topping_tail" | "target" | "max_hold", detail: string): ExitAction => ({
    kind: "sell_all",
    reason,
    qty: capSellQty(p.remainingQty, p.remainingQty),
    detail,
  });

  if (now - p.openedAt >= params.max_hold_hours * 3_600_000) {
    return all("max_hold", `held ${params.max_hold_hours}h, the maximum: exit at market`);
  }
  if (!last) return { kind: "hold", detail: "no candle to read" };

  if (last.l <= p.stop) return all("stop", `low ${last.l} touched the stop ${p.stop}`);
  if (params.exit_at_target && p.target !== null && last.h >= p.target) {
    return all("target", `high ${last.h} reached the planned target ${p.target}`);
  }
  const avgVol = averageVolume(candles.slice(0, -1), params.avg_volume_period ?? 20);
  if (isToppingTail(last, avgVol, params.topping_tail_wick_ratio)) {
    return all("topping_tail", `topping tail on above-average volume (upper wick ≥ ${params.topping_tail_wick_ratio}x body)`);
  }

  if (p.lastBreakoutHigh !== null && last.c > p.lastBreakoutHigh) {
    const newStop = ratchetStop(p.stop, last.l);
    const newHigh = last.h;
    const raw = (p.remainingQty * params.trim_pct) / 100;
    const qty = capSellQty(raw, p.remainingQty);
    const leftover = p.remainingQty - qty;
    // Skip the trim when it, or what would be left, is below the venue minimum.
    if (qty > 0 && qty >= orderMin && (leftover === 0 || leftover >= orderMin)) {
      return { kind: "trim", qty, newStop, newBreakoutHigh: newHigh, detail: `breakout over ${p.lastBreakoutHigh}: trim ${params.trim_pct}% and raise stop to ${newStop}` };
    }
    return {
      kind: "raise_stop",
      newStop,
      newBreakoutHigh: newHigh,
      detail: `breakout over ${p.lastBreakoutHigh}: trim of ${qty} skipped (venue minimum ${orderMin}); stop raised to ${newStop}`,
    };
  }
  return { kind: "hold", detail: `holding; stop ${p.stop}${p.target === null ? "" : `, target ${p.target}`}` };
}

/** Unrealised P&L in USD after the exit fee; null when there is no price (never guessed). */
export function unrealisedUsd(p: { remainingQty: number; entry: number }, mark: number | null, feeRate: number): number | null {
  if (mark === null || !(mark > 0)) return null;
  return p.remainingQty * (mark - p.entry) - p.remainingQty * mark * feeRate;
}


/**
 * Exits for a user strategy's rule (stop_loss_pct, take_profit_pct,
 * trailing_stop_pct, max_hold_hours). Same guarantees as decideExit: it only
 * sells what the app opened, never more, and never reads the trading state.
 * A stop of 0 means the rule has no stop.
 */
export interface RuleExitParams {
  readonly kind: "rule_exits";
  readonly stop_loss_pct: number | null;
  readonly take_profit_pct: number | null;
  readonly trailing_stop_pct: number | null;
  readonly max_hold_hours: number | null;
  /** RSI sell level; absent or null = no RSI sell (rows saved before RSI). */
  readonly rsi_sell_above?: number | null;
  readonly timeframe_minutes: number;
  /** RSI period and candles for the RSI sell; absent = 14 on hourly candles (rows saved before these existed). */
  readonly rsi_period?: number | null;
  readonly rsi_interval_minutes?: number | null;
}

export function isRuleExitParams(v: unknown): v is RuleExitParams {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "rule_exits";
}

/** Stop and target from the entry price. */
export function ruleExitLevels(entry: number, p: Pick<RuleExitParams, "stop_loss_pct" | "take_profit_pct" | "trailing_stop_pct">): { stop: number; target: number | null } {
  const stops = [p.stop_loss_pct, p.trailing_stop_pct].filter((x): x is number => x !== null && x > 0);
  const stop = stops.length > 0 ? entry * (1 - Math.min(...stops) / 100) : 0;
  return { stop, target: p.take_profit_pct !== null ? entry * (1 + p.take_profit_pct / 100) : null };
}

export function decideRuleExit(args: {
  readonly position: PositionState;
  readonly candles: readonly Candle[];
  readonly params: RuleExitParams;
  readonly now: number;
  /** RSI(14) of the hourly closes; null or absent = not read, so it never sells. */
  readonly rsi?: number | null;
  /** Fee per side; the RSI sell needs the close above the entry plus both fees. */
  readonly feeRate?: number;
}): ExitAction {
  const { position: p, candles, params, now } = args;
  if (!(p.remainingQty > 0)) return { kind: "hold", detail: "nothing left to sell" };
  const all = (reason: "stop" | "target" | "max_hold" | "rsi_overbought", detail: string): ExitAction => ({
    kind: "sell_all",
    reason,
    qty: capSellQty(p.remainingQty, p.remainingQty),
    detail,
  });
  if (params.max_hold_hours !== null && now - p.openedAt >= params.max_hold_hours * 3_600_000) {
    return all("max_hold", `held ${params.max_hold_hours}h, the maximum: exit at market`);
  }
  const last = candles.at(-1);
  if (!last) return { kind: "hold", detail: "no candle to read" };
  if (p.stop > 0 && last.l <= p.stop) return all("stop", `low ${last.l} touched the stop ${p.stop}`);
  if (p.target !== null && last.h >= p.target) return all("target", `high ${last.h} reached the take-profit ${p.target}`);
  const rsiLevel = params.rsi_sell_above ?? null;
  const rsiNow = args.rsi ?? null;
  let rsiNote = "";
  if (rsiLevel !== null && rsiNow !== null && rsiNow >= rsiLevel) {
    // Overbought only takes a profit: a breakout buy can open with RSI already
    // high, and selling it at a loss on the next minute would be churn.
    const fee = args.feeRate ?? 0;
    const breakeven = p.entry * (1 + fee) / (1 - fee);
    if (p.entry > 0 && last.c > breakeven) {
      return all("rsi_overbought", `RSI ${rsiNow.toFixed(1)} ≥ ${rsiLevel} (overbought) and the close ${last.c} is above the entry ${p.entry} after fees: sell`);
    }
    rsiNote = `; RSI ${rsiNow.toFixed(1)} is overbought but the close ${last.c} is not above the entry after fees, so it holds`;
  }
  if (params.trailing_stop_pct !== null) {
    const trail = ratchetStop(p.stop, last.h * (1 - params.trailing_stop_pct / 100));
    if (trail > p.stop) {
      return { kind: "raise_stop", newStop: trail, newBreakoutHigh: last.h, detail: `trailing stop raised to ${trail} (${params.trailing_stop_pct}% under the high ${last.h})` };
    }
  }
  return { kind: "hold", detail: `holding; ${p.stop > 0 ? `stop ${p.stop}` : "no stop"}${p.target === null ? "" : `, take-profit ${p.target}`}${rsiLevel === null ? "" : rsiNow === null ? `, RSI sell at ${rsiLevel} (RSI not read)` : rsiNote || `, RSI ${rsiNow.toFixed(1)} vs sell at ${rsiLevel}`}` };
}

/** The exit columns of a strategy rule, exactly as the positions engine stores them: every one carries over. */
export function ruleExitParamsOf(
  rule: Pick<RuleExitParams, "stop_loss_pct" | "take_profit_pct" | "trailing_stop_pct" | "max_hold_hours"> & {
    readonly rsi_sell_above?: number | null;
    readonly exit_candle_minutes?: number | null | undefined;
    readonly rsi_period?: number | null | undefined;
    readonly candle_interval_minutes?: number | null | undefined;
  },
  rsiSellAbove: number | null,
  timeframeMinutes?: number,
): RuleExitParams {
  return {
    kind: "rule_exits",
    stop_loss_pct: rule.stop_loss_pct ?? null,
    take_profit_pct: rule.take_profit_pct ?? null,
    trailing_stop_pct: rule.trailing_stop_pct ?? null,
    max_hold_hours: rule.max_hold_hours ?? null,
    rsi_sell_above: rsiSellAbove,
    timeframe_minutes: timeframeMinutes ?? rule.exit_candle_minutes ?? 5,
    rsi_period: rule.rsi_period ?? null,
    rsi_interval_minutes: rule.candle_interval_minutes ?? null,
  };
}

/**
 * What a new long position gets from its rule: the stored exit params plus
 * the stop and take-profit levels from the entry. Called again with the
 * actual fill price when the buy fills, so the levels follow the real entry.
 */
export function positionExitPlan(params: RuleExitParams, entry: number): { params: RuleExitParams; stop: number; target: number | null } {
  const levels = ruleExitLevels(entry, params);
  return { params, stop: levels.stop, target: levels.target };
}

/* ------------------------------------------------------------ paper shorts */

/**
 * Exits for a PAPER short, the mirror of decideRuleExit. A short profits when
 * the price falls: the stop sits ABOVE the entry, the take-profit BELOW it,
 * and a trailing stop follows the low DOWN and never moves up. Only ever
 * reached for paper positions (a database check refuses a live short).
 * "sell_all" here means: buy back (cover) everything still short.
 */
export function shortExitLevels(entry: number, p: Pick<RuleExitParams, "stop_loss_pct" | "take_profit_pct" | "trailing_stop_pct">): { stop: number; target: number | null } {
  const stops = [p.stop_loss_pct, p.trailing_stop_pct].filter((x): x is number => x !== null && x > 0);
  const stop = stops.length > 0 ? entry * (1 + Math.min(...stops) / 100) : 0;
  return { stop, target: p.take_profit_pct !== null ? entry * (1 - p.take_profit_pct / 100) : null };
}

/** The short stop only ratchets down. */
export function ratchetShortStop(current: number, proposed: number): number {
  if (!(current > 0)) return proposed;
  return proposed < current ? proposed : current;
}

export function decideShortExit(args: {
  readonly position: PositionState;
  readonly candles: readonly Candle[];
  readonly params: RuleExitParams;
  readonly now: number;
}): ExitAction {
  const { position: p, candles, params, now } = args;
  if (!(p.remainingQty > 0)) return { kind: "hold", detail: "nothing left to cover" };
  const all = (reason: "stop" | "target" | "max_hold", detail: string): ExitAction => ({
    kind: "sell_all",
    reason,
    qty: capSellQty(p.remainingQty, p.remainingQty),
    detail,
  });
  if (params.max_hold_hours !== null && now - p.openedAt >= params.max_hold_hours * 3_600_000) {
    return all("max_hold", `short held ${params.max_hold_hours}h, the maximum: cover at market`);
  }
  const last = candles.at(-1);
  if (!last) return { kind: "hold", detail: "no candle to read" };
  if (p.stop > 0 && last.h >= p.stop) return all("stop", `high ${last.h} touched the short stop ${p.stop}: cover`);
  if (p.target !== null && last.l <= p.target) return all("target", `low ${last.l} reached the short take-profit ${p.target}: cover`);
  if (params.trailing_stop_pct !== null) {
    const trail = ratchetShortStop(p.stop, last.l * (1 + params.trailing_stop_pct / 100));
    if (p.stop > 0 && trail < p.stop) {
      return { kind: "raise_stop", newStop: trail, newBreakoutHigh: last.l, detail: `short trailing stop lowered to ${trail} (${params.trailing_stop_pct}% over the low ${last.l})` };
    }
  }
  return { kind: "hold", detail: `holding the short; ${p.stop > 0 ? `stop ${p.stop}` : "no stop"}${p.target === null ? "" : `, take-profit ${p.target}`}` };
}

/** Unrealised USD of a short after the cover fee; null when there is no price (never guessed). */
export function shortUnrealisedUsd(p: { remainingQty: number; entry: number }, mark: number | null, feeRate: number): number | null {
  if (mark === null || !(mark > 0)) return null;
  return p.remainingQty * (p.entry - mark) - p.remainingQty * mark * feeRate;
}
