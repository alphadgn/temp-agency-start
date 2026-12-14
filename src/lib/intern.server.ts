/**
 * The Intern's server work: pull the Robinhood top-10 stock and ETF feed
 * from Robinhood's public market data (no key, no account), check freshness,
 * hand what is usable to the Researcher's deterministic gates and store the
 * result. Also stores the Intern's feed report for each venue.
 *
 * Reads public data and writes research rows only. This module must never
 * import an order, paper, proposal or credential module (guarded by
 * intern-guard.test.ts). A stock row is never offered, armed or traded here.
 */
import { EQUITY_BASELINE, ROBINHOOD_WATCHLIST, type EquityWatch } from "@/domain/equity-watchlist";
import { judgeEquitySetup } from "@/domain/equity-scan";
import {
  internChecksFromStored,
  internFeedCheck,
  internFeedReport,
  mergeInternChecks,
  usableTimeframes,
  type InternFeedCheck,
  type InternFeedInput,
  type InternFeedReport,
  type InternVenue,
} from "@/domain/intern";
import { confluence } from "@/domain/market-confluence";
import { marketOverlays } from "@/domain/market-overlays";
import { applyResearcherGate } from "@/domain/researcher-packet";
import {
  closedDayBars,
  closedHourBars,
  lastBarEnd,
  parseEquityHistoricals,
  parseEquityQuotes,
  sessionBars4h,
} from "@/domain/robinhood-public";
import { evaluateChecklist, type ChecklistInput, type ScanChecklist } from "@/domain/scan-checklist";
import { windowReturn } from "@/domain/scan-indicators";
import { applyQc, factCheckScan, qcScan } from "@/domain/scan-pipeline";

const ROBINHOOD = "https://api.robinhood.com";
export const EQUITY_SOURCE = "Robinhood public market data (quotes and regular-session historicals)";
const HOUR = 60 * 60_000;

export interface EquityReading {
  readonly asset: string;
  readonly name: string;
  readonly check: InternFeedCheck;
  readonly input: ChecklistInput | null;
  /** After the Researcher gates, the fact-check recompute and QC. Null when the Intern withheld the asset. */
  readonly checklist: ScanChecklist | null;
  readonly verdict: "pass" | "fail" | null;
  readonly factCheck: "passed" | "blocked" | null;
  readonly provenance: { quotedAt: string | null; candleCloses: { "4h": string | null; "1h": string | null; "1d": string | null } };
}

