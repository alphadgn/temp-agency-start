import { activeBellScan, type BellScan } from "./bell-scans";

export const BELL_CATCHUP_MS = 60 * 60_000;
export const BELL_MAX_ATTEMPTS = 12;
export const BELL_BATCH_SIZE = 3;
/** Desk cron cadence that was waking the scan. Four of these land on 12 packets. */
export const BELL_DESK_WAKE_MINUTES = 5;
/** A stored batch of three pairs finishes in about this long. */
export const BELL_BATCH_SECONDS = 20;

/** How many bounded batches cover the watchlist. */
export function bellChainLimit(watchlist: number, batchSize: number): number {
  if (watchlist <= 0 || batchSize <= 0) return 0;
  return Math.ceil(watchlist / batchSize);
}

/**
 * Packets present after wakes at the lead open and every `wakeEveryMinutes`
 * through `minutesAfterBell`. The cycle is decided only when the watchlist is covered.
 */
export function packetsAfterWakes(input: {
  readonly batchSize: number;
  readonly wakeEveryMinutes: number;
  readonly leadMinutes: number;
  readonly minutesAfterBell: number;
  readonly watchlist: number;
}): { readonly packets: number; readonly decided: boolean } {
  const step = input.wakeEveryMinutes;
  if (step <= 0 || input.batchSize <= 0 || input.watchlist <= 0) return { packets: 0, decided: false };
  let wakes = 0;
  for (let minute = -input.leadMinutes; minute <= input.minutesAfterBell; minute += step) wakes += 1;
  const packets = Math.min(input.watchlist, wakes * input.batchSize);
  return { packets, decided: packets >= input.watchlist };
}

/**
 * Whether the lead wake should claim another bounded batch.
 * Stops at the bell, when the watchlist is covered, when a batch adds no pairs,
 * and at the chain limit. A partial batch is not a completed handoff.
 */
export function continueBellBatch(input: {
  readonly status: string;
  readonly ran: boolean;
  readonly packetsDone: number;
  readonly previousPackets: number;
  readonly watchlist: number;
  readonly now: number;
  readonly bellAt: number;
  readonly chained: number;
  readonly maxChain: number;
}): boolean {
  if (!input.ran || input.status !== "partial") return false;
  if (input.packetsDone >= input.watchlist) return false;
  if (input.packetsDone <= input.previousPackets) return false;
  if (input.now >= input.bellAt) return false;
  if (input.chained >= input.maxChain) return false;
  return true;
}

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
