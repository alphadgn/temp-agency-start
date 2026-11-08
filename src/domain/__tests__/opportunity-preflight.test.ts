import { expect, it } from "vitest";
import { opportunityPreflight, type OpportunityObservation } from "../opportunity-preflight";
const observation: OpportunityObservation = { pair: "XBT/USDC", price: 84715.75, observedAt: new Date(1000).toISOString(), source: "Kraken public Depth", makerRate: 0.0025, takerRate: 0.004, feeSource: "declared tier" };
it("requires real prices before the Trade paper decision", () => { expect(opportunityPreflight([{ ...observation, price: null }], 1001).ready).toBe(false); expect(opportunityPreflight([observation], 1001).ready).toBe(true); });
it("never grants live qualification from pre-paper checks", () => { const p = opportunityPreflight([observation], 1001); expect(p.stages[2]?.status).toBe("paper only"); });
it("fails closed when fee assumptions or observations are stale", () => { expect(opportunityPreflight([{ ...observation, takerRate: null }], 1001).ready).toBe(false); expect(opportunityPreflight([observation], 301001).ready).toBe(false); });