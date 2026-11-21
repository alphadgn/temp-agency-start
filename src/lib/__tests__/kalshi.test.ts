import { generateKeyPairSync, verify, constants } from "node:crypto";
import { describe, expect, it } from "vitest";

import { importKalshiKey, kalshiHeaders, kalshiSigningMessage, parsePrivatePem } from "@/lib/kalshi-sign";
import { openFromString, sealToString } from "@/lib/trading-crypto.server";
import { simulateShort, type Bar } from "@/domain/strategy-backtest";
import { SHORT_DEFAULTS } from "@/domain/short";
import { ASSET_GROUPS } from "@/domain/asset-groups";
import { STRATEGY_SOURCES, strategyMenu } from "@/domain/strategy-sources";

describe("Kalshi request signing", () => {
  it("signs timestamp + method + path without the query", () => {
    expect(kalshiSigningMessage(1700000000000, "get", "/trade-api/v2/portfolio/orders?limit=5")).toBe("1700000000000GET/trade-api/v2/portfolio/orders");
  });

  it("RSA (PKCS#8): RSA-PSS SHA-256 with a 32-byte salt that verifies with the public key", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const signer = await importKalshiKey(pem);
    expect(signer?.type).toBe("rsa");
    const h = await kalshiHeaders(signer!, "key-id", "GET", "/trade-api/v2/portfolio/balance", 1700000000000);
    expect(h["KALSHI-ACCESS-KEY"]).toBe("key-id");
    expect(h["KALSHI-ACCESS-TIMESTAMP"]).toBe("1700000000000");
    const ok = verify("sha256", Buffer.from("1700000000000GET/trade-api/v2/portfolio/balance"), { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(h["KALSHI-ACCESS-SIGNATURE"]!, "base64"));
    expect(ok).toBe(true);
  });

  it("RSA (PKCS#1 'BEGIN RSA PRIVATE KEY') is wrapped and signs", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    expect(parsePrivatePem(pem)?.format).toBe("pkcs1");
    const signer = await importKalshiKey(pem);
    const sig = await signer!.sign("hello");
    expect(verify("sha256", Buffer.from("hello"), { key: publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(sig, "base64"))).toBe(true);
  });

  it("Ed25519 keys sign the message directly", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const signer = await importKalshiKey(privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(signer?.type).toBe("ed25519");
    const sig = await signer!.sign("hello");
    expect(verify(null, Buffer.from("hello"), publicKey, Buffer.from(sig, "base64"))).toBe(true);
  });

  it("refuses an encrypted or malformed key", async () => {
    expect(await importKalshiKey("-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----")).toBeNull();
    expect(await importKalshiKey("not a key")).toBeNull();
  });
});

describe("Kalshi key encryption at rest", () => {
  it("round-trips through AES-GCM and never stores the plaintext", () => {
    process.env["TRADING_KEY_ENCRYPTION_KEY"] = "a".repeat(64);
    const pem = "-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----";
    const sealed = sealToString(pem);
    expect(sealed).not.toContain("secret");
    expect(openFromString(sealed)).toBe(pem);
  });
});

const series = (closes: number[]): Bar[] => closes.map((c, i) => ({ t: i * 3_600_000, o: c, h: c * 1.002, l: c * 0.998, c }));

describe("backtests", () => {
  it("a short that hits its take-profit makes money; one that hits its stop loses", () => {
    const flat = Array.from({ length: 30 }, () => 100);
    const win = simulateShort("ETH", series([...flat, 103, 102, 99, 98, 97, 96]), { ...SHORT_DEFAULTS, rsi_enter_above: 100 }, 0.004);
    expect(win[0]?.reason).toBe("target");
    expect(win[0]!.pnlUsd).toBeGreaterThan(0);
    const lose = simulateShort("ETH", series([...flat, 103, 105, 107, 109, 111]), { ...SHORT_DEFAULTS, rsi_enter_above: 100 }, 0.004);
    expect(lose[0]?.reason).toBe("stop");
    expect(lose[0]!.pnlUsd).toBeLessThan(0);
  });
});

describe("asset groups in the Strategy menu", () => {
  it("every strategy belongs to a group and every venue lists only supported groups", () => {
    const ids = new Set(ASSET_GROUPS.map((g) => g.id));
    for (const s of STRATEGY_SOURCES) expect(ids.has(s.group)).toBe(true);
    for (const v of strategyMenu()) {
      expect(v.categories.map((c) => c.label)).toEqual(["Crypto", "Prediction markets"]);
    }
    const kalshi = strategyMenu().find((v) => v.id === "kalshi");
    expect(kalshi?.categories.filter((c) => c.available).map((c) => c.id)).toEqual(["crypto", "prediction"]);
  });
});
