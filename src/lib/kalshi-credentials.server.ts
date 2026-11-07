import { openFromString, sealToString } from "@/lib/trading-crypto.server";
import type { KalshiKey } from "@/lib/kalshi-api.server";

/**
 * Kalshi credential store. Same rules as Kraken and Robinhood: the private
 * key is AES-GCM encrypted at rest with TRADING_KEY_ENCRYPTION_KEY, the table
 * is service_role only, and nothing here returns key material to a caller or
 * writes it to a log.
 */

export interface StoredKalshi {
  readonly accountLabel: string;
  readonly keyType: "rsa" | "ed25519";
  readonly key: KalshiKey;
  readonly perpsEnabled: boolean | null;
}

export type KalshiSaveResult =
  | { ok: true; accountLabel: string; balanceUsd: number; perpsEnabled: boolean | null }
  | { ok: false; stage: "format" | "kalshi" | "encryption" | "database"; detail: string };

export async function saveKalshiKey(args: { userId: string; keyId: string; pem: string }): Promise<KalshiSaveResult> {
  const keyId = args.keyId.trim();
  const pem = args.pem.trim();
  if (!/^[0-9a-fA-F-]{20,64}$/.test(keyId)) return { ok: false, stage: "format", detail: "The API key ID is the UUID Kalshi shows next to the key." };
  const { importKalshiKey } = await import("@/lib/kalshi-sign");
  const signer = await importKalshiKey(pem);
  if (!signer) return { ok: false, stage: "format", detail: "Paste the whole private key, including the BEGIN and END lines. It must be an unencrypted RSA or Ed25519 key." };
  // Verified with a read-only call before anything is stored.
  const key = { keyId, pem };
  let balanceUsd: number;
  let perpsEnabled: boolean | null = null;
  try {
    const { kalshiBalance, kalshiPerpsEnabled } = await import("@/lib/kalshi-api.server");
    balanceUsd = (await kalshiBalance(key)).balanceUsd;
    perpsEnabled = await kalshiPerpsEnabled(key);
  } catch (e) {
    return { ok: false, stage: "kalshi", detail: e instanceof Error ? e.message : "Kalshi did not answer" };
  }
  let sealed: string;
  try {
    sealed = sealToString(pem);
  } catch (e) {
    return { ok: false, stage: "encryption", detail: e instanceof Error ? e.message : "encryption failed" };
  }
  const accountLabel = `Kalshi key ••${keyId.slice(-4)}`;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("kalshi_credentials").upsert(
    { user_id: args.userId, key_id: keyId, private_key_enc: sealed, key_type: signer.type, account_label: accountLabel, perps_enabled: perpsEnabled },
    { onConflict: "user_id" },
  );
  if (error) return { ok: false, stage: "database", detail: "The key was verified but could not be stored." };
  return { ok: true, accountLabel, balanceUsd, perpsEnabled };
}

export async function loadKalshi(userId: string): Promise<StoredKalshi | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("kalshi_credentials").select("*").eq("user_id", userId).maybeSingle();
  if (!data) return null;
  return {
    accountLabel: data.account_label,
    keyType: data.key_type === "ed25519" ? "ed25519" : "rsa",
    key: { keyId: data.key_id, pem: openFromString(data.private_key_enc) },
    perpsEnabled: data.perps_enabled,
  };
}

/** Row presence and the saved perps snapshot only. Does not read or return the key. */
export async function kalshiMeta(userId: string): Promise<{
  entered: boolean;
  accountLabel: string | null;
  keyType: "rsa" | "ed25519" | null;
  perpsEnabled: boolean | null;
} | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("kalshi_credentials")
    .select("account_label, key_type, perps_enabled")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  if (!data) return { entered: false, accountLabel: null, keyType: null, perpsEnabled: null };
  return {
    entered: true,
    accountLabel: data.account_label,
    keyType: data.key_type === "ed25519" ? "ed25519" : "rsa",
    perpsEnabled: data.perps_enabled,
  };
}

export async function forgetKalshi(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("kalshi_credentials").delete().eq("user_id", userId);
}
