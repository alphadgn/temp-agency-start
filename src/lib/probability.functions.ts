import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { ProbabilityReport } from "@/lib/probability.server";

const kinds = z.enum(["reentry", "pullback", "short", "kalshi_perps", "hedge_point_flow"]);

/** The probability report for a strategy kind at its default settings (market statistics: no personal data). */
export const readProbability = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ kind: kinds }).parse(d))
  .handler(async ({ data, context }): Promise<ProbabilityReport> => {
    const { probabilityFor } = await import("@/lib/probability.server");
    // Backtests charge the holder's own Kraken fee tier when it can be read.
    const { holderTakerRate } = await import("@/lib/fee-tier.server");
    const fee = await holderTakerRate(context.userId).catch(() => null);
    return probabilityFor(data.kind, undefined, Date.now(), fee?.rate);
  });

/** Switch a saved strategy's optional signal filters on or off. Re-validated on the server; off by default. */
export const setSignalFilters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        filters: z.record(z.string(), z.object({ op: z.enum(["gte", "lte"]), value: z.number().finite() }).strict()),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { saveSignalFilters } = await import("@/lib/strategy-store.server");
    return saveSignalFilters(context.userId, data.id, data.filters);
  });

/** Live value of every optional signal for one pair (public market data), shown beside each filter. */
export const readSignalBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ pair: z.enum(["XBT/USDC", "ETH/USDC", "SOL/USDC"]) }).parse(d))
  .handler(async ({ data }) => {
    const { readAllSignals } = await import("@/lib/signals.server");
    const { HOUSE_STOP_LOSS_PCT } = await import("@/domain/presets");
    const now = Date.now();
    return { at: now, readings: await readAllSignals(data.pair, { stop_loss_pct: HOUSE_STOP_LOSS_PCT, take_profit_pct: 3, max_hold_hours: 72 }, now) };
  });
