import { z } from "zod";

import type { Regime } from "./dealer-gamma";
import type { ExitAction, PositionState } from "./exits";
import { MINUTE_MS, spreadBps, type FlowBar } from "./order-flow";
import { strategyRuleSchema, type StrategyRule } from "./strategy";

/**
 * The Hedge Point. Pure: no I/O, no clock (callers pass times).
 *
 * Two explicitly separate variants, never a silent fallback between them:
 * - Full: levels and regime from ESTIMATED dealer gamma (Deribit options,
 *   BTC and ETH only). Positive gamma = reversal setups at support /
 *   resistance; negative gamma = breakout then retest; neutral or unknown =
 *   no new entries.
 * - Order Flow Only: levels are the prior UTC-day high/low and the prior
 *   20-bar high/low (signal bar excluded).
 * Both confirm with measured aggressor flow F and relative volume RV on
 * completed 1-minute bars from Kraken public Trades.
 *
 * Selecting the strategy never grants live, leverage or shorts: live goes
 * through the single Go-live flow; shorts exist only on the paper Kalshi
 * variant after the Kalshi acknowledgments; there is no leverage here.
 */

export const HEDGE_POINT_CODE_VERSION = "hedge-point/1";
export const HEDGE_TAGS = ["Order Flow", "Dealer Positioning", "Reversal", "Breakout"] as const;
export const HEDGE_ASSETS = ["BTC", "ETH", "SOL"] as const;

const pos = (max: number) => z.number().finite().positive().max(max);
const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const hedgeParamsSchema = z
  .object({
    variant: z.enum(["full", "flow"]),
    venue: z.enum(["kraken", "kalshi"]),
    assets: z.array(z.enum(HEDGE_ASSETS)).min(1).max(3).default([...HEDGE_ASSETS]),
    quote: z.enum(["USDC", "USD"]).default("USDC"),
    timeframe_minutes: z.literal(1).default(1),
    atr_period: int(2, 100).default(14),
    min_bars: int(50, 1000).default(50),
    level_proximity_atr: pos(5).default(0.25),
    break_buffer_atr: pos(5).default(0.1),
    invalidation_atr: pos(5).default(0.5),
    flow_threshold: pos(1).default(0.2),
    min_rv: pos(50).default(1.2),
    rv_lookback: int(5, 200).default(20),
    flow_level_lookback: int(5, 500).default(20),
    flow_setups: z.enum(["reversal", "breakout", "both"]).default("both"),
    max_spread_bps: pos(500).default(20),
    market_data_age_s: pos(300).default(5),
    dealer_feed_age_s: pos(3600).default(60),
    max_basis_bps: pos(1000).default(25),
    gex_neutral_band_pct: pos(100).default(10),
    gex_sign_convention: z.enum(["dealer_short_calls_long_puts", "dealer_long_calls_short_puts"]).default("dealer_short_calls_long_puts"),
    gex_top_strikes: int(1, 20).default(5),
    setup_expiry_bars: int(1, 60).default(5),
    stop_method: z.enum(["structure_atr", "atr", "fixed_pct"]).default("structure_atr"),
    stop_buffer_atr: pos(5).default(0.25),
    atr_stop_mult: pos(10).default(1),
    fixed_stop_pct: pos(20).default(1),
    min_rr: pos(20).default(2),
    take_profit: z.enum(["single_r", "fixed_pct", "partial"]).default("single_r"),
    target_r: pos(20).default(2),
    fixed_target_pct: pos(50).default(2),
    partial_first_r: pos(20).default(1),
    partial_first_fraction: pos(0.99).default(0.5),
    partial_second_r: pos(20).default(2),
    partial_second_fraction: pos(0.99).default(0.5),
    breakeven_enabled: z.boolean().default(false),
    breakeven_at_r: pos(20).default(1),
    trailing_enabled: z.boolean().default(false),
    trailing_after_r: pos(20).default(1.5),
    trailing_atr: pos(10).default(1),
    risk_per_trade_pct: pos(2).default(0.25),
    allocated_equity_usd: pos(100_000_000).nullable().default(null),
    max_open_positions: int(1, 3).default(1),
    daily_loss_pct: pos(10).default(1),
    max_hold_minutes: int(1, 1440).default(60),
    cooldown_bars: int(0, 240).default(5),
    direction: z.enum(["long_only", "long_short"]).default("long_only"),
    shorts_acknowledged_at: z.string().max(40).nullable().default(null),
    max_stake_usd: pos(100_000).default(25),
    daily_cap_usd: pos(1_000_000).default(100),
    min_account_balance_usd: z.number().finite().min(0).max(100_000_000).nullable().default(null),
    slippage_bps: z.number().finite().min(0).max(500).default(10),
    /** Live entry order: "market" (limit at the signal close, as before) or the same limit post-only. */
    entry_order_type: z.enum(["market", "limit_post_only"]).default("market"),
    /** Bars an unfilled post-only limit rests before it is cancelled ("missed"). */
    cancel_after_bars: int(1, 50).default(3),
    version: int(1, 1_000_000).default(1),
  })
  .strict()
  .superRefine((p, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (Math.abs(p.partial_first_fraction + p.partial_second_fraction - 1) > 1e-9) add("partial_second_fraction", "partial fractions must sum to 1");
    if (!(p.partial_second_r > p.partial_first_r)) add("partial_second_r", "the second partial must be further than the first");
    if (p.min_bars < p.atr_period + 1 || p.min_bars < p.rv_lookback + 1) add("min_bars", "need at least ATR period + 1 and RV lookback + 1 bars");
    if (p.risk_per_trade_pct > p.daily_loss_pct) add("risk_per_trade_pct", "risk per trade cannot exceed the daily loss ceiling");
    if (p.daily_cap_usd < p.max_stake_usd) add("daily_cap_usd", "the daily cap must be at least one trade's stake");
    if (p.direction === "long_short" && p.venue !== "kalshi") add("direction", "shorts only where the venue supports them: Kraken spot is long only");
    if (p.direction === "long_short" && !p.shorts_acknowledged_at) add("direction", "shorts need the Kalshi acknowledgments first");
    if (p.take_profit === "single_r" && p.target_r < p.min_rr) add("target_r", "the target must be at least the minimum target/risk");
  });

