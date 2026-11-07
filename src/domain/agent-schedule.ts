/** Entry cadence only. Protective exits and the paper tournament use their own clock. */
export const AGENT_INTERVALS = [1, 5, 15, 30, 60, 120, 240, 720, 1440] as const;

export function agentNextDue(lastRun: string | null, intervalMinutes: number): number | null {
  if (lastRun === null) return null;
  const last = Date.parse(lastRun);
  return Number.isFinite(last) ? last + intervalMinutes * 60_000 : null;
}

export function agentDue(input: { enabled: boolean; lastRun: string | null; intervalMinutes: number; now: number }): boolean {
  if (!input.enabled || !Number.isFinite(input.now)) return false;
  if (input.lastRun !== null && !Number.isFinite(Date.parse(input.lastRun))) return false;
  const next = agentNextDue(input.lastRun, input.intervalMinutes);
  return next === null || input.now >= next;
}

export function scheduledOutcome(outcome: { proposed: number; notes: readonly string[]; bookSizeSource: string }) {
  return {
    status: outcome.proposed > 0 ? "proposed" : "no_entry",
    reason: outcome.notes.join("; ") || outcome.bookSizeSource || "No entry passed the strategy checks.",
  };
}