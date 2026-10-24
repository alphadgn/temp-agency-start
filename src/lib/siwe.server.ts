import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createPublicClient, http, verifyMessage, type Address, type Hex } from "viem";
import { arbitrum, base, mainnet, optimism, polygon, robinhood } from "viem/chains";
import { parseSiweMessage, validateSiweMessage } from "viem/siwe";

import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { TEMP_CHAIN_ID } from "@/domain/chain";
import { walletEmail } from "@/domain/wallet-auth";

/**
 * Sign-In With Ethereum, server side. The wallet is the login: a signed
 * EIP-4361 message is checked here, and only then is a backend session minted
 * for the account that belongs to that address.
 *
 * Nonces are stateless: random bytes, an expiry, and an HMAC over both, so a
 * nonce this server did not issue, or one that has expired, is refused.
 *
 * The message may name any EVM chain: a WalletConnect wallet signs on a chain
 * it approved, which may not be mainnet. A plain account's signature is
 * checked by recovering its address (the same on every chain). A contract
 * wallet (ERC-1271/6492) is checked on its chain, for the chains listed here.
 */

const NONCE_TTL_MS = 10 * 60 * 1000;

const CHAINS = {
  [robinhood.id]: robinhood,
  [mainnet.id]: mainnet,
  [arbitrum.id]: arbitrum,
  [base.id]: base,
  [optimism.id]: optimism,
  [polygon.id]: polygon,
} as const;
/** Chains a contract wallet can sign in on. A plain account can sign in on any chain. */
export const SIWE_CONTRACT_CHAIN_IDS: readonly number[] = Object.keys(CHAINS).map(Number);

function nonceKey(): Buffer {
  const secret = process.env["SIWE_NONCE_SECRET"] ?? process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) throw new Error("Wallet sign-in is not configured on the server.");
  // Domain-separated so the key is never the raw secret.
  return createHmac("sha256", secret).update("temp-agency/siwe-nonce/v1").digest();
}

function mac(body: string): string {
  return createHmac("sha256", nonceKey()).update(body).digest("hex").slice(0, 32);
}

/** 32 hex random + 12 hex expiry (ms) + 32 hex MAC: alphanumeric, as EIP-4361 requires. */
export function issueNonce(): string {
  const random = randomBytes(16).toString("hex");
  const expiry = (Date.now() + NONCE_TTL_MS).toString(16).padStart(12, "0");
  const body = random + expiry;
  return body + mac(body);
}

