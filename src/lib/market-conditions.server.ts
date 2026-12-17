import { disconfirmScan } from "@/domain/scan-fact-check";
import { scanIdea } from "@/domain/trade-idea-adapters";
import { activeBellScan, offeringWindow } from "@/domain/bell-scans";
import { bookMid, fromKrakenBook } from "@/domain/book-depth";
import {
  emptyScanFacts,
  storedSlotResult,
  type ClearedSetup,
  type ScanStageFacts,
  type StoredPairGate,
} from "@/domain/bell-pipeline";
import { housePositionSizing } from "@/domain/house-sizing";
import { factCheckIndependentPrice, qcGatesOffering } from "@/domain/pipeline-roles";
import { confluence } from "@/domain/market-confluence";
import { marketOverlays } from "@/domain/market-overlays";
import { runSlot } from "@/domain/market-conditions";
import { projectLiquidationClusters } from "@/domain/liquidation-clusters";
import {
  applyResearcherGate,
  buildResearcherPacket,
  type ResearcherCycleInput,
  type ResearcherPacket,
} from "@/domain/researcher-packet";
import { buildPairAnalysis, type PairAnalysis } from "@/domain/review-suite";
import { applyQc, factCheckScan, gradeDeepCheck, qcScan } from "@/domain/scan-pipeline";
import { evaluateChecklist, recomputeChecklistAfterPriceCorrection, type ScanChecklist } from "@/domain/scan-checklist";
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { thinnerBookQuoteUsd } from "@/domain/kraken-public";
import { WATCHLIST } from "@/domain/scan-watchlist";
import { readIndependentSpot } from "@/lib/independent-spot.server";
import { notify } from "@/lib/notify.server";
import { collectScan, type PairReading } from "@/lib/scan-collect.server";
import { internFeedCheck, usableTimeframes, type InternFeedCheck } from "@/domain/intern";
import { refreshScanSnapshots, syncKnowledgeTopics } from "@/lib/knowledge-base.server";
import {
  readFailurePatterns,
  readPreviousQc,
  writeScanFlags,
  writeScanPackets,
} from "@/lib/scan-research.server";

type ScanOptions = {
  force?: boolean;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  gapMs?: number;
  /** 4-hour boundary the Think Tank cycle opened 5 minutes prior. */
  slot?: string;
  /** Bounded work for a bell attempt; stored rows resume on the next wake. */
  maxPairs?: number;
};
type ScanResult = {
  ran: boolean;
  slot: string;
  errors: string[];
  offline: string[];
  complete: boolean;
  facts: ScanStageFacts;
};

/**
 * One scan run. The Intern pulls the Kraken top 20 and the Robinhood top 10
 * stocks and ETFs in parallel and checks freshness before the Researcher
 * reads anything. The result, `complete` included, describes the Kraken
 * scan only: the stock feed never holds the bell or fails a cycle. Never
 * places, proposes or cancels anything.
 */
export async function runMarketConditions(now = Date.now(), opts: ScanOptions = {}): Promise<ScanResult> {
  const slot = opts.slot ?? runSlot(now);
  const runId = opts.force ? `${slot}#manual-${now}` : slot;
  const [kraken, equity] = await Promise.allSettled([
    runKrakenScan(now, opts, slot, runId),
    import("@/lib/intern.server").then(({ runInternEquityFeed }) =>
      runInternEquityFeed(runId, { ...(opts.fetch ? { fetch: opts.fetch } : {}), ...(opts.nowFn ? { nowFn: opts.nowFn } : {}) }),
    ),
  ]);
  if (equity.status === "rejected") console.error("[intern] stock feed failed", messageOf(equity.reason));
  else if (equity.value.errors.length) console.error("[intern] stock feed", equity.value.errors.join("; "));
  if (kraken.status === "rejected") throw kraken.reason;
  return kraken.value;
}

/**
 * The Intern's freshness gate on one Kraken reading.
 * A stale 4h base is withheld. A flagged quote or secondary bar is handed
 * over empty, so the Researcher reads n/a and never the raw stale value.
 */