export type HedgeParams = z.infer<typeof hedgeParamsSchema>;

export function hedgeDefaults(variant: "full" | "flow", venue: "kraken" | "kalshi"): HedgeParams {
  return hedgeParamsSchema.parse({ variant, venue });
}

export function parseHedgeParams(input: unknown): { ok: true; params: HedgeParams } | { ok: false; reason: string } {
  const r = hedgeParamsSchema.safeParse(input);
  if (r.success) return { ok: true, params: r.data };
  return { ok: false, reason: r.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("; ") };
}

/** A stored strategy's settings, or null when they no longer validate (the desk then holds and says why). */
export function readHedgeParams(raw: unknown): HedgeParams | null {
  const r = hedgeParamsSchema.safeParse(raw);
  return r.success ? r.data : null;
}

export function hedgeLabel(p: Pick<HedgeParams, "variant">): string {
  return p.variant === "full" ? "The Hedge Point" : "The Hedge Point — Order Flow Only";
}

/** Shorts: only on the paper Kalshi variant, only after the acknowledgments. Never live, never on Kraken spot. */
export function shortsPermitted(p: HedgeParams, execution: "paper" | "live"): boolean {
  return p.direction === "long_short" && p.venue === "kalshi" && p.shorts_acknowledged_at !== null && execution === "paper";
}

// ---------------------------------------------------------------- levels

export interface Level {
  readonly price: number;
  readonly kind: string;
}

/** Nearest level to `ref`; ties go to the lower price. support: at or below ref; resistance: at or above. */
export function selectLevel(levels: readonly Level[], ref: number, side: "support" | "resistance" | "any"): Level | null {
  let best: Level | null = null;
  for (const l of levels) {
    if (!(l.price > 0)) continue;
    if (side === "support" && l.price > ref) continue;
    if (side === "resistance" && l.price < ref) continue;
    if (best === null) { best = l; continue; }
    const d = Math.abs(l.price - ref);
    const bd = Math.abs(best.price - ref);
    if (d < bd - 1e-12 || (Math.abs(d - bd) <= 1e-12 && l.price < best.price)) best = l;
  }
  return best;
}

/**
 * Order-Flow-Only levels for evaluating bar `i`: the prior UTC day's high and
 * low and the high and low of the `lookback` bars before bar i. Only bars
 * before i are read: no look-ahead, signal bar excluded.
 */
export function flowLevels(bars: readonly FlowBar[], i: number, lookback = 20): Level[] {
  const out: Level[] = [];
  const signal = bars[i];
  if (!signal) return out;
  const dayStart = Math.floor(signal.t / 86_400_000) * 86_400_000;
  const prevDay = bars.slice(0, i).filter((b) => b.t >= dayStart - 86_400_000 && b.t < dayStart);
  if (prevDay.length > 0) {
    out.push({ price: Math.max(...prevDay.map((b) => b.h)), kind: "prior_day_high" });
    out.push({ price: Math.min(...prevDay.map((b) => b.l)), kind: "prior_day_low" });
  }
  if (i >= lookback) {
    const w = bars.slice(i - lookback, i);
    out.push({ price: Math.max(...w.map((b) => b.h)), kind: `prior_${lookback}_bar_high` });
    out.push({ price: Math.min(...w.map((b) => b.l)), kind: `prior_${lookback}_bar_low` });
  }
  return out;
}

