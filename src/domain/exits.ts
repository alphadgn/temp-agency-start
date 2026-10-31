import { DEFAULT_TAKER_RATE } from "./fees";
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
  /** Net profit a topping tail, max hold or trim sale must make, %; absent = 0.3. */
  readonly min_profit_pct?: number;
  /** Sell at max hold even at a loss; absent = false. */
  readonly force_exit_at_max_hold?: boolean;
  /** Slippage counted in the profit gate, bp; absent = 0. */
  readonly slippage_bps?: number;
}

export type ExitAction =
  | { readonly kind: "sell_all"; readonly reason: "stop" | "topping_tail" | "target" | "max_hold" | "rsi_overbought" | "revalidation"; readonly qty: number; readonly detail: string }
  | { readonly kind: "trim"; readonly qty: number; readonly newStop: number; readonly newBreakoutHigh: number; readonly detail: string }
  | { readonly kind: "raise_stop"; readonly newStop: number; readonly newBreakoutHigh: number; readonly detail: string }
  | { readonly kind: "hold"; readonly detail: string };

/** Every exit other than the stop and the take-profit needs at least this net profit, %. */
export const DEFAULT_MIN_PROFIT_PCT = 0.3;

/**
 * Prices in notes and on cards at the venue's tick precision with thousands
 * separators: "2,389.78", never "2389.7819999999997". Without a tick, the
 * decimals follow the size of the price (Kraken's USD/USDC majors tick at 0.01).
 */
