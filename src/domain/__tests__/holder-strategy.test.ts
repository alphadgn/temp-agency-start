import { describe, expect, it } from "vitest";
import { holderStrategySchema } from "@/domain/holder-strategy";
import { liveXpFor } from "@/domain/live-route";
const wallet = { asset: "ETH", direction: "long", chain: "base", type: "margin", entry: { logic: "mean", rsi: "", candle: "1h", lookback: "20" }, size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" }, exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" } };
describe("holder strategy account validation", () => {
  it("accepts margin1x but refuses6x", () => { const p = { source: "user", strategyId: "", through: "wallet", wallet }; expect(holderStrategySchema.safeParse(p).success).toBe(true); expect(holderStrategySchema.safeParse({ ...p, wallet: { ...wallet, size: { ...wallet.size, leverage: "6" } } }).success).toBe(false); });
  it("refuses margin on Robinhood Chain", () => { expect(holderStrategySchema.safeParse({ source: "user", strategyId: "", through: "wallet", wallet: { ...wallet, chain: "robinhood_chain" } }).success).toBe(false); });
  it("checks RSI only for RSI entry", () => { expect(holderStrategySchema.safeParse({ source: "user", strategyId: "", through: "wallet", wallet: { ...wallet, entry: { ...wallet.entry, logic: "rsi", rsi: "101" } } }).success).toBe(false); });
  it("never awards points for setup or placement", () => { expect(liveXpFor(true)).toBe(0); expect(liveXpFor(false)).toBe(0); });
});