export function gateKrakenReading(raw: PairReading, now: number): { reading: PairReading; check: InternFeedCheck } {
  const hasQuote = raw.input !== null && raw.input.bid !== null && raw.input.ask !== null;
  const feed = {
    venue: "kraken" as const,
    asset: raw.asset,
    now,
    unavailable: raw.unavailable || !raw.input,
    error: raw.error,
    quoteAt: hasQuote ? (raw.provenance?.tickerReadAt ?? null) : null,
    candleCloses: raw.provenance?.candleCloses ?? { "4h": null, "1h": null, "1d": null },
  };
  const check = internFeedCheck(feed);
  if (check.state === "withheld" || (check.state === "unavailable" && raw.input)) {
    return {
      check,
      reading: {
        asset: raw.asset, altname: raw.altname, name: raw.name, pairKey: raw.pairKey, unavailable: true,
        error: check.notes.join(" "), input: null, checklist: null, bookQuoteUsd: null, book: null, futuresState: raw.futuresState,
      },
    };
  }
  if (check.state !== "flagged" || !raw.input) return { reading: raw, check };
  const usable = usableTimeframes(feed);
  const input = {
    ...raw.input,
    bars1h: usable["1h"] ? raw.input.bars1h : [],
    bars1d: usable["1d"] ? raw.input.bars1d : [],
    bid: check.quoteUsable ? raw.input.bid : null,
    ask: check.quoteUsable ? raw.input.ask : null,
  };
  const checklist = evaluateChecklist(input);
  return {
    check,
    reading: {
      ...raw,
      input,
      checklist,
      book: check.quoteUsable ? raw.book : null,
      bookQuoteUsd: check.quoteUsable ? raw.bookQuoteUsd : null,
    },
  };
}

/**
 * Public Kraken read for the 20-pair watchlist. One 4h slot, paced calls,
 * and a failed pair becomes an unavailable row. Stores the admin reading,
 * the Think Tank packet, the Chief of Staff grade and the knowledge-base
 * snapshot. Never places, proposes or cancels anything.
 */
