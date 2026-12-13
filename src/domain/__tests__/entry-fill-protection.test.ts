import { expect, it } from "vitest";
import { canProtectEntryFill } from "../entry-fill-protection";
const input = { mode: "live", venue: "kraken", state: "resting", filledQty: 0.4, hedge: false };
it("protects a live Kraken partial fill for an ordinary strategy", () => { expect(canProtectEntryFill(input)).toBe(true); });
it("protects partial fills even when the entry remainder ended or is ambiguous", () => {
  for (const state of ["placed", "cancelled", "unknown", "failed"]) expect(canProtectEntryFill({ ...input, state })).toBe(true);
});
it("never protects an unfilled or invalid buy", () => {
  for (const filledQty of [0, -1, NaN]) expect(canProtectEntryFill({ ...input, filledQty })).toBe(false);
});
it("keeps existing paper and non-Kraken full-fill behavior", () => {
  expect(canProtectEntryFill({ ...input, mode: "paper" })).toBe(false);
  expect(canProtectEntryFill({ ...input, venue: "robinhood" })).toBe(false);
  expect(canProtectEntryFill({ ...input, mode: "paper", state: "filled" })).toBe(true);
  expect(canProtectEntryFill({ ...input, mode: "paper", hedge: true })).toBe(true);
});
