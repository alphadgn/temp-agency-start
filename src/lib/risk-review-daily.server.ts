/**
 * The 24-hour risk review: one automatic review per holder every 24 hours,
 * run by the per-minute schedule. "Run now (override)" on the page saves a
 * review the same way, which restarts the 24 hours. Past reviews stay in the
 * database; the page shows only the newest.
 */

export const DAILY_MS = 24 * 60 * 60_000;
/** Reviews started per schedule tick, so one tick stays short. */
const PER_TICK = 2;

type Input = { tempId: number | null; strategyId: string | null; notes: string };

export async function produceAndSave(userId: string, input: Input, trigger: "auto" | "override") {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { reviewFor } = await import("@/lib/risk-review.server");
  const { MODEL } = await import("@/domain/risk-review");
  // Every read inside reviewFor is filtered to this holder's user id.
  const result = await reviewFor(supabaseAdmin, userId, input);
  if (!result.ok) return result;
  const { data: row, error } = await supabaseAdmin
    .from("risk_reviews")
    .insert({
      user_id: userId,
      temp_id: input.tempId,
      strategy_id: input.strategyId,
      model: MODEL,
      input_summary: { ...result.scrubbed, trigger } as never,
      review: result.review as never,
    })
    .select("id,created_at")
    .single();
  if (error) return { ok: false as const, error: "The review was produced but could not be saved." };
  const { adminAndSuperAdminUserIds } = await import("@/lib/admin.server");
  if ((await adminAndSuperAdminUserIds()).has(userId)) {
    const { notify } = await import("@/lib/notify.server");
    await notify(userId, { event: { kind: "risk_review" }, title: trigger === "auto" ? "Your daily risk review is ready" : "Risk review ready", body: "Open Admin, Risk settings & daily review to read it.", link: "/admin/risk-review#suggestions", dedupeKey: `risk-review:${row.id}` });
  }
  return { ok: true as const, id: row.id, createdAt: row.created_at, scrubbed: result.scrubbed, review: result.review };
}

/** Holders whose newest review is 24 hours old (or who have none), reviewed in turn. */
export async function runDailyRiskReviews(now = Date.now()): Promise<{ reviewed: number; skipped: string[] }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { holderTempCount } = await import("@/lib/holder-count.server");
  const { data: holders } = await supabaseAdmin.from("automation_settings").select("user_id");
  const skipped: string[] = [];
  let reviewed = 0;
  for (const h of holders ?? []) {
    if (reviewed >= PER_TICK) break;
    const { data: last } = await supabaseAdmin.from("risk_reviews").select("created_at").eq("user_id", h.user_id).order("created_at", { ascending: false }).limit(1);
    const lastAt = last?.[0]?.created_at ? Date.parse(last[0].created_at) : 0;
    if (now - lastAt < DAILY_MS) continue;
    const held = await holderTempCount(supabaseAdmin, h.user_id);
    if (held.unreadable || (held.held ?? 0) < 1) {
      skipped.push(`${h.user_id}: ${held.unreadable ? "holdings unreadable" : "holds no TEMP"}`);
      continue;
    }
    const r = await produceAndSave(h.user_id, { tempId: null, strategyId: null, notes: "" }, "auto");
    if (r.ok) reviewed++;
    else skipped.push(`${h.user_id}: ${r.error}`);
  }
  return { reviewed, skipped };
}
