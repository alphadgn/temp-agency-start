import { z } from "zod";
const snapshotSchema = z.object({ id: z.string().uuid(), name: z.string(), kind: z.string(), params: z.unknown() });
export function frozenPaperStrategy(id: string, snapshot: unknown) {
  const parsed = snapshotSchema.safeParse(snapshot);
  if (!parsed.success || parsed.data.id !== id) throw new Error("The TEMP's frozen paper strategy is invalid. Nothing was evaluated.");
  return parsed.data;
}
export function strategyChoiceProblem(input: { cycleRunning: boolean; openPaperPosition: boolean; pendingPaperProposal: boolean }): string | null {
  return input.cycleRunning || input.openPaperPosition || input.pendingPaperProposal ? "This TEMP's paper cycle is running. Its strategy stays locked until the cycle ends." : null;
}