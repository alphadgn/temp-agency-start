import { describe, expect, it } from "vitest";

import { countryFromHeaders, perpsAccess } from "@/domain/perps-geo";

describe("perps location gate", () => {
  it("blocks the US and a US territory from either the request or the declared residence", () => {
    expect(perpsAccess({ requestCountry: "US", declaredResidence: null }).blocked).toBe(true);
    expect(perpsAccess({ requestCountry: "DE", declaredResidence: "PR" }).blocked).toBe(true);
    expect(perpsAccess({ requestCountry: "GU", declaredResidence: null }).notice).toMatch(
      /US residents/,
    );
  });

  it("lets a non-US country through with no notice", () => {
    const de = perpsAccess({ requestCountry: "DE", declaredResidence: null });
    expect(de.blocked).toBe(false);
    expect(de.unknown).toBe(false);
    expect(de.notice).toBe("");
  });

  it("does not disable an unknown location, and still shows the notice", () => {
    const unknown = perpsAccess({ requestCountry: null, declaredResidence: null });
    expect(unknown.blocked).toBe(false);
    expect(unknown.unknown).toBe(true);
    expect(unknown.notice).toMatch(/no country/);
    expect(perpsAccess({ requestCountry: "XX", declaredResidence: "T1" }).unknown).toBe(true);
  });

  it("a blocked header wins even when another header names somewhere else", () => {
    expect(countryFromHeaders({ "cf-ipcountry": "DE", "x-vercel-ip-country": "US" })).toBe("US");
    expect(countryFromHeaders({})).toBeNull();
  });
});
