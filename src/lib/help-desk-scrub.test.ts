import { describe, expect, it } from "vitest";
import { cleanMessages, scrub } from "./help-desk-scrub.server";

describe("help desk scrubber", () => {
  it("leaves a normal 15-word question untouched", () => {
    const q = "Where should I hire temps when my strategy says these rules apply to the Kraken desk today";
    expect(scrub(q)).toEqual({ text: q, removed: false });
  });
  it("leaves emails and wallet addresses alone", () => {
    const q = "Is 0xd796bd30280ac676a1a2f01b3c0279f786ed33c0 linked to me@example.com?";
    expect(scrub(q).removed).toBe(false);
  });
  it("removes a real 12-word BIP-39 phrase", () => {
    const r = scrub("my words are abandon ability able about above absent absorb abstract absurd abuse access accident thanks");
    expect(r.removed).toBe(true);
    expect(r.text).not.toContain("abandon");
    expect(r.text).toContain("thanks");
  });
  it("removes a 64-hex private key", () => {
    const r = scrub(`key 0x${"ab".repeat(32)} here`);
    expect(r.removed).toBe(true);
    expect(r.text).not.toMatch(/[a-f0-9]{64}/);
  });
  it("accepts a long assistant message in history and truncates it", () => {
    const r = cleanMessages([
      { id: "1", role: "user", parts: [{ type: "text", text: "hi" }] },
      { id: "2", role: "assistant", parts: [{ type: "text", text: "x".repeat(9000) }] },
      { id: "3", role: "user", parts: [{ type: "text", text: "follow up" }] },
    ]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.messages[1]!.parts[0].text.length).toBeLessThanOrEqual(4001);
  });
  it("still rejects a user message over 2,000 characters", () => {
    expect(cleanMessages([{ id: "1", role: "user", parts: [{ type: "text", text: "a".repeat(2001) }] }]).ok).toBe(false);
  });
});