/** The same levels as `flowLevels`, precomputed per UTC day for long histories (backtests). */
export function flowLevelIndex(bars: readonly FlowBar[], lookback = 20): (i: number) => Level[] {
  const days = new Map<number, { h: number; l: number }>();
  for (const b of bars) {
    const d = Math.floor(b.t / 86_400_000) * 86_400_000;
    const x = days.get(d);
    if (!x) days.set(d, { h: b.h, l: b.l });
    else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); }
  }
  return (i: number) => {
    const out: Level[] = [];
    const signal = bars[i];
    if (!signal) return out;
    const dayStart = Math.floor(signal.t / 86_400_000) * 86_400_000;
    const prev = days.get(dayStart - 86_400_000);
    if (prev) {
      out.push({ price: prev.h, kind: "prior_day_high" });
      out.push({ price: prev.l, kind: "prior_day_low" });
    }
    if (i >= lookback) {
      let h = -Infinity;
      let l = Infinity;
      for (let k = i - lookback; k < i; k++) { h = Math.max(h, bars[k]!.h); l = Math.min(l, bars[k]!.l); }
      out.push({ price: h, kind: `prior_${lookback}_bar_high` });
      out.push({ price: l, kind: `prior_${lookback}_bar_low` });
    }
    return out;
  };
}

// ---------------------------------------------------------------- lifecycle

export type Lifecycle = "watching" | "armed" | "entry_pending" | "open" | "exit_pending" | "closed" | "cooldown" | "blocked" | "cancelled";

export interface Setup {
  readonly kind: "reversal" | "breakout";
  readonly side: "long" | "short";
  readonly level: number;
  readonly levelKind: string;
  /** ATR frozen when the setup armed. */
  readonly atr: number;
  readonly armedAt: number;
  /** Bars since arming; the arming bar is 0. */
  readonly bars: number;
  /** setupLow (long reversal) or setupHigh (short reversal); the retest extreme for breakouts once touched. */
  readonly extreme: number | null;
  readonly regime: Regime | "flow";
}

export interface HedgeMachine {
  readonly state: Lifecycle;
  readonly setup: Setup | null;
  readonly lastBarT: number | null;
  readonly cooldownUntil: number | null;
  readonly reason: string;
}

export const INITIAL_MACHINE: HedgeMachine = { state: "watching", setup: null, lastBarT: null, cooldownUntil: null, reason: "watching" };

export interface BarContext {
  readonly bar: FlowBar;
  readonly prevClose: number | null;
  readonly atr: number | null;
  readonly f: number | null;
  readonly rv: number | null;
  readonly levels: readonly Level[];
  /** Full mode: the estimated dealer-gamma regime. Flow-only: "flow". */
  readonly regime: Regime | "flow";
  /** Data problems that block new setups and cancel an armed one (stale feed, wide basis, warming up). */
  readonly blockers: readonly string[];
  /** A position or pending entry already exists on this instrument. */
  readonly positionOpen: boolean;
}

export interface Signal {
  readonly kind: "reversal" | "breakout";
  readonly side: "long" | "short";
  readonly level: number;
  readonly levelKind: string;
  readonly atr: number;
  /** The structure stop: setupLow − buffer (reversal) or min(L, retest low) − buffer (breakout); mirrored for shorts. */
  readonly structureStop: number;
  readonly barT: number;
  readonly close: number;
  readonly regime: Regime | "flow";
  readonly f: number;
  readonly rv: number;
  readonly trigger: string;
}

const fx = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");

function flowConfirms(side: "long" | "short", ctx: BarContext, p: HedgeParams): { ok: boolean; why: string } {
  if (ctx.f === null) return { ok: false, why: "flow F unavailable (no aggressor notional)" };
  if (ctx.rv === null) return { ok: false, why: "RV unavailable" };
  const fOk = side === "long" ? ctx.f >= p.flow_threshold : ctx.f <= -p.flow_threshold;
  const rvOk = ctx.rv >= p.min_rv;
  return { ok: fOk && rvOk, why: `F ${fx(ctx.f)} ${fOk ? "✓" : "✗"} (need ${side === "long" ? "≥ +" : "≤ −"}${p.flow_threshold}), RV ${fx(ctx.rv)} ${rvOk ? "✓" : "✗"} (need ≥ ${p.min_rv})` };
}

function allowedKinds(regime: Regime | "flow", p: HedgeParams): ("reversal" | "breakout")[] {
  if (regime === "flow") return p.flow_setups === "both" ? ["reversal", "breakout"] : [p.flow_setups];
  if (regime === "positive") return ["reversal"];
  if (regime === "negative") return ["breakout"];
  return [];
}

/**
 * Advance one instrument by one completed bar. Idempotent: a bar at or before
 * lastBarT changes nothing (a replay after restart or a duplicate worker).
 */
