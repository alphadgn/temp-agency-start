import { describe, expect, it } from "vitest";

import {
  liveTradesSubline,
  openTradeCounts,
  signOutLines,
  venueLiveBook,
  type OpenPositionRow,
  type RestingOrderRow,
} from "@/domain/open-trades";

const pos = (mode: string, venue: string, stop: string | null, status = "open"): OpenPositionRow => ({
  mode,
  venue,
  status,
  protective_order_id: stop,
});
const ord = (mode: string, venue: string): RestingOrderRow => ({ mode, venue });

describe("open trades", () => {
  it("live = open live positions plus resting live entry orders; paper counted apart", () => {
    const counts = openTradeCounts(
      [pos("live", "kraken", "s1"), pos("live", "kraken", null), pos("paper", "kraken", null), pos("live", "kraken", null, "closed")],
      [ord("live", "kraken"), ord("paper", "robinhood")],
    );
    expect(counts).toEqual({ live: 3, paper: 2 });
  });

  it("Live trades on Kraken counts open live Kraken positions only, not resting orders", () => {
    const book = venueLiveBook(
      [pos("live", "kraken", "s1"), pos("live", "kraken", null), pos("live", "robinhood", "s2"), pos("paper", "kraken", "s3")],
      [ord("live", "kraken"), ord("live", "robinhood")],
      "kraken",
    );
    expect(book).toEqual({ liveTrades: 2, protectiveStops: 1, waitingBuys: 1 });
  });

  it("subline names stops, and buys only when some are waiting", () => {
    expect(liveTradesSubline({ liveTrades: 3, protectiveStops: 3, waitingBuys: 0 }, "Kraken")).toBe(
      "3 protective stops resting on Kraken",
    );
    expect(liveTradesSubline({ liveTrades: 1, protectiveStops: 1, waitingBuys: 2 }, "Kraken")).toBe(
      "1 protective stop resting on Kraken, 2 buy orders waiting to fill",
    );
  });

  it("sign-out lines show the last four wallet characters and 0s when empty", () => {
    const lines = signOutLines("0x1234567890abcdef1234567890abcdef1234ab12", { live: 0, paper: 0 });
    expect(lines[0]).toBe("User xxxab12 has 0 open live trades");
    expect(lines[1]).toBe("User xxxab12 has 0 open paper trades");
  });

  it("an unread count is never shown as 0", () => {
    const lines = signOutLines("0xabcd", null);
    expect(lines[0]).not.toMatch(/ 0 /);
    expect(lines[0]).toContain("could not be read");
  });
});
