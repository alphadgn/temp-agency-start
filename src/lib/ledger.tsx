import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { EmploymentEvent } from "@/domain/events";
import { NON_LEDGER_ROW_TYPES, toLedgerEvents } from "@/domain/ledger-rows";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useServerFn } from "@tanstack/react-start";
import { holderPageAccess } from "@/lib/holder-gate.functions";
import { appendHolderEvent } from "@/lib/ledger.functions";
import { fetchAllPages } from "@/lib/paged";

interface LedgerRow {
  readonly id: string;
  readonly at: string;
  readonly payload: unknown;
}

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

  // Rows already on screen, and the time of the newest one: later reads only
  // fetch what is new instead of the whole history again.
  const cursor = useRef<{ userId: string; seen: Set<string>; lastAt: string | null } | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!ready) return;
    if (!userId) {
      cursor.current = null;
      setEvents([]);
      setLoading(false);
      return;
    }
    const id = userId;
    let cancelled = false;
    let stop = () => {};
    void holderPageAccess()
      .then((access) => {
        if (cancelled) return;
        if (access.status !== "allowed") {
          cursor.current = null;
          setEvents([]);
          setLoading(false);
          return;
        }
        stop = startLedger();
      })
      .catch(() => {
        if (cancelled) return;
        cursor.current = null;
        setEvents([]);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      stop();
    };

    function startLedger() {
    if (cursor.current?.userId !== id) {
      cursor.current = { userId: id, seen: new Set(), lastAt: null };
      setEvents([]);
      setLoading(true);
    }
    let stopped = false;
    let busy = false;
    const load = () => {
      const cur = cursor.current;
      if (!cur || busy) return;
      busy = true;
      const since = cur.lastAt;
      // Paged: a single read stops at 1,000 rows and the newest work would vanish.
      void fetchAllPages<LedgerRow>((from, to) => {
        let q = supabase
          .from("employment_events")
          .select("id, at, payload")
          .not("type", "in", `(${NON_LEDGER_ROW_TYPES.join(",")})`);
        if (since) q = q.gte("at", since);
        return q.order("at", { ascending: true }).order("id", { ascending: true }).range(from, to);
      }).then(
        (rows) => {
          busy = false;
          if (stopped || cursor.current !== cur) return;
          const fresh = rows.filter((r) => !cur.seen.has(r.id));
          for (const r of fresh) cur.seen.add(r.id);
          const last = rows[rows.length - 1];
          if (last) cur.lastAt = last.at;
          setError(null);
          const add = toLedgerEvents(fresh);
          if (add.length > 0)
            setEvents((prev) => {
              if (!since) return add;
              // An entry this page appended itself is already on screen.
              const have = new Set(prev.map((e) => e.id));
              const more = add.filter((e) => !have.has(e.id));
              return more.length > 0 ? [...prev, ...more] : prev;
            });
          setLoading(false);
        },
        (err: unknown) => {
          busy = false;
          if (stopped) return;
          setError(err instanceof Error ? err.message : "the record could not be read");
          setLoading(false);
        },
      );
    };
    load();
    // The server writes to the record too (training, desk runs): read what is new.
    const timer = setInterval(load, RELOAD_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
    }
  }, [userId, ready, generation]);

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
