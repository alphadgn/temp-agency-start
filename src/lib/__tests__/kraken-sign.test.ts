import { describe, expect, it } from "vitest";

import { signRequest } from "@/lib/kraken.server";
import { checkKrakenKeyPair, cleanKeyText, explainKrakenError } from "@/domain/kraken-key";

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
  it("explains Kraken's invalid key error", () => {
    expect(explainKrakenError("EAPI:Invalid key")).toMatch(/Spot key/);
  });
});