async function runKrakenScan(now: number, opts: ScanOptions, slot: string, runId: string): Promise<ScanResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const have = new Set<string>();
  if (!opts.force) {
    const { data, error } = await supabaseAdmin
      .from("market_conditions")
      .select("asset")
      .eq("run_id", runId);
    if (error) return { ran: false, slot, errors: [error.message], offline: [], complete: false, facts: emptyScanFacts() };
    for (const row of data ?? []) have.add(row.asset);
  }
  let storedGates: StoredPairGate[] = [];
  try {
    storedGates = await loadPairGates(runId);
  } catch (error) {
    return { ran: false, slot, errors: [messageOf(error)], offline: [], complete: false, facts: emptyScanFacts() };
  }
  const watchlist = WATCHLIST.map((pair) => pair.asset);
  const before = storedSlotResult(watchlist, [...have], storedGates);
  if (!opts.force && before.complete) {
    return { ran: false, slot, errors: [], offline: [], complete: true, facts: before.facts };
  }
  const pending = opts.force ? [...WATCHLIST] : WATCHLIST.filter((pair) => before.todo.includes(pair.asset));
  const todo = opts.maxPairs ? pending.slice(0, Math.max(1, opts.maxPairs)) : pending;
  const errors: string[] = [];
  const topicSync = await syncKnowledgeTopics().catch(messageOf);
  if (typeof topicSync === "string") errors.push(topicSync);
  const assets = todo.map((pair) => pair.asset);
  const [previous, patterns] = await Promise.all([
    readPreviousQc(assets).catch((error: unknown) => {
      errors.push(messageOf(error));
      return new Map<
        string,
        { status: "passed" | "failed_recheck" | "retired"; recheckFails: number }
      >();
    }),
    readFailurePatterns(assets).catch((error: unknown) => {
      errors.push(messageOf(error));
      return new Map<string, string>();
    }),
  ]);
  let saved = 0;
  const wrote = new Set<string>();
  const review = await loadReviewContext(opts.fetch).catch(() => null);
  const { readResearcherCycle } = await import("@/lib/researcher-cycle.server");
  const publicCycle = await readResearcherCycle(opts.fetch).catch(() => null);
  let btcDaily: number[] | null = null;
  let btcCloses: number[] = [];
  const internChecks: InternFeedCheck[] = [];
  const collected = await collectScan({
    pairs: todo,
    ...(opts.fetch ? { fetchImpl: opts.fetch } : {}),
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    ...(opts.nowFn ? { now: opts.nowFn } : {}),
    ...(opts.gapMs !== undefined ? { gapMs: opts.gapMs } : {}),
    onReading: async (raw) => {
      const { reading, check: internCheck } = gateKrakenReading(raw, (opts.nowFn ?? Date.now)());
      internChecks.push(internCheck);
      if (reading.asset === "BTC" && reading.input)
        btcDaily = reading.input.bars1d.map((bar) => bar.close);
      const independent =
        reading.checklist && !reading.unavailable
          ? await readIndependentSpot(reading.asset, opts.fetch).catch(() => null)
          : null;
      const published = publish(
        reading,
        previous.get(reading.asset) ?? null,
        patterns.get(reading.asset) ?? "",
        {
          observedAt: new Date((opts.nowFn ?? Date.now)()).toISOString(),
          cycle: {
            fearGreed: publicCycle?.fearGreed ?? null,
            btcDominance: publicCycle?.btcDominance ?? null,
            stablecoins: publicCycle?.stablecoins ?? null,
            btcDailyCloses: btcDaily,
          },
        },
        independent,
      );
      const analysis = review ? analysisOf(reading, review, btcCloses) : null;
      if (reading.asset === "BTC" && reading.input)
        btcCloses = reading.input.bars4h.map((bar) => bar.close);
      if (analysis)
        await rememberReading(reading, analysis).catch((error: unknown) =>
          errors.push(messageOf(error)),
        );
      if (reading.checklist) {
        const observedAt = new Date((opts.nowFn ?? Date.now)()).toISOString();
        const bell = activeBellScan(now);
        const expiresAt = runId.includes("@")
          ? offeringWindow(bell.session, bell.bellAt).end
          : new Date(now + 4 * 60 * 60_000).toISOString();
        const idea = scanIdea({ slot: runId, instrument: reading.altname, checklist: reading.checklist,
          observedAt, expiresAt,
          evidence: [{ source: "Kraken public OHLC/Ticker/Depth", observedAt, indicator: "scan provenance",
            value: reading.provenance ?? null, timeframe: "4h", calculation: "Closed OHLC bars; ticker compared with depth." }],
          validation: [{ check: "researcher", passed: published.research.verdict === "pass", detail: published.research.failReasons.join("; ") },
            { check: "fact_checker", passed: published.packet.fact_check_status === "passed", detail: "Recomputed gates, data freshness and disconfirming book/trend checks." }],
        });
        if (idea) {
          const { recordTradeIdea } = await import("@/lib/trade-idea.server");
          await recordTradeIdea(idea, now);
        }
      }
      const checklist = published.checklist;
      // Persist the mandatory packet before counting this asset as durable progress.
      await writeScanPackets([{ ...published.packet, run_id: runId, setup: checklist?.setup ?? false,
        checklist: analysis ? { ...(published.packet.checklist as object), analysis } : published.packet.checklist }]);
      const { error } = await supabaseAdmin
        .from("market_conditions")
        .upsert([withIntern(marketRow(runId, reading, published.checklist, analysis, published.research), internCheck)], {
          onConflict: "run_id,asset",
          ignoreDuplicates: true,
        });
      if (error) {
        errors.push(error.message);
        return;
      }
      const cleared = clearedSetupOf(reading.asset, reading.altname, published);
      const gate: StoredPairGate = {
        asset: reading.asset,
        pair: reading.altname,
        researchRan: true,
        fact: published.gate?.fact ?? null,
        qc: published.gate?.qc ?? null,
        internRan: true,
        sizingApplied: cleared !== null && published.checklist?.price !== null && published.checklist?.invalidation !== null,
        cleared,
      };
      const gateError = await savePairGate(runId, gate);
      if (gateError) {
        errors.push(gateError);
        return;
      }
      saved += 1;
      wrote.add(reading.asset);
      const side = await Promise.all([
        checklist
          ? refreshScanSnapshots([snapshotOf(runId, reading, checklist)]).catch(messageOf)
          : Promise.resolve(null),
        published.grade.ran && published.grade.severity && published.grade.problems.length
          ? writeScanFlags([
              {
                asset: reading.asset,
                runId,
                severity: published.grade.severity,
                problems: published.grade.problems,
              },
            ]).catch(messageOf)
          : Promise.resolve(null),
      ]);
      for (const failure of side) if (typeof failure === "string") errors.push(failure);
    },
  });
  errors.push(...collected.errors);
  if (internChecks.length) {
    const { saveInternReport } = await import("@/lib/intern.server");
    await saveInternReport(runId, "kraken", internChecks, collected.errors, new Date((opts.nowFn ?? Date.now)()).toISOString())
      .catch((error: unknown) => errors.push(messageOf(error)));
  }
  let facts = emptyScanFacts();
  let complete = false;
  try {
    const after = storedSlotResult(watchlist, [...have, ...wrote], await loadPairGates(runId));
    facts = after.facts;
    complete = after.complete;
  } catch (error) {
    errors.push(messageOf(error));
    return { ran: saved > 0, slot, errors, offline: collected.offline, complete: false, facts };
  }
  if (saved === 0) return { ran: false, slot, errors, offline: collected.offline, complete: false, facts };

  if (complete) {
    const { data } = await supabaseAdmin
      .from("market_conditions")
      .select("asset,lean")
      .eq("run_id", runId);
    const setups = (data ?? []).filter((row) => row.lean === "long" || row.lean === "short");
    const summary = setups.length
      ? setups
          .map((row) => `${row.asset} ${row.lean === "long" ? "LEAN LONG" : "LEAN SHORT"}`)
          .join(", ")
      : "No setups this run.";
    const { adminAndSuperAdminUserIds } = await import("@/lib/admin.server");
    for (const adminId of await adminAndSuperAdminUserIds()) {
      await notify(adminId, {
        event: { kind: "market_conditions" },
        title: "Market conditions updated (NFA)",
        body: summary,
        link: "/strategy/signals#market-conditions",
        dedupeKey: `market:${runId}`,
      });
    }
  }
  return { ran: true, slot, errors, offline: collected.offline, complete, facts };
}

