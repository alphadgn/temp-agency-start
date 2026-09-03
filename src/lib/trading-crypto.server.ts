import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM for the one secret this app holds: the signing key.
 *
 * Nothing here logs, throws or returns plaintext. There is no fallback to
 * storing a key unencrypted — if the encryption key is missing, every write
 * and every signing attempt fails loudly and nothing is stored.
 */

export interface Sealed {
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
}

function encryptionKey(): Buffer {
  const raw = process.env["TRADING_KEY_ENCRYPTION_KEY"];
  if (!raw) throw new Error("TRADING_KEY_ENCRYPTION_KEY is not configured");
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  // Any other 32-byte-equivalent secret is folded to 32 bytes deterministically.
  return createHash("sha256").update(raw, "utf8").digest();
}

export function seal(plaintext: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ct.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function open(sealed: Sealed): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(sealed.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  const out = Buffer.concat([
    decipher.update(Buffer.from(sealed.ciphertext, "base64")),
    decipher.final(),
  ]);
  return out.toString("utf8");
}

/** A short opaque envelope for the CLOB secret and passphrase (one column each). */
export function sealToString(plaintext: string): string {
  const s = seal(plaintext);
  return `${s.iv}.${s.tag}.${s.ciphertext}`;
}

export function openFromString(value: string): string {
  const [iv, tag, ciphertext] = value.split(".");
  if (!iv || !tag || !ciphertext) throw new Error("Stored credential is unreadable");
  return open({ iv, tag, ciphertext });
}
