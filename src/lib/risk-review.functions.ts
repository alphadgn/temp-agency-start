import { inspectReview } from "@/domain/review-qc";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * AI risk review. Server-side only; the gateway key never reaches the browser.
 * Gate: a verified wallet that holds at least one TEMP, read on-chain now.
 * Only the caller's own records are sent, stripped of addresses, emails,
 * keys and order ids. Nothing is applied: suggestions go through the normal
 * strategy save path.
 */

import { applyFilter, contextFromSummary, filterSuggestions, MODEL, reviewSchema, type RiskReview } from "@/domain/risk-review";
export { MODEL, reviewSchema, type RiskReview };
const PER_HOUR = 5;

export interface ReviewRecord {
  id: string;
  createdAt: string;
  tempId: number | null;
  strategyId: string | null;
  model: string;
  /** The scrubbed data the model saw, as JSON text. */
  inputSummary: string;
  review: RiskReview;
  qc: import("@/domain/review-qc").QcInspection;
}

export const riskReviewAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const countRead = await holderTempCount(context.supabase, context.userId);
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const { count } = await context.supabase
      .from("risk_reviews")
      .select("id", { count: "exact", head: true })
      .eq("user_id", context.userId)
      .gte("created_at", since);
    return { ...countRead, allowed: !countRead.unreadable && (countRead.held ?? 0) >= 1, usedThisHour: count ?? 0, perHour: PER_HOUR };
  });

/** Only the newest review: a new run (automatic or override) replaces it on the page. Older ones stay stored. */
export const listRiskReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewRecord[]> => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("risk_reviews")
      .select("id,created_at,temp_id,strategy_id,model,input_summary,review")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) throw new Error("Past reviews could not be read");
    return (data ?? []).flatMap((r) => {
      const parsed = reviewSchema.safeParse(r.review);
      if (!parsed.success) return [];
      // Reviews saved before the filter existed are filtered on read, from the data the model saw.
      const review = parsed.data.adjustments.every((a) => a.label !== undefined)
        ? parsed.data
        : applyFilter(parsed.data, contextFromSummary(r.input_summary), filterSuggestions);
      return [
        {
          id: r.id,
          createdAt: r.created_at,
          tempId: r.temp_id,
          strategyId: r.strategy_id,
          model: r.model,
          inputSummary: JSON.stringify(r.input_summary ?? {}, null, 2),
          review,
          qc: inspectReview(review, r.input_summary),
        },
      ];
    });
  });

export const runRiskReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        tempId: z.number().int().nullable(),
        strategyId: z.string().uuid().nullable(),
        notes: z.string().max(2000).default(""),
      })
      .parse(d),
  )
  .handler(async ({ context, data: input }): Promise<{ ok: true; record: ReviewRecord } | { ok: false; error: string }> => {
    const { supabase, userId } = context;
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(supabase, userId);
    const { holderTempCount } = await import("@/lib/holder-count.server");
    const countRead = await holderTempCount(supabase, userId);
    if (countRead.unreadable) return { ok: false, error: "Couldn't verify holdings right now. Retry shortly." };
    if ((countRead.held ?? 0) < 1) return { ok: false, error: "Risk review is for wallet holders: link a wallet that holds at least one TEMP." };

    const since = new Date(Date.now() - 3_600_000).toISOString();
    const { count } = await supabase
      .from("risk_reviews")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", since);
    if ((count ?? 0) >= PER_HOUR) return { ok: false, error: `Limit reached: ${PER_HOUR} reviews per hour. Try again later.` };

    const { produceAndSave } = await import("@/lib/risk-review-daily.server");
    const saved = await produceAndSave(userId, input, "override");
    if (!saved.ok) return saved;
    const row = { id: saved.id, created_at: saved.createdAt };
    const scrubbed = saved.scrubbed;
    const parsed = saved.review;
    return {
      ok: true,
      record: {
        id: row.id,
        createdAt: row.created_at,
        tempId: input.tempId,
        strategyId: input.strategyId,
        model: saved.model,
        inputSummary: JSON.stringify(scrubbed, null, 2),
        review: parsed,
        qc: inspectReview(parsed, scrubbed),
      },
    };
  });

/** When the next automatic review runs: 24 hours after the newest one. */
export const nextRiskReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ lastAt: string | null; nextAt: string | null }> => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    await requireAdminRole(context.supabase, context.userId);
    const { DAILY_MS } = await import("@/lib/risk-review-daily.server");
    const { data } = await context.supabase.from("risk_reviews").select("created_at").eq("user_id", context.userId).order("created_at", { ascending: false }).limit(1);
    const lastAt = data?.[0]?.created_at ?? null;
    return { lastAt, nextAt: lastAt ? new Date(Date.parse(lastAt) + DAILY_MS).toISOString() : null };
  });
