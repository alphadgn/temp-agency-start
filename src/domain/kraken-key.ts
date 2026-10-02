/**
 * Checks on a pasted Kraken Spot API key and private key, before Kraken is
 * asked. Kraken answers every one of these mistakes with the same bare
 * "EAPI:Invalid key", so each is caught here and named instead.
 */

/** Keys and secrets never contain spaces: drop every kind a phone can paste. */
export function cleanKeyText(raw: string): string {
  return raw.replace(/[\s​-‍⁠﻿]/g, "");
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The private key in standard padded base64, as Kraken signs with it. Accepts
 * the URL-safe alphabet (- and _) and missing "=" padding, which some copy
 * paths produce; the decoded bytes are the same. Null when it cannot be base64.
 */
export function normalizeSecret(raw: string): string | null {
  const body = raw.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]+$/.test(body) || body.length % 4 === 1) return null;
  return body + "=".repeat((4 - (body.length % 4)) % 4);
}

/** Bytes a base64 string decodes to, or null when it is not base64. */
function base64Bytes(s: string): number | null {
  const norm = normalizeSecret(s);
  if (norm === null || !BASE64.test(norm)) return null;
  const pad = norm.endsWith("==") ? 2 : norm.endsWith("=") ? 1 : 0;
  return (norm.length / 4) * 3 - pad;
}

/** Kraken private keys are 64 bytes, base64: 88 characters ending in "==". */
const SECRET_BYTES = 64;

export type KeyProblem =
  | { readonly kind: "empty" }
  | { readonly kind: "swapped" }
  | { readonly kind: "same" }
  | { readonly kind: "secret_not_base64" }
  | { readonly kind: "key_has_bad_characters" };

export function checkKrakenKeyPair(apiKey: string, apiSecret: string): KeyProblem | null {
  if (!apiKey || !apiSecret) return { kind: "empty" };
  if (apiKey === apiSecret) return { kind: "same" };
  // The private key pasted into the key box, and the key into the secret box.
  if (base64Bytes(apiKey) === SECRET_BYTES && base64Bytes(apiSecret) !== SECRET_BYTES) {
    return { kind: "swapped" };
  }
  const secretBytes = base64Bytes(apiSecret);
  // Kraken private keys decode to 64 bytes; anything far shorter was cut off.
  if (secretBytes === null || secretBytes < 56) return { kind: "secret_not_base64" };
  if (!/^[A-Za-z0-9+/=]+$/.test(apiKey)) return { kind: "key_has_bad_characters" };
  return null;
}

export function keyProblemText(problem: KeyProblem): string {
  switch (problem.kind) {
    case "empty":
      return "Paste both the API key and the private key.";
    case "same":
      return "The API key and the private key are the same text. Copy each one from Kraken separately.";
    case "swapped":
      return "The API key and the private key look swapped: the long one ending in == is the private key. Swap them and try again.";
    case "secret_not_base64":
      return "That private key looks cut off or is not a Kraken private key. In Kraken it is the long one (about 88 characters, usually ending in ==), shown only once when the key is created: copy all of it. If you no longer have it, create a new key.";
    case "key_has_bad_characters":
      return "The API key has characters a Kraken key never has. Copy it again from Kraken, in full.";
  }
}

/** Kraken's own error, said in plain words. */
export function explainKrakenError(detail: string): string {
  if (/EAPI:Invalid key/i.test(detail)) {
    return "Kraken does not recognise this API key. Check that it is a Spot key from kraken.com, Settings > API (a Kraken Futures key does not work here), that it was copied in full, and that it has not been deleted.";
  }
  if (/EAPI:Invalid signature/i.test(detail)) {
    return "The private key does not match this API key. Copy the private key again from Kraken, the one created with this key.";
  }
  if (/EAPI:Invalid nonce/i.test(detail)) {
    return "Kraken refused the request timing (invalid nonce). If this key is also used by another app or the Kraken CLI, give this app its own key, or raise the key's nonce window in Kraken.";
  }
  if (/EGeneral:Permission denied|EAPI:Permission/i.test(detail)) {
    return "This key does not have the permission it needs. Give it Query Funds, plus Query and Modify Orders to trade.";
  }
  if (/timed out|aborted/i.test(detail)) {
    return "Kraken did not answer in time. Nothing was stored; try again.";
  }
  return detail;
}
