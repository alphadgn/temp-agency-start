import { openFromString, sealToString } from "@/lib/trading-crypto.server";
import type { RobinhoodKey } from "@/lib/robinhood-api.server";

/**
 * Robinhood credential store. Same rules as Kraken: the private key is
 * encrypted at rest with TRADING_KEY_ENCRYPTION_KEY, the table is
 * service_role only, and nothing here returns key material to a caller.
 */

export interface StoredRobinhood {
  readonly accountLabel: string;
  readonly key: RobinhoodKey | null;
  readonly canTrade: boolean;
  readonly allowlist: readonly string[] | null;
}

export type RhSaveResult =
  | { ok: true; accountLabel: string; holdings: number }
  | { ok: false; stage: "format" | "robinhood" | "encryption" | "database"; detail: string };

export async function saveRobinhoodKey(args: { userId: string; apiKey: string; privateKeyB64: string }): Promise<RhSaveResult> {
  const apiKey = args.apiKey.trim();
  const privateKeyB64 = args.privateKeyB64.trim();
  if (Buffer.from(privateKeyB64, "base64").length !== 32) {
    return { ok: false, stage: "format", detail: "The private key must be the base64 Ed25519 private key (32 bytes) you generated for this API credential." };
  }
  let sealed: string;
  try {
    sealed = sealToString(privateKeyB64);
  } catch (e) {
    return { ok: false, stage: "encryption", detail: e instanceof Error ? e.message : "encryption failed" };
  }
  // Verified with read-only calls before anything is stored.
  const key = { apiKey, privateKeyB64 };
  let accountLabel: string;
  let holdings = 0;
  try {
    const { getAccount, getHoldings } = await import("@/lib/robinhood-api.server");
    const account = await getAccount(key);
    holdings = (await getHoldings(key)).length;
    accountLabel = `Robinhood crypto ••${account.accountNumber.slice(-4)}`;
  } catch (e) {
    return { ok: false, stage: "robinhood", detail: e instanceof Error ? e.message : "Robinhood did not answer" };
  }
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("robinhood_credentials").upsert(
    {
      user_id: args.userId,
      connection: "api_key",
      account_label: accountLabel,
      api_key: apiKey,
      api_secret_enc: sealed,
      // Robinhood has no read-only way to ask whether the key may place
      // orders; it says so on the first order. Stored as able, and the order
      // path reports Robinhood's refusal word for word if it cannot.
      can_trade: true,
    },
    { onConflict: "user_id" },
  );
  if (error) return { ok: false, stage: "database", detail: "The key was verified but could not be stored." };
  return { ok: true, accountLabel, holdings };
}

export async function loadRobinhood(userId: string): Promise<StoredRobinhood | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("robinhood_credentials").select("*").eq("user_id", userId).maybeSingle();
  if (!data) return null;
  const key = data.api_key && data.api_secret_enc ? { apiKey: data.api_key, privateKeyB64: openFromString(data.api_secret_enc) } : null;
  return {
    accountLabel: data.account_label,
    key,
    canTrade: data.can_trade === true && key !== null,
    allowlist: data.symbol_allowlist === null ? null : (data.symbol_allowlist as string[]),
  };
}

/** Row presence and labels only. Does not read or return the key. */
export async function robinhoodMeta(userId: string): Promise<{ entered: boolean; accountLabel: string | null; canTradeFlag: boolean } | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("robinhood_credentials")
    .select("account_label, can_trade")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  if (!data) return { entered: false, accountLabel: null, canTradeFlag: false };
  return { entered: true, accountLabel: data.account_label, canTradeFlag: data.can_trade === true };
}

export async function forgetRobinhood(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("robinhood_credentials").delete().eq("user_id", userId);
}
