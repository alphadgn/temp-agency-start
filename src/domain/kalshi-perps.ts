import { z } from "zod";

import { emaSeries, rsi } from "./indicators";
import { worstCaseUsd } from "./risk-budget";

/**
 * Kalshi Perps: long and short perpetual futures. Pure: no I/O, no clock.
 *
 * Leverage is allowed here and only here, after the holder's Go-live
 * acknowledgment, capped at 3x by the app whatever Kalshi allows. Every entry
 * carries a stop at the venue; an entry whose liquidation price is within 2x
 * the stop distance is refused; an entry whose expected funding over the
 * planned hold is above the holder's limit is skipped. The worst case used by
 * the account risk budget is the worse of the stop loss and the distance to
 * liquidation.
 */

export const PERPS_MAX_LEVERAGE = 3;
export const LIQUIDATION_BUFFER_MULTIPLE = 2;

export const perpsParamsSchema = z
  .object({
    leverage: z.number().finite().min(1).max(PERPS_MAX_LEVERAGE).default(1),
    /** Margin posted per position, USD. Notional = margin x leverage. */
    margin_usd: z.number().finite().positive().max(10_000).default(10),
    ema_fast: z.number().int().min(2).max(200).default(9),
    ema_slow: z.number().int().min(3).max(400).default(21),
    rsi_period: z.number().int().min(2).max(50).default(14),
    /** No new long at or above this RSI; no new short at or below 100 minus it. */
    rsi_overbought: z.number().finite().min(50).max(100).default(70),
    atr_period: z.number().int().min(2).max(100).default(14),
    /** Stop distance = ATR x this. */
    atr_stop_mult: z.number().finite().positive().max(20).default(2),
    /** Target distance = ATR x this. 0 = no target (exit on the opposite cross or the stop). */
    atr_target_mult: z.number().finite().min(0).max(40).default(3),
    /** Planned hold, hours; also the max hold. */
    max_hold_hours: z.number().finite().positive().max(24 * 30).default(48),
    /** Skip when expected funding over the planned hold is above this % of notional. */
    max_funding_pct: z.number().finite().min(0).max(10).default(0.1),
    /** Used when the venue's funding estimate cannot be read (backtests): % per 8 hours. */
    assumed_funding_pct_8h: z.number().finite().min(-1).max(1).default(0.01),
    /** Maintenance margin as a fraction of notional, for the liquidation estimate. */
    maintenance_margin_rate: z.number().finite().min(0).max(0.5).default(0.05),
    fee_rate: z.number().finite().min(0).max(0.02).default(0.001),
    candle_interval_minutes: z.union([z.literal(60), z.literal(240), z.literal(1440)]).default(60),
    allow_short: z.boolean().default(true),
  })
  .refine((p) => p.ema_fast < p.ema_slow, { message: "ema_fast must be shorter than ema_slow" });

export type PerpsParams = z.infer<typeof perpsParamsSchema>;
export const PERPS_DEFAULTS: PerpsParams = perpsParamsSchema.parse({});

export function readPerpsParams(raw: unknown): PerpsParams {
  const parsed = perpsParamsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : PERPS_DEFAULTS;
}

/** The app's leverage cap: never above 3x, never below 1x. */
export function cappedLeverage(requested: number): number {
  if (!Number.isFinite(requested)) return 1;
  return Math.min(PERPS_MAX_LEVERAGE, Math.max(1, requested));
}

/**
 * Isolated-margin liquidation estimate: the price at which the posted margin
 * minus maintenance is gone. Long: entry x (1 - 1/L + mmr); short: entry x (1 + 1/L - mmr).
 */
export function liquidationPrice(entry: number, side: "long" | "short", leverage: number, mmr: number): number {
  const L = cappedLeverage(leverage);
  return side === "long" ? entry * (1 - 1 / L + mmr) : entry * (1 + 1 / L - mmr);
}

export interface PerpsCheck {
  readonly name: string;
  readonly pass: boolean;
  readonly text: string;
}

/** Refuse an entry whose liquidation price is within 2x the stop distance of the entry. */
export function liquidationBufferCheck(args: { entry: number; stop: number; liquidation: number }): PerpsCheck {
  const stopDist = Math.abs(args.entry - args.stop);
  const liqDist = Math.abs(args.entry - args.liquidation);
  const pass = liqDist >= LIQUIDATION_BUFFER_MULTIPLE * stopDist;
  return {
    name: "liquidation_buffer",
    pass,
    text: `liquidation ${args.liquidation.toFixed(2)} is ${(liqDist / Math.max(stopDist, 1e-12)).toFixed(2)}x the stop distance (needs ≥ ${LIQUIDATION_BUFFER_MULTIPLE}x) ${pass ? "✓" : "✗"}`,
  };
}

