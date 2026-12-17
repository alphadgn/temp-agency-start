import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  assembleBellStages,
  assembleFactsFromPairGates,
  emptyScanFacts,
  storedSlotResult,
  type ClearedSetup,
  type StoredPairGate,
} from "@/domain/bell-pipeline";
import { BELL_BATCH_SIZE } from "@/domain/bell-run";
import { closedTradeIdsInWindow, dedupePersonaEvidence, personaEvidenceFromCycle } from "@/domain/persona-benchmarks";
import { WATCHLIST } from "@/domain/scan-watchlist";

const at = "2026-12-14T07:51:00.000Z";

function gate(asset: string, cleared: ClearedSetup | null, extras: Partial<StoredPairGate> = {}): StoredPairGate {
  return {
    asset,
    pair: `${asset}USD`,
    researchRan: true,
    fact: cleared ? "keep" : "unverified",
    qc: cleared ? "pass" : "fail",
    internRan: true,
    sizingApplied: Boolean(cleared && cleared.price !== null && cleared.stop !== null),
    cleared,
    ...extras,
  };
}

describe("multi-batch bell gates", () => {
  it("keeps a setup cleared in batch 1 through the final batch and an all-stored resume", () => {
    const assets = WATCHLIST.map((pair) => pair.asset);
    expect(assets).toHaveLength(20);
    expect(BELL_BATCH_SIZE).toBe(3);
    const first = assets[0] ?? "";
    const cleared: ClearedSetup = {
      findingKey: `top20:${first}`,
      title: `${first} long`,
      rationale: "Cleared in batch 1.",
      asset: first,
      pair: "XBTUSD",
      price: 100,
      stop: 97,
      target: 120,
    };
    const batches: string[][] = [];
    for (let index = 0; index < assets.length; index += BELL_BATCH_SIZE) {
      batches.push(assets.slice(index, index + BELL_BATCH_SIZE));
    }
    expect(batches.length).toBeGreaterThan(1);
    expect(batches[0]).toContain(first);

    let stored: string[] = [];
    let gates: StoredPairGate[] = [];
    batches.forEach((batch, index) => {
      gates = [...gates, ...batch.map((asset) => gate(asset, asset === first ? cleared : null))];
      stored = [...stored, ...batch];
      const view = storedSlotResult(assets, stored, gates);
      expect(view.facts.cleared.map((setup) => setup.asset)).toEqual([first]);
      if (index < batches.length - 1) expect(view.complete).toBe(false);
    });

    const final = storedSlotResult(assets, stored, gates);
    expect(final.complete).toBe(true);
    expect(final.todo).toEqual([]);
    expect(final.facts.pairsRead).toBe(20);
    expect(final.facts.cleared.map((setup) => setup.findingKey)).toEqual([cleared.findingKey]);
    expect(final.facts.sizingApplied).toBe(true);
    expect(final.facts.internRan).toBe(true);
    const chief = assembleBellStages(at, final.facts);
    expect(chief.chiefPass).toBe(true);
    expect(chief.analystReviewed).toBe(true);
    expect(chief.stages.intern.status).toBe("completed");
    expect(chief.stages.chief_of_staff.summary).toContain("Chief pass");

    const resume = storedSlotResult(assets, assets, gates);
    expect(resume.complete).toBe(true);
    expect(resume.facts.researchRan).toBe(true);
    expect(resume.facts.cleared).toEqual(final.facts.cleared);
    expect(assembleBellStages(at, resume.facts).chiefPass).toBe(true);

    const noIntern = storedSlotResult(assets, assets, gates.map((row) => ({ ...row, internRan: false })));
    expect(noIntern.facts.internRan).toBe(false);
    expect(assembleBellStages(at, noIntern.facts).stages.intern.status).not.toBe("completed");

    const missingGates = storedSlotResult(assets, assets, []);
    expect(missingGates.complete).toBe(false);
    expect(missingGates.todo).toEqual(assets);
    expect(missingGates.facts).toEqual(emptyScanFacts());
    const quiet = assembleBellStages(at, missingGates.facts);
    expect(quiet.chiefPass).toBe(false);
    expect(quiet.stages.intern.status).not.toBe("completed");
    expect(quiet.stages.intern.completed_at).toBeNull();
  });

  it("does not treat a cleared setup as sizing or an analyst review", () => {
    const cleared: ClearedSetup = {
      findingKey: "top20:BTC",
      title: "BTC long",
      rationale: "Missing the stop.",
      asset: "BTC",
      pair: "XBTUSD",
      price: null,
      stop: null,
      target: null,
    };
    const facts = assembleFactsFromPairGates([gate("BTC", cleared, { sizingApplied: false })]);
    expect(facts.cleared).toHaveLength(1);
    expect(facts.sizingApplied).toBe(false);
    const stages = assembleBellStages(at, {
      ...emptyScanFacts(),
      researchRan: true,
      factChecked: 1,
      qcChecked: 1,
      cleared: [cleared],
    });
    expect(stages.chiefPass).toBe(true);
    expect(stages.analystReviewed).toBe(false);
    expect(stages.stages.senior_technical_analyst_1.status).toBe("failed");
  });
});

