import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { strategyChoiceProblem } from "@/domain/agent-strategy-choice";
export const readAgentStrategyChoices = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const [{ data: assignments, error }, { data: strategies, error: strategyError }, { data: positions }, { data: proposals }, { data: schedule }] = await Promise.all([
    context.supabase.from("assignments").select("id,temp_id,paper_strategy_id,paper_strategy_selected_at").eq("user_id", context.userId).eq("active", true).order("temp_id"),
    context.supabase.from("strategies").select("id,name,armed,kind").eq("user_id", context.userId).order("created_at"),
    context.supabase.from("positions").select("temp_id").eq("user_id", context.userId).eq("mode", "paper").eq("status", "open").throwOnError(),
    context.supabase.from("proposals").select("temp_id").eq("user_id", context.userId).eq("mode", "paper").in("state", ["pending", "approved", "placing", "placed", "resting"]).throwOnError(),
    context.supabase.from("automation_settings").select("run_lease_until").eq("user_id", context.userId).maybeSingle().throwOnError(),
  ]);
  if (error || strategyError) throw new Error("Agent strategy choices could not be read.");
  return { strategies: strategies ?? [], assignments: (assignments ?? []).map(a => ({ ...a, locked: !!strategyChoiceProblem({ cycleRunning: !!schedule?.run_lease_until && Date.parse(schedule.run_lease_until) > Date.now(), openPaperPosition: (positions ?? []).some(p => p.temp_id === a.temp_id), pendingPaperProposal: (proposals ?? []).some(p => p.temp_id === a.temp_id) }) })) };
});
export const chooseAgentPaperStrategy = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ assignmentId: z.string().uuid(), strategyId: z.string().uuid() }).parse(d)).handler(async ({ context, data }) => {
    const { data: post } = await context.supabase.from("assignments").select("id").eq("user_id", context.userId).eq("id", data.assignmentId).eq("active", true).maybeSingle();
    const { data: strategy } = await context.supabase.from("strategies").select("id,params,kind").eq("user_id", context.userId).eq("id", data.strategyId).maybeSingle();
    if (!post || !strategy) throw new Error("Choose an active TEMP and a strategy on your account.");
    const { strategyRuleSchema } = await import("@/domain/strategy");
    const rules = (strategy.params as { rules?: unknown[] } | null)?.rules;
    if (strategy.kind === "reentry" && (!Array.isArray(rules) || rules.length === 0 || rules.some(r => !strategyRuleSchema.safeParse(r).success))) throw new Error("The selected strategy's rules could not be verified.");
    if (strategy.kind === "reentry" && Array.isArray(rules)) {
      const { rulesStopProblem } = await import("@/domain/stop-required");
      const parsedRules = rules.flatMap(r => { const result = strategyRuleSchema.safeParse(r); return result.success ? [result.data] : []; });
      const problem = rulesStopProblem(parsedRules);
      if (problem) throw new Error(problem);
    }
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { error } = await db.rpc("choose_temp_paper_strategy", { _user_id: context.userId, _assignment_id: data.assignmentId, _strategy_id: data.strategyId });
    if (error) throw new Error(/cycle|assignment|strategy/i.test(error.message) ? error.message : "The choice could not be saved.");
    return { ok: true };
  });