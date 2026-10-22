import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import { strategyRuleSchema } from "@/domain/strategy";
import { isRuleExitParams, ruleExitLevels } from "@/domain/exits";

const USER = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const { data: positions, error } = await db.from("positions").select("*").eq("user_id", USER).eq("status", "open").eq("mode", "live");
if (error) throw error;
for (const p of positions ?? []) {
  if (!isRuleExitParams(p.params) || p.params.take_profit_pct !== null || p.target_price !== null) { console.log("skip", p.pair); continue; }
  const { data: prop } = await db.from("proposals").select("strategy_id,rule_index").eq("id", p.proposal_id!).single();
  const { data: strat } = await db.from("strategies").select("params").eq("id", prop!.strategy_id!).single();
  const raw = ((strat!.params as { rules: unknown[] }).rules)[prop!.rule_index ?? 0];
  const rule = strategyRuleSchema.parse(raw);
  const params = { ...p.params, take_profit_pct: rule.take_profit_pct, trailing_stop_pct: p.params.trailing_stop_pct ?? rule.trailing_stop_pct, max_hold_hours: p.params.max_hold_hours ?? rule.max_hold_hours };
  const entry = Number(p.entry_price);
  const target = ruleExitLevels(entry, params).target;
  const { error: upErr } = await db.from("positions").update({ params: params as never, target_price: target }).eq("id", p.id).is("target_price", null);
  if (upErr) throw upErr;
  const at = Date.now();
  const { error: evErr } = await db.from("employment_events").insert({
    user_id: USER, temp_id: p.temp_id, at: new Date(at).toISOString(), type: "position_updated",
    payload: {
      id: `position-updated-${p.id}-${at}`, at, tempId: p.temp_id, type: "position_updated", positionId: p.id, pair: p.pair, mode: p.mode,
      changes: { take_profit_pct: { from: null, to: rule.take_profit_pct }, target_price: { from: null, to: target } },
      detail: `take-profit ${rule.take_profit_pct}% restored from the strategy's rule ${(prop!.rule_index ?? 0) + 1}: target ${target?.toFixed(6)} (entry ${entry} x ${1 + (rule.take_profit_pct ?? 0) / 100}). It did not carry over when the position opened.`,
    } as never,
  });
  if (evErr) throw evErr;
  console.log(p.pair, "entry", entry, "target", target, "tp", rule.take_profit_pct, "trailing", params.trailing_stop_pct, "maxhold", params.max_hold_hours);
}
