import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SignalAccess } from "@/domain/signal-access";
import type { MarketConditionRow } from "@/lib/market-conditions.functions";
import type { HolderSignalRow } from "@/lib/signal-intake.server";

export type { HolderSignalRow };

export interface SignalCycle {
  readonly id: string;
  readonly slotKey: string;
  readonly scheduledFor: string;
  readonly status: string;
  readonly passedCount: number;
  readonly sentBackCount: number;
  readonly strickenCount: number;
  readonly reportSummary: string | null;
}

export interface SignalData {
  readonly access: SignalAccess;
  readonly held: number | null;
  readonly rows: MarketConditionRow[];
  readonly cycles: SignalCycle[];
  /** True when the bell reviews could not be read; the list is then empty, not "none". */
  readonly cyclesUnreadable: boolean;
  /** Incoming OptiTrade / TradingView alerts, without the original message text. */
  readonly signals: HolderSignalRow[];
  readonly signalsUnreadable: boolean;
}

/**
 * NFA trade signal data: the latest market scan and recent Think Tank bell
 * reviews. Platform-wide public market readings, no holder records. Holders
 * of at least one TEMP only; an unread holding count returns nothing.
 */
export const readSignalData = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SignalData> => {
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const { signalAccess } = await import("@/domain/signal-access");
    const count = await holderTempCount(context.supabase, context.userId);
    const access = signalAccess(count);
    if (access !== "allowed") return { access, held: count.held, rows: [], cycles: [], cyclesUnreadable: false, signals: [], signalsUnreadable: false };
    const { latestMarketConditionRows } = await import("@/lib/market-conditions.server");
    const rows = await latestMarketConditionRows();
    let cycles: SignalCycle[] = [];
    let cyclesUnreadable = false;
    try {
      const { listCycles } = await import("@/lib/think-tank-store.server");
      cycles = (await listCycles(8)).map((c) => ({
        id: c.id,
        slotKey: c.slotKey,
        scheduledFor: c.scheduledFor,
        status: c.status,
        passedCount: c.passedCount,
        sentBackCount: c.sentBackCount,
        strickenCount: c.strickenCount,
        reportSummary: c.reportSummary,
      }));
    } catch (e) {
      console.error("[signal-data] bell reviews unreadable", e instanceof Error ? e.message : e);
      cyclesUnreadable = true;
    }
    let signals: HolderSignalRow[] = [];
    let signalsUnreadable = false;
    try {
      const { recentHolderSignals } = await import("@/lib/signal-intake.server");
      signals = await recentHolderSignals(50);
    } catch (e) {
      console.error("[signal-data] signal history unreadable", e instanceof Error ? e.message : e);
      signalsUnreadable = true;
    }
    return { access, held: count.held, rows, cycles, cyclesUnreadable, signals, signalsUnreadable };
  });
