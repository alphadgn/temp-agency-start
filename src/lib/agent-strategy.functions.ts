import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
/** Retired v14 endpoints; legacy rows are preserved and never read. */
export const readAgentStrategyChoices = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async () => ({ strategies: [], assignments: [] }));
export const chooseAgentPaperStrategy = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator((d: unknown) => d).handler(async () => { throw new Error("Choose your strategy on the account Strategy page."); });
