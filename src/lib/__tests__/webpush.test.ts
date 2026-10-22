import { describe, expect, it } from "vitest";
import { b64uDecode, b64uEncode, decryptPush, encryptPush, isPushEndpoint, vapidAuthorization, vapidKeysFromSecret } from "../webpush.server";
import { fillPushMessage } from "@/domain/push-message";

describe("web push encryption (RFC 8291)", () => {
  it("a message encrypted for a subscription decrypts with that browser's key", async () => {
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const msg = new TextEncoder().encode(JSON.stringify({ title: "Buy filled", body: "TEMP #25 bought" }));
    const payload = await encryptPush(msg, b64uEncode(uaPublic), b64uEncode(auth));
    const plain = await decryptPush(payload, ua.privateKey, uaPublic, auth);
    expect(new TextDecoder().decode(plain)).toBe(new TextDecoder().decode(msg));
  });
});

describe("VAPID (RFC 8292)", () => {
  it("signs a JWT for the push service's origin that verifies with the public key", async () => {
    const keys = vapidKeysFromSecret("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfG");
    expect(keys.publicKey.length).toBe(65);
    const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, "https://tempagency.wtf", 1_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(JSON.parse(new TextDecoder().decode(b64uDecode(m[2]!)))).toMatchObject({ aud: "https://fcm.googleapis.com", sub: "https://tempagency.wtf", exp: 1_000 + 43_200 });
    const pub = await crypto.subtle.importKey("raw", new Uint8Array(b64uDecode(m[4]!)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, new Uint8Array(b64uDecode(m[3]!)), new TextEncoder().encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
  it("refuses a secret that is not a P-256 key", () => {
    expect(() => vapidKeysFromSecret("short")).toThrow();
  });
});

describe("push endpoints", () => {
  it("only posts to known push services", () => {
    expect(isPushEndpoint("https://web.push.apple.com/QGx")).toBe(true);
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isPushEndpoint("https://evil.example.com/x")).toBe(false);
    expect(isPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
  });
});

describe("fill notification text", () => {
  it("a buy names the size, price, venue, stop-loss and take-profit", () => {
    const m = fillPushMessage({ tempId: 25, side: "buy", size: 0.0024, base: "ETH", price: 2404.55, venueName: "Kraken", tradeId: "T1", stop: 2284.32, target: 2476.69 });
    expect(m.body).toBe("TEMP #25 bought 0.0024 ETH at $2,404.55 on Kraken. Stop-loss $2,284.32 · Take-profit $2,476.69");
    expect(m.url).toBe("/dashboard");
    expect(m.tag).toBe("fill-T1");
  });
  it("a take-profit sell says so", () => {
    const m = fillPushMessage({ tempId: 25, side: "sell", size: 0.0024, base: "ETH", price: 2476.69, venueName: "Kraken", tradeId: "T2", reason: "target", realisedUsd: 0.16 });
    expect(m.title).toBe("Take-profit filled");
    expect(m.body).toBe("TEMP #25 sold 0.0024 ETH at $2,476.69 on Kraken (take-profit). Realised +$0.16.");
  });
});
