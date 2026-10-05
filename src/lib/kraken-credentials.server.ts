import { openFromString, sealToString } from "@/lib/trading-crypto.server";
import type { PairAllowlist } from "@/domain/kraken";
import { balances, type KrakenKey } from "@/lib/kraken.server";

/**
 * The Kraken credential store. Same rules as the Polygon key: encrypted at
 * rest, service_role only, RLS on with no policy for `authenticated`, and no
 * function here hands key material back to a caller outside the server.
 */

export type KrakenConnection = "oauth" | "api_key";

export interface StoredKraken {
  readonly connection: KrakenConnection;
  /** The named account or subaccount this holder put in scope. Never implicit. */
  readonly accountLabel: string;
  readonly key: KrakenKey | null;
  readonly canTrade: boolean;
  readonly allowlist: PairAllowlist;
}

/** Whether the app has what OAuth needs at all. */
export function oauthConfigured(): boolean {
  return Boolean(process.env["KRAKEN_OAUTH_CLIENT_ID"]);
}

export type SaveResult =
  | { ok: true; canTrade: boolean }
  | { ok: false; stage: "kraken" | "encryption" | "database"; detail: string };

export async function saveApiKey(args: {
  userId: string;
  accountLabel: string;
  apiKey: string;
  apiSecret: string;
  allowlist: PairAllowlist;
}): Promise<SaveResult> {
  // Checked first: without it nothing can be stored, and Kraken need not be asked.
  let sealed: string;
  try {
    sealed = sealToString(args.apiSecret);
  } catch (e) {
    return { ok: false, stage: "encryption", detail: e instanceof Error ? e.message : "encryption failed" };
  }

  // Validated the moment it is pasted: a key that cannot read its own balance
  // is not stored at all.
  const key = { apiKey: args.apiKey, apiSecret: args.apiSecret };
  try {
    await balances(key);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Kraken did not answer";
    return { ok: false, stage: "kraken", detail: msg.replace(/^Kraken refused Balance: /, "") };
  }

  // Reading funds is not permission to trade. Ask separately and store the
  // answer, so a read-only key is never presented as one that can place.
  const { probeTrading } = await import("@/lib/kraken.server");
  const trading = await probeTrading(key);

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("kraken_credentials").upsert(
    {
      user_id: args.userId,
      connection: "api_key",
      account_label: args.accountLabel,
      api_key: args.apiKey,
      api_secret_enc: sealed,
      can_trade: trading.canTrade,
      pair_allowlist: args.allowlist === null ? null : [...args.allowlist],
    },
    { onConflict: "user_id" },
  );
  if (error) return { ok: false, stage: "database", detail: error.message };
  return { ok: true, canTrade: trading.canTrade };
}

export async function loadKraken(userId: string): Promise<StoredKraken | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("kraken_credentials")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;

  const key =
    data.api_key && data.api_secret_enc
      ? { apiKey: data.api_key, apiSecret: openFromString(data.api_secret_enc) }
      : null;

  return {
    connection: data.connection === "oauth" ? "oauth" : "api_key",
    accountLabel: data.account_label,
    key,
    canTrade: data.can_trade === true && key !== null,
    // null and [] are stored, read and acted on as different things.
    allowlist: data.pair_allowlist === null ? null : (data.pair_allowlist as string[]),
  };
}

export async function forgetKraken(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("kraken_credentials").delete().eq("user_id", userId);
}

/**
 * Add pairs to a restricted allowlist, only because the holder pressed the
 * button for exactly these pairs. An unrestricted list (null) is left alone.
 */
export async function addAllowedPairs(userId: string, pairs: readonly string[]): Promise<string[] | null> {
  const stored = await loadKraken(userId);
  if (!stored || stored.allowlist === null) return stored?.allowlist ? [...stored.allowlist] : null;
  const next = [...new Set([...stored.allowlist, ...pairs])];
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("kraken_credentials")
    .update({ pair_allowlist: next })
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return next;
}

/** Remove one pair from a restricted allowlist, only because the holder confirmed it. */
export async function removeAllowedPair(userId: string, pair: string): Promise<string[] | null> {
  const stored = await loadKraken(userId);
  if (!stored || stored.allowlist === null) return null;
  const next = stored.allowlist.filter((p) => p !== pair);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("kraken_credentials")
    .update({ pair_allowlist: next })
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return next;
}
