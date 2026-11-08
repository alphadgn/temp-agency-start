export function strategyChoiceProblem(input: { cycleRunning: boolean; openPaperPosition: boolean; pendingPaperProposal: boolean }): string | null {
  return input.cycleRunning || input.openPaperPosition || input.pendingPaperProposal ? "This TEMP's paper cycle is running. Its strategy stays locked until the cycle ends." : null;
}