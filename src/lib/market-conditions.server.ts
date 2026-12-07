import { confluence } from "@/domain/market-confluence";
import { marketOverlays } from "@/domain/market-overlays";
import { buildPairStructure, type PairStructureSummary } from "@/domain/review-structure";
import type { SignalReadings } from "@/domain/signals";
import { runSlot } from "@/domain/market-conditions";
import { applyQc, factCheckScan, gradeDeepCheck, qcScan } from "@/domain/scan-pipeline";
import type { ScanChecklist } from "@/domain/scan-checklist";
import { WATCHLIST } from "@/domain/scan-watchlist";
import { notify } from "@/lib/notify.server";
import { collectScan, type PairReading } from "@/lib/scan-collect.server";
import { refreshScanSnapshots, syncKnowledgeTopics } from "@/lib/knowledge-base.server";
import {
  readFailurePatterns,
  readPreviousQc,
  writeScanFlags,
  writeScanPackets,
} from "@/lib/scan-research.server";

/**
 * Public Kraken read for the 20-pair watchlist. One 4h slot, paced calls,
 * and a failed pair becomes an unavailable row. Stores the admin reading,
 * the Think Tank packet, the Chief of Staff grade and the knowledge-base
 * snapshot. Never places, proposes or cancels anything.
 */
export async function runMarketConditions(
  now = Date.now(),
  opts: {
    force?: boolean;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    nowFn?: () => number;
    gapMs?: number;
    /** 4-hour boundary the Think Tank cycle opened 5 minutes prior. */
    slot?: string;
  } = {},
): Promise<{ ran: boolean; slot: string; errors: string[]; offline: string[]; complete: boolean }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const slot = opts.slot ?? runSlot(now);
  const runId = opts.force ? `${slot}#manual-${now}` : slot;
  const have = new Set<string>();
  if (!opts.force) {
    const { data, error } = await supabaseAdmin
      .from("market_conditions")
      .select("asset")
      .eq("run_id", runId);
    if (error) return { ran: false, slot, errors: [error.message], offline: [], complete: false };
    for (const row of data ?? []) have.add(row.asset);
    if (WATCHLIST.every((pair) => have.has(pair.asset)))
      return { ran: false, slot, errors: [], offline: [], complete: true };
  }
  const todo = opts.force ? [...WATCHLIST] : WATCHLIST.filter((pair) => !have.has(pair.asset));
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
  const shared = await loadShared().catch(() => ({ gaps: [], cot: [], btcPrice: null as number | null }));
  let btcPrice = shared.btcPrice;
  const collected = await collectScan({
    pairs: todo,
    ...(opts.fetch ? { fetchImpl: opts.fetch } : {}),
    ...(opts.sleep ? { sleep: opts.sleep } : {}),
    ...(opts.nowFn ? { now: opts.nowFn } : {}),
    ...(opts.gapMs !== undefined ? { gapMs: opts.gapMs } : {}),
    onReading: async (reading) => {
      const published = publish(
        reading,
        previous.get(reading.asset) ?? null,
        patterns.get(reading.asset) ?? "",
      );
      if (reading.asset === "BTC" && published.checklist?.price) btcPrice = published.checklist.price;
      const structure = await structureFor(reading, published.checklist, shared.gaps, shared.cot, btcPrice).catch(() => null);
      const { error } = await supabaseAdmin
        .from("market_conditions")
        .upsert([marketRow(runId, reading, published.checklist, structure)], {
          onConflict: "run_id,asset",
          ignoreDuplicates: true,
        });
      if (error) {
        errors.push(error.message);
        return;
      }
      saved += 1;
      wrote.add(reading.asset);
      const checklist = published.checklist;
      const side = await Promise.all([
        writeScanPackets([
          { ...published.packet, run_id: runId, setup: checklist?.setup ?? false, checklist: { ...(published.packet.checklist as object), structure } },
        ]).catch(messageOf),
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
  if (saved === 0) return { ran: false, slot, errors, offline: collected.offline, complete: false };

  const covered = new Set<string>([...have, ...wrote]);
  const complete = WATCHLIST.every((pair) => covered.has(pair.asset));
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
        link: "/risk-review#market-conditions",
        dedupeKey: `market:${runId}`,
      });
    }
  }
  return { ran: true, slot, errors, offline: collected.offline, complete };
}

