import { describe, expect, it } from "vitest";

import { agentCard, signedMoney } from "../agent-card";
import type { EmploymentEvent } from "../events";
import { formatQty, liveMarkIndex, overlayPnlBook, type LiveMark } from "../live-marks";
import { pnlBook } from "../pnl";

const AT = Date.UTC(2026, 9, 21);
const hired: EmploymentEvent = { id: "h", at: AT - 1000, tempId: 25, type: "hired", startingRank: "intern", note: "t" };
// A Kraken buy as the record stores it: marked at the fill, so about $0.00 forever.
const buy = (positionId: string, market: string, shares: number, cost: number, mark: number): EmploymentEvent => ({
  id: `ev-${positionId}`,
  at: AT,
  tempId: 25,
  type: "financial_result",
  positionId,
  market,
  outcome: null,
  shares,
  costCents: cost,
  markCents: mark,
  settled: false,
  mode: "live",
} as EmploymentEvent);

const events = [
  hired,
  buy("p-xbt", "Buy XBT/USDC spot on Kraken (Kraken account)", 0.00007082, 8471575, 8470001),
  buy("p-eth", "Buy ETH/USDC spot on Kraken (Kraken account)", 0.00238515, 251551, 251591),
];
const mark = (proposalId: string, pair: string, qty: number, pnl: number | null, extra: Partial<LiveMark> = {}): LiveMark => ({
  proposalId, tempId: 25, pair, mode: "live", status: "open", remainingQty: qty, lotDecimals: 8, unrealisedUsd: pnl, ...extra,
});

describe("live marks on the TEMP card", () => {
  it("uses Open Positions' unrealised P&L and venue size for each open trade", () => {
    const card = agentCard({
      tempId: 25, events, desk: null, proposals: [], caps: null, dayStartMs: AT,
      liveMarks: [mark("p-xbt", "XBT/USDC", 0.00007082, -0.29), mark("p-eth", "ETH/USDC", 0.00238515, -0.23)],
    });
    const xbt = card.active.find((t) => t.id === "p-xbt")!;
    expect(xbt.pnlUsd).toBe(-0.29);
    expect(xbt.market).toBe("XBT/USDC");
    expect(formatQty(xbt.size, xbt.lotDecimals)).toBe("0.00007082");
    expect(card.openPnlUsd).toBeCloseTo(-0.52, 10);
    expect(signedMoney(card.openPnlUsd)).toBe("-$0.52");
  });

  it("Open P&L is unknown when any open trade has no live price, never 0", () => {
    const card = agentCard({
      tempId: 25, events, desk: null, proposals: [], caps: null, dayStartMs: AT,
      liveMarks: [mark("p-xbt", "XBT/USDC", 0.00007082, null), mark("p-eth", "ETH/USDC", 0.00238515, -0.23)],
    });
    expect(card.openPnlUsd).toBeNull();
  });

  it("paper marks never mark a live card", () => {
    const index = liveMarkIndex([mark("p-xbt", "XBT/USDC", 1, 5, { mode: "paper" })]);
    expect(index.size).toBe(0);
  });

  it("the Employment Record card uses the same marks", () => {
    const book = overlayPnlBook(pnlBook(events, [25], AT), liveMarkIndex([mark("p-eth", "ETH/USDC", 0.00238515, -0.23), mark("p-xbt", "XBT/USDC", 0.00007082, -0.29)]));
    expect(book.unrealisedUsd).toBeCloseTo(-0.52, 10);
    expect(book.open.map((t) => t.shares).sort()).toEqual([0.00007082, 0.00238515]);
  });
});

describe("formatting", () => {
  it("shows sub-dollar P&L to the cent and under a cent to 4 places", () => {
    expect(signedMoney(-0.23)).toBe("-$0.23");
    expect(signedMoney(0.0042)).toBe("+$0.0042");
    expect(signedMoney(-0.00004)).toBe("$0.00");
    expect(signedMoney(0)).toBe("$0.00");
  });
  it("shows sizes at lot precision", () => {
    expect(formatQty(0.00007082, 8)).toBe("0.00007082");
    expect(formatQty(0.05520287, 8)).toBe("0.05520287");
    expect(formatQty(1234.5, 2)).toBe("1,234.5");
    expect(formatQty(10)).toBe("10");
  });
});
