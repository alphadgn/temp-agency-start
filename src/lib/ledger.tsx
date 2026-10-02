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

/**
 * The employment record. Append-only: the only operation is insert. There is
 * no update path and no delete path: the database refuses both, because the
 * table grants SELECT and INSERT and nothing else.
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

const RELOAD_MS = 60_000;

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
    const load = () =>
      void supabase
        .from("employment_events")
        .select("payload")
        .order("at", { ascending: true })
        .then(({ data, error: err }) => {
          if (cancelled) return;
          if (err) {
            setError(err.message);
          } else {
            setError(null);
            setEvents((data ?? []).map((row) => row.payload as unknown as EmploymentEvent));
          }
          setLoading(false);
        });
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

  const append = useCallback(
    (event: EmploymentEvent) => {
      setEvents((prev) => [...prev, event]);
      if (user) {
        void supabase
          .from("employment_events")
          .insert({
            user_id: user.id,
            temp_id: event.tempId,
            at: new Date(event.at).toISOString(),
            type: event.type,
            payload: JSON.parse(JSON.stringify(event)),
          })
          .then(({ error: err }) => {
            if (err) setError(err.message);
          });
      }
      return event;
    },
    [user],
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