function clearedSetupOf(
  asset: string,
  pair: string,
  published: {
    gate: { fact: string; qc: string } | null;
    research: { verdict: string | null; failReasons: readonly string[] };
    checklist: ScanChecklist | null;
  },
): ClearedSetup | null {
  if (published.gate?.qc !== "pass" || published.research.verdict !== "pass" || !published.checklist?.setup) return null;
  return {
    findingKey: `top20:${asset}`,
    title: `${asset} ${published.checklist.lean}`,
    rationale: published.research.failReasons.join(" ") || published.checklist.reason,
    asset,
    pair,
    price: published.checklist.price,
    stop: published.checklist.invalidation,
    target: published.checklist.target,
  };
}

async function loadPairGates(slotKey: string): Promise<StoredPairGate[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("bell_pair_gates")
    .select("asset,pair,research_ran,fact_action,qc_verdict,intern_ran,sizing_applied,cleared")
    .eq("slot_key", slotKey);
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) => {
    const gate = parseStoredGate(row);
    return gate ? [gate] : [];
  });
}

async function savePairGate(slotKey: string, gate: StoredPairGate): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("bell_pair_gates").upsert(
    {
      slot_key: slotKey,
      asset: gate.asset,
      pair: gate.pair,
      research_ran: gate.researchRan,
      fact_action: gate.fact,
      qc_verdict: gate.qc,
      intern_ran: gate.internRan,
      sizing_applied: gate.sizingApplied,
      cleared: gate.cleared === null ? null : JSON.parse(JSON.stringify(gate.cleared)),
      recorded_at: new Date().toISOString(),
    },
    { onConflict: "slot_key,asset" },
  );
  return error ? error.message : null;
}

