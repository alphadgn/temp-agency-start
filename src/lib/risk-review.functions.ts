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

export const MODEL = "openai/gpt-6-astra";
const PER_HOUR = 5;

export const reviewSchema = z.object({
  exposureSummary: z.string().min(1),
  risks: z.array(
    z.object({
      title: z.string(),
      severity: z.enum(["low", "medium", "high"]),
      evidence: z.string(),
    }),
  ),
  adjustments: z.array(
    z.object({
      setting: z.string(),
      current: z.string(),
      suggested: z.string(),
      why: z.string(),
      expectedEffect: z.string(),
      /** Set by the deterministic filter: only "holder choice" gets an Apply button. */
      label: z.enum(["holder choice", "applied by the app"]).optional(),
    }),
  ),
  dataGaps: z.array(z.string()),
  /** Suggestions the filter removed, with the reason. */
  dropped: z
    .array(z.object({ setting: z.string(), current: z.string(), suggested: z.string(), why: z.string(), expectedEffect: z.string(), reason: z.string() }))
    .default([]),
});
export type RiskReview = z.infer<typeof reviewSchema>;

export interface ReviewRecord {
  id: string;
  createdAt: string;
  tempId: number | null;
  strategyId: string | null;
  model: string;
  /** The scrubbed data the model saw, as JSON text. */
  inputSummary: string;
  review: RiskReview;
}

export const riskReviewAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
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

export const listRiskReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewRecord[]> => {
    const { data, error } = await context.supabase
      .from("risk_reviews")
      .select("id,created_at,temp_id,strategy_id,model,input_summary,review")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) throw new Error("Past reviews could not be read");
    const { filterSuggestions } = await import("@/domain/risk-review");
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
        },
      ];
    });
  });

type Filter = typeof import("@/domain/risk-review").filterSuggestions;
type Ctx = import("@/domain/risk-review").SuggestionContext;

function contextFromSummary(summary: unknown): Ctx {
  const s = (summary ?? {}) as { strategy?: { rules?: unknown; kind?: string } | null; account?: { automatic?: boolean | null; liveEnabled?: boolean | null } };
  const rules = Array.isArray(s.strategy?.rules) ? (s.strategy!.rules as Record<string, unknown>[]) : [];
  return { rules, automatic: s.account?.automatic ?? null, liveEnabled: s.account?.liveEnabled ?? null, spot: true };
}

function applyFilter(review: RiskReview, ctx: Ctx, filter: Filter): RiskReview {
  const out = filter(review.adjustments, ctx);
  return { ...review, adjustments: out.kept, dropped: [...review.dropped, ...out.dropped] };
}

const ORDER_KEYS = new Set(["orderId", "tradeId", "order_id", "venue_order_id", "txid", "userref", "address", "email", "approval_email", "positionId", "proposalId"]);

function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (!ORDER_KEYS.has(k)) out[k] = scrub(val);
    return out;
  }
  if (typeof v === "string") return v.replace(/0x[a-fA-F0-9]{40}/g, "[address]").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]");
  return v;
}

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

    const { reviewFor } = await import("@/lib/risk-review.server");
    const result = await reviewFor(supabase, userId, input);
    if (!result.ok) return result;
    const { scrubbed, review: parsed } = result;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("risk_reviews")
      .insert({
        user_id: userId,
        temp_id: input.tempId,
        strategy_id: input.strategyId,
        model: MODEL,
        input_summary: scrubbed as never,
        review: parsed as never,
      })
      .select("id,created_at")
      .single();
    if (error) return { ok: false, error: "The review was produced but could not be saved." };
    return {
      ok: true,
      record: {
        id: row.id,
        createdAt: row.created_at,
        tempId: input.tempId,
        strategyId: input.strategyId,
        model: MODEL,
        inputSummary: JSON.stringify(scrubbed, null, 2),
        review: parsed,
      },
    };
  });
