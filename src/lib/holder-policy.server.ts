import { holderTempCount } from "@/lib/holder-count.server";
import { entryEligibility, type MoneyPool } from "@/domain/holder-policy";
import { RANK_ORDER, type Rank } from "@/domain/events";

export async function holderEntryProblem(userId: string, mode: MoneyPool) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const count = await holderTempCount(db, userId);
  const { data: state, error } = await db.from("holder_ownership_state").select("live_unlock,live_approved").eq("user_id", userId).maybeSingle();
  const { data: agents, error: agentError } = await db.from("agent_ownership_watch").select("rank,override_live,owner_address").eq("user_id", userId);
  const { data: wallets, error: walletError } = await db.from("wallet_links").select("address").eq("user_id", userId);
  if (error || agentError || walletError) return "Holder eligibility could not be read.";
  const linked = new Set((wallets ?? []).map((w) => w.address.toLowerCase()));
  const held = (agents ?? []).filter((a) => linked.has(a.owner_address.toLowerCase()));
  const ranks = held.map((a) => a.rank).filter((r): r is Rank => RANK_ORDER.some((v) => v === r));
  return entryEligibility({ held: count.held, ranks, mode, liveUnlock: state?.live_unlock ?? false, approved: state?.live_approved ?? false, override: held.some((a) => a.override_live && a.rank !== "intern") });
}
export async function requireHolder(userId: string) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const count = await holderTempCount(db, userId);
  if (count.held === null || count.held < 1) throw new Error(count.held === null ? "Holdings unknown. Retry." : "A holder with at least one TEMP is required.");
  return count;
}