function publish(
  reading: PairReading,
  previous: { status: "passed" | "failed_recheck" | "retired"; recheckFails: number } | null,
  failurePatterns: string,
) {
  if (reading.unavailable || !reading.input || !reading.checklist) {
    return {
      checklist: null as ScanChecklist | null,
      packet: packetRow(reading, "blocked", "waiting", "passed", previous?.recheckFails ?? 0, null),
      grade: {
        ran: false,
        problems: [] as string[],
        severity: null,
        pausesStrategy: false as const,
      },
    };
  }
  const fact = factCheckScan(reading.input, reading.checklist);
  const qc = qcScan(fact, previous?.recheckFails ?? 0, previous?.status ?? null);
  const checklist = applyQc(reading.checklist, qc);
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
  return {
    checklist,
    packet: packetRow(
      reading,
      "passed",
      fact.status === "passed" ? "passed" : "blocked",
      qc.status,
      qc.recheckFails,
      grade,
    ),
    grade,
  };
}

function packetRow(
  reading: PairReading,
  researcher: string,
  fact: string,
  qc: string,
  fails: number,
  grade: { ran: boolean; problems: readonly string[]; severity: string | null } | null,
) {
  return {
    asset: reading.asset,
    pair: reading.altname,
    researcher_status: researcher,
    fact_check_status: fact,
    qc_status: qc,
    qc_recheck_fails: fails,
    base_passed: reading.checklist?.basePassed ?? false,
    setup: false,
    checklist: reading.checklist
      ? { checks: reading.checklist.checks, reason: reading.checklist.reason }
      : { error: reading.error },
    deep_check: grade,
  };
}

function marketRow(runId: string, reading: PairReading, published: ScanChecklist | null, structure: PairStructureSummary | null) {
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
        structure,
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
        structure,
      }),
    ),
    reason: published.reason,
  };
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

async function loadShared() {
  const { loadSharedStructure } = await import("@/lib/market-structure.server");
  return loadSharedStructure();
}

async function structureFor(
  reading: PairReading,
  published: ScanChecklist | null,
  gaps: import("@/domain/cme-gaps").CmeGap[],
  cot: import("@/domain/cot-positioning").CotObservation[],
  btcPrice: number | null,
): Promise<PairStructureSummary | null> {
  if (!reading.input) return null;
  const futures = typeof reading.input.futures === "object" ? reading.input.futures : null;
  const { loadDepthSnapshots, readCoinglassHeatmap, recordPairBook } = await import("@/lib/market-structure.server");
  const book = reading.book;
  if (book) await recordPairBook(reading.altname, book.bids, book.asks, reading.input.bid, reading.input.ask).catch(() => undefined);
  const [snapshots, readings, heatmap] = await Promise.all([
    loadDepthSnapshots(reading.altname).catch(() => []),
    readingsFor(reading.altname),
    readCoinglassHeatmap(reading.asset).catch(() => null),
  ]);
  const recent = reading.input.bars4h.slice(-12).map((bar) => bar.close);
  return buildPairStructure({
    pair: reading.altname,
    asset: reading.asset,
    price: published?.price ?? null,
    btcPrice: reading.asset === "BTC" ? published?.price ?? btcPrice : btcPrice,
    lean: published?.lean ?? "no_trade",
    bars4h: reading.input.bars4h,
    hourly: [],
    bid: reading.input.bid,
    ask: reading.input.ask,
    bids: book?.bids ?? [],
    asks: book?.asks ?? [],
    snapshots,
    invalidation: published?.invalidation ?? null,
    target: published?.target ?? null,
    makerRatio: published?.makerRatio ?? null,
    cmeGaps: gaps,
    fundingRate: futures?.fundingRate ?? null,
    fundingZ: null,
    openInterest: futures?.openInterest ?? null,
    oiQuadrant: null,
    basisBps: futures?.basisPct !== undefined && futures?.basisPct !== null ? futures.basisPct * 100 : null,
    recentPrices: recent,
    liquidation: heatmap,
    cotRows: cot,
    readings,
    bookQuoteUsd: reading.bookQuoteUsd,
  });
}

async function readingsFor(pair: string): Promise<SignalReadings> {
  try {
    const { readMarketSignal } = await import("@/lib/market-signals.server");
    const { thinkTankFilterIds } = await import("@/domain/confluence-filters");
    const now = Date.now();
    const out: Record<string, import("@/domain/signals").SignalReading> = {};
    for (const id of thinkTankFilterIds()) {
      out[id] = await readMarketSignal(id, pair, now).catch(() => ({ value: null, at: null, source: id, note: "not read this scan" }));
    }
    return out;
  } catch {
    return {};
  }
}
