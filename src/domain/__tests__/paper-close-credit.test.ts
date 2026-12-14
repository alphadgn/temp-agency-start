import { describe, expect, it } from "vitest";
import { paperCloseCredit } from "../paper-close-credit";
const close = { pool: "paper" as const, previouslyClosed: false, closing: true, quantity: 2, exitPrice: 110, exitFee: 1 };
describe("V14 paper close proceeds", () => {
  it("returns sale proceeds minus the exit fee, not net profit", () => expect(paperCloseCredit(close)).toBe(219));
  it("a retry cannot credit again", () => expect(paperCloseCredit({ ...close, previouslyClosed: true })).toBe(0));
  it("live cash never goes into the paper balance", () => expect(paperCloseCredit({ ...close, pool: "live" })).toBe(0));
  it("an open trade credits nothing", () => expect(paperCloseCredit({ ...close, closing: false })).toBe(0));
  it("an unknown close price is not guessed", () => expect(paperCloseCredit({ ...close, exitPrice: null })).toBe(0));
  it("an unread exit fee cannot silently become zero", () => expect(paperCloseCredit({ ...close, exitFee: null })).toBeNull());
  it("invalid proceeds refuse", () => expect(paperCloseCredit({ ...close, exitPrice: 0 })).toBeNull());
});
