import type { SignalReading } from "@/domain/signals";

/** Market signals beyond the analogue filter. Until a feed is wired, a signal reads as unavailable, never as a number. */
export async function readMarketSignal(id: string, _pair: string, _now: number): Promise<SignalReading> {
  return { value: null, at: null, source: "none", note: `${id}: no feed wired` };
}
