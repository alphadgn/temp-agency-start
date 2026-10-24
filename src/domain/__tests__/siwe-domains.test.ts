import { describe, expect, it } from "vitest";
import { siweAllowedDomains } from "@/domain/wallet-auth";

const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

describe("siweAllowedDomains", () => {
  it("accepts tempagency.wtf (no www) even when the request arrived on another host", () => {
    const d = siweAllowedDomains({ configured: undefined, requestUrl: "https://worker.internal/_serverFn/x", headers: headers({}) });
    expect(d).toContain("tempagency.wtf");
    expect(d).toContain("www.tempagency.wtf");
  });
  it("adds the host the request came in on, and configured hosts", () => {
    const d = siweAllowedDomains({ configured: "a.example, b.example", requestUrl: "http://localhost:8080/x", headers: headers({ "x-forwarded-host": "id-preview--1.lovable.app" }) });
    expect(d).toEqual(expect.arrayContaining(["localhost:8080", "id-preview--1.lovable.app", "a.example", "b.example"]));
  });
  it("never accepts an unrelated host", () => {
    const d = siweAllowedDomains({ configured: undefined, requestUrl: "https://tempagency.wtf/x", headers: headers({}) });
    expect(d).not.toContain("tempagency.wtf.evil.example");
  });
});