function parseStoredGate(value: unknown): StoredPairGate | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const asset = typeof row["asset"] === "string" ? row["asset"] : "";
  const pair = typeof row["pair"] === "string" ? row["pair"] : "";
  if (!asset || !pair) return null;
  const fact = row["fact_action"];
  const qc = row["qc_verdict"];
  return {
    asset,
    pair,
    researchRan: row["research_ran"] === true,
    fact: fact === "keep" || fact === "correct" || fact === "unverified" ? fact : null,
    qc: qc === "pass" || qc === "fail" ? qc : null,
    internRan: row["intern_ran"] === true,
    sizingApplied: row["sizing_applied"] === true,
    cleared: parseCleared(row["cleared"]),
  };
}

function parseCleared(value: unknown): ClearedSetup | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const findingKey = typeof row["findingKey"] === "string" ? row["findingKey"] : "";
  const title = typeof row["title"] === "string" ? row["title"] : "";
  const rationale = typeof row["rationale"] === "string" ? row["rationale"] : "";
  const asset = typeof row["asset"] === "string" ? row["asset"] : "";
  const pair = typeof row["pair"] === "string" ? row["pair"] : "";
  if (!findingKey || !title || !asset || !pair) return null;
  const num = (item: unknown) => (typeof item === "number" && Number.isFinite(item) ? item : null);
  return {
    findingKey,
    title,
    rationale,
    asset,
    pair,
    price: num(row["price"]),
    stop: num(row["stop"]),
    target: num(row["target"]),
  };
}

function publish(
  reading: PairReading,
  previous: { status: "passed" | "failed_recheck" | "retired"; recheckFails: number } | null,
  failurePatterns: string,
  research: { observedAt: string; cycle: ResearcherCycleInput },
  independent: { readonly price: number; readonly source: string } | null,
) {
  if (reading.unavailable || !reading.input || !reading.checklist) {
    const packetResearch = researcherPacketFor(reading, null, research);
    return {
      checklist: null as ScanChecklist | null,
      packet: packetRow(
        reading,
        "blocked",
        "waiting",
        "passed",
        previous?.recheckFails ?? 0,
        null,
        packetResearch,
      ),
      research: packetResearch,
      grade: {
        ran: false,
        problems: [] as string[],
        severity: null,
        pausesStrategy: false as const,
      },
      gate: null,
    };
  }
  const recomputed = factCheckScan(reading.input, reading.checklist);
  const contrary = disconfirmScan({ checklist: reading.checklist, now: Date.parse(research.observedAt),
    provenance: reading.provenance ?? null, bookBid: reading.book?.bids[0]?.price ?? null, bookAsk: reading.book?.asks[0]?.price ?? null });
  const fact = { status: recomputed.status === "passed" && contrary.status === "passed" ? "passed" as const : "blocked" as const,
    reasons: [...recomputed.reasons, ...contrary.reasons] };
  const independence = factCheckIndependentPrice({
    recorded: reading.checklist.price,
    independent: independent?.price ?? null,
    independentSource: independent?.source ?? null,
  });
  let checklist = reading.checklist;
  if (independence.action === "correct" && independence.correctedPrice !== null) {
    checklist = recomputeChecklistAfterPriceCorrection(
      checklist,
      independence.correctedPrice,
      independence.source ?? "independent source",
    );
  }
  const qc = qcScan(fact, previous?.recheckFails ?? 0, previous?.status ?? null);
  const judged = qcGatesOffering({
    fact: independence.action,
    sameSourceBlocked: fact.status !== "passed",
    qcPassed: qc.status === "passed",
  });
  checklist = applyQc(checklist, judged.verdict === "fail" && qc.status === "passed" ? { status: "failed_recheck", recheckFails: qc.recheckFails } : qc);
  const alignment = (id: "alignment_1h" | "alignment_1d") =>
    reading.checklist?.checks.find((check) => check.id === id)?.state ?? "na";
  const grade = gradeDeepCheck({
    basePassed: reading.checklist.basePassed,
    alignment1h:
      alignment("alignment_1h") === "fail"
        ? "fail"
        : alignment("alignment_1h") === "pass"
          ? "pass"
          : "na",
    alignment1d:
      alignment("alignment_1d") === "fail"
        ? "fail"
        : alignment("alignment_1d") === "pass"
          ? "pass"
          : "na",
    bookQuoteUsd: reading.bookQuoteUsd,
    futures: reading.futuresState,
    failurePatterns,
  });
  const packetResearch = researcherPacketFor(reading, checklist, research);
  const gated = applyResearcherGate(checklist, packetResearch);
  return {
    checklist: gated,
    packet: packetRow(
      reading,
      "passed",
      independence.action === "unverified" ? "blocked" : fact.status === "passed" ? "passed" : "blocked",
      judged.verdict === "fail" ? "failed_recheck" : qc.status,
      qc.recheckFails,
      grade,
      packetResearch,
    ),
    research: packetResearch,
    grade,
    gate: { fact: independence.action, qc: judged.verdict },
  };
}

