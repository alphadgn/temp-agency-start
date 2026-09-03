import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { TEMP_CHAIN_ID, challengeText } from "@/domain/chain";

/**
 * The wallet seam, on the real chain. Two separate claims are kept separate:
 *
 *  1. A signature proves the holder controls an address. It authorises nothing.
 *  2. Ownership of a TEMP is read from the contract with ownerOf. The signature
 *     is never treated as evidence of ownership.
 */

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const NONCE_TTL_MS = 10 * 60 * 1000;

async function nonceSecret(): Promise<string> {
  const key = process.env["TRADING_KEY_ENCRYPTION_KEY"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!key) throw new Error("The server cannot issue a challenge right now.");
  return key;
}

/**
 * The challenge is bound to the user it was issued to as well as the address.
 * Without the user id in the MAC, one holder's challenge could be replayed by
 * another account to claim the same address.
 */
async function signNonce(address: string, issuedAt: number, userId: string): Promise<string> {
  const { createHmac } = await import("node:crypto");
  const mac = createHmac("sha256", await nonceSecret())
    .update(`${userId}:${address.toLowerCase()}:${issuedAt}`)
    .digest("hex")
    .slice(0, 32);
  return `${issuedAt}.${mac}`;
}

async function nonceValid(
  address: string,
  nonce: string,
  now: number,
  userId: string,
): Promise<boolean> {
  const [issuedRaw] = nonce.split(".");
  const issuedAt = Number(issuedRaw);
  if (!Number.isFinite(issuedAt)) return false;
  if (now - issuedAt > NONCE_TTL_MS || issuedAt > now + 60_000) return false;
  const { timingSafeEqual } = await import("node:crypto");
  const expected = Buffer.from(await signNonce(address, issuedAt, userId));
  const given = Buffer.from(nonce);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const walletChallenge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ address: z.string().trim().regex(ADDRESS) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ message: string; nonce: string }> => {
    const nonce = await signNonce(data.address, Date.now(), context.userId);
    return { message: challengeText(data.address, nonce), nonce };
  });

export const linkWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        address: z.string().trim().regex(ADDRESS),
        nonce: z.string().min(8).max(200),
        signature: z.string().trim().regex(/^0x[0-9a-fA-F]+$/),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ address: string; verifiedAt: string }> => {
    const now = Date.now();
    if (!(await nonceValid(data.address, data.nonce, now, context.userId))) {
      throw new Error("That challenge has expired. Ask for a new one and sign again.");
    }
    const { verifyMessage } = await import("viem");
    const ok = await verifyMessage({
      address: data.address as `0x${string}`,
      message: challengeText(data.address, data.nonce),
      signature: data.signature as `0x${string}`,
    });
    if (!ok) throw new Error("That signature was not produced by this address.");

    const verifiedAt = new Date(now).toISOString();
    const { error } = await context.supabase.from("wallet_links").upsert(
      {
        user_id: context.userId,
        address: data.address.toLowerCase(),
        chain_id: TEMP_CHAIN_ID,
        verified_at: verifiedAt,
      },
      { onConflict: "user_id,address" },
    );
    if (error) throw new Error(error.message);
    return { address: data.address.toLowerCase(), verifiedAt };
  });

export const unlinkWallet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ address: z.string().trim().regex(ADDRESS) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    await context.supabase
      .from("wallet_links")
      .delete()
      .eq("user_id", context.userId)
      .eq("address", data.address.toLowerCase());
    return { ok: true };
  });

export interface LinkedWallet {
  readonly address: string;
  readonly verifiedAt: string;
}

export const listWallets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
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
}

/**
 * Ownership, read from the contract for every wallet the holder has proven.
 * The read time comes back with it: a cached map is labelled as cached.
 */
export const myTemps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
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
        note: "No wallet has been verified on this account, so there is nothing to read ownership for.",
      };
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