/** Expected funding over the hold, % of notional, against the holder's limit. Paid by the side the rate points at. */
export function fundingCheck(args: { ratePct8h: number; holdHours: number; side: "long" | "short"; maxPct: number }): PerpsCheck {
  const signed = args.ratePct8h * (args.holdHours / 8);
  // A positive rate is paid by longs; a negative rate is paid by shorts.
  const cost = args.side === "long" ? signed : -signed;
  const pass = cost <= args.maxPct + 1e-12;
  return {
    name: "funding",
    pass,
    text: `expected funding ${cost.toFixed(3)}% over ${args.holdHours}h (≤ ${args.maxPct}%) ${pass ? "✓" : "✗"}`,
  };
}

export function atr(bars: readonly { h: number; l: number; c: number }[], period: number): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]!;
    const prev = bars[i - 1]!.c;
    trs.push(Math.max(b.h - b.l, Math.abs(b.h - prev), Math.abs(b.l - prev)));
  }
  let a = trs.slice(0, period).reduce((s, x) => s + x, 0) / period;
  for (let i = period; i < trs.length; i++) a = (a * (period - 1) + trs[i]!) / period;
  return a;
}

export interface PerpsSignal {
  readonly side: "long" | "short" | null;
  readonly checks: readonly PerpsCheck[];
}

/** Entry signal on the latest closed bar: EMA crossover, filtered by RSI. */
export function perpsSignal(bars: readonly { h: number; l: number; c: number }[], p: PerpsParams): PerpsSignal {
  const closes = bars.map((b) => b.c);
  const fast = emaSeries(closes, p.ema_fast);
  const slow = emaSeries(closes, p.ema_slow);
  const n = closes.length;
  const f1 = fast[n - 1], s1 = slow[n - 1], f0 = fast[n - 2], s0 = slow[n - 2];
  if (f1 == null || s1 == null || f0 == null || s0 == null) {
    return { side: null, checks: [{ name: "ema", pass: false, text: "not enough candles for the EMAs ✗" }] };
  }
  const crossUp = f0 <= s0 && f1 > s1;
  const crossDown = f0 >= s0 && f1 < s1;
  const r = rsi(closes, p.rsi_period);
  const checks: PerpsCheck[] = [
    { name: "ema", pass: crossUp || crossDown, text: `EMA ${p.ema_fast} ${f1.toFixed(2)} vs EMA ${p.ema_slow} ${s1.toFixed(2)}: ${crossUp ? "crossed up" : crossDown ? "crossed down" : "no cross"}` },
  ];
  let side: "long" | "short" | null = crossUp ? "long" : crossDown && p.allow_short ? "short" : null;
  if (side === "long" && r !== null && r >= p.rsi_overbought) {
    checks.push({ name: "rsi", pass: false, text: `RSI ${r.toFixed(1)} ≥ ${p.rsi_overbought}: no new long ✗` });
    side = null;
  } else if (side === "short" && r !== null && r <= 100 - p.rsi_overbought) {
    checks.push({ name: "rsi", pass: false, text: `RSI ${r.toFixed(1)} ≤ ${100 - p.rsi_overbought}: no new short ✗` });
    side = null;
  } else {
    checks.push({ name: "rsi", pass: true, text: `RSI ${r === null ? "not read" : r.toFixed(1)} ✓` });
  }
  return { side, checks };
}

export interface PerpsPlan {
  readonly ok: boolean;
  readonly side: "long" | "short";
  readonly entry: number;
  readonly stop: number;
  readonly target: number | null;
  readonly liquidation: number;
  readonly leverage: number;
  readonly qty: number;
  readonly notionalUsd: number;
  readonly worstUsd: number;
  readonly checks: readonly PerpsCheck[];
}

/** Sizes one entry and runs every perps-specific gate. */
export function planPerpsEntry(args: {
  readonly side: "long" | "short";
  readonly entry: number;
  readonly atr: number;
  readonly params: PerpsParams;
  readonly fundingRatePct8h: number;
}): PerpsPlan {
  const p = args.params;
  const L = cappedLeverage(p.leverage);
  const dir = args.side === "long" ? 1 : -1;
  const stop = args.entry - dir * args.atr * p.atr_stop_mult;
  const target = p.atr_target_mult > 0 ? args.entry + dir * args.atr * p.atr_target_mult : null;
  const liquidation = liquidationPrice(args.entry, args.side, L, p.maintenance_margin_rate);
  const notionalUsd = p.margin_usd * L;
  const qty = notionalUsd / args.entry;
  const checks: PerpsCheck[] = [
    { name: "leverage", pass: true, text: `leverage ${L}x (most ${PERPS_MAX_LEVERAGE}x) ✓` },
    { name: "stop", pass: stop > 0, text: `stop ${stop.toFixed(2)} placed at the venue on entry ${stop > 0 ? "✓" : "✗"}` },
    liquidationBufferCheck({ entry: args.entry, stop, liquidation }),
    fundingCheck({ ratePct8h: args.fundingRatePct8h, holdHours: p.max_hold_hours, side: args.side, maxPct: p.max_funding_pct }),
  ];
  const worstUsd = worstCaseUsd({ qty, entry: args.entry, stop, feeRate: p.fee_rate, side: args.side, liquidation });
  return { ok: checks.every((c) => c.pass), side: args.side, entry: args.entry, stop, target, liquidation, leverage: L, qty, notionalUsd, worstUsd, checks };
}