export function formatPrice(n: number, tickSize: number | null = null): string {
  if (!Number.isFinite(n)) return String(n);
  const decimals =
    tickSize !== null && tickSize > 0
      ? Math.max(0, Math.min(10, Math.round(-Math.log10(tickSize))))
      : Math.abs(n) >= 100 ? 2 : Math.abs(n) >= 1 ? 4 : 6;
  return n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

const fp = (n: number) => formatPrice(n);

/**
 * Net result of selling (long) or buying back (short) now, in % of what the
 * position cost, after the fee on both sides and the slippage allowed.
 */
export function netExitPct(args: { readonly side: "long" | "short"; readonly entry: number; readonly price: number; readonly feeRate: number; readonly slippageBps: number }): number {
  const { entry, price, feeRate } = args;
  const slip = Math.max(0, args.slippageBps) / 10_000;
  if (!(entry > 0) || !(price > 0)) return Number.NEGATIVE_INFINITY;
  if (args.side === "long") {
    const cost = entry * (1 + feeRate);
    return ((price * (1 - feeRate - slip) - cost) / cost) * 100;
  }
  return ((entry * (1 - feeRate) - price * (1 + feeRate + slip)) / entry) * 100;
}

/**
 * The profit-first gate. The stop-loss may always sell at a loss and the
 * take-profit is profit by construction; every other exit (RSI sell, topping
 * tail, max hold, trim) passes only if the sale nets at least `minProfitPct`
 * after both fees and slippage. Otherwise the position keeps holding until the
 * take-profit, the trailing stop or the stop-loss.
 */
export function profitGate(args: {
  readonly side: "long" | "short";
  readonly entry: number;
  readonly price: number;
  readonly feeRate: number;
  readonly slippageBps: number;
  readonly minProfitPct: number;
}): { readonly ok: boolean; readonly netPct: number; readonly text: string } {
  const netPct = netExitPct(args);
  const ok = Number.isFinite(netPct) && netPct >= args.minProfitPct;
  return { ok, netPct, text: `net ${Number.isFinite(netPct) ? netPct.toFixed(2) : "unknown"}% after fees and slippage ${ok ? "≥" : "<"} ${args.minProfitPct}% minimum profit` };
}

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
  /** Fee per side for the profit gate; absent = the default estimate. */
  readonly feeRate?: number;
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
  const gate = (price: number) =>
    profitGate({
      side: "long",
      entry: p.entry,
      price,
      feeRate: args.feeRate ?? DEFAULT_TAKER_RATE,
      slippageBps: params.slippage_bps ?? 0,
      minProfitPct: params.min_profit_pct ?? DEFAULT_MIN_PROFIT_PCT,
    });
  const atMaxHold = now - p.openedAt >= params.max_hold_hours * 3_600_000;
  if (atMaxHold && params.force_exit_at_max_hold === true) {
    return all("max_hold", `held ${params.max_hold_hours}h, the maximum: forced exit at market (set to exit even at a loss)`);
  }
  if (!last) return { kind: "hold", detail: "no candle to read" };

  // The stop is the protective case: it may always sell at a loss.
  if (last.l <= p.stop) return all("stop", `low ${fp(last.l)} touched the stop ${fp(p.stop)}`);
  if (params.exit_at_target && p.target !== null && last.h >= p.target) {
    return all("target", `high ${fp(last.h)} reached the planned target ${fp(p.target)}`);
  }
  const notes: string[] = [];
  if (atMaxHold) {
    const g = gate(last.c);
    if (g.ok) return all("max_hold", `held ${params.max_hold_hours}h, the maximum, and the close ${fp(last.c)} is in profit (${g.text}): exit`);
    notes.push(`max hold ${params.max_hold_hours}h reached but ${g.text}, so it keeps holding`);
  }
  const avgVol = averageVolume(candles.slice(0, -1), params.avg_volume_period ?? 20);
  if (isToppingTail(last, avgVol, params.topping_tail_wick_ratio)) {
    const g = gate(last.c);
    if (g.ok) return all("topping_tail", `topping tail on above-average volume (upper wick ≥ ${params.topping_tail_wick_ratio}x body), ${g.text}: sell`);
    notes.push(`topping tail seen but ${g.text}, so it keeps holding`);
  }

  if (p.lastBreakoutHigh !== null && last.c > p.lastBreakoutHigh) {
    const newStop = ratchetStop(p.stop, last.l);
    const newHigh = last.h;
    const raw = (p.remainingQty * params.trim_pct) / 100;
    const qty = capSellQty(raw, p.remainingQty);
    const leftover = p.remainingQty - qty;
    const g = gate(last.c);
    // Skip the trim when it, or what would be left, is below the venue minimum, or when it would not net the minimum profit.
    if (qty > 0 && qty >= orderMin && (leftover === 0 || leftover >= orderMin) && g.ok) {
      return { kind: "trim", qty, newStop, newBreakoutHigh: newHigh, detail: `breakout over ${fp(p.lastBreakoutHigh)}: trim ${params.trim_pct}% (${g.text}) and raise stop to ${fp(newStop)}` };
    }
    const why = !g.ok ? g.text : `venue minimum ${orderMin}`;
    return {
      kind: "raise_stop",
      newStop,
      newBreakoutHigh: newHigh,
      detail: `breakout over ${fp(p.lastBreakoutHigh)}: trim of ${qty} skipped (${why}); stop raised to ${fp(newStop)}`,
    };
  }
  return { kind: "hold", detail: `holding; stop ${fp(p.stop)}${p.target === null ? "" : `, target ${fp(p.target)}`}${notes.length ? `; ${notes.join("; ")}` : ""}` };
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
  /** Net profit an RSI sell or a max-hold sale must make, %; absent = 0.3. */
  readonly min_profit_pct?: number | null;
  /** Sell at max hold even at a loss; absent = false. */
  readonly force_exit_at_max_hold?: boolean | null;
  /** Slippage counted in the profit gate, bp; absent = 0. */
  readonly slippage_bps?: number | null;
  /** Trailing stop waits until the high reaches entry + 1R (R = stop_loss_pct); absent = trails at once. */
  readonly trail_start_after_r?: boolean | null;
  /** Take-profit as a maker (post-only) limit; absent = taker. */
  readonly take_profit_post_only?: boolean | null;
  /** Trailing by ×ATR(14) on the signal timeframe, converted to a % when the native trailing stop is placed. */
  readonly trail_mode?: "pct" | "atr" | null;
  readonly trail_atr_mult?: number | null;
  /** The trailing % actually placed (ATR mode), so the app-side trail uses the same distance. */
  readonly trail_pct_placed?: number | null;
}

/** Whether the trailing stop is live for this position yet (always, unless it waits for +1R). */
export function trailingLive(p: Pick<RuleExitParams, "trail_start_after_r" | "stop_loss_pct">, entry: number, high: number): boolean {
  if (p.trail_start_after_r !== true) return true;
  if (p.stop_loss_pct === null || !(p.stop_loss_pct > 0) || !(entry > 0)) return false;
  return high >= entry * (1 + p.stop_loss_pct / 100);
}

export function isRuleExitParams(v: unknown): v is RuleExitParams {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "rule_exits";
}