async function readJson(url: string, fetchImpl: typeof fetch): Promise<{ json: unknown | null; error: string | null }> {
  try {
    const response = await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return { json: null, error: `HTTP ${response.status}` };
    const json: unknown = await response.json().catch(() => null);
    return json === null ? { json: null, error: "Response was not JSON." } : { json, error: null };
  } catch (error) {
    return { json: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Three public reads in parallel. A read that fails makes its values missing, never guessed. */
export async function collectEquityFeed(
  deps: { fetchImpl?: typeof fetch; now?: () => number; symbols?: readonly EquityWatch[] } = {},
): Promise<{ readings: EquityReading[]; errors: string[] }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowFn = deps.now ?? Date.now;
  const watch = deps.symbols ?? ROBINHOOD_WATCHLIST;
  const list = watch.map((item) => item.symbol).join(",");
  const [quotesRead, hoursRead, daysRead] = await Promise.all([
    readJson(`${ROBINHOOD}/quotes/?symbols=${list}`, fetchImpl),
    readJson(`${ROBINHOOD}/marketdata/historicals/?symbols=${list}&interval=hour&span=3month&bounds=regular`, fetchImpl),
    readJson(`${ROBINHOOD}/marketdata/historicals/?symbols=${list}&interval=day&span=year&bounds=regular`, fetchImpl),
  ]);
  const now = nowFn();
  const errors: string[] = [];
  if (quotesRead.error) errors.push(`Robinhood quotes: ${quotesRead.error}`);
  if (hoursRead.error) errors.push(`Robinhood hour bars: ${hoursRead.error}`);
  if (daysRead.error) errors.push(`Robinhood daily bars: ${daysRead.error}`);
  const quotes = parseEquityQuotes(quotesRead.json);
  const hourBars = parseEquityHistoricals(hoursRead.json);
  const dayBars = parseEquityHistoricals(daysRead.json);

  const prepared = watch.map((item) => {
    const hours = closedHourBars(hourBars.get(item.symbol) ?? [], now);
    const four = sessionBars4h(hourBars.get(item.symbol) ?? [], now);
    const days = closedDayBars(dayBars.get(item.symbol) ?? [], now);
    const quote = quotes.get(item.symbol) ?? null;
    const halted = quote?.halted === true;
    const feed: InternFeedInput = {
      venue: "robinhood",
      asset: item.symbol,
      now,
      unavailable: hours.length === 0,
      error: hours.length === 0 ? (hoursRead.error ? `Hour bars were not read: ${hoursRead.error}` : "Robinhood returned no hour bars for this symbol.") : null,
      quoteAt: quote && quote.bid !== null && quote.ask !== null && !halted ? quote.quotedAt : null,
      candleCloses: { "4h": four.closedAt, "1h": lastBarEnd(hours, HOUR), "1d": lastBarEnd(days, 21 * HOUR) },
    };
    return { item, hours, four, days, quote, halted, feed, check: internFeedCheck(feed) };
  });

  const baseline = prepared.find((row) => row.item.symbol === EQUITY_BASELINE);
  const baselineReturn =
    baseline && (baseline.check.state === "fresh" || baseline.check.state === "flagged")
      ? windowReturn(baseline.four.bars.map((bar) => bar.close))
      : null;

  const readings: EquityReading[] = prepared.map((row) => {
    const provenance = { quotedAt: row.quote?.quotedAt ?? null, candleCloses: row.feed.candleCloses };
    const check: InternFeedCheck = row.halted
      ? { ...row.check, notes: [...row.check.notes, "Robinhood reports trading halted for this symbol."] }
      : row.check;
    if (check.state === "withheld" || check.state === "unavailable") {
      return { asset: row.item.symbol, name: row.item.name, check, input: null, checklist: null, verdict: null, factCheck: null, provenance };
    }
    const usable = usableTimeframes(row.feed);
    const input: ChecklistInput = {
      bars4h: row.four.bars,
      bars1h: usable["1h"] ? row.hours : [],
      bars1d: usable["1d"] ? row.days : [],
      bid: check.quoteUsable ? (row.quote?.bid ?? null) : null,
      ask: check.quoteUsable ? (row.quote?.ask ?? null) : null,
      isBtc: row.item.symbol === EQUITY_BASELINE,
      btcReturn: row.item.symbol === EQUITY_BASELINE ? null : baselineReturn,
      futures: "na",
      venue: "robinhood",
    };
    const researched = evaluateChecklist(input);
    const fact = factCheckScan(input, researched);
    const qc = qcScan(fact, 0);
    const afterQc = applyQc(researched, qc);
    const judged = judgeEquitySetup(afterQc, input.bars4h);
    const checklist = applyResearcherGate(afterQc, judged);
    return { asset: row.item.symbol, name: row.item.name, check, input, checklist, verdict: judged.verdict, factCheck: fact.status, provenance };
  });
  return { readings, errors };
}

/** One stored row per symbol. Unknown values stay null; nothing is filled in. */
export function equityRow(runId: string, reading: EquityReading) {
  const intern = { state: reading.check.state, notes: reading.check.notes };
  const common = { pair: "USD", name: reading.name, venue: "robinhood", source: EQUITY_SOURCE, intern, provenance: reading.provenance };
  if (!reading.checklist || !reading.input) {
    return {
      run_id: runId,
      venue: "robinhood",
      asset: reading.asset,
      price: null,
      lean: "no_trade" as const,
      confidence: "low" as const,
      entry_idea: null,
      invalidation: null,
      indicators: {
        rsi14: null, ema20: null, ema50: null, trend: "unknown", volumeRatio: null,
        ...common, unavailable: true, checklist: { setup: false, basePassed: false, checks: [] },
      },
      reason: `Unavailable: ${reading.check.notes.join(" ") || "Robinhood public data was not read."}`,
    };
  }
  const published = reading.checklist;
  const bars = reading.input.bars4h;
  return {
    run_id: runId,
    venue: "robinhood",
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
        ...common,
        unavailable: false,
        verdict: reading.verdict,
        factCheck: reading.factCheck,
        checklist: {
          setup: published.setup,
          basePassed: published.basePassed,
          checks: published.checks,
          spreadPct: published.spreadPct,
          makerRatio: published.makerRatio,
          takerRatio: published.takerRatio,
          target: published.target,
        },
      }),
    ) as Record<string, unknown>,
    reason: published.reason,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (table: string) => any };

async function db(): Promise<Loose> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as Loose;
}

