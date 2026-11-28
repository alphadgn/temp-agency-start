import { describe, expect, it } from "vitest";
import { isPositiveGrokReport, sendGrokMessageSchema } from "@/domain/grok-relay";
import { thinkTankCycleSlot } from "@/domain/muse-qc";

const report = { status: "awaiting_muse", chiefCompleted: true, passedSetups: 1, sentBack: 0, stricken: 0, baselineDelta: null, winRate: null };
describe("Grok relay rules", () => {
  it("has exactly four report boundaries per day", () => {
    const slots = new Set(Array.from({ length: 24 }, (_, hour) => thinkTankCycleSlot(Date.parse(`2026-11-28T${String(hour).padStart(2,"0")}:00:00Z`)).slotKey));
    expect([...slots]).toEqual(["2026-11-28T00:00:00.000Z", "2026-11-28T06:00:00.000Z", "2026-11-28T12:00:00.000Z", "2026-11-28T18:00:00.000Z"]);
  });
  it("does not accept an unapproved Muse request", () => {
    const input = { body: "Research", request_id: "e250616f-3fcd-4445-8b33-758e434a3380", approval_note: "Send it" };
    expect(sendGrokMessageSchema.safeParse(input).success).toBe(false);
    expect(sendGrokMessageSchema.safeParse({ ...input, approved: false }).success).toBe(false);
    expect(sendGrokMessageSchema.safeParse({ ...input, approved: true }).success).toBe(true);
  });
  it("requires the actual approval note", () => {
    expect(sendGrokMessageSchema.safeParse({ body: "Research", request_id: "e250616f-3fcd-4445-8b33-758e434a3380", approved: true, approval_note: "" }).success).toBe(false);
  });
  it("routes only completed Chief of Staff positives", () => {
    expect(isPositiveGrokReport(report)).toBe(true);
    expect(isPositiveGrokReport({ ...report, status: "failed" })).toBe(false);
    expect(isPositiveGrokReport({ ...report, chiefCompleted: false })).toBe(false);
    expect(isPositiveGrokReport({ ...report, passedSetups: 0 })).toBe(false);
    expect(isPositiveGrokReport({ ...report, sentBack: 1 })).toBe(false);
    expect(isPositiveGrokReport({ ...report, stricken: 1 })).toBe(false);
  });
  it("uses the stated shadow routing thresholds, not guessed profitability", () => {
    expect(isPositiveGrokReport({ ...report, passedSetups: 0, winRate: 0.49 })).toBe(false);
    expect(isPositiveGrokReport({ ...report, passedSetups: 0, winRate: 0.50 })).toBe(true);
    expect(isPositiveGrokReport({ ...report, passedSetups: 0, baselineDelta: 0 })).toBe(false);
    expect(isPositiveGrokReport({ ...report, passedSetups: 0, baselineDelta: 0.01 })).toBe(true);
  });
});
