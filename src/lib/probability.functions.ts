import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { ProbabilityReport } from "@/lib/probability.server";

const kinds = z.enum(["reentry", "pullback", "short", "kalshi_perps", "hedge_point_flow"]);

/** The probability report for a strategy kind at its default settings (market statistics: no personal data). */
export const readProbability = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ kind: kinds }).parse(d))
  .handler(async ({ data }): Promise<ProbabilityReport> => {
    const { probabilityFor } = await import("@/lib/probability.server");
    return probabilityFor(data.kind);
  });

/** Switch a saved strategy's optional signal filters on or off. Re-validated on the server; off by default. */
export const setSignalFilters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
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
