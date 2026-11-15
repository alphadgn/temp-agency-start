import { STRATEGY_NAMES } from "@/domain/strategy-names";
import type { StrategyRule } from "./strategy";
import { stopLabel, trailLabel, orderLabel, type SweepConfig } from "./exit-sweep";

/**
 * "Back 2 the Future": the walk-forward picker's swept configurations on a
 * Kraken spot strategy page. Pure rules for what may be applied, and how.
 *
 * - Apply live: only a configuration that passed the profitability gate AND
 *   that today's live desk can run (no blocker).
 * - Apply to paper: any configuration the desk can run, pass or fail; it is
 *   saved as a separate paper-only copy that can never go live.
 * - Prediction markets are never part of a sweep.
 */

export const SWEEP_PREFIX = "founder-sweep-2026-10-31-";
export type SweepStrategy = "reentry" | "pullback" | "hedge";

export const SWEEP_STRATEGY_LABEL: Record<SweepStrategy, string> = {
  reentry: STRATEGY_NAMES.reentry,
  pullback: STRATEGY_NAMES.pullback,
  hedge: STRATEGY_NAMES.hedgeFlow,
};

export function scopePrefixFor(s: SweepStrategy): string {
  return `${SWEEP_PREFIX}${s === "hedge" ? "hedge-flow" : s}-tf`;
}
export function pickerScopeFor(s: SweepStrategy): string {
  return `${SWEEP_PREFIX}picker-${s === "hedge" ? "hedge-flow" : s}`;
}

export const PAPER_ONLY_REASON = "Paper only: this copy holds a Back 2 the Future configuration that did not pass the profitability gate, so it can never trade real funds.";

/**
 * Why a configuration cannot be applied to a strategy at all (live or paper),
 * on top of what the live desk cannot run (`liveMissing`, stored with the
 * sweep). Every spot trade needs both a fixed stop-loss and a trailing stop,
 * as a % of the trade amount.
 */
export function applyBlockers(strategy: SweepStrategy, cfg: SweepConfig, liveMissing: readonly string[]): string[] {
  const out = [...liveMissing];
  if (cfg.stop.kind !== "pct") out.push("the mandatory stop rule needs a fixed stop-loss % of the trade amount");
  if (cfg.trail.kind !== "pct") out.push("the mandatory stop rule needs a trailing stop % of the trade amount");
  if (strategy !== "reentry" && !out.some((x) => x.includes("this strategy kind"))) out.push("fixed stop/target overrides on this strategy kind");
  return [...new Set(out)];
}

export function canApply(mode: "live" | "paper", gatePass: boolean, blockers: readonly string[]): { ok: boolean; reason: string | null } {
  if (blockers.length > 0) return { ok: false, reason: `Not available: the desk does not run ${blockers.join("; ")}.` };
  if (mode === "live" && !gatePass) return { ok: false, reason: "Apply live needs a configuration that passed the profitability gate. This one can go to paper only." };
  return { ok: true, reason: null };
}

/** The Re-entry rule values a configuration sets (applied to every rule through the normal save). */
export function reentryValuesFor(cfg: SweepConfig, timeframeMinutes: number, stakeUsd: number, current: Pick<StrategyRule, "candle_interval_minutes" | "mean_lookback_hours">, meanBars: number): Record<string, number | null> {
  if (cfg.stop.kind !== "pct" || cfg.trail.kind !== "pct") throw new Error("not applicable");
  const v: Record<string, number | null> = {
    max_stake_usd: stakeUsd,
    stop_loss_pct: cfg.stop.pct,
    trailing_stop_pct: cfg.trail.pct,
    take_profit_pct: cfg.tpPct,
  };
  const curInterval = current.candle_interval_minutes ?? 60;
  if (timeframeMinutes !== curInterval) {
    v["candle_interval_minutes"] = timeframeMinutes;
    // The sweep keeps the same number of bars for the mean.
    v["mean_lookback_hours"] = Math.round((meanBars * timeframeMinutes) / 60);
  }
  return v;
}

export interface ChangeLine {
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "none" : `${v}%`);
const tfLabel = (m: number) => (m === 1440 ? "1 day" : m >= 60 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`);

/** Exactly what Apply changes, shown in the confirm dialog. */
export function changeLines(rule: Pick<StrategyRule, "max_stake_usd" | "stop_loss_pct" | "trailing_stop_pct" | "take_profit_pct" | "candle_interval_minutes">, cfg: SweepConfig, timeframeMinutes: number, stakeUsd: number): ChangeLine[] {
  const entryTo = cfg.order === "taker" ? "taker (market-priced limit)" : "maker limit";
  const exitTo = cfg.order === "taker" ? "taker" : cfg.order === "maker_entry_tp" ? "maker take-profit, taker stops" : "maker everything";
  return [
    { label: "Per Trade Amount in USD", from: `$${rule.max_stake_usd}`, to: `$${stakeUsd}` },
    { label: "Entry order type", from: "taker (market-priced limit)", to: entryTo },
    { label: "Exit order types", from: "taker", to: exitTo },
    { label: "Stop-loss", from: pct(rule.stop_loss_pct), to: stopLabel(cfg.stop) },
    { label: "Trailing stop", from: pct(rule.trailing_stop_pct), to: trailLabel(cfg.trail) },
    { label: "Take-profit", from: pct(rule.take_profit_pct), to: cfg.tpPct === null ? "none" : `${cfg.tpPct}%` },
    { label: "Signal timeframe", from: tfLabel(rule.candle_interval_minutes ?? 60), to: tfLabel(timeframeMinutes) },
  ];
}

export function configLabel(cfg: SweepConfig, timeframeMinutes: number): string {
  return `${tfLabel(timeframeMinutes)} · ${orderLabel(cfg.order, cfg.cancelBars)} · stop ${stopLabel(cfg.stop)} · trail ${trailLabel(cfg.trail)} · TP ${cfg.tpPct === null ? "none" : `${cfg.tpPct}%`}`;
}