function packetRow(
  reading: PairReading,
  researcher: string,
  fact: string,
  qc: string,
  fails: number,
  grade: { ran: boolean; problems: readonly string[]; severity: string | null } | null,
  research: ResearcherPacket,
) {
  return {
    asset: reading.asset,
    pair: reading.altname,
    researcher_status:
      researcher === "blocked" ? "blocked" : research.verdict === "fail" ? "failed" : researcher,
    fact_check_status: fact,
    qc_status: qc,
    qc_recheck_fails: fails,
    base_passed: reading.checklist?.basePassed ?? false,
    setup: research.verdict === "pass",
    checklist: reading.checklist
      ? {
          checks: reading.checklist.checks,
          provenance: reading.provenance ?? null,
          reason:
            research.verdict === "fail"
              ? `FAIL: ${research.failReasons.join(" ")}`
              : reading.checklist.reason,
          researcher: research,
        }
      : { error: reading.error, researcher: research },
    indicator_readings: research.fields,

    setup_report: {
      standardId: research.standardId,
      qualifyingSetup: research.qualifyingSetup,
      verdict: research.verdict,
      incomplete: research.incomplete,
      failReasons: research.failReasons,
      disposition: research.disposition,
      items: research.report,
    },
    deep_check: grade,
  };
}

function researcherPacketFor(
  reading: PairReading,
  checklist: ScanChecklist | null,
  research: { observedAt: string; cycle: ResearcherCycleInput },
): ResearcherPacket {
  const futures = reading.input?.futures ?? (reading.futuresState === "na" ? "na" : "unavailable");
  return buildResearcherPacket({
    asset: reading.asset,
    pair: reading.altname,
    timeframe: "4h",
    observedAt: research.observedAt,
    price: checklist?.price ?? null,
    lean: checklist?.lean ?? "no_trade",
    confidence: checklist?.confidence ?? null,
    bars: reading.input?.bars4h ?? [],
    dailyCloses: reading.input?.bars1d.map((bar) => bar.close) ?? [],
    book: reading.book,
    bookQuoteUsd: reading.bookQuoteUsd,
    futures,
    entryIdea: checklist?.entryIdea ?? null,
    invalidation: checklist?.invalidation ?? null,
    target: checklist?.target ?? null,
    makerRatio: checklist?.makerRatio ?? null,
    takerRatio: checklist?.takerRatio ?? null,
    setup: checklist?.setup ?? false,
    reason: checklist?.reason ?? reading.error ?? "No qualifying setup",
    positionSizing: housePositionSizing({
      price: checklist?.price ?? null,
      stop: checklist?.invalidation ?? null,
    }),
    coinglassVerified: false,
    cycle: research.cycle,
  });
}