/** Stop and target from the entry price. */
export function ruleExitLevels(entry: number, p: Pick<RuleExitParams, "stop_loss_pct" | "take_profit_pct" | "trailing_stop_pct"> & { readonly trail_start_after_r?: boolean | null | undefined }): { stop: number; target: number | null } {
  // A trailing stop that waits for +1R does not set the opening stop: the stationary stop does.
  const trail = p.trail_start_after_r === true && p.stop_loss_pct !== null && p.stop_loss_pct > 0 ? null : p.trailing_stop_pct;
  const stops = [p.stop_loss_pct, trail].filter((x): x is number => x !== null && x > 0);
  const stop = stops.length > 0 ? entry * (1 - Math.min(...stops) / 100) : 0;
  return { stop, target: p.take_profit_pct !== null ? entry * (1 + p.take_profit_pct / 100) : null };
}

export function decideRuleExit(args: {
  readonly position: PositionState;
  readonly candles: readonly Candle[];
  readonly params: RuleExitParams;
  readonly now: number;
  /** RSI of the rule's candles; null or absent = not read, so it never sells. */
  readonly rsi?: number | null;
  /** Fee per side for the profit gate; absent = the default estimate. */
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
  const gate = (price: number) =>
    profitGate({
      side: "long",
      entry: p.entry,
      price,
      feeRate: args.feeRate ?? DEFAULT_TAKER_RATE,
      slippageBps: params.slippage_bps ?? 0,
      minProfitPct: params.min_profit_pct ?? DEFAULT_MIN_PROFIT_PCT,
    });
  const atMaxHold = params.max_hold_hours !== null && now - p.openedAt >= params.max_hold_hours * 3_600_000;
  if (atMaxHold && params.force_exit_at_max_hold === true) {
    return all("max_hold", `held ${params.max_hold_hours}h, the maximum: forced exit at market (set to exit even at a loss)`);
  }
  const last = candles.at(-1);
  if (!last) return { kind: "hold", detail: "no candle to read" };
  // The stop (fixed or trailing) is the protective case: it may always sell at a loss.
  if (p.stop > 0 && last.l <= p.stop) return all("stop", `low ${fp(last.l)} touched the stop ${fp(p.stop)}`);
  if (p.target !== null && last.h >= p.target) return all("target", `high ${fp(last.h)} reached the take-profit ${fp(p.target)}`);
  const notes: string[] = [];
  if (atMaxHold) {
    const g = gate(last.c);
    if (g.ok) return all("max_hold", `held ${params.max_hold_hours}h, the maximum, and the close ${fp(last.c)} is in profit (${g.text}): exit`);
    notes.push(`max hold ${params.max_hold_hours}h reached but ${g.text}, so it keeps holding`);
  }
  const rsiLevel = params.rsi_sell_above ?? null;
  const rsiNow = args.rsi ?? null;
  if (rsiLevel !== null && rsiNow !== null && rsiNow >= rsiLevel) {
    // Overbought only takes a profit: a breakout buy can open with RSI already
    // high, and selling it at a loss on the next minute would be churn.
    const g = gate(last.c);
    if (g.ok) return all("rsi_overbought", `RSI ${rsiNow.toFixed(1)} ≥ ${rsiLevel} (overbought) and the close ${fp(last.c)} is in profit (${g.text}): sell`);
    notes.push(`RSI ${rsiNow.toFixed(1)} is overbought but ${g.text}, so it holds`);
  }
  if (params.trailing_stop_pct !== null && trailingLive(params, p.entry, Math.max(last.h, p.lastBreakoutHigh ?? 0))) {
    const trail = ratchetStop(p.stop, last.h * (1 - params.trailing_stop_pct / 100));
    if (trail > p.stop) {
      return { kind: "raise_stop", newStop: trail, newBreakoutHigh: last.h, detail: `trailing stop raised to ${fp(trail)} (${params.trailing_stop_pct}% under the high ${fp(last.h)})` };
    }
  }
  const rsiTail = rsiLevel === null ? "" : rsiNow === null ? `, RSI sell at ${rsiLevel} (RSI not read)` : rsiNow >= rsiLevel ? "" : `, RSI ${rsiNow.toFixed(1)} vs sell at ${rsiLevel}`;
  return { kind: "hold", detail: `holding; ${p.stop > 0 ? `stop ${fp(p.stop)}` : "no stop"}${p.target === null ? "" : `, take-profit ${fp(p.target)}`}${rsiTail}${notes.length ? `; ${notes.join("; ")}` : ""}` };
}

/** The exit columns of a strategy rule, exactly as the positions engine stores them: every one carries over. */
export function ruleExitParamsOf(
  rule: Pick<RuleExitParams, "stop_loss_pct" | "take_profit_pct" | "trailing_stop_pct" | "max_hold_hours"> & {
    readonly rsi_sell_above?: number | null;
    readonly exit_candle_minutes?: number | null | undefined;
    readonly rsi_period?: number | null | undefined;
    readonly candle_interval_minutes?: number | null | undefined;
    readonly min_profit_pct?: number | null | undefined;
    readonly force_exit_at_max_hold?: boolean | null | undefined;
    readonly slippage_bps?: number | null | undefined;
    readonly trail_start_after_r?: boolean | null | undefined;
    readonly take_profit_post_only?: boolean | null | undefined;
    readonly trail_mode?: "pct" | "atr" | null | undefined;
    readonly trail_atr_mult?: number | null | undefined;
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
    min_profit_pct: rule.min_profit_pct ?? DEFAULT_MIN_PROFIT_PCT,
    force_exit_at_max_hold: rule.force_exit_at_max_hold ?? false,
    slippage_bps: rule.slippage_bps ?? null,
    // Only written when set, so positions from rules without them store exactly what they did before.
    ...(rule.trail_start_after_r === true ? { trail_start_after_r: true } : {}),
    ...(rule.take_profit_post_only === true ? { take_profit_post_only: true } : {}),
    ...(rule.trail_mode === "atr" && rule.trail_atr_mult ? { trail_mode: "atr" as const, trail_atr_mult: rule.trail_atr_mult } : {}),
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
  readonly feeRate?: number;
}): ExitAction {
  const { position: p, candles, params, now } = args;
  if (!(p.remainingQty > 0)) return { kind: "hold", detail: "nothing left to cover" };
  const all = (reason: "stop" | "target" | "max_hold", detail: string): ExitAction => ({
    kind: "sell_all",
    reason,
    qty: capSellQty(p.remainingQty, p.remainingQty),
    detail,
  });
  const atMaxHold = params.max_hold_hours !== null && now - p.openedAt >= params.max_hold_hours * 3_600_000;
  if (atMaxHold && params.force_exit_at_max_hold === true) {
    return all("max_hold", `short held ${params.max_hold_hours}h, the maximum: forced cover at market (set to exit even at a loss)`);
  }
  const last = candles.at(-1);
  if (!last) return { kind: "hold", detail: "no candle to read" };
  if (p.stop > 0 && last.h >= p.stop) return all("stop", `high ${fp(last.h)} touched the short stop ${fp(p.stop)}: cover`);
  if (p.target !== null && last.l <= p.target) return all("target", `low ${fp(last.l)} reached the short take-profit ${fp(p.target)}: cover`);
  const notes: string[] = [];
  if (atMaxHold) {
    const g = profitGate({ side: "short", entry: p.entry, price: last.c, feeRate: args.feeRate ?? DEFAULT_TAKER_RATE, slippageBps: params.slippage_bps ?? 0, minProfitPct: params.min_profit_pct ?? DEFAULT_MIN_PROFIT_PCT });
    if (g.ok) return all("max_hold", `short held ${params.max_hold_hours}h, the maximum, and in profit (${g.text}): cover`);
    notes.push(`max hold ${params.max_hold_hours}h reached but ${g.text}, so it keeps holding`);
  }
  if (params.trailing_stop_pct !== null) {
    const trail = ratchetShortStop(p.stop, last.l * (1 + params.trailing_stop_pct / 100));
    if (p.stop > 0 && trail < p.stop) {
      return { kind: "raise_stop", newStop: trail, newBreakoutHigh: last.l, detail: `short trailing stop lowered to ${fp(trail)} (${params.trailing_stop_pct}% over the low ${fp(last.l)})` };
    }
  }
  return { kind: "hold", detail: `holding the short; ${p.stop > 0 ? `stop ${fp(p.stop)}` : "no stop"}${p.target === null ? "" : `, take-profit ${fp(p.target)}`}${notes.length ? `; ${notes.join("; ")}` : ""}` };
}

/** Unrealised USD of a short after the cover fee; null when there is no price (never guessed). */
export function shortUnrealisedUsd(p: { remainingQty: number; entry: number }, mark: number | null, feeRate: number): number | null {
  if (mark === null || !(mark > 0)) return null;
  return p.remainingQty * (p.entry - mark) - p.remainingQty * mark * feeRate;
}
