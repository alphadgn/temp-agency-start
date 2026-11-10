import { z } from "zod";
import { candidateStats, gateStatus, type ClosedTrade } from "./paper-tournament";
import type { SuggestionHistory } from "./suggestion-history";
import { qcQualification } from "./suggestion-qualification";

export type ResearchStage = { name: "Research" | "Fact-check" | "QC"; status: "passed" | "blocked" | "waiting"; reasons: string[]; history?: SuggestionHistory };
const configSchema = z.object({
  type: z.literal("spot"),
  signal: z.object({ kind: z.enum(["reentry", "pullback", "hedge"]) }).passthrough(),
  exit: z.object({
    stop: z.discriminatedUnion("kind", [z.object({ kind: z.literal("pct"), pct: z.number().positive().max(50) }), z.object({ kind: z.literal("atr"), mult: z.number().positive() })]),
    trail: z.discriminatedUnion("kind", [z.object({ kind: z.literal("pct"), pct: z.number().positive() }), z.object({ kind: z.literal("atr"), mult: z.number().positive() }), z.object({ kind: z.literal("after_1r") }), z.object({ kind: z.literal("atr_after_1r"), mult: z.number().positive() })]),
  }).passthrough(),
}).passthrough();

export type EvidenceTrade = ClosedTrade & { entry: number | null; exit: number | null; qty: number | null; entryFee: number | null; exitFee: number | null };

/** Recorded checks, not a substitute for a historical Research/Fact-check/QC team. */
export function suggestionResearchChecks(input: { config: unknown; trades: readonly EvidenceTrade[]; budget: number; stake: number; startedAt: number; now: number; pLoss90: number | null; history?: SuggestionHistory }): ResearchStage[] {
  const parsed = configSchema.safeParse(input.config);
  const research: ResearchStage = { name: "Research", status: parsed.success ? "passed" : "blocked", reasons: parsed.success ? ["Exact paper configuration has a supported signal and both protective stops."] : ["The exact signal and protective stops could not be verified."] };
  const problems: string[] = [];
  for (const t of input.trades) {
    if (![t.openedAt, t.closedAt, t.netUsd, t.entry, t.exit, t.qty, t.entryFee, t.exitFee].every((v) => v !== null && Number.isFinite(v)) || t.closedAt < t.openedAt || t.closedAt > input.now || !(Number(t.entry) > 0) || !(Number(t.exit) > 0) || !(Number(t.qty) > 0) || Number(t.entryFee) < 0 || Number(t.exitFee) < 0) {
      problems.push("A closed trade has incomplete prices, timing, size or fees."); break;
    }
    const net = Number(t.qty) * (Number(t.exit) - Number(t.entry)) - Number(t.entryFee) - Number(t.exitFee);
    if (Math.abs(net - t.netUsd) > 0.01) { problems.push("Recorded net does not match the entry, exit and both fees."); break; }
  }
  const fact: ResearchStage = { name: "Fact-check", status: problems.length ? "blocked" : !input.trades.length ? "waiting" : "passed", reasons: problems.length ? problems : !input.trades.length ? ["Waiting for actual closed paper trades."] : [`Recomputed ${input.trades.length} closed spot trades after both fees.`] };
  const reasons: string[] = [];
  if (parsed.success && fact.status === "passed") {
    const stats = candidateStats(input.trades, input.budget, input.startedAt, input.now);
    const gate = gateStatus({ stats, trades: input.trades, budgetUsd: input.budget, stakeUsd: input.stake, startedAt: input.startedAt, now: input.now, pLoss90: input.pLoss90 });
    if (!gate.full?.pass) reasons.push(gate.label, ...gate.reasons);
  } else reasons.push("Research and Fact-check must both pass first.");
  if (input.history) reasons.push(...input.history.reasons);
  if (input.history?.walkForward) reasons.push(...input.history.walkForward.reasons);
  const qc = parsed.success ? qcQualification(input.history, input.budget) : null;
  if (qc) reasons.push(...qc.reasons);
  const qcStatus = !parsed.success ? "waiting" : qc?.status ?? "waiting";
  return [research, fact, { name: "QC", status: qcStatus, reasons: qc?.pass ? qc.reasons : reasons, ...(input.history ? { history: input.history } : {}) }];
}

export async function configHash(config: unknown): Promise<string> {
  const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : v;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(stable(config))));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}