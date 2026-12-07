import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isForcedLiveClose, liveXpFor, LIVE_XP_PER_CLOSE, scoreLiveCloses, type TempLiveClose } from "@/domain/live-route";

const at = (iso: string) => Date.parse(iso);
const close = (tokenId: number, netUsd: number, iso: string, forced = false): TempLiveClose => ({
  tokenId,
  netUsd,
  closedAtMs: at(iso),
  forced,
});

describe("per-TEMP live XP", () => {
  it("scores 100 at $5 net and nothing below, and setup is not a close", () => {
    expect(LIVE_XP_PER_CLOSE).toBe(100);
    expect(liveXpFor([], 25)).toBe(0);
    expect(liveXpFor([close(25, 5, "2026-11-12T16:00:00Z")], 25)).toBe(100);
    expect(liveXpFor([close(25, 4.99, "2026-11-12T16:00:00Z")], 25)).toBe(0);
  });

  it("caps each TEMP at 20 scoring closes per New York day and starts again the next day", () => {
    const day = Array.from({ length: 21 }, (_, i) => close(25, 5, new Date(at("2026-11-12T15:00:00Z") + i * 60_000).toISOString()));
    expect(liveXpFor(day, 25)).toBe(2000);
    const nextDay = close(25, 5, "2026-11-13T15:00:00Z");
    expect(liveXpFor([...day, nextDay], 25)).toBe(2100);
  });

  it("does not let one TEMP consume another's daily slots", () => {
    const mine = Array.from({ length: 20 }, (_, i) => close(25, 5, new Date(at("2026-11-12T15:00:00Z") + i * 60_000).toISOString()));
    const other = close(26, 8, "2026-11-12T18:00:00Z");
    expect(liveXpFor([...mine, other], 26)).toBe(100);
    expect(liveXpFor([...mine, other], 25)).toBe(2000);
  });

  it("skips forced closes without using a daily slot, in close order", () => {
    expect(isForcedLiveClose("stop")).toBe(false);
    expect(isForcedLiveClose("zero_holdings")).toBe(true);
    expect(isForcedLiveClose("Zero_holdings flatten")).toBe(true);
    const rows = [
      close(25, 100, "2026-11-12T15:00:00Z", true),
      close(25, 4, "2026-11-12T15:01:00Z"),
      close(25, 5, "2026-11-12T15:02:00Z"),
    ];
    expect(liveXpFor(rows, 25)).toBe(100);
    const scored = scoreLiveCloses(rows.map((row, index) => ({ ...row, id: String(index) })));
    expect(scored.map((row) => row.liveXp)).toEqual([0, 0, 100]);
  });

  it("ranks earlier closes ahead of later ones on the same day", () => {
    const later = { ...close(25, 9, "2026-11-12T18:00:00Z"), id: "b" };
    const earlier = { ...close(25, 9, "2026-11-12T15:00:00Z"), id: "a" };
    const scored = scoreLiveCloses([later, earlier]);
    expect(scored[0]?.id).toBe("a");
    expect(scored[0]?.nyDay).toBe("2026-11-12");
  });

  it("stores the wired column and sums it on the leaderboard", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0065_temp_live_close_xp.sql", import.meta.url), "utf8");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.temp_live_close_xp");
    expect(sql).toContain("live_xp integer NOT NULL");
    expect(sql).toContain("sum(live_xp)");
    expect(sql).toContain("temp_live_close_xp_server_only");
    expect(sql).toContain("GRANT ALL ON public.temp_live_close_xp TO service_role");
    expect(sql).not.toContain("LIVE_ROUTE_ACTIVE");
    expect(sql).not.toContain("live_kill_switch");
    expect(journal).toContain("0065_temp_live_close_xp");
    const server = readFileSync(new URL("../../lib/temp-live-xp.server.ts", import.meta.url), "utf8");
    expect(server).toContain("scoreLiveCloses");
    expect(server).not.toMatch(/from ["']@\/lib\/(robinhood|kraken|paper|approval|positions)/);
    const route = readFileSync(new URL("../../lib/live-route.functions.ts", import.meta.url), "utf8");
    expect(route).toContain("live_xp: 0");
    expect(route).not.toContain("liveXpFor");
  });
});
