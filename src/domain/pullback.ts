import { STRATEGY_NAMES } from "@/domain/strategy-names";
import { z } from "zod";
import {
  RESISTANCE_SOURCES,
  emaSeries,
  higherHighsHigherLows,
  isWickRetest,
  resistanceLadder,
  sessionVwap,
  volumeDryUpAndReturn,
  type Candle,
} from "./indicators";

/**
 * The Perfect Pullback strategy, as transcribed from the holder's video.
 * Pure: no I/O, no clock read.
 *
 * Entry needs all three: Range (room to the next resistance), Uptrend
 * (above VWAP, 9 EMA over 20 EMA, higher highs and higher lows) and
 * Confirmation (a candle that wicks under the 9 EMA and closes back above it,
 * with volume drying up on the pullback and returning on the trigger).
 */

export const pullbackParamsSchema = z.object({
  timeframe_minutes: z.union([z.literal(1), z.literal(5), z.literal(15)]).default(5),
  min_reward_risk: z.number().finite().min(0.5).max(20).default(2),
  stop_buffer_pct: z.number().finite().min(0).max(5).default(0.1),
  trim_pct: z.number().finite().min(0).max(100).default(33),
  topping_tail_wick_ratio: z.number().finite().min(0.5).max(20).default(2),
  exit_at_target: z.boolean().default(true),
  max_hold_hours: z.number().finite().min(0.25).max(24 * 14).default(24),
  risk_per_trade_usd: z.number().finite().positive().max(100_000).default(10),
  assets: z.array(z.enum(["BTC", "ETH", "SOL"])).min(1).default(["BTC", "ETH", "SOL"]),
  quote: z.enum(["USDC", "USD"]).default("USDC"),
  /** Fast and slow EMA lengths, candles (the video's 9 and 20). */
  ema_fast: z.number().int().min(2).max(50).default(9),
  ema_slow: z.number().int().min(3).max(200).default(20),
  /** VWAP session: the UTC day of the trigger candle, or the 24 hours before it. */
  vwap_session: z.enum(["utc_day", "rolling_24h"]).default("utc_day"),
  /** Candles either side that make a swing high or low. */
  swing_span: z.number().int().min(1).max(10).default(2),
  /** Candles needed before the checklist is read at all. */
  min_candles: z.number().int().min(10).max(300).default(30),
  /** Which levels count as the next resistance. */
  resistance_sources: z.array(z.enum(RESISTANCE_SOURCES)).min(1).default([...RESISTANCE_SOURCES]),
  /** Period of the daily moving average used as resistance, days. */
  daily_ma_period: z.number().int().min(5).max(200).default(20),
  /** Candles in the pullback (and in the window before it) for the volume read. */
  volume_lookback: z.number().int().min(1).max(20).default(3),
  /** Pullback volume must average below this multiple of the window before it. */
  volume_dry_up_ratio: z.number().finite().min(0.1).max(2).default(1),
  /** The trigger candle's volume must be above this multiple of the pullback average. */
  volume_return_ratio: z.number().finite().min(0.5).max(10).default(1),
  /** Candles averaged for "above-average volume" on a topping tail. */
  avg_volume_period: z.number().int().min(5).max(100).default(20),
  /** Net profit a topping tail, max hold or trim sale must make after both fees, %. */
  min_profit_pct: z.number().finite().min(0).max(20).default(0.3),
  /** Sell at max hold even at a loss. */
  force_exit_at_max_hold: z.boolean().default(false),
  /** Live entry order: "market" (marketable limit, as before) or a post-only limit at the trigger close. */
  entry_order_type: z.enum(["market", "limit_post_only"]).default("market"),
  /** Signal bars an unfilled post-only limit rests before it is cancelled ("missed"). */
  cancel_after_bars: z.number().int().min(1).max(50).default(3),
}).refine((p) => p.ema_fast < p.ema_slow, { message: "ema_fast must be shorter than ema_slow" })
  .refine((p) => p.min_candles >= p.ema_slow && p.min_candles >= p.volume_lookback * 2 + 1, {
    message: "min_candles must cover the slow EMA and both volume windows",
  });

export type PullbackParams = z.infer<typeof pullbackParamsSchema>;

export const PULLBACK_DEFAULTS: PullbackParams = pullbackParamsSchema.parse({});

/** Values the video does not state; the card labels them "our defaults, not from the video". */
export const PULLBACK_UNSTATED: readonly (keyof PullbackParams)[] = [
  "timeframe_minutes",
  "min_reward_risk",
  "stop_buffer_pct",
  "trim_pct",
  "topping_tail_wick_ratio",
  "exit_at_target",
  "max_hold_hours",
  "assets",
  "quote",
];

export const PULLBACK_NAME = STRATEGY_NAMES.pullback;
export const PULLBACK_THEME =
  "Buys a pullback that retests the 9 EMA in an uptrend with room to the next resistance. Stop under the trigger wick, trails up on breakouts, trims into strength, sells on a topping tail or at the target.";

export interface ChecklistItem {
  readonly name: "Range" | "Uptrend" | "Confirmation";
  readonly pass: boolean;
  readonly text: string;
}

