import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { configHash } from "@/domain/suggestion-research";

export const readSuggestionResearch = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ candidateId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { data: candidate, error } = await context.supabase.from("paper_tournament_candidates").select("config")
      .eq("user_id", context.userId).eq("id", data.candidateId).maybeSingle();
    if (error || !candidate) throw new Error("That research agent could not be read.");
    const hash = await configHash(candidate.config);
    const { data: check, error: readError } = await context.supabase.from("suggestion_research_checks").select("checked_at,stages")
      .eq("user_id", context.userId).eq("candidate_id", data.candidateId).eq("config_hash", hash).order("checked_at", { ascending: false }).limit(1);
    if (readError) throw new Error("Research checks could not be read.");
    return check?.[0] ?? null;
  });

export const runSuggestionResearchChecks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { checkSuggestionResearch } = await import("@/lib/suggestion-research.server");
    return { checked: await checkSuggestionResearch(supabaseAdmin, context.userId) };
  });