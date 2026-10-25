import { describe, expect, it } from "vitest";

import { assessHealth, type HealthInput } from "@/domain/category-health";

const ok: HealthInput = {
  category: "crypto_spot", stopRequired: true, rulesTotal: 3, rulesWithStop: 3, openPositions: 0, openUnprotected: 0,
  closed30: 3, realised30Usd: -1.14, wins30: 0, mcLoss30: null, mcSample: 3, dataAgeMinutes: 2, needsData: true, venueErrors24h: 0,
};

describe("category health", () => {
  it("healthy when stops, data and venue are fine; Monte Carlo not run under 10 trades", () => {
    const r = assessHealth(ok);
    expect(r.status).toBe("healthy");
    expect(r.reasons.join(" ")).toMatch(/Monte Carlo not run: 3 closed trade/);
  });
  it("failing when a required stop is missing or a position is unprotected", () => {
    expect(assessHealth({ ...ok, rulesWithStop: 2 }).status).toBe("failing");
    expect(assessHealth({ ...ok, openUnprotected: 1 }).status).toBe("failing");
  });
  it("prediction markets are never failed for having no stop", () => {
    expect(assessHealth({ ...ok, category: "prediction", stopRequired: false, rulesTotal: 0, rulesWithStop: 0 }).status).toBe("healthy");
  });
  it("data freshness: watch after 90 min, failing after 6 h or with no data", () => {
    expect(assessHealth({ ...ok, dataAgeMinutes: 120 }).status).toBe("watch");
    expect(assessHealth({ ...ok, dataAgeMinutes: 400 }).status).toBe("failing");
    expect(assessHealth({ ...ok, dataAgeMinutes: null }).status).toBe("failing");
  });
  it("venue errors and Monte Carlo loss probability", () => {
    expect(assessHealth({ ...ok, venueErrors24h: 1 }).status).toBe("watch");
    expect(assessHealth({ ...ok, venueErrors24h: 5 }).status).toBe("failing");
    expect(assessHealth({ ...ok, mcLoss30: 0.55, mcSample: 20 }).status).toBe("watch");
    expect(assessHealth({ ...ok, mcLoss30: 0.75, mcSample: 20 }).status).toBe("failing");
  });
  it("a negative 30-day result over 5+ trades is Watch", () => {
    expect(assessHealth({ ...ok, closed30: 5, realised30Usd: -2 }).status).toBe("watch");
  });
});
