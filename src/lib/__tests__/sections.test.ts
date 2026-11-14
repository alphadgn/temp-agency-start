import { describe, expect, it } from "vitest";
import { menuDestinationFor, SECTIONS } from "@/lib/sections";

describe("current menu destination", () => {
  it("maps every section tab to its menu entry", () => {
    const destinations = { how: "/how-it-works", agency: "/dashboard", temps: "/hire", jobs: "/jobs" };
    for (const key of Object.keys(SECTIONS) as Array<keyof typeof SECTIONS>) {
      for (const tab of SECTIONS[key].tabs) {
        expect(menuDestinationFor(tab.to)).toBe(destinations[key]);
      }
    }
  });
  it("keeps nested strategy pages in Agency", () => {
    expect(menuDestinationFor("/strategy/kraken/crypto")).toBe("/dashboard");
    expect(menuDestinationFor("/risk-review/")).toBe("/dashboard");
  });
  it("maps personnel, profile and admin detail pages", () => {
    expect(menuDestinationFor("/temps/25")).toBe("/hire");
    expect(menuDestinationFor("/profile")).toBe("/profile");
    expect(menuDestinationFor("/admin/users/holder")).toBe("/admin");
  });
  it("does not falsely select a section on Home or a similar prefix", () => {
    expect(menuDestinationFor("/")).toBeNull();
    expect(menuDestinationFor("/jobs-other")).toBeNull();
  });
});