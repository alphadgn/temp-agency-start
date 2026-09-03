import { addressFor, deriveApiCreds, type ApiCreds } from "@/lib/clob.server";
import { openFromString, seal, sealToString, open } from "@/lib/trading-crypto.server";

/**
 * The credential store. Ciphertext goes in, ciphertext stays in. Nothing in
 * this module returns key material to a caller outside the server, and the
 * table itself has no read policy for `authenticated` at all.
 */

export interface StoredCredentials {
  readonly address: string;
  readonly privateKey: string;
  readonly creds: ApiCreds;
  readonly signatureType: number;
  readonly funderAddress: string | null;
}

export async function saveKey(args: {
  userId: string;
  privateKey: string;
  funderAddress: string | null;
  signatureType: number;
}): Promise<{ address: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const address = addressFor(args.privateKey); // throws on a malformed key
  const sealed = seal(args.privateKey); // throws when the encryption key is missing

  // Prove the key can authenticate to the venue before storing anything.
  const creds = await deriveApiCreds(args.privateKey);

  const { error } = await supabaseAdmin.from("trading_credentials").upsert(
    {
      user_id: args.userId,
      polygon_address: address,
      encrypted_key: sealed.ciphertext,
      key_iv: sealed.iv,
      key_tag: sealed.tag,
      clob_api_key: creds.apiKey,
      clob_secret_enc: sealToString(creds.secret),
      clob_passphrase_enc: sealToString(creds.passphrase),
      signature_type: args.signatureType,
      funder_address: args.funderAddress,
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error("The credentials could not be stored");

  return { address };
}

export async function loadCredentials(userId: string): Promise<StoredCredentials | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("trading_credentials")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return null;

  const privateKey = open({
    ciphertext: data.encrypted_key,
    iv: data.key_iv,
    tag: data.key_tag,
  });

  let creds: ApiCreds;
  if (data.clob_api_key && data.clob_secret_enc && data.clob_passphrase_enc) {
    creds = {
      apiKey: data.clob_api_key,
      secret: openFromString(data.clob_secret_enc),
      passphrase: openFromString(data.clob_passphrase_enc),
    };
  } else {
    creds = await deriveApiCreds(privateKey);
    await supabaseAdmin
      .from("trading_credentials")
      .update({
        clob_api_key: creds.apiKey,
        clob_secret_enc: sealToString(creds.secret),
        clob_passphrase_enc: sealToString(creds.passphrase),
      })
      .eq("user_id", userId);
  }

  return {
    address: data.polygon_address,
    privateKey,
    creds,
    signatureType: data.signature_type,
    funderAddress: data.funder_address,
  };
}

export async function forgetCredentials(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  await supabaseAdmin.from("trading_credentials").delete().eq("user_id", userId);
}
