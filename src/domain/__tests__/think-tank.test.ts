import { describe, expect, it } from "vitest";

import {
  PERPS_FUNDING_SUGGESTION,
  THINK_TANK_MAX_ATTEMPTS,
  applySuggestionDecision,
  qcPasses,
  resumeEntries,
  runQcLoop,
  stopEntries,
  type QcFacts,
} from "@/domain/think-tank";

const fail: QcFacts = {
  correct: true,
  complete: true,
  useful: false,
  profitableAfterCosts: false,
  beatsCash: false,
  beatsBuyAndHold: false,
  walkForwardConsistent: false,
  deflatedSharpe: 0.2,
  holdoutDrawdownPct: 40,
};

const pass: QcFacts = {
  correct: true,
  complete: true,
  useful: true,
  profitableAfterCosts: true,
  beatsCash: true,
  beatsBuyAndHold: true,
  walkForwardConsistent: true,
  deflatedSharpe: 0.91,
  holdoutDrawdownPct: 20,
};

describe("Think Tank review", () => {
  it("stops at three tries and routes both a pass and an unresolved result", () => {
    expect(runQcLoop([fail, fail, fail, pass]).tries).toBe(THINK_TANK_MAX_ATTEMPTS);
    expect(runQcLoop([fail, fail, fail]).status).toBe("unresolved");
    expect(runQcLoop([fail, pass, fail])).toEqual({ status: "passed", tries: 2, notes: [] });
    expect(qcPasses(pass)).toBe(true);
  });

  it("recommends the perps funding setup on paper only, at 1% risk, with weak evidence", () => {
    expect(PERPS_FUNDING_SUGGESTION.autoLive).toBe(false);
    expect(PERPS_FUNDING_SUGGESTION.riskPct).toBe(1);
    expect(PERPS_FUNDING_SUGGESTION.evidence).toBe("weak");
    expect(PERPS_FUNDING_SUGGESTION.body).toMatch(/does not turn on live trading/);
  });

  it("applies paper and reject immediately and leaves an already-live account alone", () => {
    expect(
      applySuggestionDecision({
        decision: "paper",
        consent: "none",
        leverage: null,
        leverageCeiling: 5,
        killSwitch: false,
        locationBlocked: false,
      }).detail,
    ).toMatch(/not switched to paper/);
    const rejected = applySuggestionDecision({
      decision: "reject",
      consent: "autonomous",
      leverage: 2,
      leverageCeiling: 5,
      killSwitch: false,
      locationBlocked: false,
    });
    expect(rejected.removed).toBe(true);
  });

  it("refuses Go live without stored consent, outside 1–5, above the ceiling, or while stopped or blocked", () => {
    const base = {
      decision: "go_live" as const,
      consent: "autonomous" as const,
      leverage: 3,
      leverageCeiling: 5,
      killSwitch: false,
      locationBlocked: false,
    };
    expect(applySuggestionDecision({ ...base, consent: "none" }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, consent: "manual" }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, leverage: 6 }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, leverage: 0 }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, leverage: null }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, leverage: 3, leverageCeiling: 1 }).applied).toBe(
      false,
    );
    expect(applySuggestionDecision({ ...base, killSwitch: true }).applied).toBe(false);
    expect(applySuggestionDecision({ ...base, locationBlocked: true }).applied).toBe(false);
    const ok = applySuggestionDecision(base);
    expect(ok.applied).toBe(true);
    if (ok.applied && ok.mode === "live_intent") expect(ok.leverage).toBe(3);
  });

  it("stop blocks entries and resume restores the previous mode", () => {
    const stopped = stopEntries({ leverage: 2, stopped: false, mode: "paper" });
    expect(stopped.stopped).toBe(true);
    expect(stopped.mode).toBe("paper");
    expect(resumeEntries(stopped).stopped).toBe(false);
  });
});
