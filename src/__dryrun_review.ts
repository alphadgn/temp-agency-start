// Temporary: one dry-run risk review for the founder. Saves nothing. Deleted after use.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { reviewFor } from "@/lib/risk-review.server";

const userId = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const res = await reviewFor(supabaseAdmin, userId, { tempId: null, strategyId: null, notes: "" });
if (!res.ok) {
  console.log("ERROR", res.error);
} else {
  const s = res.scrubbed as Record<string, unknown>;
  console.log("INPUT effectiveCaps", JSON.stringify(s["effectiveCaps"]));
  console.log("INPUT openPositions", JSON.stringify(s["openPositions"]));
  console.log("INPUT account", JSON.stringify(s["account"]));
  const l = s["last30Days"] as Record<string, unknown>;
  console.log("INPUT executions", JSON.stringify({ fillCount: l["fillCount"], fillsBy: l["fillsBy"], placedEvents: l["placedEvents"], proposalsWithFills: l["proposalsWithFills"], unrealisedUsd: l["unrealisedUsd"] }));
  console.log("INPUT refusals", JSON.stringify(l["capRefusalsByRuleAndReason"]));
  console.log("REVIEW", JSON.stringify(res.review, null, 1));
}
process.exit(0);
