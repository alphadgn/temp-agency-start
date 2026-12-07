import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  attributedLiveCloses,
  liveClosePoints,
  liveXpFor,
  type AttributedLiveClose,
  type LiveFillForXp,
  type LivePositionForXp,
} from "@/domain/live-route";

const day = Date.parse("2026-01-15T15:00:00.000Z");

function close(
  partial: Partial<AttributedLiveClose> & Pick<AttributedLiveClose, "id" | "tokenId">,
): AttributedLiveClose {
  return {
    userId: "holder",
    netUsd: 5,
    closedAtMs: day,
    forced: false,
    holder: true,
    ...partial,
  };
}

function position(
  partial: Partial<LivePositionForXp> & Pick<LivePositionForXp, "id">,
): LivePositionForXp {
  return {
    tokenId: 7,
    userId: "holder",
    pair: "ETH/USDC",
    symbol: "ETHUSDC",
    openedAtMs: day - 60_000,
    closedAtMs: day,
    closeReason: "target",
    ...partial,
  };
}

describe("live XP from attributed closes", () => {
  it("awards nothing for setup or placement, which are not closes", () => {
    expect(liveXpFor([], 7)).toBe(0);
  });

  it("awards 100 at $5 net and nothing below", () => {
    expect(liveXpFor([close({ id: "a", tokenId: 7, netUsd: 5 })], 7)).toBe(100);
    expect(liveXpFor([close({ id: "b", tokenId: 7, netUsd: 4.99 })], 7)).toBe(0);
  });

  it("caps a holder at 20 scoring closes per New York day and gives the points to each TEMP", () => {
    const closes = Array.from({ length: 21 }, (_, i) =>
      close({
        id: `c${i}`,
        tokenId: i < 10 ? 7 : i < 20 ? 8 : 7,
        closedAtMs: day + i * 1000,
      }),
    );
    expect(liveXpFor(closes, 7)).toBe(1000);
    expect(liveXpFor(closes, 8)).toBe(1000);
    expect(liveClosePoints(closes).get("c20")).toBe(0);
  });

  it("starts a new New York day at zero and does not let a forced close take a slot", () => {
    const nextDay = Date.parse("2026-01-16T15:00:00.000Z");
    const closes = [
      close({ id: "forced", tokenId: 7, netUsd: 100, forced: true }),
      close({ id: "later", tokenId: 7, closedAtMs: nextDay }),
    ];
    expect(liveClosePoints(closes).get("forced")).toBe(0);
    expect(liveClosePoints(closes).get("later")).toBe(100);
  });

  it("attributes a fee-net fill to the TEMP position and skips an ambiguous fill", () => {
    const fill: LiveFillForXp = {
      tokenId: 7,
      userId: "holder",
      symbol: "ETHUSDC",
      filledAtMs: day,
      realisedUsd: 6.25,
    };
    const one = attributedLiveCloses([position({ id: "p1" })], [fill]);
    expect(one).toMatchObject([{ id: "p1", tokenId: 7, netUsd: 6.25, forced: false }]);
    expect(liveXpFor(one, 7)).toBe(100);
    const ambiguous = attributedLiveCloses(
      [position({ id: "p1" }), position({ id: "p2", openedAtMs: day - 120_000 })],
      [fill],
    );
    expect(ambiguous).toEqual([]);
    expect(liveXpFor(ambiguous, 7)).toBe(0);
  });

  it("does not score a zero-holdings liquidation", () => {
    const closes = attributedLiveCloses(
      [position({ id: "flat", closeReason: "zero-holdings liquidation" })],
      [{ tokenId: 7, userId: "holder", symbol: "ETH/USDC", filledAtMs: day, realisedUsd: 40 }],
    );
    expect(closes[0]?.forced).toBe(true);
    expect(liveXpFor(closes, 7)).toBe(0);
  });

  it("keeps the leaderboard summing the wired live_xp column", () => {
    const sql = readFileSync(
      new URL("../../../drizzle/migrations/0065_temp_live_close_scores.sql", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("sum(live_xp)");
    expect(sql).toContain("temp_live_close_scores");
    expect(sql).toContain("temp_live_close_scores_server_only");
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toContain("LIVE_ROUTE_ACTIVE");
  });
});
