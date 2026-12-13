import { describe, expect, it } from "vitest";

import { ageStamp, executePipeline, offerPlacement, type RawSetup } from "@/domain/pipeline-run";
import { housePositionSizing } from "@/domain/house-sizing";

const setup: RawSetup = {
  findingKey: "top20:BTC",
  asset: "BTC",
  title: "BTC",
  timeframe: "4h",
  candidate: true,
  researcherVerdict: "pass",
  price: 100,
  independentPrice: null,
  independentSource: null,
  entry: "Pullback toward 98",
  stop: 95,
  invalidation: 95,
  target: 112,
  rewardRisk: "maker 2.00",
  thesis: "Price is above a rising average.",
  positionSizing: housePositionSizing("2026-01-15T07:50:00.000Z"),
  scenarios: "Mission bar. Target 112. Stop 95. Invalidation 95.",
  confluenceScore: 4,
  higherTimeframeAgrees: true,
  atr: 2,
  rationale: "Public marks.",
  payload: { asset: "BTC" },
};

describe("pipeline stages", () => {
  it("files a chief pass for paper and live and deletes an advisor copy with no improvement", () => {
    const run = executePipeline({ at: "2026-01-15T07:55:00.000Z", marketFailed: false, setups: [setup] });
    expect(run.passed).toBe(1);
    expect(run.filings[0]).toMatchObject({ findingKey: "top20:BTC", books: ["paper", "live"] });
    expect(run.setups[0]?.analystRoute).toBe("advisor");
    expect(run.setups[0]?.advisorRoute).toBe("delete_copy");
    expect(run.stages.chief_of_staff.status).toBe("completed");
    expect(run.stages.senior_technical_analyst_1.summary).toMatch(/Senior Technical Advisor/);
    expect(run.stages.muse.status).toBe("completed");
    expect(Object.values(run.stages).every((stage) => stage.status !== "pending" && stage.status !== "running")).toBe(true);
  });

  it("corrects a present price from an independent source and fails a stop inside the noise", () => {
    const corrected = executePipeline({
      at: "2026-01-15T07:55:00.000Z",
      marketFailed: false,
      setups: [{ ...setup, independentPrice: 101, independentSource: "second public print" }],
    });
    expect(corrected.setups[0]?.fact).toBe("corrected");
    expect(corrected.setups[0]?.corrected).toMatchObject({ value: "101", source: "second public print" });
    const noisy = executePipeline({
      at: "2026-01-15T07:55:00.000Z",
      marketFailed: false,
      setups: [{ ...setup, stop: 99.5, invalidation: 99.5 }],
    });
    expect(noisy.setups[0]?.qc).toBe("fail");
    expect(noisy.filings).toHaveLength(0);
  });

  it("moves a superseded filing to the archive and an expired one to history", () => {
    const at = Date.parse("2026-01-15T08:00:00.000Z");
    expect(offerPlacement({ presentedAtMs: at, nowMs: at + 60_000, timeframe: "4h", superseded: false })).toBe("current");
    expect(offerPlacement({ presentedAtMs: at, nowMs: at + 60_000, timeframe: "4h", superseded: true })).toBe("archive");
    expect(offerPlacement({ presentedAtMs: at, nowMs: at + 4 * 3_600_000, timeframe: "4h", superseded: true })).toBe("historical");
    expect(ageStamp("2026-01-15T08:00:00.000Z", at + 30 * 60_000)).toBe("30 minutes");
  });
});
