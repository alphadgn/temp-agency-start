import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { prepareReviewOpportunity } from "@/lib/review-opportunity.server";
const validReview = { exposureSummary: "Stored review", risks: [], adjustments: [{ setting: "stop_loss_pct", current: "3.5%", suggested: "2%", why: "Stored evidence", expectedEffect: "Research only", label: "holder choice" }], dataGaps: [], dropped: [] };
afterEach(() => vi.unstubAllGlobals());
describe("opportunity server QC enforcement", () => {
  it.each(["FAILED", "BLOCKED"])("denies %s before source reads, public feeds or persistence", async verdict => {
    const accessed: string[] = [];
    const feed = vi.fn(); vi.stubGlobal("fetch", feed);
    const db = { from: (table: string) => {
      accessed.push(table);
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ error: null, data: { review: { ...validReview, dataGaps: verdict === "FAILED" ? ["missing price", "missing fees", "missing positions"] : [] }, input_summary: verdict === "BLOCKED" ? null : { last30Days: { closedTrades: { count: 20 } } }, created_at: new Date().toISOString() } }) };
      return q;
    } } as unknown as SupabaseClient<Database>;
    await expect(prepareReviewOpportunity(db, "holder", "review", 0, "source")).rejects.toThrow(`QC inspection ${verdict}`);
    expect(accessed).toEqual(["risk_reviews"]);
    expect(feed).not.toHaveBeenCalled();
  });
});