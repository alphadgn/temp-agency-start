import { describe, expect, it } from "vitest";

import { signRequest } from "@/lib/kraken.server";
import {
  checkKrakenKeyPair,
  cleanKeyText,
  explainKrakenError,
  normalizeSecret,
} from "@/domain/kraken-key";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const SECRET = Buffer.alloc(64, 7).toString("base64"); // 88 chars, like Kraken's
const KEY = "Ab3+/".repeat(11) + "x"; // 56 chars, like Kraken's

describe("Kraken signing matches the official kraken-cli", () => {
  it("reproduces kraken-cli's known-answer test vector (src/auth.rs)", () => {
    const sig = signRequest({
      uriPath: "/0/private/Balance",
      nonce: "1616492376594",
      body: "nonce=1616492376594",
      apiSecret: b64("test_secret_key_bytes_32_chars!!"),
    });
    expect(sig).toBe(
      "4X7nFc5U3rLzrjRGXsNIB/JXCS90F60ILkC/Xg9iGTvULGGPsq9GZd9UbcOK+FFNznOehsW5l/LIv4Rm5+caIg==",
    );
  });
});

describe("pasted key checks", () => {
  it("strips spaces, line breaks and invisible characters a phone pastes", () => {
    expect(cleanKeyText(" ab​c\nd\t ")).toBe("abcd");
  });
  it("accepts a well-formed pair", () => {
    expect(checkKrakenKeyPair(KEY, SECRET)).toBeNull();
  });
  it("catches the key and private key swapped", () => {
    expect(checkKrakenKeyPair(SECRET, KEY)).toEqual({ kind: "swapped" });
  });
  it("catches a cut-off private key", () => {
    expect(checkKrakenKeyPair(KEY, SECRET.slice(0, 50))).toEqual({ kind: "secret_not_base64" });
  });
  it("accepts a private key with its == padding dropped or in URL-safe form", () => {
    const unpadded = SECRET.replace(/=+$/, "");
    const urlSafe = SECRET.replace(/\+/g, "-").replace(/\//g, "_");
    expect(checkKrakenKeyPair(KEY, unpadded)).toBeNull();
    expect(checkKrakenKeyPair(KEY, urlSafe)).toBeNull();
    expect(normalizeSecret(unpadded)).toBe(SECRET);
    expect(normalizeSecret(urlSafe)).toBe(SECRET);
  });
  it("explains Kraken's invalid key error", () => {
    expect(explainKrakenError("EAPI:Invalid key")).toMatch(/Spot key/);
  });
});

describe("Kraken nonces", () => {
  it("are nanoseconds, like kraken-cli, and only ever go up", async () => {
    const { nextNonce } = await import("@/lib/kraken.server");
    const fromClock = BigInt(nextNonce());
    // A database counter in microseconds, scaled to nanoseconds.
    const fromDb = BigInt(nextNonce(BigInt(Date.now()) * 1000n * 1000n));
    const again = BigInt(nextNonce());
    expect(fromClock.toString()).toHaveLength(19);
    expect(fromDb > fromClock).toBe(true);
    expect(again > fromDb).toBe(true);
  });
});
