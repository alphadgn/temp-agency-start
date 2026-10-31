/**
 * One-off (2026-10-31, founder-approved): save "Re-entry: limit + trail (paper)",
 * a PAPER-ONLY copy of the founder's armed Re-entry strategy with the final
 * set. Not armed. The armed strategy is not touched. Writes one strategies row
 * and its version 1.
 * Run: bun scripts/founder-paper-copy.ts
 */
import { createClient } from "@supabase/supabase-js";
import { strategyRuleSchema, type StrategyRule } from "../src/domain/strategy";
import { categoryRulesProblem } from "../src/domain/category-rules";

const SOURCE_ID = "affa77c3-53de-4894-9fca-6e06de39460e";
const NAME = "Re-entry: limit + trail (paper)";
const REASON = "Paper only: the founder's limit + trail set (limit entry cancelled after 3 bars, 2% stationary stop, 3x ATR(14) trailing stop from +1R, no take-profit) did not pass the profitability gate, so it can never trade real funds.";

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: src, error } = await db.from("strategies").select("user_id,params,kind,armed").eq("id", SOURCE_ID).single();
  if (error) throw new Error(error.message);
  const { data: existing } = await db.from("strategies").select("id").eq("user_id", src.user_id).eq("name", NAME).maybeSingle();
  if (existing) { console.log(JSON.stringify({ alreadyExists: existing.id })); return; }
  const params = src.params as { rules: StrategyRule[] } & Record<string, unknown>;
  const rules = params.rules.map((r) => strategyRuleSchema.parse({
    ...r, entry_order_type: "limit_post_only", cancel_after_bars: 3, stop_loss_pct: 2, trailing_stop_pct: null,
    trail_mode: "atr", trail_atr_mult: 3, trail_start_after_r: true, take_profit_pct: null,
  }));
  const problem = categoryRulesProblem("crypto_spot", rules);
  if (problem) throw new Error(problem);
  const nextParams = { ...params, rules, paper_only: REASON, founder_final: { backtests: "founder-final-2026-10-31-*", sourceStrategy: SOURCE_ID } };
  const { data: row, error: e1 } = await db.from("strategies").insert({
    user_id: src.user_id, name: NAME, source: "csv", raw_csv: "", raw_text: `Paper-only copy of the armed Re-entry strategy (${SOURCE_ID.slice(0, 8)}) with the founder's final limit + trail set.`,
    params: nextParams as never, armed: false, mode: "live", kind: "reentry",
  }).select("id").single();
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await db.from("strategy_versions").insert({ strategy_id: row.id, version: 1, user_id: src.user_id, params: nextParams as never });
  if (e2) throw new Error(e2.message);
  const { data: after } = await db.from("strategies").select("id,armed").eq("id", SOURCE_ID).single();
  console.log(JSON.stringify({ created: row.id, sourceStillArmed: after?.armed }));
}
main().catch((e) => { console.error(e); process.exit(1); });
