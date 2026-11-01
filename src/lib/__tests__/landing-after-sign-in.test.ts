import { describe, expect, it } from "vitest";
import { SIGNED_IN_HOME, landingAfterSignIn } from "@/lib/wallet-slots";

describe("landing page after sign-in", () => {
  it("goes to the signed-in home (My Agent's Performance) by default", () => {
    expect(SIGNED_IN_HOME).toBe("/");
    expect(landingAfterSignIn(null)).toBe("/");
    expect(landingAfterSignIn(undefined)).toBe("/");
  });
  it("honours a same-site deep link", () => {
    expect(landingAfterSignIn("/strategy/kraken/crypto")).toBe("/strategy/kraken/crypto");
  });
  it("never follows an off-site return path", () => {
    expect(landingAfterSignIn("https://evil.example")).toBe("/");
    expect(landingAfterSignIn("//evil.example")).toBe("/");
  });
});
