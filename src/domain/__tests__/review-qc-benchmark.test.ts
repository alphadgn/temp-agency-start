import { describe, expect, it } from "vitest";
import { inspectReview } from "@/domain/review-qc";
import { buildEpochs, EPOCH_MS } from "@/domain/benchmark-72h";

const sum = (n: number) => ({ last30Days: { closedTrades: { count: n } } });
const rv = { risks: [], adjustments: [{}], dataGaps: [], dropped: [] };

describe("review QC", () => {
  it("blocks unreadable input", () => expect(inspectReview(rv, null).verdict).toBe("BLOCKED"));
  it("cautions below 20 closed trades", () => expect(inspectReview(rv, sum(14)).verdict).toBe("PASSED WITH CAUTION"));
  it("passes at 20 closed trades", () => expect(inspectReview(rv, sum(20)).verdict).toBe("PASSED"));
  it("fails and holds when every suggestion was filtered", () => {
    const q = inspectReview({ ...rv, adjustments: [], dropped: [{}] }, sum(30));
    expect(q.verdict).toBe("FAILED");
    expect(q.holdSuggestions).toBe(true);
  });
  it("fails on more than 2 data gaps", () => expect(inspectReview({ ...rv, dataGaps: [1, 2, 3] }, sum(30)).verdict).toBe("FAILED"));
});

describe("72h benchmark", () => {
  const now = 100 * EPOCH_MS;
  const at = (epochsAgo: number) => new Date(now - epochsAgo * EPOCH_MS - 1000).toISOString();
  it("leaves expectancy unknown with no trades", () => {
    expect(buildEpochs([], [], now).epochs.at(-1)!.expectancyPct).toBeNull();
  });
  it("raises degradation after two declining epochs", () => {
    const trades = [2, 1, 0].map((ago, i) => ({ at: at(ago), realisedUsd: 3 - i, costUsd: 100 }));
    const b = buildEpochs([], trades, now);
    expect(b.degradation).toBe(true);
  });
  it("passes an improving epoch", () => {
    const trades = [{ at: at(1), realisedUsd: 0.5, costUsd: 100 }, { at: at(0), realisedUsd: 1, costUsd: 100 }];
    expect(buildEpochs([], trades, now).epochs.at(-1)!.status).toBe("PASS");
  });
});
