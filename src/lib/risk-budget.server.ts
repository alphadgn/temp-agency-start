import { worstCaseUsd } from "@/domain/risk-budget";

const OPEN_STATES = ["pending", "approved", "placing", "placed", "resting"];

/**
 * The summed worst case of everything a holder has open or resting at one
 * venue in one book: open positions at their stop (or whole cost with no
 * stop), positions waiting for their buy at the order's limit and stop, and
 * open orders with no position (rules without exits) at their whole cost.
 * Explicit owner filter on every read.
 */
export async function openWorstCaseUsd(userId: string, venue: string, mode: "live" | "paper", feeRate: number, excludeProposalId?: string): Promise<number> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const [{ data: positions }, { data: proposals }] = await Promise.all([
    db
      .from("positions")
      .select("proposal_id,status,remaining_qty,entry_price,stop_price,side")
      .eq("user_id", userId)
      .eq("venue", venue)
      .eq("mode", mode)
      .in("status", ["open", "pending_entry"]),
    db.from("proposals").select("id,state,limit_cents,size").eq("user_id", userId).eq("venue", venue).eq("mode", mode).in("state", OPEN_STATES),
  ]);
  const byProposal = new Map((proposals ?? []).map((p) => [p.id, p] as const));
  let total = 0;
  const covered = new Set<string>();
  for (const p of positions ?? []) {
    if (excludeProposalId && p.proposal_id === excludeProposalId) continue;
    if (p.proposal_id) covered.add(p.proposal_id);
    const stop = Number(p.stop_price) > 0 ? Number(p.stop_price) : null;
    const side = p.side === "short" ? "short" : "long";
    if (p.status === "open") {
      total += worstCaseUsd({ qty: Number(p.remaining_qty), entry: Number(p.entry_price ?? 0), stop, feeRate, side });
    } else {
      const prop = p.proposal_id ? byProposal.get(p.proposal_id) : undefined;
      if (prop) total += worstCaseUsd({ qty: Number(prop.size), entry: prop.limit_cents / 100, stop, feeRate, side });
    }
  }
  for (const prop of proposals ?? []) {
    if (covered.has(prop.id) || prop.id === excludeProposalId) continue;
    total += worstCaseUsd({ qty: Number(prop.size), entry: prop.limit_cents / 100, stop: null, feeRate });
  }
  return Math.round(total * 100) / 100;
}