export function stepBar(m: HedgeMachine, ctx: BarContext, p: HedgeParams, shorts: boolean): { machine: HedgeMachine; signal: Signal | null; note: string } {
  const bar = ctx.bar;
  if (m.lastBarT !== null && bar.t <= m.lastBarT) return { machine: m, signal: null, note: "bar already processed" };
  const base = { ...m, lastBarT: bar.t };
  const done = (state: Lifecycle, setup: Setup | null, reason: string, signal: Signal | null = null) => ({
    machine: { ...base, state, setup, reason },
    signal,
    note: reason,
  });

  if (ctx.positionOpen) {
    const state: Lifecycle = m.state === "entry_pending" || m.state === "exit_pending" ? m.state : "open";
    return done(state, null, "position open on this instrument: one at a time");
  }
  if (m.cooldownUntil !== null && bar.t < m.cooldownUntil) {
    return done("cooldown", null, `re-entry cooldown until ${new Date(m.cooldownUntil).toISOString().slice(11, 16)} UTC`);
  }
  if (ctx.blockers.length > 0) {
    return done("blocked", null, `${m.setup ? "setup cancelled: " : "no setups: "}${ctx.blockers.join("; ")}`);
  }
  if (ctx.regime === "neutral" || ctx.regime === "unknown") {
    return done("blocked", null, `${m.setup ? "setup cancelled: " : ""}dealer gamma ${ctx.regime}: no new Full-mode entries`);
  }
  if (m.setup && m.setup.regime !== ctx.regime) {
    return done("cancelled", null, `setup cancelled: regime changed from ${m.setup.regime} to ${ctx.regime}`);
  }
  const atrNow = ctx.atr;

  // An armed setup advances first.
  if (m.setup) {
    const s = m.setup;
    const a = s.atr;
    const n = s.bars + 1;
    if (n > p.setup_expiry_bars) return done("cancelled", null, `setup expired after ${p.setup_expiry_bars} bars`);
    const long = s.side === "long";
    if (long ? bar.c < s.level - p.invalidation_atr * a : bar.c > s.level + p.invalidation_atr * a) {
      return done("cancelled", null, `setup invalidated: close ${bar.c} ${long ? "below" : "above"} level ${s.level} ${long ? "−" : "+"} ${p.invalidation_atr} ATR`);
    }
    const fc = flowConfirms(s.side, ctx, p);
    if (s.kind === "reversal") {
      const extreme = long ? Math.min(s.extreme ?? bar.l, bar.l) : Math.max(s.extreme ?? bar.h, bar.h);
      const pierced = long ? bar.l <= s.level && bar.c > s.level + p.break_buffer_atr * a : bar.h >= s.level && bar.c < s.level - p.break_buffer_atr * a;
      if (pierced && fc.ok) {
        const stop = long ? extreme - p.stop_buffer_atr * a : extreme + p.stop_buffer_atr * a;
        return done("entry_pending", null, `reversal confirmed at ${s.levelKind} ${s.level}: ${fc.why}`, sig(s, bar, stop, ctx, `reversal ${s.side} at ${s.levelKind} ${s.level}; ${fc.why}`));
      }
      return done("armed", { ...s, bars: n, extreme }, `reversal armed at ${s.levelKind} ${s.level} (bar ${n}/${p.setup_expiry_bars}): ${pierced ? fc.why : "no reclaim bar yet"}`);
    }
    // Breakout: a LATER bar retests the level and closes back beyond it with flow.
    const touched = bar.l <= s.level + p.level_proximity_atr * a && bar.h >= s.level - p.level_proximity_atr * a;
    const closesBeyond = long ? bar.c > s.level + p.break_buffer_atr * a : bar.c < s.level - p.break_buffer_atr * a;
    if (touched && closesBeyond && fc.ok) {
      const stop = long ? Math.min(s.level, bar.l) - p.stop_buffer_atr * a : Math.max(s.level, bar.h) + p.stop_buffer_atr * a;
      return done("entry_pending", null, `breakout retest confirmed at ${s.levelKind} ${s.level}: ${fc.why}`, sig(s, bar, stop, ctx, `breakout ${s.side} retest of ${s.levelKind} ${s.level}; ${fc.why}`));
    }
    return done("armed", { ...s, bars: n, extreme: touched ? (long ? bar.l : bar.h) : s.extreme }, `breakout armed above ${s.levelKind} ${s.level}, waiting for a retest (bar ${n}/${p.setup_expiry_bars})${touched ? `: ${fc.why}` : ""}`);
  }

  // No setup: arm one.
  if (atrNow === null || !(atrNow > 0)) return done("watching", null, "ATR unavailable");
  if (ctx.prevClose === null) return done("watching", null, "no previous close");
  const ref = ctx.prevClose;
  const a = atrNow;
  const candidates: { setup: Setup; signal: Signal | null; why: string }[] = [];
  for (const kind of allowedKinds(ctx.regime, p)) {
    if (kind === "reversal") {
      const sides: ("long" | "short")[] = shorts ? ["long", "short"] : ["long"];
      for (const side of sides) {
        const L = selectLevel(ctx.levels, ref, side === "long" ? "support" : "resistance");
        if (!L) continue;
        const near = bar.l <= L.price + p.level_proximity_atr * a && bar.h >= L.price - p.level_proximity_atr * a;
        if (!near) continue;
        const s: Setup = { kind, side, level: L.price, levelKind: L.kind, atr: a, armedAt: bar.t, bars: 0, extreme: side === "long" ? bar.l : bar.h, regime: ctx.regime };
        // The arming bar may itself be the reclaim bar.
        const pierced = side === "long" ? bar.l <= L.price && bar.c > L.price + p.break_buffer_atr * a : bar.h >= L.price && bar.c < L.price - p.break_buffer_atr * a;
        const fc = flowConfirms(side, ctx, p);
        const stop = side === "long" ? bar.l - p.stop_buffer_atr * a : bar.h + p.stop_buffer_atr * a;
        candidates.push({ setup: s, signal: pierced && fc.ok ? sig(s, bar, stop, ctx, `reversal ${side} at ${L.kind} ${L.price}; ${fc.why}`) : null, why: `reversal ${side} armed at ${L.kind} ${L.price}` });
      }
    } else {
      const L = selectLevel(ctx.levels, ref, "any");
      if (!L) continue;
      const up = ref <= L.price + p.break_buffer_atr * a && bar.c > L.price + p.break_buffer_atr * a;
      const down = shorts && ref >= L.price - p.break_buffer_atr * a && bar.c < L.price - p.break_buffer_atr * a;
      for (const side of [up ? "long" : null, down ? "short" : null] as const) {
        if (!side) continue;
        const fc = flowConfirms(side, ctx, p);
        if (!fc.ok) continue;
        candidates.push({ setup: { kind, side, level: L.price, levelKind: L.kind, atr: a, armedAt: bar.t, bars: 0, extreme: null, regime: ctx.regime }, signal: null, why: `breakout ${side} through ${L.kind} ${L.price}, retest armed; ${fc.why}` });
      }
    }
  }
  if (candidates.length === 0) return done("watching", null, `watching: no level within ${p.level_proximity_atr} ATR and no confirmed break`);
  if (candidates.length > 1) return done("watching", null, `conflicting signals (${candidates.map((c) => `${c.setup.kind} ${c.setup.side}`).join(" vs ")}): hold`);
  const c = candidates[0]!;
  if (c.signal) return done("entry_pending", null, `${c.why}; confirmed on the same bar`, c.signal);
  return done("armed", c.setup, c.why);
}

