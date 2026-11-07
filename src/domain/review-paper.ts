import { z } from "zod";
import type { Suggestion, SuggestionLabel } from "./risk-review";

const exitSchema = z.object({
  order: z.enum(["taker", "maker_entry_tp", "maker_all"]),
  cancelBars: z.number().int().min(0).max(1000),
  stop: z.discriminatedUnion("kind", [z.object({ kind: z.literal("pct"), pct: z.number().positive().max(50) }), z.object({ kind: z.literal("atr"), mult: z.number().positive() })]),
  trail: z.discriminatedUnion("kind", [z.object({ kind: z.literal("off") }), z.object({ kind: z.literal("pct"), pct: z.number().positive().max(50) }), z.object({ kind: z.literal("atr"), mult: z.number().positive() }), z.object({ kind: z.literal("after_1r") }), z.object({ kind: z.literal("atr_after_1r"), mult: z.number().positive() })]),
  tpPct: z.number().positive().max(500).nullable(),
});

export const REVIEW_PAPER_BUDGET = 250;
export const REVIEW_PAPER_STAKE = 10;
export const REVIEW_LIVE_BLOCKER = "Go live unavailable: this adjustment has not passed Research, Fact-check, QC and the full paper qualification gate.";

/** Deliberately narrow: never turn prose, authority changes or missing fields into a trade. */
export function paperAdjustment(s: Suggestion & { label?: SuggestionLabel | undefined }, config: unknown): { ok: true; config: Record<string, unknown> } | { ok: false; reason: string } {
  if (s.label === "applied by the app") return { ok: false, reason: "This setting is already enforced by the app." };
  const field = s.setting.trim();
  if (!["stop_loss_pct", "trailing_stop_pct", "take_profit_pct"].includes(field)) return { ok: false, reason: "Paper testing currently supports exact stop_loss_pct, trailing_stop_pct and take_profit_pct adjustments only. Other settings need the guarded strategy editor." };
  const numeric = /^(\d+(?:\.\d+)?)\s*%?$/.exec(s.suggested.trim());
  const current = /^(\d+(?:\.\d+)?)\s*%?$/.exec(s.current.trim());
  if (!numeric || !current) return { ok: false, reason: "The current and suggested values must each be one explicit percentage." };
  const value = Number(numeric[1]);
  if (!Number.isFinite(value) || value <= 0 || value > (field === "take_profit_pct" ? 500 : 50)) return { ok: false, reason: "The suggested percentage is outside the allowed range." };
  if (!config || typeof config !== "object" || Array.isArray(config)) return { ok: false, reason: "No valid paper research configuration." };
  const base = config as Record<string, unknown>;
  if (base["type"] !== "spot" || base["conditions"] != null) return { ok: false, reason: "Choose a spot research agent, not a Playbook entry." };
  const signal = base["signal"] as { kind?: unknown } | null;
  if (!signal || !["reentry", "pullback", "hedge"].includes(String(signal.kind))) return { ok: false, reason: "This paper signal is not supported." };
  const parsed = exitSchema.safeParse(base["exit"]);
  if (!parsed.success) return { ok: false, reason: "This paper exit plan could not be verified." };
  const exit = parsed.data;
  const actual = field === "take_profit_pct" ? exit.tpPct : field === "stop_loss_pct" ? (exit.stop.kind === "pct" ? exit.stop.pct : null) : (exit.trail.kind === "pct" ? exit.trail.pct : null);
  if (actual === null || Math.abs(actual - Number(current[1])) > 1e-9) return { ok: false, reason: "The selected paper agent does not match the review's current percentage. Choose a matching agent or request a new review." };
  const changed = { ...exit, ...(field === "stop_loss_pct" ? { stop: { kind: "pct" as const, pct: value } } : field === "trailing_stop_pct" ? { trail: { kind: "pct" as const, pct: value } } : { tpPct: value }) };
  if (changed.trail.kind === "off") return { ok: false, reason: "Paper testing requires both a stop-loss and a trailing stop." };
  if (value === actual) return { ok: false, reason: "This value is already in place." };
  // Old sweep evidence does not qualify the new configuration.
  return { ok: true, config: { ...base, exit: changed, sweep: null } };
}