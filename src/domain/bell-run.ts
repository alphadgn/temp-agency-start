import { activeBellScan, type BellScan } from "./bell-scans";

export const BELL_CATCHUP_MS = 60 * 60_000;
export const BELL_MAX_ATTEMPTS = 12;
export const BELL_BATCH_SIZE = 3;

/** Only the active bell's bounded catch-up window is eligible. No previous-day scan. */
export function dueBell(now: number): BellScan | null {
  const bell = activeBellScan(now);
  const trigger = Date.parse(bell.triggerAt);
  return now >= trigger && now < trigger + BELL_CATCHUP_MS ? bell : null;
}

export function scanAttemptStatus(result: { status: string; errors: readonly string[] }): "complete" | "partial" | "failed" {
  if (result.status === "running") return "partial";
  if (result.status === "failed") return "failed";
  return "complete";
}
