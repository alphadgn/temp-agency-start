import { planPlaybookLive, playbookModeOf, playbookRoute, type QueuedPlaybookSignal, type PlaybookEntryInfo } from "@/domain/playbook-live";
import type { KrakenPassInput, KrakenPassOutcome, PlaybookLiveOutcome } from "@/lib/kraken-desk.server";

/**
 * Playbook matches on the live book, following the holder's own mode read for
 * this run. Queued matches go through the ordinary Kraken pass (same intent,
 * supervisor, caps, risk budget, funds and venue pre-flight as the armed
 * strategy, sized by the armed rule for that coin). Manual: a proposal the
 * holder decides. Automatic: the same autoDecide -> confirmCore path as every
 * automatic order, so one real order with every check. Nothing here arms,
 * edits or re-versions a strategy or touches an open trade.
 */
export async function runPlaybookLivePass(input: KrakenPassInput): Promise<KrakenPassOutcome & { playbook: number }> {
  const { supabase: db, userId, now } = input;
  const none = { proposed: 0, refused: 0, capRefused: 0, tooSmall: 0, suppressed: 0, notes: [] as string[], priced: 0, playbook: 0 };
  if (input.execution !== "live" || input.mode !== "live") return none;

  const { data: rows, error } = await db
    .from("playbook_signals")
    .select("id,entry_id,asset,venue,at")
    .eq("user_id", userId)
    .eq("live_action", "queued")
    .order("at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  if (!rows || rows.length === 0) return none;

  const queued: QueuedPlaybookSignal[] = rows.map((r) => ({ id: r.id, entryId: r.entry_id, asset: r.asset, venue: r.venue, at: Date.parse(r.at) }));
  const ids = [...new Set(queued.map((q) => q.entryId))];
  const { data: entryRows } = await db.from("playbook_entries").select("id,name,status,venue").eq("user_id", userId).in("id", ids);
  const entries = new Map<string, PlaybookEntryInfo>((entryRows ?? []).map((e) => [e.id, e]));
  const plan = planPlaybookLive(queued, entries, now);

  // The mode used for this run, logged on every signal it settles.
  const mode = playbookModeOf({ liveEnabled: true, automatic: input.automatic });
  const settle = async (id: string, action: "proposed" | "placed" | "skipped" | "expired", detail: string, proposalId: string | null) => {
    await db
      .from("playbook_signals")
      .update({ live_action: action, live_detail: detail.slice(0, 500), live_proposal_id: proposalId, live_mode: mode })
      .eq("id", id)
      .eq("live_action", "queued");
  };
  for (const s of plan.settle) await settle(s.id, s.action, s.detail, null);
  if (plan.take.size === 0) return none;

  const outcomes = new Map<string, PlaybookLiveOutcome>();
  const { runKrakenPass } = await import("@/lib/kraken-desk.server");
  const out = await runKrakenPass({
    ...input,
    onlyAssets: new Set(plan.take.keys()),
    playbook: { signals: plan.take, outcomes },
  });
  for (const s of plan.take.values()) {
    const o = outcomes.get(s.signalId) ?? { action: "skipped" as const, detail: "no rule check was reached for this coin", proposalId: null };
    await settle(
      s.signalId,
      o.action,
      o.action === "proposed"
        ? `Manual: proposed live within your armed strategy's caps; waiting for your approval (${o.detail})`
        : o.action === "placed"
        ? `Automatic: ${o.detail}`
        : `${playbookRoute(mode, "kraken").mode === "automatic" ? "Automatic" : "Manual"}: not placed: ${o.detail}`,
      o.proposalId,
    );
  }
  return { ...out, playbook: plan.take.size };
}
