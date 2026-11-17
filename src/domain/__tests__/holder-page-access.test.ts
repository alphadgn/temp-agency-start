import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  HOLDINGS_UNREAD_MESSAGE,
  NEED_TEMP_MESSAGE,
  holderAccessStatus,
  holderGateHref,
  holderPageDecision,
  needMessage,
} from "@/domain/holder-access";
import { walletSessionProblem } from "@/domain/wallet-auth";

const wallet = { user_metadata: { wallet_address: `0x${"ab".repeat(20)}` } };
const email = { user_metadata: { email: "holder@example.com" } };

describe("holder page access", () => {
  it("sends a visitor with no wallet to the connect dialog", () => {
    expect(holderPageDecision({ authError: true, user: null, status: null })).toEqual({ kind: "connect" });
    expect(holderPageDecision({ authError: false, user: null, status: null })).toEqual({ kind: "connect" });
    expect(holderPageDecision({ authError: false, user: email, status: "allowed" })).toEqual({ kind: "connect" });
  });

  it("blocks a wallet that holds no TEMP", () => {
    expect(holderAccessStatus({ held: 0, unreadable: false })).toBe("none");
    expect(holderPageDecision({ authError: false, user: wallet, status: "none" })).toEqual({
      kind: "home",
      href: "/?need=temp",
    });
    expect(holderGateHref("none")).toBe("/?need=temp");
    expect(needMessage("temp")).toBe(NEED_TEMP_MESSAGE);
  });

  it("allows a wallet that holds at least one TEMP", () => {
    expect(holderAccessStatus({ held: 1, unreadable: false })).toBe("allowed");
    expect(holderAccessStatus({ held: 4, unreadable: false })).toBe("allowed");
    expect(holderPageDecision({ authError: false, user: wallet, status: "allowed" })).toEqual({ kind: "allow" });
  });

  it("does not treat an unreadable holding as an empty wallet", () => {
    expect(holderAccessStatus({ held: null, unreadable: true })).toBe("unknown");
    expect(holderPageDecision({ authError: false, user: wallet, status: null }).kind).toBe("home");
    expect(holderPageDecision({ authError: false, user: wallet, status: "unknown" })).toEqual({
      kind: "home",
      href: "/?need=unknown",
    });
    expect(needMessage("unknown")).toBe(HOLDINGS_UNREAD_MESSAGE);
  });

  it("rejects an email-only session and accepts a wallet session", () => {
    expect(walletSessionProblem(null)).toMatch(/No user/);
    expect(walletSessionProblem(email)).toMatch(/wallet login required/);
    expect(walletSessionProblem(wallet)).toBeNull();
  });

  it("wires the page guard, the wallet check, and the holder middleware", () => {
    const guard = readFileSync(resolve("src/routes/_authenticated/route.tsx"), "utf8");
    expect(guard).toContain("holderPageDecision");
    expect(guard).toContain("connectHref");
    expect(guard).toContain("getUser()");
    const middleware = readFileSync(resolve("src/integrations/supabase/auth-middleware.ts"), "utf8");
    expect(middleware).toContain("walletSessionProblem");
    expect(middleware).toContain("getUser(token)");
    const consent = readFileSync(resolve("src/routes/[.]lovable.oauth.consent.tsx"), "utf8");
    expect(consent).toContain("getUser()");
    expect(consent).not.toContain("getSession()");
    const home = readFileSync(resolve("src/routes/index.tsx"), "utf8");
    expect(home).toContain("useVerifiedWallet");
    expect(home).not.toContain("getSession()");
  });
});
