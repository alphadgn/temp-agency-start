/**
 * QC qualification before Trade paper. Pure. Paper only: passing never grants
 * live authority. Needs complete walk-forward folds, an untouched forward
 * holdout, benchmark wins, a drawdown limit and a deflated Sharpe.
 */
import { deflatedSharpe, moments } from "./exit-sweep";
import type { SuggestionHistory } from "./suggestion-history";

export const QC_MIN_FOLDS = 2;
export const QC_MIN_DSR = 0.95;
export const QC_MAX_DRAWDOWN_SHARE = 0.085;
export const QC_MIN_HOLDOUT_TRADES = 5;

export type Qualification = { pass: boolean; status: "passed" | "blocked" | "waiting"; dsr: number | null; reasons: string[] };

export function qcQualification(history: SuggestionHistory | null | undefined, budgetUsd: number): Qualification {
  const reasons: string[] = [];
  if (!history) return { pass: false, status: "waiting", dsr: null, reasons: ["Historical replay has not run."] };
  const wf = history.walkForward;
  if (history.status === "blocked" || wf?.status === "blocked")
    return { pass: false, status: "blocked", dsr: null, reasons: ["Replay or walk-forward is blocked: see its reasons."] };
  if (!wf || wf.status !== "available" || wf.folds.length < QC_MIN_FOLDS) {
    return { pass: false, status: "waiting", dsr: null, reasons: [`Needs at least ${QC_MIN_FOLDS} complete walk-forward folds.`] };
  }
  const tests = wf.folds.map((f) => f.test);
  if (tests.some((t) => !t || t.openAtEnd > 0)) return { pass: false, status: "blocked", dsr: null, reasons: ["A walk-forward test is missing or censored."] };
  for (const t of tests) {
    if (!t) continue;
    if (t.netUsd <= 0) reasons.push("A walk-forward test lost money after fees.");
    if (t.netUsd <= t.cashNetUsd) reasons.push("A walk-forward test did not beat holding cash.");
    if (t.buyHoldNetUsd === null) reasons.push("Buy-and-hold data is missing.");
    else if (t.netUsd <= t.buyHoldNetUsd) reasons.push("A walk-forward test did not beat buy-and-hold.");
    if (t.drawdownUsd > budgetUsd * QC_MAX_DRAWDOWN_SHARE) reasons.push(`A walk-forward test drew down more than ${QC_MAX_DRAWDOWN_SHARE * 100}% of the budget.`);
  }
  const h = history.holdout;
  if (!h || h.trades < QC_MIN_HOLDOUT_TRADES) {
    return { pass: false, status: "waiting", dsr: null, reasons: [...new Set(reasons), `Untouched forward holdout needs at least ${QC_MIN_HOLDOUT_TRADES} closed trades.`] };
  }
  if (h.openAtEnd > 0) reasons.push("The forward holdout has a censored open position.");
  if (h.netUsd <= 0) reasons.push("The forward holdout lost money after fees.");
  if (h.buyHoldNetUsd === null) reasons.push("The forward holdout has no buy-and-hold data.");
  else if (h.netUsd <= h.buyHoldNetUsd) reasons.push("The forward holdout did not beat buy-and-hold.");
  if (h.drawdownUsd > budgetUsd * QC_MAX_DRAWDOWN_SHARE) reasons.push("The forward holdout drew down past the limit.");
  // Deflated Sharpe across folds: the selected test nets against every declared trial's training Sharpe.
  const byTrial = new Map<string, number[]>();
  for (const f of wf.folds) for (const [k, v] of Object.entries(f.trialTrainNets ?? {})) byTrial.set(k, [...(byTrial.get(k) ?? []), v]);
  const trialSharpes = [...byTrial.values()].map((x) => moments(x).sr).filter((v): v is number => v !== null);
  const { dsr } = deflatedSharpe([...tests.map((t) => t?.netUsd ?? 0), h.netUsd], trialSharpes, Math.max(wf.configurations, 2));
  if (dsr === null) reasons.push("Deflated Sharpe could not be computed from the recorded folds.");
  else if (dsr < QC_MIN_DSR) reasons.push(`Deflated Sharpe ${dsr.toFixed(2)} is below ${QC_MIN_DSR}.`);
  const uniq = [...new Set(reasons)];
  return uniq.length
    ? { pass: false, status: "blocked", dsr, reasons: uniq }
    : { pass: true, status: "passed", dsr, reasons: [`Qualified for paper: ${wf.folds.length} walk-forward folds, forward holdout and benchmarks passed, deflated Sharpe ${dsr?.toFixed(2)}. Paper only.`] };
}