export interface PullbackSetup {
  readonly pass: boolean;
  readonly items: readonly ChecklistItem[];
  readonly entry: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly targetSource: string | null;
  /** Net of round-trip fees. */
  readonly rewardRisk: number | null;
  readonly line: string;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 6 })}`;
const tick = (b: boolean) => (b ? "✓" : "✗");

export function evaluatePullback(args: {
  readonly intraday: readonly Candle[];
  readonly daily: readonly Candle[];
  readonly params: PullbackParams;
  /** Fee per side as a fraction (taker). */
  readonly feeRate: number;
}): PullbackSetup {
  const { intraday, daily, params, feeRate } = args;
  const fail = (text: string): PullbackSetup => ({
    pass: false,
    items: [],
    entry: null,
    stop: null,
    target: null,
    targetSource: null,
    rewardRisk: null,
    line: text,
  });
  if (intraday.length < params.min_candles) return fail(`only ${intraday.length} candles; the checklist needs ${params.min_candles}`);

  const closes = intraday.map((c) => c.c);
  const fast = params.ema_fast;
  const slow = params.ema_slow;
  const trigger = intraday.at(-1)!;
  const ema9 = emaSeries(closes, fast).at(-1) ?? null;
  const ema20 = emaSeries(closes, slow).at(-1) ?? null;
  const vwap = sessionVwap(intraday, params.vwap_session);

  // Uptrend
  const aboveVwap = vwap !== null && trigger.c > vwap;
  const emaStack = ema9 !== null && ema20 !== null && ema9 > ema20;
  const structure = higherHighsHigherLows(intraday.slice(0, -1), params.swing_span);
  const uptrend = aboveVwap && emaStack && structure.ok;
  const uptrendText = `Uptrend: above VWAP${vwap === null ? " (no VWAP)" : ` ${money(vwap)}`} ${tick(aboveVwap)}, ${fast}>${slow} ${tick(emaStack)}, HL/HH ${tick(structure.ok)}`;

  // Confirmation
  const retest = ema9 !== null && isWickRetest(trigger, ema9);
  const vol = volumeDryUpAndReturn(intraday, params.volume_lookback, params.volume_dry_up_ratio, params.volume_return_ratio);
  const confirmation = retest && vol.ok;
  const confText = `Confirmation: ${fast} EMA wick-retest ${tick(retest)}, volume dry-up and return ${tick(vol.ok)}`;

  // Range
  const entry = trigger.c;
  const stop = trigger.l * (1 - params.stop_buffer_pct / 100);
  const ladder = resistanceLadder({
    entry,
    intraday: intraday.slice(0, -1),
    daily,
    sources: params.resistance_sources,
    swingSpan: params.swing_span,
    dailyMaPeriod: params.daily_ma_period,
  });
  const next = ladder[0] ?? null;
  let rr: number | null = null;
  let rangeOk = false;
  let rangeText: string;
  if (!(entry > stop)) {
    rangeText = "Range: stop is not below entry ✗";
  } else if (!next) {
    rangeText = "Range: no resistance found above entry ✗";
  } else {
    const fees = entry * feeRate + next.price * feeRate;
    const reward = next.price - entry - fees;
    const risk = entry - stop + entry * feeRate + stop * feeRate;
    rr = reward / risk;
    rangeOk = rr >= params.min_reward_risk;
    rangeText = `Range: next resistance ${money(next.price)} (${next.source}), R:R ${rr.toFixed(2)} ${rangeOk ? "≥" : "<"} ${params.min_reward_risk} ${tick(rangeOk)}`;
  }

  const items: ChecklistItem[] = [
    { name: "Range", pass: rangeOk, text: rangeText },
    { name: "Uptrend", pass: uptrend, text: uptrendText },
    { name: "Confirmation", pass: confirmation, text: confText },
  ];
  const pass = items.every((i) => i.pass);
  return {
    pass,
    items,
    entry,
    stop: entry > stop ? stop : null,
    target: next?.price ?? null,
    targetSource: next?.source ?? null,
    rewardRisk: rr,
    line: items.map((i) => i.text).join("; "),
  };
}

/** Risk-based size: min(stake / entry, risk / (entry - stop)). Base units, before venue rounding. */
export function pullbackSize(args: { entry: number; stop: number; maxStakeUsd: number; riskUsd: number }): number {
  const { entry, stop, maxStakeUsd, riskUsd } = args;
  if (!(entry > 0) || !(entry > stop)) return 0;
  return Math.max(0, Math.min(maxStakeUsd / entry, riskUsd / (entry - stop)));
}

/** Read stored params; anything missing takes the default. */
export function readPullbackParams(raw: unknown): PullbackParams {
  const parsed = pullbackParamsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : PULLBACK_DEFAULTS;
}

export type StrategyKind = "reentry" | "pullback" | "short" | "hedge_point";
export function strategyKindOf(v: unknown): StrategyKind {
  return v === "pullback" ? "pullback" : v === "short" ? "short" : v === "hedge_point" ? "hedge_point" : "reentry";
}
