import { z } from "zod";
import type { Candle } from "./indicators";
import type { SuggestionWalkForward } from "./suggestion-walk-forward";
import { reentryCandidates } from "./exit-config-backtest";
import { runSweep, withSignalFeatures, type SweepBars, type SweepCosts, type SweepTrade } from "./exit-sweep";

const pctStop = z.object({ kind: z.literal("pct"), pct: z.number().positive().max(50) }).strict();
const atrStop = z.object({ kind: z.literal("atr"), mult: z.number().positive() }).strict();
export const historicalSuggestionConfig = z.object({
  type: z.literal("spot"),
  signal: z.object({ kind: z.literal("reentry"), tf: z.number().int().min(1).max(1440), floorPoints: z.number().min(0).max(10),
    meanBars: z.number().int().min(1).max(1000), rsiPeriod: z.number().int().min(1).max(1000), rsiBuyBelow: z.number().min(0).max(100).nullable(),
    spotEntry: z.enum(["dip", "breakout", "both"]), logic: z.enum(["or", "and"]) }).strict(),
  exit: z.object({ order: z.enum(["taker", "maker_entry_tp", "maker_all"]), cancelBars: z.number().int().min(0).max(1000),
    stop: z.discriminatedUnion("kind", [pctStop, atrStop]),
    trail: z.discriminatedUnion("kind", [pctStop, atrStop, z.object({ kind: z.literal("after_1r") }).strict(), z.object({ kind: z.literal("atr_after_1r"), mult: z.number().positive() }).strict()]),
    tpPct: z.number().positive().max(500).nullable() }).strict(),
  sweep: z.unknown().optional(),
}).strict();

export type HistoryPair = { pair: string; signal: readonly Candle[]; minute: readonly Candle[]; rules: { orderMin: number; costMin: number | null; tick: number }; costs: SweepCosts };
export type HistoryWindow = { from: number; to: number; trades: number; netUsd: number; drawdownUsd: number; openAtEnd: number; cashNetUsd: number; buyHoldNetUsd: number | null };
export type SuggestionHistory = { version: "reentry-fixed-v1"; status: "available" | "waiting" | "blocked"; reasons: string[]; freezeAt: number; windows: HistoryWindow[]; holdout: HistoryWindow | null; feeSource: string; evidenceHash?: string; walkForward?: SuggestionWalkForward };
const DAY = 86_400_000;