function nonceIsValid(nonce: string): boolean {
  if (!/^[0-9a-f]{76}$/.test(nonce)) return false;
  const body = nonce.slice(0, 44);
  const expected = Buffer.from(mac(body), "hex");
  const given = Buffer.from(nonce.slice(44), "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  return Number.parseInt(body.slice(32), 16) > Date.now();
}

export interface SignInResult {
  readonly address: string;
  /** Exchanged by the browser for a session with verifyOtp. Single use. */
  readonly tokenHash: string;
}

export async function signInWithSiwe(
  message: string,
  signature: Hex,
  allowedDomains: readonly string[],
  options: {
    readonly intent: "signin" | "signup" | null;
    readonly profile: { readonly displayName?: string | undefined; readonly email?: string | undefined } | null;
  } = { intent: null, profile: null },
): Promise<SignInResult> {
  const parsed = parseSiweMessage(message);
  if (!parsed.address || !parsed.domain || !parsed.nonce || !parsed.chainId) {
    throw new Error("That is not a sign-in message.");
  }
  if (!allowedDomains.includes(parsed.domain)) {
    throw new Error(`The message was made for ${parsed.domain}, not this site.`);
  }
  if (!nonceIsValid(parsed.nonce)) {
    throw new Error("The sign-in request expired. Try again.");
  }
  if (!validateSiweMessage({ message: parsed, domain: parsed.domain, time: new Date() })) {
    throw new Error("The sign-in message is not valid right now.");
  }
  if (!Number.isInteger(parsed.chainId) || parsed.chainId <= 0) {
    throw new Error(`The message names chain ${parsed.chainId}, which is not an EVM chain id.`);
  }

  // A plain account: recover the signer locally; the chain does not matter.
  let ok = false;
  try {
    ok = await verifyMessage({ address: parsed.address as Address, message, signature });
  } catch {
    ok = false;
  }
  if (!ok) {
    // A contract wallet (ERC-1271/6492) answers on its own chain.
    const chain = CHAINS[parsed.chainId as keyof typeof CHAINS];
    if (!chain) {
      throw new Error(
        `The signature does not match that address. (The message names chain ${parsed.chainId}; contract wallets can only sign in on Ethereum, Robinhood Chain, Arbitrum, Base, Optimism or Polygon.)`,
      );
    }
    const client = createPublicClient({ chain, transport: http(undefined, { timeout: 15_000 }) });
    ok = await client.verifyMessage({ address: parsed.address as Address, message, signature });
  }
  if (!ok) throw new Error("The signature does not match that address.");

  // Single use: a nonce that has already opened a session is refused.
  const nonceExpiry = new Date(Number.parseInt(parsed.nonce.slice(32, 44), 16)).toISOString();
  const { data: fresh, error: nonceError } = await supabaseAdmin.rpc("consume_siwe_nonce", {
    _nonce: parsed.nonce,
    _expires_at: nonceExpiry,
  });
  if (nonceError) throw new Error("The sign-in request could not be checked. Try again.");
  if (!fresh) throw new Error("That sign-in request was already used. Try again.");

  const address = parsed.address.toLowerCase();
  const email = walletEmail(address);

  // /signin and /signup ask for one case each; refuse the other before any
  // account is created. The plain dialog (no intent) still does either.
  if (options.intent) {
    const { data: linked } = await supabaseAdmin
      .from("wallet_links")
      .select("user_id")
      .eq("address", address)
      .maybeSingle();
    if (options.intent === "signin" && !linked) {
      throw new Error("WALLET_NOT_LINKED: This wallet has no account yet. Create one on the sign-up page.");
    }
    if (options.intent === "signup" && linked) {
      throw new Error("WALLET_ALREADY_LINKED: This wallet already has an account. Sign in instead.");
    }
  }

  const created = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { wallet_address: address },
    app_metadata: { provider: "wallet" },
  });
  if (created.error && created.error.code !== "email_exists" && created.error.status !== 422) {
    throw new Error(created.error.message);
  }

  const link = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error || !link.data.properties?.hashed_token) {
    throw new Error(link.error?.message ?? "A session could not be opened.");
  }
  const userId = link.data.user.id;

  const { data: existing } = await supabaseAdmin
    .from("wallet_links")
    .select("user_id")
    .eq("address", address)
    .maybeSingle();
  if (existing && existing.user_id !== userId) {
    throw new Error("That wallet is already linked to another account.");
  }

  if (created.data.user) {
    // The address is not a mailbox: approval email stays off until the holder
    // gives a real address on their profile.
    // A sign-up may give a notification email; it stays unverified until confirmed.
    const given = options.intent === "signup" ? options.profile : null;
    const notify = given?.email?.trim().toLowerCase() ?? "";
    await supabaseAdmin
      .from("profiles")
      .update({
        email: "",
        approval_email: notify,
        approval_email_verified: false,
        display_name: given?.displayName?.trim().slice(0, 60) ?? "",
      })
      .eq("id", userId);
  }

  const { error } = await supabaseAdmin.from("wallet_links").upsert(
    {
      user_id: userId,
      address,
      chain_id: TEMP_CHAIN_ID,
      verified_at: new Date().toISOString(),
    },
    { onConflict: "user_id,address" },
  );
  if (error) throw new Error(error.message);

  return { address, tokenHash: link.data.properties.hashed_token };
}
