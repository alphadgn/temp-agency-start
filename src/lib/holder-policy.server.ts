import { holderAccessStatus } from "@/domain/holder-access";
import { holderTempCount } from "@/lib/holder-count.server";
import { entryEligibility, type MoneyPool } from "@/domain/holder-policy";
import { RANK_ORDER, type Rank } from "@/domain/events";

export interface HolderTradeFacts {
  readonly readError: boolean;
  readonly held: number | null;
  readonly ranks: readonly Rank[];
  readonly liveUnlock: boolean;
  readonly approved: boolean;
  readonly override: boolean;
}

/** One read of holdings, ranks and the live unlock. No exchange call. */
export async function holderTradeFacts(userId: string): Promise<HolderTradeFacts> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const count = await holderTempCount(db, userId);
  const { data: state, error } = await db
    .from("holder_ownership_state")
    .select("live_unlock,live_approved")
    .eq("user_id", userId)
    .maybeSingle();
  const { data: agents, error: agentError } = await db
    .from("agent_ownership_watch")
    .select("rank,override_live,owner_address")
    .eq("user_id", userId);
  const { data: wallets, error: walletError } = await db
    .from("wallet_links")
    .select("address")
    .eq("user_id", userId);
  if (error || agentError || walletError) {
    return {
      readError: true,
      held: null,
      ranks: [],
      liveUnlock: false,
      approved: false,
      override: false,
    };
  }
  const linked = new Set((wallets ?? []).map((w) => w.address.toLowerCase()));
  const held = (agents ?? []).filter((a) => linked.has(a.owner_address.toLowerCase()));
  const ranks = held.map((a) => a.rank).filter((r): r is Rank => RANK_ORDER.some((v) => v === r));
  return {
    readError: false,
    held: count.held,
    ranks,
    liveUnlock: state?.live_unlock ?? false,
    approved: state?.live_approved ?? false,
    override: held.some((a) => a.override_live && a.rank !== "intern"),
  };
}

export async function holderEntryProblem(userId: string, mode: MoneyPool) {
  const facts = await holderTradeFacts(userId);
  if (facts.readError) return "Holder eligibility could not be read.";
  return entryEligibility({
    held: facts.held,
    ranks: facts.ranks,
    mode,
    liveUnlock: facts.liveUnlock,
    approved: facts.approved,
    override: facts.override,
  });
}

export async function requireHolder(userId: string) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const count = await holderTempCount(db, userId);
  const status = holderAccessStatus(count);
  if (status !== "allowed") {
    throw new Error(status === "unknown" ? "Holdings unknown. Retry." : "A holder with at least one TEMP is required.");
  }
  return count;
}
