import { describe, expect, it } from "vitest";
import { hedgeDefaults, hedgeParamsSchema, readHedgeParams } from "@/domain/hedge-point";
import { hedgeParamSpecs, hedgePatch, hedgeValues } from "@/domain/hedge-point-params";
import { PULLBACK_DEFAULTS, pullbackParamsSchema, readPullbackParams } from "@/domain/pullback";
import { PULLBACK_CAP_PARAMS, PULLBACK_PARAMS, pullbackPatch, pullbackValues } from "@/domain/strategy-params";

const SERVER_SET_HEDGE = ["variant", "venue", "version", "shorts_acknowledged_at", "timeframe_minutes", "direction"];

describe("every Hedge Point setting is editable", () => {
  it("each schema key has an editor field, except the ones the server sets", () => {
    const keys = new Set([...hedgeParamSpecs({ variant: "full", venue: "kraken" }), ...hedgeParamSpecs({ variant: "flow", venue: "kalshi" })].map((s) => s.key));
    const missing = Object.keys(hedgeDefaults("full", "kraken")).filter((k) => !keys.has(k) && !SERVER_SET_HEDGE.includes(k));
    expect(missing).toEqual([]);
  });
  it("order type round-trips and validates", () => {
    const p = hedgeDefaults("flow", "kraken");
    const values = { ...hedgeValues(p), entry_order_type: "limit_post_only", cancel_after_bars: 5 };
    const parsed = hedgeParamsSchema.safeParse({ ...p, ...hedgePatch(values, p) });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ entry_order_type: "limit_post_only", cancel_after_bars: 5 });
    expect(hedgeParamsSchema.safeParse({ ...p, cancel_after_bars: 0 }).success).toBe(false);
    expect(hedgeParamsSchema.safeParse({ ...p, cancel_after_bars: 51 }).success).toBe(false);
  });
  it("a saved strategy without the new fields still reads, as a market entry", () => {
    const { entry_order_type: _a, cancel_after_bars: _b, ...old } = hedgeDefaults("full", "kraken");
    expect(readHedgeParams(old)?.entry_order_type).toBe("market");
  });
});

describe("every Perfect Pullback setting is editable", () => {
  it("each schema key has an editor field", () => {
    const keys = new Set([...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS].map((s) => s.key));
    expect(Object.keys(PULLBACK_DEFAULTS).filter((k) => !keys.has(k))).toEqual([]);
  });
  it("markets, quote and order type round-trip", () => {
    const values = { ...pullbackValues(PULLBACK_DEFAULTS, undefined), assets: ["BTC"], quote: "USD", entry_order_type: "limit_post_only", cancel_after_bars: 2 };
    const { params } = pullbackPatch(values, PULLBACK_DEFAULTS);
    const parsed = pullbackParamsSchema.safeParse(params);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ assets: ["BTC"], quote: "USD", entry_order_type: "limit_post_only", cancel_after_bars: 2 });
  });
  it("ranges are enforced", () => {
    expect(pullbackParamsSchema.safeParse({ ...PULLBACK_DEFAULTS, assets: [] }).success).toBe(false);
    expect(pullbackParamsSchema.safeParse({ ...PULLBACK_DEFAULTS, ema_fast: 30, ema_slow: 20 }).success).toBe(false);
  });
  it("a saved strategy without the new fields reads as a market entry", () => {
    expect(readPullbackParams({ timeframe_minutes: 5 }).entry_order_type).toBe("market");
  });
});
