import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { EmploymentEvent } from "@/domain/events";
import { SEED_EVENTS } from "@/domain/demo-desk";

/**
 * Session ledger. Append-only: the only operation is push. There is no
 * update path, no delete path, and no derived field — rank, XP and status
 * are always folded from the array by the caller.
 *
 * Held in memory for this session only. Nothing here is durable.
 */

interface LedgerContextValue {
  readonly events: readonly EmploymentEvent[];
  /** The only mutation. Returns the appended event. */
  readonly append: (event: EmploymentEvent) => EmploymentEvent;
  /** Monotonic id for appended events. No Math.random, no render-time clock. */
  readonly nextEventId: () => string;
  /** Events appended in this session, i.e. not part of the seeded record. */
  readonly appendedCount: number;
}

const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: ReactNode }) {
  const [events, setEvents] = useState<readonly EmploymentEvent[]>(SEED_EVENTS);
  const seq = useRef(0);

  const nextEventId = useCallback(() => {
    seq.current += 1;
    return `session-${seq.current.toString().padStart(4, "0")}`;
  }, []);

  const append = useCallback((event: EmploymentEvent) => {
    setEvents((prev) => [...prev, event]);
    return event;
  }, []);

  const value = useMemo<LedgerContextValue>(
    () => ({
      events,
      append,
      nextEventId,
      appendedCount: events.length - SEED_EVENTS.length,
    }),
    [events, append, nextEventId],
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error("useLedger must be used inside LedgerProvider");
  return ctx;
}

export const SESSION_NOTICE =
  "Events you append are held for this session only. They are not durable and will be gone on reload.";
