import { describe, expect, it } from "vitest";

import { distanceBucket, historySuggestion, rsiBucket, whatsWorking, type ClosedTrade } from "../trade-features";

const t = (rsi: number, dist: number, pnl: number, pair = "XBT/USDC", reason = "target"): ClosedTrade => ({
  pair,
  mode: "paper",
  entry: { rsi, distance_pct: dist },
  outcome: { pnl_pct: pnl, pnl_usd: pnl / 100, hold_hours: 2, exit_reason: reason, closed: true },
});

describe("buckets", () => {
  it("RSI in 5-point bands and distance in the agreed bands", () => {
    expect(rsiBucket(22)).toBe("20–25");
    expect(rsiBucket(27.4)).toBe("25–30");
    expect(distanceBucket(1.7)).toBe("1.5–2%");
    expect(distanceBucket(2.4)).toBe("2–3%");
    expect(distanceBucket(-2.4)).toBe("2–3%");
    expect(distanceBucket(12)).toBe("10%+");
  });
  it("win rate and average P&L by bucket, pair and exit reason", () => {
    const w = whatsWorking([t(22, 1.6, 2), t(23, 1.7, -1), t(28, 2.5, 3, "ETH/USDC", "stop")]);
    expect(w.closedTrades).toBe(3);
    expect(w.byRsi.find((b) => b.bucket === "20–25")).toMatchObject({ trades: 2, wins: 1, winRate: 50, avgPnlPct: 0.5 });
    expect(w.byPair.find((b) => b.bucket === "ETH/USDC")?.trades).toBe(1);
    expect(w.byExitReason.find((b) => b.bucket === "stop")?.avgPnlPct).toBe(3);
  });
  it("trades with an unknown P&L are excluded, not counted as zero", () => {
    const unknown: ClosedTrade = { ...t(22, 1.6, 0), outcome: { pnl_pct: null, pnl_usd: null, hold_hours: 1, exit_reason: "stop", closed: true } };
    expect(whatsWorking([unknown, t(22, 1.6, 1)]).closedTrades).toBe(1);
  });
});

describe("history suggestion", () => {
  // 6 shallow (1.5–2%) entries that lose, 14 deeper (2–3%) entries that win.
  const shallow = Array.from({ length: 6 }, () => t(35, 1.6, -1.2));
  const deep = Array.from({ length: 14 }, () => t(35, 2.4, 1.5));
  it("none below 20 closed trades", () => {
    expect(historySuggestion(whatsWorking([...shallow, ...deep.slice(0, 13)]), { spot_edge_floor_points: 1.5 })).toBeNull();
  });
  it("at 20 closed trades a clearly underperforming distance bucket suggests a deeper floor", () => {
    const s = historySuggestion(whatsWorking([...shallow, ...deep]), { spot_edge_floor_points: 1.5 });
    expect(s?.setting).toBe("spot_edge_floor_points");
    expect(s?.suggested).toBe("2%");
  });
  it("no suggestion when the floor already avoids that bucket", () => {
    expect(historySuggestion(whatsWorking([...shallow, ...deep]), { spot_edge_floor_points: 2.5 })).toBeNull();
  });
  it("no suggestion when no bucket underperforms", () => {
    const even = Array.from({ length: 20 }, (_, i) => t(35, i % 2 ? 1.6 : 2.4, 1));
    expect(historySuggestion(whatsWorking(even), { spot_edge_floor_points: 1.5 })).toBeNull();
  });
});
