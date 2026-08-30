import { useEffect, useState } from "react";
import { DEMO_NOW } from "@/domain/seed";
import { useBookMode, type BookMode } from "./mode";

/**
 * One instant per mode. Every surface that needs "now" reads it from here and
 * never from the clock directly, so a window and a countdown on the same page
 * can never come from two different instants.
 *
 * Demo: the reference instant IS the fixed seeded instant. Live: the wall
 * clock, which is only readable after mount, so callers pass it in.
 */
export function referenceNow(mode: BookMode, wallMs: number | null): number | null {
  return mode === "demo" ? DEMO_NOW : wallMs;
}

export const DEMO_INSTANT_NOTE =
  "The demo record is fixed at 29 Aug 2026 20:00 UTC. Every figure on this page, including the countdown, is read from that instant.";

export interface ReferenceNow {
  readonly mode: BookMode;
  /** Null only in Live, before the wall clock has been read after mount. */
  readonly now: number | null;
  /** True when the instant is the fixed demo one rather than the wall clock. */
  readonly fixed: boolean;
}

export function useReferenceNow(): ReferenceNow {
  const { mode } = useBookMode();
  const [wall, setWall] = useState<number | null>(null);

  useEffect(() => {
    if (mode !== "live") return;
    setWall(Date.now());
    const t = setInterval(() => setWall(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mode]);

  return { mode, now: referenceNow(mode, wall), fixed: mode === "demo" };
}
