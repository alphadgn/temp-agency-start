import { describe, expect, it } from "vitest";
import { menuDestinationFor, SECTIONS, visibleTabs } from "@/lib/sections";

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
    expect(menuDestinationFor("/strategy/signals")).toBe("/dashboard");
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
  it("has no Daily risk review & updates tab for any role", () => {
    for (const role of [null, "support", "admin", "super_admin"] as const) {
      expect(visibleTabs("agency", role).some((t) => t.to === "/risk-review" || /risk review/i.test(t.label))).toBe(false);
    }
  });
  it("places the Hires tab between Your TEMPs and Collection and maps /hires to TEMPs", () => {
    expect(SECTIONS.temps.tabs.map((t) => t.label)).toEqual(["Your TEMPs", "Hires", "Collection"]);
    expect(SECTIONS.temps.tabs.map((t) => t.to)).toEqual(["/hire", "/hires", "/collection"]);
    expect(menuDestinationFor("/hires")).toBe("/hire");
  });
});