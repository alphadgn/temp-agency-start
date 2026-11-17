import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/** The Strategy menu category -> the rule-set categories shown on its page. */
const PAGE_CATEGORIES: Record<string, readonly string[]> = {
  crypto: ["crypto_spot", "perps"],
  metals: ["metals"],
  energy: ["energy"],
  indices: ["indices"],
  prediction: ["prediction"],
};

/** The holder's own latest Category health reports for one Strategy menu category. */
export const readCategoryHealth = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ group: z.enum(["crypto", "metals", "energy", "indices", "prediction"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { latestHealth } = await import("@/lib/category-health.server");
    return latestHealth(context.userId, PAGE_CATEGORIES[data.group] ?? []);
  });
