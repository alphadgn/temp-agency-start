import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cycleHasUndecidedStage, emptyScanFacts, forceStalledStageVerdicts } from "../bell-pipeline";
import { emptyStages } from "../muse-qc";
import {
  BELL_BATCH_SECONDS,
  BELL_BATCH_SIZE,
  BELL_DESK_WAKE_MINUTES,
  bellChainLimit,
  continueBellBatch,
  dueBell,
  packetsAfterWakes,
  scanAttemptStatus,
} from "../bell-run";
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

  it("stops at 12 packets on the five-minute desk and finishes the watchlist before the bell when batches chain", () => {
    const stalled = packetsAfterWakes({
      batchSize: BELL_BATCH_SIZE,
      wakeEveryMinutes: BELL_DESK_WAKE_MINUTES,
      leadMinutes: 10,
      minutesAfterBell: BELL_DESK_WAKE_MINUTES,
      watchlist: 20,
    });
    expect(stalled).toEqual({ packets: 12, decided: false });
    const atBell = packetsAfterWakes({
      batchSize: BELL_BATCH_SIZE,
      wakeEveryMinutes: BELL_DESK_WAKE_MINUTES,
      leadMinutes: 10,
      minutesAfterBell: 0,
      watchlist: 20,
    });
    expect(atBell).toEqual({ packets: 9, decided: false });

    const bellAt = Date.parse("2026-12-18T08:00:00.000Z");
    let packets = 0;
    let previous = 0;
    let chained = 0;
    let now = bellAt - 10 * 60_000;
    for (;;) {
      now += BELL_BATCH_SECONDS * 1000;
      packets = Math.min(20, packets + BELL_BATCH_SIZE);
      chained += 1;
      if (!continueBellBatch({
        status: "partial",
        ran: true,
        packetsDone: packets,
        previousPackets: previous,
        watchlist: 20,
        now,
        bellAt,
        chained,
        maxChain: bellChainLimit(20, BELL_BATCH_SIZE),
      })) break;
      previous = packets;
    }
    expect(packets).toBe(20);
    expect(now).toBeLessThan(bellAt);
    expect(chained).toBe(bellChainLimit(20, BELL_BATCH_SIZE));
  });

  it("does not chain a batch that adds no pairs or starts after the bell", () => {
    const bellAt = Date.parse("2026-12-18T08:00:00.000Z");
    expect(continueBellBatch({
      status: "partial", ran: true, packetsDone: 12, previousPackets: 12, watchlist: 20,
      now: bellAt - 60_000, bellAt, chained: 4, maxChain: 7,
    })).toBe(false);
    expect(continueBellBatch({
      status: "partial", ran: true, packetsDone: 12, previousPackets: 9, watchlist: 20,
      now: bellAt, bellAt, chained: 4, maxChain: 7,
    })).toBe(false);
    expect(continueBellBatch({
      status: "complete", ran: true, packetsDone: 20, previousPackets: 18, watchlist: 20,
      now: bellAt - 60_000, bellAt, chained: 7, maxChain: 7,
    })).toBe(false);
  });

  it("forces every stalled stage to a verdict when a cycle closes", () => {
    expect(cycleHasUndecidedStage(emptyStages())).toBe(true);
    const at = "2026-12-18T08:20:00.000Z";
    const closed = forceStalledStageVerdicts(emptyStages(), at);
    expect(cycleHasUndecidedStage(closed)).toBe(false);
    expect(closed.research.status).toBe("failed");
    expect(closed.chief_of_staff.status).toBe("failed");
    expect(closed.muse.status).toBe("not_applicable");
    expect(closed.research.completed_at).toBe(at);
    const kept = forceStalledStageVerdicts({
      ...emptyStages(),
      research: { status: "completed", started_at: at, completed_at: at, summary: "Research read 20 pairs.", metrics: {} },
    }, at);
    expect(kept.research.status).toBe("completed");
    expect(kept.research.summary).toBe("Research read 20 pairs.");
    expect(kept.fact_check.status).toBe("failed");
    expect(emptyScanFacts().pairsRead).toBe(0);
  });

  it("keeps the lead-minute schedule on the shared wake and off the desk cron", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0084_bell_lead_minute_wakes.sql", import.meta.url), "utf8");
    expect(sql).toContain("'50-59 6,7 * * *'");
    expect(sql).toContain("'20-29 13,14 * * *'");
    expect(sql).toContain("/api/public/cron/bell-scans");
    expect(sql).not.toContain("temp-agency-desk-runs");
    expect(sql).not.toContain("*/5 * * * *");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(journal).toContain("0080_agent_registration");
    expect(journal).toContain("0081_agent_trading_commission");
    expect(journal).toContain("0082_employee_card_live_updates");
    expect(journal).toContain("0083_agent_adapter_registration");
    expect(journal).toContain("0084_bell_lead_minute_wakes");
    expect(journal).not.toContain("0083_bell_lead_minute_wakes");
    const server = readFileSync(new URL("../../lib/bell-run.server.ts", import.meta.url), "utf8");
    expect(server).toContain("continueBellBatch");
    expect(server).toContain("forceStalledStageVerdicts");
    expect(server).toContain("drainBellLead");
    const route = readFileSync(new URL("../../routes/api/public/cron/bell-scans.ts", import.meta.url), "utf8");
    expect(route).toContain("wakeBellScan");
    expect(route).toContain("cronAllowed");
    expect(route).not.toContain("runThinkTankCycleIfDue");
  });
});
