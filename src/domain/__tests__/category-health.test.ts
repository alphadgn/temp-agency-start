import { describe, expect, it } from "vitest";

import { assessHealth, type HealthInput } from "@/domain/category-health";

const ok: HealthInput = {
  category: "crypto_spot", stopRequired: true, rulesTotal: 3, rulesWithStop: 3, openPositions: 0, openUnprotected: 0,
  closed30: 3, realised30Usd: -1.14, wins30: 0, accountUsd: 100, mcAccountLoss: null, mcSample: 3, dataAgeMinutes: 2, needsData: true, venueErrors24h: 0,
};

describe("category health", () => {
  it("healthy when stops, data and venue are fine; Monte Carlo not run under 10 trades", () => {
    const r = assessHealth(ok);
    expect(r.status).toBe("healthy");
    expect(r.reasons.join(" ")).toMatch(/account loss chance not computed: 3 closed trade/);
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
  });
  it("fails at an 8.5%+ chance of losing 8.5%+ of the account; 70% is no longer a limit", () => {
    expect(assessHealth({ ...ok, mcAccountLoss: 0.084, mcSample: 20 }).status).toBe("healthy");
    expect(assessHealth({ ...ok, mcAccountLoss: 0.085, mcSample: 20 }).status).toBe("failing");
    expect(assessHealth({ ...ok, accountUsd: null, mcAccountLoss: null }).reasons.join(" ")).toMatch(/account value unknown/);
  });
  it("a negative 30-day result over 5+ trades is Watch", () => {
    expect(assessHealth({ ...ok, closed30: 5, realised30Usd: -2 }).status).toBe("watch");
  });
});
