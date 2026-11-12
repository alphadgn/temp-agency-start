import { foldCareer } from "@/domain/career";
import type { EmploymentEvent } from "@/domain/events";

/** Token reads are public chain reads. Missing ownerOf results never reset rank. */
export async function syncHeldAgents(userId: string, events: readonly EmploymentEvent[]) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const [{ data: wallets, error }, { data: watched, error: watchError }] = await Promise.all([
    db.from("wallet_links").select("address").eq("user_id", userId),
    db.from("agent_ownership_watch").select("token_id,owner_address,user_id,training_epoch,override_live").eq("user_id", userId),
  ]);
  if (error || watchError) throw new Error("Ownership watch could not be read.");
  const addresses = new Set((wallets ?? []).map((w) => w.address.toLowerCase()));
  const ids = [...new Set([...events.filter((e) => e.type === "hired").map((e) => e.tempId), ...(watched ?? []).map((a) => a.token_id)])];
  if (!ids.length) return [];
  const { ownersOf } = await import("@/lib/chain.server");
  const owners = await ownersOf(ids);
  const held: number[] = [];
  for (const tokenId of ids) {
    const address = owners.get(tokenId);
    if (!address) { if ((watched ?? []).some((a) => a.token_id === tokenId && addresses.has(a.owner_address))) held.push(tokenId); continue; }
    const { data: previous, error: readError } = await db.from("agent_ownership_watch").select("owner_address,user_id,training_epoch").eq("token_id", tokenId).maybeSingle();
    if (readError) throw new Error("Agent ownership could not be read.");
    const ours = addresses.has(address.toLowerCase());
    const { data: nextLink } = await db.from("wallet_links").select("user_id").eq("address", address.toLowerCase()).maybeSingle();
    const nextUser = ours ? userId : nextLink?.user_id ?? null;
    const { error: saved } = await db.rpc("v14_watch_owner", { p_token: tokenId, p_address: address, p_user: nextUser as string });
    if (saved) throw new Error("Agent ownership could not be recorded.");
    if (previous && previous.owner_address !== address.toLowerCase()) {
      const reset = { id: `ownership-reset:${tokenId}:${previous.training_epoch + 1}`, at: Date.now(), tempId: tokenId, type: "hired" as const, startingRank: "intern" as const, note: "Ownership changed. Fresh Intern training; previous work retained as history." };
      for (const ownerId of [...new Set([previous.user_id, nextUser].filter((v): v is string => !!v))]) {
        const { error: resetError } = await db.from("employment_events").upsert({ id: `${reset.id}:${ownerId}`, user_id: ownerId, temp_id: tokenId, type: reset.type, at: new Date(reset.at).toISOString(), payload: { ...reset, id: `${reset.id}:${ownerId}` } }, { onConflict: "id", ignoreDuplicates: true });
        if (resetError) throw new Error("Training reset could not be recorded.");
      }
    } else if (ours) {
      const rank = foldCareer(tokenId, events).rank;
      await db.from("agent_ownership_watch").update({ rank }).eq("token_id", tokenId).eq("user_id", userId);
    }
    if (ours) held.push(tokenId);
  }
  return held;
}

export async function recordPromotionBonus(userId: string, tokenId: number, rank: string) {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data: reviews, error } = await db.from("agent_transfer_reviews").select("id").eq("token_id", tokenId).eq("status", "pending");
  if (error) throw new Error("Promotion review could not be read.");
  const { error: paid } = await db.rpc("v14_promotion", { p_user: userId, p_token: tokenId, p_rank: rank, p_related: (reviews ?? []).length > 0 });
  if (paid) throw new Error("Promotion bonus could not be recorded.");
}