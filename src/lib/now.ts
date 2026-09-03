import { useEffect, useState } from "react";

/**
 * One instant per page. Every surface that needs "now" reads it from here and
 * never from the clock directly, so a window and a countdown on the same page
 * can never come from two different instants.
 *
 * The wall clock is only readable after mount, so it is null during render on
 * the server and on the first client pass. Callers must handle that rather
 * than substituting a fixed instant.
 */
export interface ReferenceNow {
  /** Null until the wall clock has been read after mount. */
  readonly now: number | null;
}

export function useReferenceNow(): ReferenceNow {
  const [wall, setWall] = useState<number | null>(null);

  useEffect(() => {
    setWall(Date.now());
    const t = setInterval(() => setWall(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  return { now: wall };
}

/** The instant, once. No ticking — for pages that only need a reference point. */
export function useMountedNow(): number | null {
  const [wall, setWall] = useState<number | null>(null);
  useEffect(() => setWall(Date.now()), []);
  return wall;
}

export const CLOCK_PENDING = "Reading the clock.";
