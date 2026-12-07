import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIVE_ROUTE_ACTIVE } from "@/domain/live-route";
import { LIVE_TRADING_ACTIVE_COPY, liveTradingStatusCopy } from "@/domain/live-status-copy";
import { TUTORIAL_FRAMES } from "@/domain/holder-tutorial";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("live status copy", () => {
  it("describes the on state and keeps each inactive sentence for the off state", () => {
    expect(LIVE_ROUTE_ACTIVE).toBe(true);
    expect(liveTradingStatusCopy("Live remains inactive in this preview.")).toBe(LIVE_TRADING_ACTIVE_COPY);
    expect(liveTradingStatusCopy("Live trading remains inactive.")).toBe(LIVE_TRADING_ACTIVE_COPY);
    expect(liveTradingStatusCopy("Live trading remains inactive in this preview.")).toBe(LIVE_TRADING_ACTIVE_COPY);
    expect(liveTradingStatusCopy("Live remains inactive in this preview.", false)).toBe("Live remains inactive in this preview.");
    expect(liveTradingStatusCopy("Live trading remains inactive.", false)).toBe("Live trading remains inactive.");
    expect(liveTradingStatusCopy("Live trading remains inactive in this preview.", false)).toBe("Live trading remains inactive in this preview.");
  });

  it("uses the new How it works wording and withdraw label", () => {
    const page = read("../../routes/how-it-works.tsx");
    const sentence = "Use your Temp Agent to climb the employment ladder and up the leaderboard or trade live on your behalf.";
    expect(page).toContain(sentence);
    expect(page).toContain("why the app can never withdraw funds");
    expect(page).toContain('["xp", "Account points and work-quality ranks"]');
    expect(page).toContain('["desk", "Holder eligibility"]');
    expect(page).toContain('["no-funds", "Why the app cannot withdraw funds"]');
    expect(page).not.toContain("This page is the long version.");
    expect(page).not.toContain("why the app can never move funds");
    expect(page).not.toContain("Why the app cannot move funds");
    expect(page).not.toContain("How XP is earned");
    expect(page).not.toContain("What the work actually is");
    expect(page).not.toContain("This preview does not activate or place real trades.");
    expect(page).toContain('liveTradingStatusCopy("Live remains inactive in this preview.")');
  });

  it("states live trading is active on the live tutorial", () => {
    const meta = read("../../routes/tutorial.live.tsx");
    expect(meta).toContain('liveTradingStatusCopy("Live trading remains inactive.")');
    expect(TUTORIAL_FRAMES.live[3]?.text).toContain(LIVE_TRADING_ACTIVE_COPY);
    expect(TUTORIAL_FRAMES.live[3]?.text).not.toContain("Live trading remains inactive in this preview.");
    const frames = read("../holder-tutorial.ts");
    expect(frames).toContain('liveTradingStatusCopy("Live trading remains inactive in this preview.")');
  });

  it("keeps the live XP panel and does not call wallet margin or perps available", () => {
    const panel = read("../../components/LiveRoutePanel.tsx");
    expect(panel).toContain("Live Leaderboard (Live XP)");
    expect(panel).toContain("leaderboard");
    expect(panel).toContain('id: "margin", label: "Margin", status: "NOT WIRED"');
    expect(panel).toContain('id: "perpetuals", label: "Perpetuals", status: "NOT WIRED"');
    expect(panel).toContain('id: "spot", label: "Spot", status: "AVAILABLE"');
    expect(panel).not.toContain("BLOCKED FOR US USERS");
    const reader = read("../../lib/live-route.functions.ts");
    expect(reader).toContain("live_leaderboard");
    expect(reader).toContain("syncTempLiveXp");
    expect(reader).toContain("live_xp: 0");
    expect(reader).not.toContain("liveXpFor");
  });
});
