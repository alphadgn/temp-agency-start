import { emaSeries, type Candle } from "./indicators";
import { hedgeCandidates, pullbackCandidates, reentryCandidates, rsiSeries } from "./exit-config-backtest";
import { atrPctSeries } from "./exit-sweep";
import { DEFAULT_TAKER_RATE } from "./fees";
import type { HedgeParams } from "./hedge-point";
import type { FlowBar } from "./order-flow";
import type { PullbackParams } from "./pullback";

/**
 * Entry signals for paper tournament candidates, read from CLOSED bars only,
 * through the same signal generators the sweep replayed. Pure.
 */

export type SpotSignalConfig =
  | {
      readonly kind: "reentry";
      readonly tf: number;
      readonly floorPoints: number;
      readonly meanBars: number;
      readonly rsiPeriod: number;
      readonly rsiBuyBelow: number | null;
      readonly spotEntry: "dip" | "breakout" | "both";
      readonly logic: "or" | "and";
    }
  | { readonly kind: "pullback"; readonly tf: number; readonly params: PullbackParams }
  | { readonly kind: "hedge"; readonly tf: 1; readonly params: HedgeParams };

export interface SpotSignal {
  readonly pair: string;
  /** Decision time (close of the signal bar), ms. */
  readonly t: number;
  /** Close of the signal bar: the maker entry limit. */
  readonly limit: number;
  readonly atrPct: number | null;
  readonly features: Record<string, number | null>;
}

const MIN = 60_000;
const DAY = 86_400_000;

/** Bars whose close is at or before `now` (the last one may still be forming otherwise). */
export function closedOnly<T extends { t: number }>(bars: readonly T[], barMs: number, now: number): T[] {
  return bars.filter((b) => b.t + barMs <= now);
}

/** Indicator values at bar i of the signal timeframe: what the Playbook stores as entry conditions. */
export function signalFeatures(bars: readonly Candle[], i: number, decisionT: number): Record<string, number | null> {
  const closes = bars.slice(0, i + 1).map((b) => b.c);
  const rsi = rsiSeries(closes, 14).at(-1) ?? null;
  const atr = atrPctSeries(bars.slice(0, i + 1), 14).at(-1) ?? null;
  const ema = emaSeries(closes, 20);
  const e = ema.at(-1) ?? null, e5 = ema.at(-6) ?? null;
  const c = bars[i]!.c;
  const last20 = closes.slice(-20);
  const mean = last20.reduce((a, x) => a + x, 0) / Math.max(1, last20.length);
  const vols = bars.slice(Math.max(0, i - 19), i + 1).map((b) => b.v);
  const vMean = vols.reduce((a, x) => a + x, 0) / Math.max(1, vols.length);
  const back = closes.length > 5 ? closes[closes.length - 6]! : null;
  const d = new Date(decisionT);
  const fin = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 1e6) / 1e6);
  return {
    rsi14: fin(rsi),
    atr_pct: fin(atr),
    gap_from_mean_pct: fin(((mean - c) / c) * 100),
    ema20_slope_pct: e !== null && e5 !== null ? fin(((e - e5) / e5) * 100) : null,
    ret_5bars_pct: back ? fin((c / back - 1) * 100) : null,
    range_pct: fin(((bars[i]!.h - bars[i]!.l) / c) * 100),
    rel_volume: vMean > 0 ? fin(bars[i]!.v / vMean) : null,
    hour_utc: d.getUTCHours(),
    weekday_utc: d.getUTCDay(),
  };
}

function attach(pair: string, decisions: readonly number[], signal: readonly Candle[], barMs: number): SpotSignal[] {
  const atr = atrPctSeries(signal, 14);
  const idx = new Map<number, number>();
  signal.forEach((b, i) => idx.set(b.t + barMs, i));
  const out: SpotSignal[] = [];
  for (const t of decisions) {
    const i = idx.get(t);
    if (i === undefined) continue;
    out.push({ pair, t, limit: signal[i]!.c, atrPct: atr[i] ?? null, features: signalFeatures(signal, i, t) });
  }
  return out;
}

/**
 * Signals on the newest closed bars after `afterT`. `signal` is the strategy's
 * own timeframe (minute candles for Hedge Point, built from flow bars);
 * `daily` feeds Pullback's daily checklist; `flow` feeds Hedge Point.
 */
export function spotSignals(cfg: SpotSignalConfig, pair: string, data: { readonly signal: readonly Candle[]; readonly daily?: readonly Candle[]; readonly flow?: readonly FlowBar[] }, afterT: number, now: number): SpotSignal[] {
  const barMs = cfg.tf * MIN;
  const signal = closedOnly(data.signal, barMs, now);
  if (signal.length === 0) return [];
  let decisions: number[] = [];
  if (cfg.kind === "reentry") {
    decisions = reentryCandidates(pair, signal, { floorPoints: cfg.floorPoints, meanBars: cfg.meanBars, rsiPeriod: cfg.rsiPeriod, rsiBuyBelow: cfg.rsiBuyBelow, spotEntry: cfg.spotEntry, logic: cfg.logic, barMs }).map((c) => c.t);
  } else if (cfg.kind === "pullback") {
    const daily = closedOnly(data.daily ?? [], DAY, now);
    decisions = pullbackCandidates(pair, signal, daily, { ...cfg.params, timeframe_minutes: cfg.tf } as PullbackParams, DEFAULT_TAKER_RATE).map((c) => c.t);
  } else {
    const flow = closedOnly(data.flow ?? [], MIN, now);
    decisions = hedgeCandidates(pair, flow, cfg.params, afterT + 1).map((c) => c.t);
  }
  return attach(pair, decisions.filter((t) => t > afterT && t <= now), signal, barMs);
}

/** Minute candles from flow bars (Hedge Point's signal timeframe and the fill checks). */
export function flowToCandles(bars: readonly FlowBar[]): Candle[] {
  return bars.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: (b.buyVolume ?? 0) + (b.sellVolume ?? 0) }));
}
