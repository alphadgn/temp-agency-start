import { describe, expect, it } from "vitest";

import { agentCard, capsFrom, money, signedMoney, type CardProposal } from "../agent-card";
import type { EmploymentEvent } from "../events";

const DAY = Date.UTC(2026, 9, 2);
const hired: EmploymentEvent = {
  id: "h",
  at: DAY - 1000,
  tempId: 25,
  type: "hired",
  startingRank: "intern",
  note: "t",
};

function fill(
  id: string,
  opts: { cost: number; mark: number | null; settled: boolean },
): EmploymentEvent {
  return {
    id,
    at: DAY,
    tempId: 25,
    type: "financial_result",
    positionId: id,
    market: `M-${id}`,
    outcome: null,
    shares: 10,
    costCents: opts.cost,
    markCents: opts.mark,
    settled: opts.settled,
  };
}

const proposal = (tempId: number, cents: number, state = "placed"): CardProposal => ({
  tempId,
  state,
  limitCents: cents,
  shares: 10,
  decidedAt: new Date(DAY + 60_000).toISOString(),
});

describe("agent card", () => {
  it("splits live trades into active and history with their P&L", () => {
    const card = agentCard({
      tempId: 25,
      events: [
        hired,
        fill("a", { cost: 100, mark: 150, settled: false }),
        fill("b", { cost: 200, mark: 150, settled: true }),
      ],
      desk: "research_ii",
      proposals: [],
      caps: null,
      dayStartMs: DAY,
    });
    expect(card.onDuty).toBe(true);
    expect(card.active).toEqual([{ id: "a", market: "M-a", size: 10, pnlUsd: 5 }]);
    expect(card.history).toEqual([{ id: "b", market: "M-b", size: 10, pnlUsd: -5 }]);
    expect(card.deployedUsd).toBe(10);
    expect(card.limits).toBeNull();
  });

  it("counts this TEMP's use against a cap every TEMP shares", () => {
    const card = agentCard({
      tempId: 25,
      events: [hired],
      desk: null,
      proposals: [proposal(25, 500), proposal(41, 1000), proposal(25, 999, "rejected")],
      caps: capsFrom([
        { max_stake_usd: 50, daily_cap_usd: 500 },
        { max_stake_usd: 25, daily_cap_usd: 200 },
      ]),
      dayStartMs: DAY,
    });
    expect(card.onDuty).toBe(false);
    expect(card.limits).toEqual({
      perOrderUsd: 50,
      ceilingUsd: 500,
      usedUsd: 50,
      roomLeftUsd: 350,
    });
    expect(card.resting).toBe(1);
  });

  it("formats money", () => {
    expect(money(12847.32)).toBe("$12,847.32");
    expect(signedMoney(-8.1)).toBe("-$8.10");
    expect(signedMoney(null)).toBe("unpriced");
  });
});
