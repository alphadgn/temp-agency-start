import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { SignalAccess } from "@/domain/signal-access";
import type { MarketConditionRow } from "@/lib/market-conditions.functions";
import type { HolderSignalRow } from "@/lib/signal-intake.server";

export type { HolderSignalRow };

export interface InternReportView {
  readonly venue: "kraken" | "robinhood";
  readonly summary: string;
  readonly updatedAt: string;
  /** Assets that were flagged, withheld or unavailable, with the reason. Fresh assets are only counted. */
  readonly issues: { asset: string; state: string; notes: string[] }[];
  readonly errors: string[];
}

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
  /** Robinhood top 10 stocks and ETFs, newest run. Same public-market-reading shape as `rows`. */
  readonly equityRows: MarketConditionRow[];
  /** The Intern's newest feed report per venue. */
  readonly internReports: InternReportView[];
  /** True when the stock rows or the Intern's reports could not be read; the lists are then empty, not "none". */
  readonly internUnreadable: boolean;
  readonly cycles: SignalCycle[];
  /** True when the bell reviews could not be read; the list is then empty, not "none". */
  readonly cyclesUnreadable: boolean;
  /** Incoming OptiTrade / TradingView alerts, without the original message text. */
  readonly signals: HolderSignalRow[];
  readonly signalsUnreadable: boolean;
}

/**
 * NFA trade signal data: the Intern's feed reports, the latest Kraken and
 * Robinhood market scans and recent Think Tank bell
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
    if (access !== "allowed") return { access, held: count.held, rows: [], equityRows: [], internReports: [], internUnreadable: false, cycles: [], cyclesUnreadable: false, signals: [], signalsUnreadable: false };
    const { latestMarketConditionRows } = await import("@/lib/market-conditions.server");
    const rows = await latestMarketConditionRows();
    let equityRows: MarketConditionRow[] = [];
    let internReports: InternReportView[] = [];
    let internUnreadable = false;
    try {
      const { latestEquityRows, latestInternReports } = await import("@/lib/intern.server");
      const [stockRows, reports] = await Promise.all([latestEquityRows(), latestInternReports()]);
      equityRows = stockRows;
      internReports = reports.map((r) => ({
        venue: r.venue,
        summary: r.summary,
        updatedAt: r.updatedAt,
        issues: r.assets.filter((a) => a.state !== "fresh").map((a) => ({ asset: a.asset, state: a.state, notes: [...a.notes] })),
        errors: [...r.errors],
      }));
    } catch (e) {
      console.error("[signal-data] intern feed unreadable", e instanceof Error ? e.message : e);
      internUnreadable = true;
    }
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
    return { access, held: count.held, rows, equityRows, internReports, internUnreadable, cycles, cyclesUnreadable, signals, signalsUnreadable };
  });
