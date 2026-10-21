import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { EmploymentEvent } from "@/domain/events";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useServerFn } from "@tanstack/react-start";
import { appendHolderEvent } from "@/lib/ledger.functions";
import { fetchAllPages } from "@/lib/paged";

/**
 * The employment record. Append-only: the only operation is insert. There is
 * no update path and no delete path. The browser can only read it; the few
 * entries a holder makes go through `appendHolderEvent` on the server.
 *
 * Nothing is seeded. A new account has an empty record, and that is the
 * correct state to render.
 */

interface LedgerContextValue {
  readonly events: readonly EmploymentEvent[];
  /** The only mutation. Returns the appended event. */
  readonly append: (event: EmploymentEvent) => EmploymentEvent;
  /** Monotonic id for appended events. No Math.random, no render-time clock. */
  readonly nextEventId: () => string;
  readonly appendedCount: number;
  /** Read the record again now, after the server wrote to it. */
  readonly reload: () => void;
  readonly loading: boolean;
  readonly error: string | null;
}

const RELOAD_MS = 30_000;

const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const [events, setEvents] = useState<readonly EmploymentEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const reload = useCallback(() => setGeneration((g) => g + 1), []);

  useEffect(() => {
    if (!ready) return;
    if (!user) {
      setEvents([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    // Paged: a single read stops at 1,000 rows and the newest work would vanish.
    const load = () =>
      void fetchAllPages((from, to) =>
        supabase
          .from("employment_events")
          .select("payload")
          .order("at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      ).then(
        (data) => {
          if (cancelled) return;
          setError(null);
          setEvents(data.map((row) => row.payload as unknown as EmploymentEvent));
          setLoading(false);
        },
        (err: unknown) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : "the record could not be read");
          setLoading(false);
        },
      );
    load();
    // The server writes to the record too (training, desk runs): read it again.
    const timer = setInterval(load, RELOAD_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user, ready, generation]);

  const nextEventId = useCallback(() => {
    return `ev-${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}`;
  }, []);

  const appendFn = useServerFn(appendHolderEvent);
  const append = useCallback(
    (event: EmploymentEvent) => {
      // Only punch in/out and catalogue jobs may come from the browser. The
      // server checks the TEMP is on this record, stamps the event and writes
      // it; everything else on the record is written by server code only.
      if (!user) return event;
      const body =
        event.type === "clock_in" || event.type === "clock_out"
          ? { type: event.type, tempId: event.tempId, desk: event.desk }
          : event.type === "assignment_given"
            ? { type: event.type, tempId: event.tempId, jobId: event.jobId }
            : null;
      if (!body) {
        setError("That entry is written by the server, not from this page.");
        return event;
      }
      void appendFn({ data: body })
        .then((saved) => setEvents((prev) => [...prev, saved]))
        .catch((err: unknown) => setError(err instanceof Error ? err.message : "The record could not be written."));
      return event;
    },
    [user, appendFn],
  );

  const value = useMemo<LedgerContextValue>(
    () => ({ events, append, nextEventId, appendedCount: events.length, reload, loading, error }),
    [events, append, nextEventId, reload, loading, error],
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error("useLedger must be used inside LedgerProvider");
  return ctx;
}

export const SESSION_NOTICE =
  "Every event here is written to your own record and can never be edited or removed. The record starts empty; nothing is seeded.";

export const EMPTY_RECORD = "No events on the record yet.";
