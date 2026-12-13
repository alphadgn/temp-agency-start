import { describe, expect, it } from "vitest";
import { signalAccess } from "@/domain/signal-access";

describe("NFA trade signal data access", () => {
  it("allows a signed-in holder of at least one TEMP", () => {
    expect(signalAccess({ held: 1, unreadable: false })).toBe("allowed");
    expect(signalAccess({ held: 25, unreadable: false })).toBe("allowed");
  });
  it("refuses a signed-in user who holds no TEMP", () => {
    expect(signalAccess({ held: 0, unreadable: false })).toBe("not_holder");
  });
  it("fails closed when holdings could not be read", () => {
    expect(signalAccess({ held: null, unreadable: true })).toBe("unreadable");
    expect(signalAccess({ held: 3, unreadable: true })).toBe("unreadable");
    expect(signalAccess({ held: null, unreadable: false })).toBe("unreadable");
  });
});
