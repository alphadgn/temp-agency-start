import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { PairAnalysis } from "@/domain/review-suite";

/** Latest stored pair summary. Public market structure for a signed-in holder. No order path. */
export const readPairAnalysis = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ asset: z.string().trim().min(1).max(12) }).parse(data))
  .handler(async ({ data, context }): Promise<{ analysis: PairAnalysis | null; at: string | null }> => {
    const { requireHolder } = await import("@/lib/holder-policy.server");
    await requireHolder(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("market_conditions")
      .select("created_at,indicators")
      .eq("asset", data.asset)
      .order("created_at", { ascending: false })
      .limit(1);
    const row = rows?.[0];
    const indicators = row?.indicators as { analysis?: PairAnalysis } | null;
    return { analysis: indicators?.analysis ?? null, at: row?.created_at ?? null };
  });