/** Adds this batch's checks to the run's report for the venue. One line per asset. */
export async function saveInternReport(
  runId: string,
  venue: InternVenue,
  checks: readonly InternFeedCheck[],
  errors: readonly string[],
  nowIso: string,
): Promise<InternFeedReport> {
  const client = await db();
  const { data: existing, error: readError } = await client
    .from("intern_feed_reports").select("assets,errors").eq("run_id", runId).eq("venue", venue).maybeSingle();
  if (readError) throw new Error("intern report read failed");
  const merged = mergeInternChecks(internChecksFromStored(existing?.assets, venue), checks);
  const report = internFeedReport(venue, merged);
  const before: string[] = Array.isArray(existing?.errors) ? existing.errors.filter((e: unknown): e is string => typeof e === "string") : [];
  const allErrors = [...new Set([...before, ...errors])].slice(0, 40);
  const { error } = await client.from("intern_feed_reports").upsert(
    {
      run_id: runId, venue, total: report.total, fresh: report.fresh, flagged: report.flagged, withheld: report.withheld,
      unavailable: report.unavailable, assets: report.assets, errors: allErrors, summary: report.summary, updated_at: nowIso,
    },
    { onConflict: "run_id,venue" },
  );
  if (error) throw new Error("intern report write failed");
  return report;
}

/**
 * Runs once per scan run. Never throws: a failure is returned as text so
 * the Kraken scan and the bell are never held by the stock feed.
 */
export async function runInternEquityFeed(
  runId: string,
  opts: { fetch?: typeof fetch; nowFn?: () => number } = {},
): Promise<{ ran: boolean; summary: string | null; errors: string[] }> {
  try {
    const client = await db();
    const { data: done, error: doneError } = await client
      .from("intern_feed_reports").select("id").eq("run_id", runId).eq("venue", "robinhood").maybeSingle();
    if (doneError) return { ran: false, summary: null, errors: ["intern report read failed"] };
    if (done) return { ran: false, summary: null, errors: [] };
    const nowFn = opts.nowFn ?? Date.now;
    const collected = await collectEquityFeed({ ...(opts.fetch ? { fetchImpl: opts.fetch } : {}), now: nowFn });
    const { error } = await client
      .from("equity_conditions")
      .upsert(collected.readings.map((reading) => equityRow(runId, reading)), { onConflict: "run_id,venue,asset", ignoreDuplicates: true });
    if (error) return { ran: false, summary: null, errors: [...collected.errors, "equity rows write failed"] };
    const report = await saveInternReport(runId, "robinhood", collected.readings.map((r) => r.check), collected.errors, new Date(nowFn()).toISOString());
    return { ran: true, summary: report.summary, errors: collected.errors };
  } catch (error) {
    return { ran: false, summary: null, errors: [error instanceof Error ? error.message : String(error)] };
  }
}

type StoredRow = import("@/lib/market-conditions.functions").MarketConditionRow;

/** The newest stock run's rows as plain values. Public market data; callers gate who may read it. */
export async function latestEquityRows(): Promise<StoredRow[]> {
  const client = await db();
  const { data: last, error: lastError } = await client.from("equity_conditions").select("run_id").order("created_at", { ascending: false }).limit(1);
  if (lastError) throw new Error("equity rows read failed");
  const runId = last?.[0]?.run_id;
  if (!runId) return [];
  const { data, error } = await client.from("equity_conditions").select("*").eq("run_id", runId).order("asset");
  if (error) throw new Error("equity rows read failed");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    asset: r.asset,
    createdAt: r.created_at,
    price: r.price === null ? null : Number(r.price),
    lean: r.lean,
    confidence: r.confidence,
    entryIdea: r.entry_idea,
    invalidation: r.invalidation === null ? null : Number(r.invalidation),
    indicators: r.indicators,
    reason: r.reason,
  }));
}

export interface InternReportRow extends InternFeedReport {
  readonly runId: string;
  readonly updatedAt: string;
  readonly errors: readonly string[];
}

/** The newest report for each venue. */
export async function latestInternReports(): Promise<InternReportRow[]> {
  const client = await db();
  const out: InternReportRow[] = [];
  for (const venue of ["kraken", "robinhood"] as const) {
    const { data, error } = await client
      .from("intern_feed_reports").select("run_id,assets,errors,updated_at").eq("venue", venue).order("updated_at", { ascending: false }).limit(1);
    if (error) throw new Error("intern report read failed");
    const row = data?.[0];
    if (!row) continue;
    const report = internFeedReport(venue, internChecksFromStored(row.assets, venue));
    out.push({
      ...report, runId: row.run_id, updatedAt: row.updated_at,
      errors: Array.isArray(row.errors) ? row.errors.filter((e: unknown): e is string => typeof e === "string") : [],
    });
  }
  return out;
}
