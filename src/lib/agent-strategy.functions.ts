import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
/** Retired v14 endpoints; legacy rows are preserved and never read. */
export const readAgentStrategyChoices = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth, requireHolderAuth]).handler(async () => ({ strategies: [], assignments: [] }));
export const chooseAgentPaperStrategy = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth, requireHolderAuth]).inputValidator((d: unknown) => d).handler(async () => { throw new Error("Choose your strategy on the account Strategy page."); });