function marketRow(
  runId: string,
  reading: PairReading,
  published: ScanChecklist | null,
  analysis: PairAnalysis | null,
  research: ResearcherPacket,
) {
  if (!published || reading.unavailable) {
    return {
      run_id: runId,
      asset: reading.asset,
      price: null,
      lean: "no_trade" as const,
      confidence: "low" as const,
      entry_idea: null,
      invalidation: null,
      indicators: {
        rsi14: null,
        ema20: null,
        ema50: null,
        trend: "unknown",
        volumeRatio: null,
        pair: reading.altname,
        pairKey: reading.pairKey,
        name: reading.name,
        unavailable: true,
        error: reading.error,
        checklist: { setup: false, basePassed: false, checks: [] },
        analysis,
        researcher: research,
      },
      reason: `Unavailable: ${reading.error ?? "Kraken public data was not read."}`,
    };
  }
  const bars = reading.input?.bars4h ?? [];
  return {
    run_id: runId,
    asset: reading.asset,
    price: published.price,
    lean: published.lean,
    confidence: published.confidence,
    entry_idea: published.entryIdea,
    invalidation: published.invalidation,
    indicators: JSON.parse(
      JSON.stringify({
        ...published.indicators,
        confluence: confluence(bars),
        overlays: marketOverlays(bars),
        pair: reading.altname,
        pairKey: reading.pairKey,
        name: reading.name,
        unavailable: false,
        checklist: {
          setup: published.setup,
          basePassed: published.basePassed,
          checks: published.checks,
          spreadPct: published.spreadPct,
          makerRatio: published.makerRatio,
          takerRatio: published.takerRatio,
          target: published.target,
        },
        analysis,
        researcher: research,
      }),
    ),
    reason: published.reason,
  };
}

/** Records what the Intern found on the row itself, so the reading shows why a value is missing. */
function withIntern<T extends { indicators: object }>(row: T, check: InternFeedCheck): T {
  return { ...row, indicators: { ...row.indicators, intern: { state: check.state, notes: check.notes } } };
}