function sig(s: Setup, bar: FlowBar, structureStop: number, ctx: BarContext, trigger: string): Signal {
  return { kind: s.kind, side: s.side, level: s.level, levelKind: s.levelKind, atr: s.atr, structureStop, barT: bar.t, close: bar.c, regime: s.regime, f: ctx.f ?? 0, rv: ctx.rv ?? 0, trigger };
}

/** After a position closes: cooldown for N bars from the close. */
export function afterClose(m: HedgeMachine, closedAtMs: number, p: HedgeParams): HedgeMachine {
  const barT = Math.floor(closedAtMs / MINUTE_MS) * MINUTE_MS;
  return { ...m, state: p.cooldown_bars > 0 ? "cooldown" : "watching", setup: null, cooldownUntil: barT + (p.cooldown_bars + 1) * MINUTE_MS, reason: `closed; cooldown ${p.cooldown_bars} bars` };
}

/** Compare-and-set claim of a bar: only the worker that read the stored lastBarT may advance it. */
export function claimBar(stored: number | null, read: number | null, next: number): boolean {
  return stored === read && (read === null || next > read);
}

// ---------------------------------------------------------------- entry, target, size

export interface EntryPlan {
  readonly ok: true;
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly r: number;
  readonly rr: number;
  readonly spreadBps: number;
  readonly firstTarget: number | null;
}

export type EntryResult = EntryPlan | { readonly ok: false; readonly reason: string };

export function stopFor(signal: Pick<Signal, "side" | "structureStop" | "atr">, entry: number, p: HedgeParams): number {
  const long = signal.side === "long";
  if (p.stop_method === "structure_atr") return signal.structureStop;
  if (p.stop_method === "atr") return long ? entry - p.atr_stop_mult * signal.atr : entry + p.atr_stop_mult * signal.atr;
  return long ? entry * (1 - p.fixed_stop_pct / 100) : entry * (1 + p.fixed_stop_pct / 100);
}

export function targetFor(side: "long" | "short", entry: number, r: number, p: HedgeParams): { target: number; first: number | null } {
  const dir = side === "long" ? 1 : -1;
  if (p.take_profit === "fixed_pct") return { target: entry * (1 + (dir * p.fixed_target_pct) / 100), first: null };
  if (p.take_profit === "partial") return { target: entry + dir * p.partial_second_r * r, first: entry + dir * p.partial_first_r * r };
  return { target: entry + dir * p.target_r * r, first: null };
}

/** The first eligible level strictly between entry and target, excluding the setup's own level. */
export function opposingLevel(side: "long" | "short", entry: number, target: number, levels: readonly Level[], own: number | null): Level | null {
  const between = levels.filter((l) => l.price !== own && (side === "long" ? l.price > entry && l.price < target : l.price < entry && l.price > target));
  between.sort((a, b) => (side === "long" ? a.price - b.price : b.price - a.price));
  return between[0] ?? null;
}

function geometry(side: "long" | "short", entry: number, stop: number, p: HedgeParams, levels: readonly Level[], own: number | null): { ok: true; r: number; target: number; first: number | null; rr: number } | { ok: false; reason: string } {
  const r = side === "long" ? entry - stop : stop - entry;
  if (!(r > 0)) return { ok: false, reason: `price ${entry} is already through the stop ${stop}` };
  const { target, first } = targetFor(side, entry, r, p);
  const rr = Math.abs(target - entry) / r;
  if (rr + 1e-9 < p.min_rr) return { ok: false, reason: `target/risk ${fx(rr)}R < ${p.min_rr}R` };
  const opp = opposingLevel(side, entry, target, levels, own);
  if (opp) return { ok: false, reason: `opposing level ${opp.kind} ${opp.price} lies before the target ${fx(target)}` };
  return { ok: true, r, target, first, rr };
}

