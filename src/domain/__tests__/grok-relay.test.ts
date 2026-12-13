import { describe, expect, it } from "vitest";
import {
  CHIEF_OF_STAFF_POLL_CRON,
  LONDON_BELL_WAKE_CRON,
  NEW_YORK_BELL_WAKE_CRON,
  isPositiveGrokReport,
  selectUnansweredMuseGuidance,
  sendChiefOfStaffReplySchema,
  sendGrokMessageSchema,
} from "@/domain/grok-relay";
import { thinkTankCycleSlot } from "@/domain/muse-qc";

const report = { status: "awaiting_muse", chiefCompleted: true, passedSetups: 1, sentBack: 0, stricken: 0, baselineDelta: null, winRate: null };
describe("Grok relay rules", () => {
  it("anchors the cycle to the London and New York bells", () => {
    const london = thinkTankCycleSlot(Date.parse("2026-11-28T07:50:00.000Z"));
    const ny = thinkTankCycleSlot(Date.parse("2026-11-28T14:20:00.000Z"));
    expect(london.bell).toBe("london");
    expect(london.open).toBe(true);
    expect(ny.bell).toBe("new_york");
    expect(ny.open).toBe(true);
    expect(london.slotKey).not.toBe(ny.slotKey);
    expect(CHIEF_OF_STAFF_POLL_CRON).toBe(LONDON_BELL_WAKE_CRON);
    expect(NEW_YORK_BELL_WAKE_CRON).toBe("18,20 13,14 * * *");
    expect(LONDON_BELL_WAKE_CRON).not.toBe("0 0,6,12,18 * * *");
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
  it("requires reply_to for Chief of Staff replies", () => {
    expect(sendChiefOfStaffReplySchema.safeParse({ sender: "chief_of_staff", body: "Findings", thread: "main", reply_to: 4 }).success).toBe(true);
    expect(sendChiefOfStaffReplySchema.safeParse({ sender: "chief_of_staff", body: "Findings", thread: "main" }).success).toBe(false);
  });
  it("selects only unanswered Muse guidance messages in ascending id order", () => {
    const messages = [
      { id: 1, thread: "main", sender: "chief_of_staff", kind: "positive_report", body: "report", reply_to: null, created_at: "2026-11-28T00:00:00Z" },
      { id: 2, thread: "main", sender: "muse", kind: "message", body: "already replied", reply_to: null, created_at: "2026-11-28T01:00:00Z" },
      { id: 3, thread: "main", sender: "grok", kind: "reply", body: "reply to 2", reply_to: 2, created_at: "2026-11-28T01:01:00Z" },
      { id: 5, thread: "main", sender: "muse", kind: "message", body: "later pending", reply_to: null, created_at: "2026-11-28T03:00:00Z" },
      { id: 4, thread: "main", sender: "muse", kind: "message", body: "earlier pending", reply_to: null, created_at: "2026-11-28T02:00:00Z" },
      { id: 6, thread: "main", sender: "muse", kind: "message", body: "previously failed", reply_to: null, created_at: "2026-11-28T04:00:00Z" },
    ];
    const picked = selectUnansweredMuseGuidance(messages, new Set([6]), 5);
    expect(picked.map((m) => m.id)).toEqual([4, 5]);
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
