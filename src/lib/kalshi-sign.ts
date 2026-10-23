/**
 * Kalshi request signing. Pure WebCrypto, so it runs on the Worker runtime.
 *
 * The signed message is timestamp (ms) + HTTP method + path, with the query
 * string stripped. RSA keys sign with RSA-PSS over SHA-256 (MGF1 SHA-256,
 * salt length = digest length = 32 bytes); Ed25519 keys sign the message
 * directly. The signature is base64. Source: docs.kalshi.com/getting_started/api_keys
 *
 * Nothing here logs or returns key material.
 */

export type KalshiKeyType = "rsa" | "ed25519";

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  let v = n;
  while (v > 0) {
    out.unshift(v & 0xff);
    v >>= 8;
  }
  return [0x80 | out.length, ...out];
}

function der(tag: number, body: Uint8Array): Uint8Array {
  const len = derLength(body.length);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Wraps a PKCS#1 RSAPrivateKey in a PKCS#8 PrivateKeyInfo so WebCrypto can import it. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  // SEQUENCE { OID 1.2.840.113549.1.1.1 rsaEncryption, NULL }
  const algId = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  return der(0x30, concat(version, algId, der(0x04, pkcs1)));
}

export interface ParsedPem {
  readonly der: Uint8Array;
  readonly format: "pkcs8" | "pkcs1";
}

/** Reads a PEM private key. Encrypted PEMs are refused (the app cannot hold a passphrase). */
export function parsePrivatePem(pem: string): ParsedPem | null {
  const text = pem.replace(/\r/g, "").trim();
  if (/ENCRYPTED/.test(text)) return null;
  const m = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----/.exec(text);
  if (!m) return null;
  try {
    const bytes = b64ToBytes(m[2]!.replace(/\s+/g, ""));
    if (bytes.length < 32) return null;
    return m[1] ? { der: pkcs1ToPkcs8(bytes), format: "pkcs1" } : { der: bytes, format: "pkcs8" };
  } catch {
    return null;
  }
}

export interface KalshiSigner {
  readonly type: KalshiKeyType;
  sign(message: string): Promise<string>;
}

/** Imports a PEM private key as an RSA-PSS or Ed25519 signer. Null when it is neither. */
export async function importKalshiKey(pem: string): Promise<KalshiSigner | null> {
  const parsed = parsePrivatePem(pem);
  if (!parsed) return null;
  const buf = parsed.der.slice().buffer as ArrayBuffer;
  try {
    const key = await crypto.subtle.importKey("pkcs8", buf, { name: "RSA-PSS", hash: "SHA-256" }, false, ["sign"]);
    return {
      type: "rsa",
      async sign(message) {
        const sig = await crypto.subtle.sign({ name: "RSA-PSS", saltLength: 32 }, key, new TextEncoder().encode(message));
        return bytesToB64(new Uint8Array(sig));
      },
    };
  } catch {
    // Not RSA: try Ed25519.
  }
  if (parsed.format === "pkcs1") return null;
  try {
    const key = await crypto.subtle.importKey("pkcs8", buf, { name: "Ed25519" }, false, ["sign"]);
    return {
      type: "ed25519",
      async sign(message) {
        const sig = await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(message));
        return bytesToB64(new Uint8Array(sig));
      },
    };
  } catch {
    return null;
  }
}

/** The string Kalshi verifies: timestamp + METHOD + path without the query. */
export function kalshiSigningMessage(timestampMs: number, method: string, path: string): string {
  return `${timestampMs}${method.toUpperCase()}${path.split("?")[0]}`;
}

export async function kalshiHeaders(signer: KalshiSigner, keyId: string, method: string, path: string, nowMs: number): Promise<Record<string, string>> {
  const signature = await signer.sign(kalshiSigningMessage(nowMs, method, path));
  return {
    "KALSHI-ACCESS-KEY": keyId,
    "KALSHI-ACCESS-TIMESTAMP": String(nowMs),
    "KALSHI-ACCESS-SIGNATURE": signature,
  };
}