/** Enter on a fresh quote; cancel rather than chase when the quote is stale, the spread wide, the price ran, or the R:R fails. */
export function planHedgeEntry(args: {
  readonly signal: Signal;
  readonly quote: { readonly bid: number | null; readonly ask: number | null; readonly ageMs: number };
  readonly params: HedgeParams;
  readonly levels: readonly Level[];
}): EntryResult {
  const { signal, quote, params: p } = args;
  if (quote.ageMs > p.market_data_age_s * 1000) return { ok: false, reason: `quote is ${Math.round(quote.ageMs / 1000)}s old (max ${p.market_data_age_s}s)` };
  const spread = spreadBps(quote.bid, quote.ask);
  if (spread === null) return { ok: false, reason: "no usable bid/ask" };
  if (spread > p.max_spread_bps) return { ok: false, reason: `spread ${fx(spread, 1)} bps > ${p.max_spread_bps} bps` };
  const long = signal.side === "long";
  const entry = long ? quote.ask! : quote.bid!;
  const limit = long ? signal.close * (1 + p.slippage_bps / 10_000) : signal.close * (1 - p.slippage_bps / 10_000);
  if (long ? entry > limit : entry < limit) return { ok: false, reason: `price ${entry} ran past the signal close ${signal.close} by more than ${p.slippage_bps} bps: not chasing` };
  const stop = stopFor(signal, entry, p);
  const g = geometry(signal.side, entry, stop, p, args.levels, signal.level);
  if (!g.ok) return g;
  return { ok: true, entry, stop, target: g.target, r: g.r, rr: g.rr, spreadBps: spread, firstTarget: g.first };
}

/** Recheck after the actual fill: R, target and the opposing-level test from the real fill price. */
export function revalidateFill(args: {
  readonly side: "long" | "short";
  readonly fill: number;
  readonly stop: number;
  readonly params: HedgeParams;
  readonly levels: readonly Level[];
  readonly ownLevel: number | null;
}): { ok: true; r: number; target: number; first: number | null } | { ok: false; reason: string } {
  const g = geometry(args.side, args.fill, args.stop, args.params, args.levels, args.ownLevel);
  return g.ok ? { ok: true, r: g.r, target: g.target, first: g.first } : { ok: false, reason: `after the fill at ${args.fill}: ${g.reason}` };
}

export function floorTo(x: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.floor(x * f + 1e-9) / f;
}

export interface SizeResult {
  readonly ok: boolean;
  readonly qty: number;
  readonly riskUsd: number;
  readonly perUnitLossUsd: number;
  readonly bindingLimit: string;
  readonly line: string;
  readonly reason?: string;
}

/**
 * Qty = risk budget / (stop distance + per-unit round-trip fees and
 * slippage), rounded DOWN to the lot, then clamped by cash, stake cap, daily
 * cap and the account risk budget. Below the venue minimum = refused, never
 * rounded up into a breach.
 */
export function sizeHedge(args: {
  readonly equityUsd: number;
  readonly riskPct: number;
  readonly entry: number;
  readonly stop: number;
  readonly feeRate: number;
  readonly slippageBps: number;
  readonly lotDecimals: number;
  readonly orderMin: number;
  readonly freeCashUsd: number | null;
  readonly maxStakeUsd: number;
  readonly dailyCapLeftUsd: number;
  readonly riskBudgetLeftUsd: number | null;
}): SizeResult {
  const { entry, stop, feeRate } = args;
  const riskUsd = (args.equityUsd * args.riskPct) / 100;
  const perUnit = Math.abs(entry - stop) + feeRate * (entry + stop) + (args.slippageBps / 10_000) * (entry + stop);
  const limits: [string, number][] = [["risk per trade", riskUsd / perUnit], ["stake cap", args.maxStakeUsd / entry], ["daily cap", Math.max(0, args.dailyCapLeftUsd) / entry]];
  if (args.freeCashUsd !== null) limits.push(["free cash", Math.max(0, args.freeCashUsd) / (entry * (1 + feeRate))]);
  if (args.riskBudgetLeftUsd !== null) limits.push(["account risk budget", Math.max(0, args.riskBudgetLeftUsd) / perUnit]);
  let binding = limits[0]!;
  for (const l of limits) if (l[1] < binding[1]) binding = l;
  const qty = floorTo(binding[1], args.lotDecimals);
  const line = `size: risk $${fx(riskUsd)} (${args.riskPct}% of $${fx(args.equityUsd)}) ÷ per-unit loss $${fx(perUnit, 4)} = ${fx(riskUsd / perUnit, 8)}; limited by ${binding[0]} → ${qty}`;
  if (!(qty > 0) || qty + 1e-12 < args.orderMin) {
    return { ok: false, qty, riskUsd, perUnitLossUsd: perUnit, bindingLimit: binding[0], line, reason: `${qty} is below the venue minimum ${args.orderMin}: never rounded up` };
  }
  return { ok: true, qty, riskUsd, perUnitLossUsd: perUnit, bindingLimit: binding[0], line };
}

