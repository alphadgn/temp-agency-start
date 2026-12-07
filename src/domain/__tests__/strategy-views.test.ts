import { describe, expect, it } from "vitest";
import { selectedStrategyView, strategyViews } from "@/domain/strategy-views";
import { strategiesFor } from "@/domain/strategy-sources";
import type { StoredStrategy } from "@/lib/strategy.functions";

const saved = (id: string, armed = false, kind: StoredStrategy["kind"] = "reentry"): StoredStrategy => ({
  id, name: id, label: id, fingerprint: id, armed, kind, source: "house", mode: "live", createdAt: "2026-12-07T00:00:00Z",
  rawCsv: null, rawText: null, rules: [], pullback: null, short: null, hedge: null, autoExitAgreedAt: null,
});
describe("focused strategy views", () => {
  it("defaults to the armed strategy without changing any authority", () => {
    const rows = [saved("off"), saved("active", true, "pullback")];
    const before = JSON.stringify(rows);
    const views = strategyViews(strategiesFor("kraken", "crypto"), rows);
    expect(selectedStrategyView(views)?.strategy?.id).toBe("active");
    expect(JSON.stringify(rows)).toBe(before);
  });
  it("explicit selection shows the requested off strategy, not the armed one", () => {
    const views = strategyViews(strategiesFor("kraken", "crypto"), [saved("active", true), saved("off")]);
    expect(selectedStrategyView(views, "saved:kraken:off")?.strategy?.id).toBe("off");
  });
  it("invalid or deleted selections fall back to the armed view", () => {
    const views = strategyViews(strategiesFor("kraken", "crypto"), [saved("active", true)]);
    expect(selectedStrategyView(views, "missing")?.strategy?.id).toBe("active");
  });
  it("preserves short anchor selection and excludes short from Robinhood", () => {
    expect(selectedStrategyView(strategyViews(strategiesFor("kraken", "crypto"), []), "", "short")?.source.id).toBe("short");
    expect(strategyViews(strategiesFor("robinhood", "crypto"), [saved("short", false, "short")]).some((v) => v.strategy)).toBe(false);
  });
  it("deduplicates identical strategies keeping the armed record", () => {
    const rows = [saved("same"), { ...saved("other", true), name: "same", fingerprint: "same" }];
    expect(strategyViews(strategiesFor("kraken", "crypto"), rows).filter((v) => v.strategy).map((v) => v.strategy?.id)).toEqual(["other"]);
  });
  it("keeps unavailable pairs empty and Kalshi informational views available", () => {
    expect(strategyViews(strategiesFor("robinhood", "prediction"), [saved("x")])).toEqual([]);
    expect(strategyViews(strategiesFor("kalshi", "prediction"), []).length).toBeGreaterThan(0);
  });
});