import { expect, it } from "vitest";
import { strategyChoiceProblem, frozenPaperStrategy } from "../agent-strategy-choice";
it("locks the choice for the duration of a running paper cycle", () => { expect(strategyChoiceProblem({ cycleRunning: true, openPaperPosition: false, pendingPaperProposal: false })).not.toBeNull(); });
it("keeps one choice while a paper position or proposal is outstanding", () => { expect(strategyChoiceProblem({ cycleRunning: false, openPaperPosition: true, pendingPaperProposal: false })).not.toBeNull(); expect(strategyChoiceProblem({ cycleRunning: false, openPaperPosition: false, pendingPaperProposal: true })).not.toBeNull(); });
it("allows an explicit change before a cycle starts or after it ends", () => { expect(strategyChoiceProblem({ cycleRunning: false, openPaperPosition: false, pendingPaperProposal: false })).toBeNull(); });
it("uses the TEMP's frozen configuration rather than a different strategy", () => {
  const id = "00000000-0000-4000-8000-000000000025";
  const snapshot = { id, name: "Selected paper", kind: "reentry", params: { stop_loss_pct: 3.5 } };
  expect(frozenPaperStrategy(id, snapshot).params).toEqual({ stop_loss_pct: 3.5 });
  expect(() => frozenPaperStrategy("00000000-0000-4000-8000-000000000026", snapshot)).toThrow();
  expect(() => frozenPaperStrategy(id, null)).toThrow();
});