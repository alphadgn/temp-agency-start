import { p256 } from "@noble/curves/nist.js";

/**
 * Web Push, by the standards: VAPID (RFC 8292) signs a short JWT with the
 * app's P-256 key, and the message is encrypted for the one browser that
 * subscribed (RFC 8291, aes128gcm). WebCrypto only, so it runs on the edge
 * worker as well as in tests. Server only: the private key never leaves it.
 *
 * The private key is the `VAPID_PRIVATE_KEY` secret: 32 random bytes in
 * base64url, generated straight into secret storage, never printed. The
 * public key is derived from it here and handed to browsers.
 */

const enc = new TextEncoder();

type Bytes = Uint8Array<ArrayBuffer>;
/** A copy on a plain ArrayBuffer, which is what WebCrypto and fetch accept. */
const own = (u: Uint8Array): Bytes => new Uint8Array(u);

export function b64uEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64uDecode(s: string): Uint8Array {
  const norm = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export interface VapidKeys {
  readonly publicKey: Uint8Array;
  readonly jwk: JsonWebKey;
}

/** The VAPID key pair from the stored secret. Throws when the secret is not a usable P-256 key. */
export function vapidKeysFromSecret(secret: string): VapidKeys {
  const d = b64uDecode(secret.trim()).slice(0, 32);
  if (d.length !== 32 || !p256.utils.isValidPrivateKey(d)) throw new Error("VAPID_PRIVATE_KEY is not a usable P-256 private key");
  const pub = p256.getPublicKey(d, false);
  return {
    publicKey: pub,
    jwk: { kty: "EC", crv: "P-256", d: b64uEncode(d), x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), ext: true },
  };
}

/** `Authorization: vapid t=<jwt>, k=<public key>` for one push service origin. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowSec: number): Promise<string> {
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64uEncode(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: subject })));
  const input = `${header}.${claims}`;
  const key = await crypto.subtle.importKey("jwk", keys.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(input)));
  return `vapid t=${input}.${b64uEncode(sig)}, k=${b64uEncode(keys.publicKey)}`;
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", own(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, own(data)));
}

async function deriveKeys(ecdhSecret: Uint8Array, authSecret: Uint8Array, uaPublic: Uint8Array, asPublic: Uint8Array, salt: Uint8Array) {
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  return { cek, nonce };
}

/** Encrypt one push message for a subscription (single aes128gcm record). */
export async function encryptPush(plaintext: Uint8Array, p256dh: string, auth: string): Promise<Bytes> {
  const uaPublic = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("the subscription keys are not valid");
  const asPair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asPair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", own(uaPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPair.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { cek, nonce } = await deriveKeys(ecdh, authSecret, uaPublic, asPublic, salt);
  const aes = await crypto.subtle.importKey("raw", own(cek), { name: "AES-GCM" }, false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: own(nonce) }, aes, concat(plaintext, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, body);
}

/** The browser's side of encryptPush. Used by the tests to prove a message round-trips. */
export async function decryptPush(payload: Uint8Array, uaPrivate: CryptoKey, uaPublic: Uint8Array, authSecret: Uint8Array): Promise<Uint8Array> {
  const salt = payload.slice(0, 16);
  const idLen = payload[20]!;
  const asPublic = payload.slice(21, 21 + idLen);
  const body = payload.slice(21 + idLen);
  const asKey = await crypto.subtle.importKey("raw", own(asPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaPrivate, 256));
  const { cek, nonce } = await deriveKeys(ecdh, authSecret, uaPublic, asPublic, salt);
  const aes = await crypto.subtle.importKey("raw", own(cek), { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: own(nonce) }, aes, own(body)));
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error("not a final record");
  return plain.slice(0, end);
}

/** Push services browsers actually use. Anything else is refused: the server never posts to an arbitrary URL. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /^android\.googleapis\.com$/];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}
