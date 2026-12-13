import { expect, it } from "vitest";
import { recoverKrakenOrderId, recoverRobinhoodOrderId } from "../order-recovery";
const proposal = { userref: 25, pair: "ETHUSD" };
const order = { id: "k1", userref: 25, pair: "ETHUSD", side: "buy" };
it("recovers a unique Kraken buy by its saved reference and canonical pair", () => { expect(recoverKrakenOrderId(proposal, [order], [])).toBe("k1"); });
it("refuses ambiguous Kraken matches or locally reused references", () => {
  expect(recoverKrakenOrderId(proposal, [order, { ...order, id: "k2" }], [])).toBeNull();
  expect(recoverKrakenOrderId(proposal, [order], [25])).toBeNull();
});
it("never substitutes another pair, side or reference", () => {
  for (const patch of [{ pair: "BTCUSD" }, { side: "sell" }, { userref: 26 }]) expect(recoverKrakenOrderId(proposal, [{ ...order, ...patch }], [])).toBeNull();
});
it("missing bounded history remains unknown", () => { expect(recoverKrakenOrderId(proposal, [], [])).toBeNull(); });
it("deduplicates the same ID reported in open and closed pages", () => { expect(recoverKrakenOrderId(proposal, [order, order], [])).toBe("k1"); });
const rh = { id: "r1", clientOrderId: "p1", symbol: "BTC-USD", side: "buy" };
it("recovers Robinhood only by the proposal client order ID and symbol", () => {
  expect(recoverRobinhoodOrderId({ id: "p1", symbol: "BTC-USD" }, [rh])).toBe("r1");
  expect(recoverRobinhoodOrderId({ id: "p2", symbol: "BTC-USD" }, [rh])).toBeNull();
  expect(recoverRobinhoodOrderId({ id: "p1", symbol: "ETH-USD" }, [rh])).toBeNull();
  expect(recoverRobinhoodOrderId({ id: "p1", symbol: "BTC-USD" }, [{ ...rh, side: "sell" }])).toBeNull();
});
it("refuses multiple Robinhood IDs sharing the same client reference", () => { expect(recoverRobinhoodOrderId({ id: "p1", symbol: "BTC-USD" }, [rh, { ...rh, id: "r2" }])).toBeNull(); });
