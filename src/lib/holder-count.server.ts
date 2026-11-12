import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { TEMP_TOTAL_SUPPLY } from "@/domain/chain";
import { alchemyConfigured, alchemyHoldings } from "@/lib/alchemy.server";
import { balanceOf, cachedOwnerMap, OWNER_MAP_TTL_MS } from "@/lib/chain.server";

export interface HolderCount {
  held: number | null;
  source: "Alchemy" | "chain" | "cached chain" | "no linked wallet" | "unavailable" | "last known";
  readAt: string | null;
  unreadable: boolean;
}

const unreadable: HolderCount = { held: null, source: "unavailable", readAt: null, unreadable: true };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A failed provider read is never interpreted as an empty wallet. */
export async function holderTempCount(supabase: SupabaseClient<Database>, userId: string): Promise<HolderCount> {
  const fresh = await readHolderCount(supabase, userId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("v14_observe_holdings", { p_user: userId, p_count: fresh.held as number, p_source: fresh.source });
  if (error) return { ...fresh, held: null, unreadable: true };
  const snapshot = Array.isArray(data) ? data[0] : data;
  if (fresh.held === null && snapshot?.held_count !== null && snapshot?.held_count !== undefined) {
    return { held: snapshot.held_count, source: "last known", readAt: snapshot.read_at, unreadable: false };
  }
  return fresh;
}

async function readHolderCount(supabase: SupabaseClient<Database>, userId: string): Promise<HolderCount> {
  const { data, error } = await supabase.from("wallet_links").select("address").eq("user_id", userId);
  if (error) return unreadable;
  const addresses = [...new Set((data ?? []).map((row) => row.address.toLowerCase()))];
  if (addresses.length === 0) return { held: 0, source: "no linked wallet", readAt: new Date().toISOString(), unreadable: false };

  if (alchemyConfigured()) {
    try {
      const ids = new Set<number>();
      for (const address of addresses) {
        for (const nft of await alchemyHoldings(address)) {
          if (nft.tokenId >= 1 && nft.tokenId <= TEMP_TOTAL_SUPPLY) ids.add(nft.tokenId);
        }
      }
      return { held: ids.size, source: "Alchemy", readAt: new Date().toISOString(), unreadable: false };
    } catch {
      void (await import("@/lib/admin.server")).logSystemEvent("holder_read", false, "Alchemy read failed; trying the chain");
      // Try the contract directly. Do not turn provider errors into zero holdings.
    }
  }

  let total = 0;
  let complete = true;
  for (const address of addresses) {
    let count: number | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await wait(350 * attempt);
      count = await balanceOf(address);
      if (count !== null) break;
    }
    if (count === null) { complete = false; break; }
    total += count;
  }
  if (complete) return { held: total, source: "chain", readAt: new Date().toISOString(), unreadable: false };

  const map = cachedOwnerMap();
  if (!map || Date.now() - map.readAtMs > OWNER_MAP_TTL_MS || map.reverted > 0) {
    void (await import("@/lib/admin.server")).logSystemEvent("holder_read", false, "Alchemy and chain reads failed");
    return unreadable;
  }
  const linked = new Set(addresses);
  const held = [...map.owners.values()].filter((owner) => linked.has(owner)).length;
  return { held, source: "cached chain", readAt: new Date(map.readAtMs).toISOString(), unreadable: false };
}