describe("persona evidence events", () => {
  const slot = "london@2026-12-14T08:00:00.000Z";
  const recordedAt = "2026-12-14T08:20:00.000Z";

  it("counts a closed trade only inside this cycle and dedupes repeated events", () => {
    expect(closedTradeIdsInWindow(
      [
        { id: "old", closedAt: "2026-11-01T00:00:00.000Z" },
        { id: "during", closedAt: "2026-12-14T07:55:00.000Z" },
        { id: "after", closedAt: "2026-12-14T09:00:00.000Z" },
        { id: "during", closedAt: "2026-12-14T07:55:00.000Z" },
      ],
      slot,
      recordedAt,
    )).toEqual(["during"]);

    const rows = personaEvidenceFromCycle(
      {
        researchRan: true,
        setupCleared: true,
        sizingApplied: false,
        chiefPassed: false,
        onTime: true,
        factRan: true,
        analystReviewed: false,
        qcRan: true,
        closedTradeIds: ["during", "during"],
      },
      recordedAt,
      slot,
    );
    expect(rows.map((row) => row.axis)).toEqual(["A1", "A2", "A5", "A6", "A7", "A9"]);
    expect(rows.find((row) => row.axis === "A1")?.eventKey).toBe("closed:during");
    expect(dedupePersonaEvidence([...rows, ...rows]).map((row) => row.eventKey)).toEqual(rows.map((row) => row.eventKey));
  });
});

describe("stored gate migration", () => {
  it("adds the pair-gate table and persona dedupe without colliding with 0079", () => {
    const scan = readFileSync(new URL("../../lib/market-conditions.server.ts", import.meta.url), "utf8");
    expect(scan).toContain("storedSlotResult");
    expect(scan).toContain("recomputeChecklistAfterPriceCorrection");
    expect(scan).not.toContain("complete: true, facts: emptyScanFacts()");
    const publish = scan.slice(scan.indexOf("function publish"), scan.indexOf("function packetRow"));
    const correctedAt = publish.indexOf("recomputeChecklistAfterPriceCorrection");
    expect(correctedAt).toBeGreaterThan(-1);
    expect(publish.indexOf("researcherPacketFor", correctedAt)).toBeGreaterThan(correctedAt);
    const offering = readFileSync(new URL("../../lib/bell-offering.server.ts", import.meta.url), "utf8");
    expect(offering).toContain('onConflict: "finding_key,slot_key"');
    expect(offering).toContain("ignoreDuplicates: true");
    const persona = readFileSync(new URL("../../lib/persona-benchmarks.server.ts", import.meta.url), "utf8");
    expect(persona).toContain('onConflict: "axis,event_key"');
    expect(persona).toContain("ignoreDuplicates: true");
    const sql = readFileSync(new URL("../../../drizzle/migrations/0080_bell_pair_gates_and_persona_dedupe.sql", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.bell_pair_gates");
    expect(sql).toContain("UNIQUE (slot_key, asset)");
    expect(sql).toContain("persona_benchmark_evidence_axis_event_key");
    expect(sql).toContain("bell_pair_gates_server_only");
    expect(sql).not.toContain("DROP TABLE");
    const journal = JSON.parse(readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { idx: number; when: number; tag: string }[];
    };
    const previous = journal.entries.find((entry) => entry.tag === "0079_offering_age_and_bell_schedule");
    const added = journal.entries.find((entry) => entry.tag === "0080_bell_pair_gates_and_persona_dedupe");
    expect(added?.idx).toBe(80);
    expect(added?.when).toBeGreaterThan(previous?.when ?? 0);
    expect(journal.entries.filter((entry) => entry.idx === 80)).toHaveLength(1);
  });
});