/** The strategy's daily loss ceiling: blocks entries once today's realised loss reaches it. Exits keep running. */
export function dailyLossBlock(realisedTodayUsd: number, equityUsd: number, pct: number): string | null {
  const ceiling = (equityUsd * pct) / 100;
  if (realisedTodayUsd <= -ceiling) return `daily loss ceiling reached: $${fx(-realisedTodayUsd)} lost today ≥ ${pct}% of $${fx(equityUsd)} ($${fx(ceiling)}); entries blocked, exits keep running`;
  return null;
}

// ---------------------------------------------------------------- exits

export interface HedgeExitPlan {
  readonly kind: "hedge_exits";
  readonly strategy: "the-hedge-point";
  readonly variant: "full" | "flow";
  readonly version: number;
  readonly side: "long" | "short";
  readonly atr: number;
  readonly r: number;
  readonly signal_level: number;
  readonly structure_stop: number;
  readonly levels: readonly number[];
  readonly take_profit: HedgeParams["take_profit"];
  readonly first_target: number | null;
  readonly partial_first_fraction: number | null;
  readonly breakeven_at_r: number | null;
  readonly trailing_after_r: number | null;
  readonly trailing_atr: number | null;
  readonly max_hold_minutes: number;
  readonly fee_rate: number;
  readonly slippage_bps: number;
  readonly lot_decimals: number;
  readonly timeframe_minutes: 1;
  /** Set by the fill recheck: "failed" closes the position at the next check. */
  readonly revalidation: "pending" | "ok" | "failed";
  readonly revalidation_note?: string;
  /** The entry version's full settings, so later edits never touch this position. */
  readonly params: HedgeParams;
}

export function isHedgeExitParams(x: unknown): x is HedgeExitPlan {
  return typeof x === "object" && x !== null && (x as { kind?: unknown }).kind === "hedge_exits";
}

export function buildExitPlan(args: { params: HedgeParams; signal: Signal; plan: EntryPlan; levels: readonly Level[]; feeRate: number; lotDecimals: number }): HedgeExitPlan {
  const p = args.params;
  return {
    kind: "hedge_exits",
    strategy: "the-hedge-point",
    variant: p.variant,
    version: p.version,
    side: args.signal.side,
    atr: args.signal.atr,
    r: args.plan.r,
    signal_level: args.signal.level,
    structure_stop: args.signal.structureStop,
    levels: args.levels.map((l) => l.price),
    take_profit: p.take_profit,
    first_target: args.plan.firstTarget,
    partial_first_fraction: p.take_profit === "partial" ? p.partial_first_fraction : null,
    breakeven_at_r: p.breakeven_enabled ? p.breakeven_at_r : null,
    trailing_after_r: p.trailing_enabled ? p.trailing_after_r : null,
    trailing_atr: p.trailing_enabled ? p.trailing_atr : null,
    max_hold_minutes: p.max_hold_minutes,
    fee_rate: args.feeRate,
    slippage_bps: p.slippage_bps,
    lot_decimals: args.lotDecimals,
    timeframe_minutes: 1,
    revalidation: "pending",
    params: p,
  };
}

export type HedgeExitAction = ExitAction & { readonly price?: number };

/**
 * One check of an open Hedge Point position on the latest closed 1-minute
 * candle. Reads only the plan stored at entry (version isolation) and never
 * any options-feed state: losing the dealer feed changes nothing here.
 * A candle that touches both stop and target is a stop, labelled ambiguous.
 */