function validSeries(bars: readonly Candle[], interval: number, now: number): boolean {
  return bars.every((b, i) => [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.o > 0 && b.c > 0 && b.l > 0 && b.h >= Math.max(b.o, b.c, b.l) && b.l <= Math.min(b.o, b.c) && b.v >= 0 && b.t + interval <= now && (i === 0 || b.t - (bars[i - 1]?.t ?? b.t) === interval));
}

/** Fixed configuration only. Historical windows are NOT untouched holdout or a trained picker. */
export function replaySuggestionHistory(input: { config: unknown; pairs: readonly HistoryPair[]; budget: number; freezeAt: number; now: number; feeSource: string }): SuggestionHistory {
  const result: SuggestionHistory = { version: "reentry-fixed-v1", status: "waiting", reasons: [], freezeAt: input.freezeAt, windows: [], holdout: null, feeSource: input.feeSource };
  const parsed = historicalSuggestionConfig.safeParse(input.config);
  if (!parsed.success) return { ...result, status: "blocked", reasons: ["Exact historical replay currently supports Re-entry only; unsupported or extra settings cannot be ignored."] };
  if (!input.pairs.length || !(input.budget > 0) || !Number.isFinite(input.freezeAt) || input.freezeAt > input.now) return { ...result, status: "blocked", reasons: ["Research window, account or pair coverage is invalid."] };
  const cfg = parsed.data;
  const tfMs = cfg.signal.tf * 60_000;
  for (const p of input.pairs) {
    if (!p.minute.length || !p.signal.length) result.reasons.push(`${p.pair}: stored signal or minute history is missing.`);
    else if (!validSeries(p.minute, 60_000, input.now) || !validSeries(p.signal, tfMs, input.now)) result.reasons.push(`${p.pair}: incomplete, invalid or non-contiguous closed bars block replay.`);
    if (!(p.rules.tick > 0) || !(p.rules.orderMin > 0) || (p.rules.costMin !== null && !(p.rules.costMin >= 0)) || ![p.costs.stakeUsd, p.costs.takerFee, p.costs.makerFee, p.costs.slippageBps].every(Number.isFinite) || !(p.costs.stakeUsd > 0) || p.costs.takerFee < 0 || p.costs.makerFee < 0 || p.costs.slippageBps < 0) result.reasons.push(`${p.pair}: venue rules or replay costs are unavailable.`);
  }
  if (result.reasons.length) return { ...result, status: "blocked" };
  const from = Math.max(...input.pairs.map((p) => Math.max(p.minute[0]?.t ?? Infinity, (p.signal[Math.max(cfg.signal.meanBars, cfg.signal.rsiPeriod + 1)]?.t ?? Infinity) + tfMs)));
  const to = Math.min(input.now, ...input.pairs.map((p) => (p.minute.at(-1)?.t ?? -Infinity) + 60_000));
  if (!Number.isFinite(from) || to - from < DAY) return { ...result, reasons: ["Not enough overlapping closed history for a one-day replay."] };
  const decisions = new Map(input.pairs.map((p) => {
    const signals = reentryCandidates(p.pair, p.signal, { ...cfg.signal, barMs: tfMs });
    return [p.pair, withSignalFeatures(p.pair, signals.map((s) => s.t), p.signal, tfMs)];
  }));
  const evaluate = (start: number, end: number): HistoryWindow => {
    const trades: SweepTrade[] = [];
    let openAtEnd = 0, buyHold = 0;
    for (const p of input.pairs) {
      const minutes = p.minute.filter((b) => b.t >= start && b.t + 60_000 <= end);
      const bars: SweepBars = { pair: p.pair, t: Float64Array.from(minutes, (b) => b.t), o: Float64Array.from(minutes, (b) => b.o), h: Float64Array.from(minutes, (b) => b.h), l: Float64Array.from(minutes, (b) => b.l), c: Float64Array.from(minutes, (b) => b.c), ...p.rules, barMs: 60_000 };
      const run = runSweep({ bars: new Map([[p.pair, bars]]), candidates: (decisions.get(p.pair) ?? []).filter((c) => c.t >= start && c.t < end), cfg: cfg.exit, costs: p.costs });
      trades.push(...run.trades); openAtEnd += run.openAtEnd;
      const first = minutes[0], last = minutes.at(-1);
      if (first && last) {
        const allocation = input.budget / input.pairs.length;
        const slip = p.costs.slippageBps / 10_000;
        const qty = allocation / (first.o * (1 + slip) * (1 + p.costs.takerFee));
        buyHold += qty * last.c * (1 - slip) * (1 - p.costs.takerFee) - allocation;
      }
    }
    let net = 0, peak = 0, drawdown = 0;
    for (const t of trades.sort((a, b) => a.closedAt - b.closedAt)) { net += t.pnlUsd; peak = Math.max(peak, net); drawdown = Math.max(drawdown, peak - net); }
    return { from: start, to: end, trades: trades.length, netUsd: net, drawdownUsd: drawdown, openAtEnd, cashNetUsd: 0, buyHoldNetUsd: openAtEnd ? null : buyHold };
  };
  const historyEnd = Math.min(to, input.freezeAt);
  for (let start = from; start + 30 * DAY <= historyEnd; start += 30 * DAY) result.windows.push(evaluate(start, start + 30 * DAY));
  const holdoutStart = Math.max(from, input.freezeAt);
  if (to - holdoutStart >= DAY) result.holdout = evaluate(holdoutStart, to);
  result.status = "available";
  result.reasons.push(`${result.windows.length} fixed-config historical 30-day windows. No tuning or train-only strategy selection is claimed.`);
  if (!result.holdout) result.reasons.push("Untouched forward holdout waits for closed data after this exact configuration's first recorded check.");
  if (result.windows.some((w) => w.openAtEnd > 0) || (result.holdout?.openAtEnd ?? 0) > 0) result.reasons.push("Open positions at window boundaries are censored, not valued at zero; net comparisons are incomplete.");
  result.reasons.push("BACKTEST only. Fees and venue rules use today's stated assumptions, not verified historical tiers. Deflated Sharpe and full walk-forward selection remain unavailable.");
  return result;
}