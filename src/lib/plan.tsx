import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_PLAN,
  setTradeAuthority,
  type AgentRole,
  type InfoPolicy,
  type PlanMode,
  type RosterPlan,
  type TradeAuthority,
} from "@/domain/plan";

/**
 * The roster plan, held for this session only. It is holder configuration and
 * never reaches the ledger. Every authority change goes through the domain
 * setter, so the "no autonomous without an agreement" rule holds here too.
 */
interface PlanContextValue {
  readonly plan: RosterPlan;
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

  const setMode = useCallback((mode: PlanMode) => setPlan((p) => ({ ...p, mode })), []);
  const setInfoPolicy = useCallback(
    (infoPolicy: InfoPolicy) => setPlan((p) => ({ ...p, infoPolicy })),
    [],
  );
  const setRole = useCallback(
    (tempId: number, role: AgentRole) =>
      setPlan((p) => ({ ...p, roles: { ...p.roles, [tempId]: role } })),
    [],
  );
  const setAutoCountersign = useCallback(
    (autoCountersign: boolean) => setPlan((p) => ({ ...p, autoCountersign })),
    [],
  );
  const changeAuthority = useCallback(
    (next: TradeAuthority, agreement: { confirmed: boolean; atMs: number } | null) =>
      setPlan((p) => setTradeAuthority(p, next, agreement)),
    [],
  );

  const value = useMemo<PlanContextValue>(
    () => ({ plan, setMode, setInfoPolicy, setRole, setAutoCountersign, changeAuthority }),
    [plan, setMode, setInfoPolicy, setRole, setAutoCountersign, changeAuthority],
  );

  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

export function useRosterPlan(): PlanContextValue {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error("useRosterPlan must be used inside PlanProvider");
  return ctx;
}