function snapshotOf(runId: string, reading: PairReading, published: ScanChecklist) {
  const futures =
    reading.input && typeof reading.input.futures === "object" ? reading.input.futures : null;
  return {
    run_id: runId,
    asset: reading.asset,
    pair: reading.altname,
    price: published.price,
    bid: reading.input?.bid ?? null,
    ask: reading.input?.ask ?? null,
    spread_pct: published.spreadPct,
    payload: {
      lean: published.lean,
      basePassed: published.basePassed,
      setup: published.setup,
      futures,
      bookQuoteUsd: reading.bookQuoteUsd,
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ReviewContext {
  readonly gaps: import("@/domain/cme-gaps").CmeGap[];
  readonly snapshots: Map<string, import("@/domain/book-depth").DepthSnapshot[]>;
  readonly cot: {
    BTC: import("@/domain/cot-positioning").CotPrint[];
    ETH: import("@/domain/cot-positioning").CotPrint[];
  };
  readonly coinglass: import("@/domain/liquidation-clusters").ClusterRead | null;
}

async function loadReviewContext(fetchImpl?: typeof fetch): Promise<ReviewContext> {
  const { loadStoredSuite, saveCmeGaps, saveCot } = await import("@/lib/analysis-store.server");
  const { loadPublicSuite } = await import("@/lib/analysis-public.server");
  const [stored, pub] = await Promise.all([
    loadStoredSuite(),
    loadPublicSuite(fetchImpl).catch(() => null),
  ]);
  if (pub?.gaps.length) await saveCmeGaps(pub.gaps).catch(() => undefined);
  if (pub?.cot.BTC.length) await saveCot("BTC", pub.cot.BTC).catch(() => undefined);
  if (pub?.cot.ETH.length) await saveCot("ETH", pub.cot.ETH).catch(() => undefined);
  return {
    gaps: pub?.gaps.length ? pub.gaps : stored.gaps,
    snapshots: stored.snapshots,
    cot: pub && (pub.cot.BTC.length || pub.cot.ETH.length) ? pub.cot : stored.cot,
    coinglass: pub?.coinglass ?? null,
  };
}

function analysisOf(
  reading: import("@/lib/scan-collect.server").PairReading,
  ctx: ReviewContext,
  btcCloses: readonly number[],
): PairAnalysis | null {
  if (!reading.input || reading.unavailable || !reading.checklist) return null;
  const book = fromKrakenBook(reading.book);
  const futures = reading.input.futures;
  const recorded = typeof futures === "object" ? futures : null;
  const projection = projectLiquidationClusters({
    prices: reading.input.bars4h.map((bar) => bar.close),
    openInterest: recorded?.openInterest ?? null,
    fundingRate: recorded?.fundingRate ?? null,
  });
  const direction =
    reading.checklist.baseLean === "long" || reading.checklist.baseLean === "short"
      ? reading.checklist.baseLean
      : null;
  return buildPairAnalysis({
    asset: reading.asset,
    price: reading.checklist.price,
    direction,
    bars: reading.input.bars4h,
    btcCloses,
    bid: reading.input.bid,
    ask: reading.input.ask,
    book,
    thinBookUsd: book
      ? thinnerBookQuoteUsd(book, SCAN_CHECKLIST.deepCheck.depthLevels)
      : reading.bookQuoteUsd,
    snapshots: ctx.snapshots.get(reading.asset) ?? [],
    futures,
    gaps: ctx.gaps,
    cotPrints: reading.asset === "ETH" ? ctx.cot.ETH : reading.asset === "BTC" ? ctx.cot.BTC : [],
    liquidation: reading.asset === "BTC" && ctx.coinglass ? ctx.coinglass : projection,
    entry: reading.checklist.price,
    stop: reading.checklist.invalidation,
    target: reading.checklist.target,
  });
}

async function rememberReading(
  reading: import("@/lib/scan-collect.server").PairReading,
  analysis: PairAnalysis,
): Promise<void> {
  const { saveDepthSnapshot, saveSpread } = await import("@/lib/analysis-store.server");
  const book = fromKrakenBook(reading.book);
  const mid = book ? bookMid(book) : null;
  if (book && mid !== null) {
    await saveDepthSnapshot(reading.asset, reading.altname, {
      at: Date.now(),
      mid,
      bids: book.bids,
      asks: book.asks,
    });
  }
  if (analysis.book.spreadPct !== null) await saveSpread(reading.asset, analysis.book.spreadPct);
}

/** The newest scan run's rows as plain values. Public market data; callers gate who may read it. */
export async function latestMarketConditionRows(): Promise<import("@/lib/market-conditions.functions").MarketConditionRow[]> {
  type Row = import("@/lib/market-conditions.functions").MarketConditionRow;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: last } = await supabaseAdmin.from("market_conditions").select("run_id").order("created_at", { ascending: false }).limit(1);
  const runId = last?.[0]?.run_id;
  if (!runId) return [];
  const { data } = await supabaseAdmin.from("market_conditions").select("*").eq("run_id", runId).order("asset");
  return (data ?? []).map((r) => ({
    asset: r.asset,
    createdAt: r.created_at,
    price: r.price === null ? null : Number(r.price),
    lean: r.lean as Row["lean"],
    confidence: r.confidence as Row["confidence"],
    entryIdea: r.entry_idea,
    invalidation: r.invalidation === null ? null : Number(r.invalidation),
    indicators: r.indicators as unknown as Row["indicators"],
    reason: r.reason,
  }));
}