export function decideHedgeExit(args: {
  readonly plan: HedgeExitPlan;
  readonly position: PositionState;
  readonly candles: readonly { t: number; o: number; h: number; l: number; c: number }[];
  readonly now: number;
  readonly orderMin: number;
}): HedgeExitAction {
  const { plan, position: s, now } = args;
  const last = args.candles.filter((c) => c.t + MINUTE_MS > s.openedAt).at(-1) ?? null;
  const high = position0(s, last);
  if (plan.revalidation === "failed") {
    return { kind: "sell_all", reason: "revalidation", qty: s.remainingQty, detail: `fill recheck failed (${plan.revalidation_note ?? "R:R no longer holds"}): closing`, ...(last ? { price: last.c } : {}) };
  }
  const long = plan.side === "long";
  const dir = long ? 1 : -1;
  const R = plan.r > 0 ? plan.r : Math.abs(s.entry - s.stop);
  const partialPending = plan.take_profit === "partial" && s.trimsDone === 0 && plan.first_target !== null;
  const nextTarget = partialPending ? plan.first_target : s.target;
  if (last) {
    const hitStop = long ? last.l <= s.stop : last.h >= s.stop;
    const hitTarget = nextTarget !== null && (long ? last.h >= nextTarget : last.l <= nextTarget);
    if (hitStop && hitTarget) {
      return { kind: "sell_all", reason: "stop", qty: s.remainingQty, price: s.stop, detail: `stop ${s.stop} and target ${nextTarget} both touched in one candle: stop assumed first (ambiguous candle)` };
    }
    if (hitStop) return { kind: "sell_all", reason: "stop", qty: s.remainingQty, price: s.stop, detail: `stop ${s.stop} hit` };
    if (partialPending && hitTarget && plan.partial_first_fraction !== null) {
      const qty = floorTo(s.openedQty * plan.partial_first_fraction, plan.lot_decimals);
      const left = s.remainingQty - qty;
      if (qty >= args.orderMin && left >= args.orderMin) {
        const be = breakevenPrice(s.entry, plan, long);
        const newStop = plan.breakeven_at_r !== null && (long ? be > s.stop : be < s.stop) ? be : s.stop;
        return { kind: "trim", qty, newStop, newBreakoutHigh: high, price: nextTarget!, detail: `first partial at ${plan.partial_first_fraction * 100}%: ${nextTarget} (${plan.params.partial_first_r}R)` };
      }
    }
    if (s.target !== null && (long ? last.h >= s.target : last.l <= s.target)) {
      return { kind: "sell_all", reason: "target", qty: s.remainingQty, price: s.target, detail: `target ${s.target} reached` };
    }
  }
  if (now - s.openedAt >= plan.max_hold_minutes * MINUTE_MS) {
    return { kind: "sell_all", reason: "max_hold", qty: s.remainingQty, detail: `max hold ${plan.max_hold_minutes} min reached`, ...(last ? { price: last.c } : {}) };
  }
  if (last) {
    let best = s.stop;
    const notes: string[] = [];
    const fav = long ? last.h : last.l;
    if (plan.breakeven_at_r !== null && dir * (fav - s.entry) >= plan.breakeven_at_r * R) {
      const be = breakevenPrice(s.entry, plan, long);
      if (long ? be > best : be < best) { best = be; notes.push(`breakeven (cost-adjusted) ${fx(be, 6)}`); }
    }
    if (plan.trailing_after_r !== null && plan.trailing_atr !== null && dir * (fav - s.entry) >= plan.trailing_after_r * R) {
      const trail = fav - dir * plan.trailing_atr * plan.atr;
      if (long ? trail > best : trail < best) { best = trail; notes.push(`trail ${plan.trailing_atr} ATR → ${fx(trail, 6)}`); }
    }
    if (best !== s.stop) return { kind: "raise_stop", newStop: best, newBreakoutHigh: high, detail: `stop tightened to ${fx(best, 6)}: ${notes.join(", ")}` };
  }
  return { kind: "hold", detail: `holding: stop ${s.stop}, target ${s.target ?? "none"}${partialPending ? `, first partial ${plan.first_target}` : ""}` };
}

function position0(s: PositionState, last: { h: number } | null): number {
  return Math.max(s.lastBreakoutHigh ?? 0, last?.h ?? 0);
}

/** Entry plus both sides' fees and slippage: the price where the trade nets zero. */
export function breakevenPrice(entry: number, plan: Pick<HedgeExitPlan, "fee_rate" | "slippage_bps">, long: boolean): number {
  const cost = 2 * plan.fee_rate + plan.slippage_bps / 10_000;
  return long ? entry * (1 + cost) : entry * (1 - cost);
}

/** Partial fills: protect whatever has filled beyond what is already protected, immediately. */
export function partialFillStep(args: { filledQty: number; protectedQty: number }): { protect: boolean; qty: number } {
  return args.filledQty > args.protectedQty + 1e-12 ? { protect: true, qty: args.filledQty } : { protect: false, qty: args.protectedQty };
}

// ---------------------------------------------------------------- caps as rules

/**
 * One spot rule per asset carrying the strategy's caps, so the shared rule
 * checker and the decision step (confirmCore) apply the same stake, daily
 * cap, spread, slippage and account-floor checks as every other spot entry.
 * The Hedge Point's own entry logic and exits are separate; RSI is off.
 */
export function hedgeRules(p: HedgeParams): StrategyRule[] {
  return p.assets.map((asset) => strategyRuleSchema.parse({
    asset,
    direction: "any" as const,
    min_days: 0,
    max_days: 0,
    min_liquidity_usd: 0,
    min_volume24h_usd: 0,
    edge_floor_points: 0,
    max_stake_usd: p.max_stake_usd,
    max_shares: 1_000_000,
    outcome: "auto" as const,
    max_open_positions: p.max_open_positions,
    min_account_balance_usd: p.min_account_balance_usd,
    daily_cap_usd: p.daily_cap_usd,
    slippage_points: 0,
    slippage_bps: p.slippage_bps,
    max_spread_bps: p.max_spread_bps,
    notes: `${hedgeLabel(p)}: ${asset}`,
    max_symbol_exposure_usd: null,
    max_bucket_exposure_usd: null,
    take_profit_pct: null,
    stop_loss_pct: null,
    trailing_stop_pct: null,
    max_hold_hours: null,
    venue: p.venue === "kraken" ? ("kraken" as const) : ("paper" as const),
    spot_entry: "dip" as const,
    rsi_buy_below: 0,
    rsi_sell_above: 100,
    spot_edge_floor_points: 0,
  }));
}
