import { describe, expect, it } from "vitest";
import { dueBell, scanAttemptStatus } from "../bell-run";
describe("twice-daily bounded bell work", () => {
  it("London opens at 07:50 local in winter", () => {
    expect(dueBell(Date.parse("2026-12-13T07:49:59Z"))).toBeNull();
    expect(dueBell(Date.parse("2026-12-13T07:50:00Z"))?.session).toBe("london");
  });
  it("New York opens at 09:20 local in winter", () => {
    expect(dueBell(Date.parse("2026-12-13T14:20:00Z"))?.session).toBe("new_york");
  });
  it("follows summer time independently at both venues", () => {
    expect(dueBell(Date.parse("2026-07-15T06:50:00Z"))?.session).toBe("london");
    expect(dueBell(Date.parse("2026-07-15T13:20:00Z"))?.session).toBe("new_york");
  });
  it("allows recovery then stops at the one-hour cutoff", () => {
    expect(dueBell(Date.parse("2026-12-13T14:55:00Z"))?.session).toBe("new_york");
    expect(dueBell(Date.parse("2026-12-13T15:20:00Z"))).toBeNull();
  });
  it("never starts the prior day at midnight", () => {
    expect(dueBell(Date.parse("2026-12-14T00:00:00Z"))).toBeNull();
  });
  it("partial work is never a completed attempt", () => {
    expect(scanAttemptStatus({ status: "running", errors: [] })).toBe("partial");
    expect(scanAttemptStatus({ status: "failed", errors: ["unavailable"] })).toBe("failed");
    expect(scanAttemptStatus({ status: "awaiting_muse", errors: [] })).toBe("complete");
  });
});
