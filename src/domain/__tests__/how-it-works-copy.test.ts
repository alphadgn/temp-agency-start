import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const LINE =
  "Use your Temp Agent to climb the employment ladder and up the leaderboard or trade live on your behalf.";

describe("how it works copy", () => {
  it("uses the directive description, withdraw wording, and the on-state live line", () => {
    const page = read("../../routes/how-it-works.tsx");
    expect(page).toContain(LINE);
    expect(page).toContain("why the app can never withdraw funds");
    expect(page).toContain("Why the app cannot withdraw funds");
    expect(page).toContain('["xp", "Account points and work-quality ranks"]');
    expect(page).toContain('["desk", "Holder eligibility"]');
    expect(page).toContain("Live trading is active under the go-live gates.");
    expect(page).not.toContain("This page is the long version.");
    expect(page).not.toContain("Live remains inactive in this preview.");
    expect(page).not.toContain("This preview does not activate or place real trades.");
    expect(page).not.toContain("cannot move funds");
    expect(page).not.toContain("can never move funds");
    expect(page).not.toContain("can move funds");
    expect(page).not.toContain("How XP is earned");
    expect(page).not.toContain("What the work actually is");
  });

  it("states that live trading is active in the live tutorial", () => {
    const tutorial = read("../../routes/tutorial.live.tsx");
    const frames = read("../holder-tutorial.ts");
    expect(tutorial).toContain("Live trading is active under the go-live gates.");
    expect(tutorial).not.toContain("Live trading remains inactive.");
    expect(frames).toContain("Live trading is active under the go-live gates.");
    expect(frames).not.toContain("Live trading remains inactive in this preview.");
  });

  it("removes the dead live XP panel and does not mark unwired margin or perps available", () => {
    const panel = read("../../components/LiveRoutePanel.tsx");
    const reader = read("../../lib/live-route.functions.ts");
    expect(panel).not.toContain("Live Leaderboard");
    expect(panel).not.toContain("leaderboard");
    expect(reader).not.toContain("live_leaderboard");
    expect(panel).toContain('status: "NOT WIRED"');
    expect(panel).not.toContain("BLOCKED FOR US USERS");
    expect(panel).not.toContain("Borrow against collateral");
    const margin = panel.slice(panel.indexOf('id: "margin"'), panel.indexOf('id: "options"'));
    const perps = panel.slice(panel.indexOf('id: "perpetuals"'));
    expect(margin).toContain('status: "NOT WIRED"');
    expect(margin).not.toContain("AVAILABLE");
    expect(perps).toContain('status: "NOT WIRED"');
    expect(perps).not.toContain("AVAILABLE");
  });

  it("keeps the inactive wording only on the live-off branch", () => {
    const balance = read("../../lib/holder-balance.functions.ts");
    const goLive = read("../../lib/go-live.functions.ts");
    expect(balance).toContain("if (!LIVE_ROUTE_ACTIVE)");
    expect(balance).toContain("Live remains inactive.");
    expect(goLive).toContain("if (!LIVE_ROUTE_ACTIVE)");
    expect(goLive).toContain("Live trading is inactive in this preview.");
  });
});
