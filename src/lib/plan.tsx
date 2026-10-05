import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  DEFAULT_PLAN,
  setTradeAuthority,
  type AgentRole,
  type InfoPolicy,
  type PlanMode,
  type RosterPlan,
  type TradeAuthority,
} from "@/domain/plan";
import { getAgencyPlan, saveAgencyPlan } from "@/lib/agency-plan.functions";
import { useAuth } from "@/lib/auth";

/**
 * The roster plan, saved to the holder's account. It is holder configuration
 * and never reaches the ledger. Every authority change goes through the domain
 * setter, and the server normalises again before saving.
 */
export type SaveStatus = "idle" | "loading" | "saving" | "saved" | "error";

interface PlanContextValue {
  readonly plan: RosterPlan;
  readonly status: SaveStatus;
  readonly setMode: (mode: PlanMode) => void;
  readonly setInfoPolicy: (policy: InfoPolicy) => void;
  readonly setRole: (tempId: number, role: AgentRole) => void;
  readonly setAutoCountersign: (on: boolean) => void;
  readonly changeAuthority: (
    next: TradeAuthority,
    agreement: { confirmed: boolean; atMs: number } | null,
  ) => void;
}

const PlanContext = createContext<PlanContextValue | null>(null);

export function PlanProvider({ children }: { children: ReactNode }) {
  const [plan, setPlan] = useState<RosterPlan>(DEFAULT_PLAN);
  const [status, setStatus] = useState<SaveStatus>("idle");
  // The header's Automatic switch is the same setting as trade authority:
  // when it changes there, mirror it here without a reload.
  const qcMirror = useQueryClient();
  useEffect(
    () =>
      qcMirror.getQueryCache().subscribe((ev) => {
        if (ev.query.queryKey[0] !== "trading-control" || ev.type !== "updated") return;
        const auto = (ev.query.state.data as { automatic?: boolean } | undefined)?.automatic;
        if (auto === undefined) return;
        setPlan((p) =>
          (p.tradeAuthority === "autonomous") === auto
            ? p
            : auto
              ? { ...p, tradeAuthority: "autonomous", authorityAgreedAt: p.authorityAgreedAt ?? Date.now() }
              : { ...p, tradeAuthority: "countersign", authorityAgreedAt: null },
        );
      }),
    [qcMirror],
  );
  const planRef = useRef(plan);
  planRef.current = plan;
  const load = useServerFn(getAgencyPlan);
  const save = useServerFn(saveAgencyPlan);
  const qc = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) {
      setPlan(DEFAULT_PLAN);
      setStatus("idle");
      return;
    }
    let live = true;
    setStatus("loading");
    load()
      .then((p) => {
        if (!live) return;
        setPlan(p);
        setStatus("idle");
      })
      .catch(() => live && setStatus("error"));
    return () => {
      live = false;
    };
  }, [userId, load]);

  const update = useCallback(
    (fn: (p: RosterPlan) => RosterPlan) => {
      const before = planRef.current;
      const next = fn(before);
      if (next === before) return;
      setPlan(next);
      setStatus("saving");
      const roles: Record<string, AgentRole> = {};
      for (const [k, v] of Object.entries(next.roles)) roles[k] = v;
      save({ data: { ...next, roles } })
        .then((saved) => {
          setPlan(saved);
          setStatus("saved");
          // Autonomous and Automatic are one switch: refresh the header's copy.
          void qc.invalidateQueries({ queryKey: ["trading-control"] });
        })
        .catch(() => {
          setPlan(before);
          setStatus("error");
        });
    },
    [save, qc],
  );

  const setMode = useCallback((mode: PlanMode) => update((p) => ({ ...p, mode })), [update]);
  const setInfoPolicy = useCallback(
    (infoPolicy: InfoPolicy) => update((p) => ({ ...p, infoPolicy })),
    [update],
  );
  const setRole = useCallback(
    (tempId: number, role: AgentRole) =>
      update((p) => ({ ...p, roles: { ...p.roles, [tempId]: role } })),
    [update],
  );
  const setAutoCountersign = useCallback(
    (autoCountersign: boolean) => update((p) => ({ ...p, autoCountersign })),
    [update],
  );
  const changeAuthority = useCallback(
    (next: TradeAuthority, agreement: { confirmed: boolean; atMs: number } | null) =>
      update((p) => setTradeAuthority(p, next, agreement)),
    [update],
  );

  const value = useMemo<PlanContextValue>(
    () => ({ plan, status, setMode, setInfoPolicy, setRole, setAutoCountersign, changeAuthority }),
    [plan, status, setMode, setInfoPolicy, setRole, setAutoCountersign, changeAuthority],
  );

  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

export function useRosterPlan(): PlanContextValue {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error("useRosterPlan must be used inside PlanProvider");
  return ctx;
}
