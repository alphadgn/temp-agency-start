import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * The wallet seam, on the real chain. Two separate claims are kept separate:
 *
 *  1. Signing in proves control of an address (see siwe.functions.ts); that
 *     address is the one recorded in wallet_links.
 *  2. Ownership of a TEMP is read from the contract with ownerOf.
 */

export interface LinkedWallet {
  readonly address: string;
  readonly verifiedAt: string;
}

export const listWallets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<LinkedWallet[]> => {
    const { data, error } = await context.supabase
      .from("wallet_links")
      .select("address,verified_at")
      .eq("user_id", context.userId)
      .order("verified_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({ address: r.address, verifiedAt: r.verified_at }));
  });

export interface HoldingsRead {
  readonly tokenIds: readonly number[];
  readonly balance: number | null;
  readonly readAtIso: string;
  readonly cached: boolean;
  readonly provider: string;
  readonly note: string | null;
  /** Portrait URL per token id, when the listing came with images (Alchemy). */
  readonly images?: Readonly<Record<number, string>>;
  /** OpenSea rarity rank per token id (1 the rarest), when Alchemy has it. */
  readonly rarity?: Readonly<Record<number, number>>;
}

/**
 * Ownership, read from the contract for every wallet the holder has proven.
 * The read time comes back with it: a cached map is labelled as cached.
 */
export const myTemps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((data: unknown) =>
    z.object({ refresh: z.boolean().default(false) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<HoldingsRead> => {
    const { data: wallets, error } = await context.supabase
      .from("wallet_links")
      .select("address")
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    const addresses = (wallets ?? []).map((w) => w.address);

    const { robinhood } = await import("viem/chains");
    const provider = `${robinhood.name} (${robinhood.id}) via ${robinhood.rpcUrls.default.http[0]}`;

    if (addresses.length === 0) {
      return {
        tokenIds: [],
        balance: null,
        readAtIso: new Date().toISOString(),
        cached: false,
        provider,
        note: "No wallet has signed in on this account, so there is nothing to read ownership for.",
      };
    }

    // Alchemy lists a wallet's TEMPs, with images, in a call or two. The chain
    // read below stays as the fallback when no key is set or Alchemy fails.
    const { alchemyConfigured, alchemyHoldings } = await import("@/lib/alchemy.server");
    if (alchemyConfigured()) {
      try {
        const ids = new Set<number>();
        const images: Record<number, string> = {};
        const rarity: Record<number, number> = {};
        for (const address of addresses) {
          for (const h of await alchemyHoldings(address)) {
            ids.add(h.tokenId);
            if (h.imageUrl) images[h.tokenId] = h.imageUrl;
            if (h.rarityRank !== null) rarity[h.tokenId] = h.rarityRank;
          }
        }
        return {
          tokenIds: [...ids].sort((a, b) => a - b),
          balance: ids.size,
          readAtIso: new Date().toISOString(),
          cached: false,
          provider: `Alchemy NFT API (${robinhood.name})`,
          note: null,
          images,
          rarity,
        };
      } catch (e) {
        console.error(
          "[holdings] Alchemy failed, reading the chain:",
          e instanceof Error ? e.message : e,
        );
      }
    }

    const { tempsHeldBy } = await import("@/lib/chain.server");
    const ids = new Set<number>();
    let balance = 0;
    let readAtMs = Date.now();
    let cached = true;
    const notes: string[] = [];
    let refresh = data.refresh;

    for (const address of addresses) {
      const held = await tempsHeldBy(address, refresh);
      refresh = false; // one chain read serves every address
      for (const id of held.tokenIds) ids.add(id);
      if (held.balance !== null) balance += held.balance;
      readAtMs = held.readAtMs;
      cached = cached && held.cached;
      if (held.note) notes.push(held.note);
    }

    return {
      tokenIds: [...ids].sort((a, b) => a - b),
      balance,
      readAtIso: new Date(readAtMs).toISOString(),
      cached,
      provider,
      note: notes.length > 0 ? notes.join(" ") : null,
    };
  });
