/**
 * Think Tank seats for one coin: Researcher, Fact-check, then QC.
 * The Chief of Staff deep check runs only after a 4h base pass.
 * A flag never pauses a strategy. Two failed QC re-checks retire the setup.
 * A finding stricken by Muse stays out of this scan and remains stored for backtesting.
 */
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import {
  evaluateChecklist,
  type ChecklistInput,
  type ScanCheck,
  type ScanChecklist,
} from "@/domain/scan-checklist";
import type { FlagSeverity } from "@/domain/flag-log";
import { WATCH_BY_ASSET } from "@/domain/scan-watchlist";
import {
  filterAdmittedScanAssets,
  findingKeyForAsset,
  isFindingBlockedFromThinkTank,
} from "@/domain/muse-qc";

export { filterAdmittedScanAssets, findingKeyForAsset, isFindingBlockedFromThinkTank };

export interface FactCorrection {
  readonly id: string;
  readonly recorded: string;
  readonly corrected: string;
  readonly source: string;
}

export interface FactCheck {
  readonly status: "passed" | "dropped";
  readonly reasons: readonly string[];
  readonly corrections: readonly FactCorrection[];
  readonly checklist: ScanChecklist;
}

export interface QcResult {
  readonly status: "passed" | "failed_recheck" | "retired";
  readonly recheckFails: number;
}

export interface DeepGrade {
  readonly ran: boolean;
  readonly problems: readonly string[];
  readonly severity: FlagSeverity | null;
  /** A deep-check flag never pauses a strategy. */
  readonly pausesStrategy: false;
}

const BLOCKING = ["base", "spread", "reward_risk"] as const;

/**
 * Recomputes every gate from the stored public evidence. A present value that
 * does not match is replaced and the correction is recorded. A missing packet
 * is dropped. There is no send-back verdict.
 */
export function factCheckScan(input: ChecklistInput, claimed: ScanChecklist): FactCheck {
  if (!claimed.checks.length) {
    return {
      status: "dropped",
      reasons: ["The evidence packet is missing."],
      corrections: [],
      checklist: claimed,
    };
  }
  const fresh = evaluateChecklist(input);
  const corrections: FactCorrection[] = [];
  const checks = claimed.checks.map((check) => {
    const next = fresh.checks.find((item) => item.id === check.id);
    if (!next || next.state === check.state) return check;
    corrections.push({
      id: check.id,
      recorded: String(check.state),
      corrected: String(next.state),
      source: "recomputed from the stored public evidence",
    });
    return next;
  });
  return {
    status: "passed",
    reasons: [],
    corrections,
    checklist: {
      ...fresh,
      checks,
      reason: corrections.length
        ? `Fact Checker corrected ${corrections.map((item) => item.id).join(", ")}.`
        : fresh.reason,
    },
  };
}

/** QC judges the fact-checked setup. It does not correct or fill a value. */
export function qcVerdict(checklist: ScanChecklist): { readonly status: "passed" | "failed"; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  for (const id of BLOCKING) {
    const state = checklist.checks.find((check) => check.id === id)?.state;
    if (state !== "pass") reasons.push(`${id} is ${state ?? "missing"}`);
  }
  return { status: reasons.length ? "failed" : "passed", reasons };
}

/**
 * A pass keeps the failure count. A block adds one. The count in config
 * retires the setup. Retirement sticks: callers pass the previous status.
 */
export function qcScan(
  fact: { readonly status: string; readonly reasons: readonly string[] },
  previousFails: number,
  previousStatus: QcResult["status"] | null = null,
): QcResult {
  if (previousStatus === "retired") {
    return { status: "retired", recheckFails: Math.max(0, Math.floor(previousFails)) };
  }
  const fails = Math.max(0, Math.floor(previousFails));
  if (fact.status === "passed") return { status: "passed", recheckFails: fails };
  const next = fails + 1;
  if (next >= SCAN_CHECKLIST.qc.retireAfterFailedRechecks)
    return { status: "retired", recheckFails: next };
  return { status: "failed_recheck", recheckFails: next };
}

/** QC that did not pass is not a setup. The market gates stay in the checks. */
export function applyQc(checklist: ScanChecklist, qc: QcResult): ScanChecklist {
  if (qc.status === "passed") return checklist;
  const reason =
    qc.status === "retired"
      ? `No trade: retired after ${qc.recheckFails} failed QC re-checks. A flag does not pause a strategy.`
      : "No trade: QC sent this packet back to the Researcher.";
  return { ...checklist, setup: false, lean: "no_trade", entryIdea: null, reason };
}

export function gradeDeepCheck(input: {
  readonly basePassed: boolean;
  readonly alignment1h: "pass" | "fail" | "na";
  readonly alignment1d: "pass" | "fail" | "na";
  readonly bookQuoteUsd: number | null;
  readonly futures: "recorded" | "na" | "unavailable";
  readonly failurePatterns: string;
}): DeepGrade {
  if (!input.basePassed) return { ran: false, problems: [], severity: null, pausesStrategy: false };
  const problems: string[] = [];
  if (input.alignment1h === "fail") problems.push("1h trend opposes the 4h read.");
  if (input.alignment1d === "fail") problems.push("Daily trend opposes the 4h read.");
  if (input.bookQuoteUsd === null) problems.push("Public order book was not read.");
  else if (input.bookQuoteUsd < SCAN_CHECKLIST.deepCheck.minTopBookQuoteUsd) {
    problems.push(
      `Top of book ${Math.round(input.bookQuoteUsd)} USD is under the ${SCAN_CHECKLIST.deepCheck.minTopBookQuoteUsd} USD floor.`,
    );
  }
  if (input.futures === "unavailable")
    problems.push("A futures contract exists and the public read failed.");
  const pattern = input.failurePatterns.trim();
  if (pattern) problems.push(`Knowledge base failure pattern: ${pattern}`);
  const opposed = (input.alignment1h === "fail" ? 1 : 0) + (input.alignment1d === "fail" ? 1 : 0);
  const severity: FlagSeverity | null =
    problems.length === 0
      ? null
      : opposed >= 2
        ? "high"
        : opposed === 1 || pattern
          ? "medium"
          : "low";
  return { ran: true, problems, severity, pausesStrategy: false };
}

export interface ScanListRow {
  readonly asset: string;
  readonly pair: string;
  readonly name: string;
  readonly createdAt: string;
  readonly price: number | null;
  readonly lean: ScanChecklist["lean"];
  readonly confidence: ScanChecklist["confidence"];
  readonly setup: boolean;
  readonly unavailable: boolean;
  readonly reason: string;
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly checks: readonly {
    id: string;
    label: string;
    state: "pass" | "fail" | "na";
    detail: string;
  }[];
  readonly indicators: ScanChecklist["indicators"] & {
    confluence?: import("@/domain/market-confluence").Confluence;
    overlays?: import("@/domain/market-overlays").MarketOverlays;
    analysis?: import("@/domain/review-suite").PairAnalysis | null;
    researcher?: import("@/domain/researcher-packet").ResearcherPacket;
  };
}

const CONFIDENCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

/** Setups only, or every coin. Confidence first. Unavailable rows stay at the bottom. */
export function visibleScanRows<
  T extends { asset: string; confidence: string; setup: boolean; unavailable: boolean },
>(rows: readonly T[], showAll: boolean): T[] {
  const sorted = [...rows].sort((a, b) => {
    if (a.unavailable !== b.unavailable) return a.unavailable ? 1 : -1;
    const byConfidence =
      (CONFIDENCE_RANK[a.confidence] ?? 3) - (CONFIDENCE_RANK[b.confidence] ?? 3);
    if (byConfidence !== 0) return byConfidence;
    return a.asset.localeCompare(b.asset);
  });
  return showAll ? sorted : sorted.filter((row) => row.setup && !row.unavailable);
}

export function scanListRowFromStored(row: {
  readonly asset: string;
  readonly createdAt: string;
  readonly price: number | null;
  readonly lean: ScanChecklist["lean"];
  readonly confidence: ScanChecklist["confidence"];
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly reason: string;
  readonly indicators: Record<string, unknown> | null;
}): ScanListRow {
  const indicators = row.indicators ?? {};
  const watch = WATCH_BY_ASSET.get(row.asset);
  const checklistRaw = indicators["checklist"];
  const checklist =
    checklistRaw && typeof checklistRaw === "object"
      ? (checklistRaw as { setup?: boolean; checks?: ScanCheck[] })
      : null;
  const unavailable = indicators["unavailable"] === true;
  const checks = Array.isArray(checklist?.checks)
    ? checklist.checks.map((check) => ({
        id: String(check.id),
        label: String(check.label),
        state:
          check.state === "pass" || check.state === "fail" || check.state === "na"
            ? check.state
            : "na",
        detail: String(check.detail ?? ""),
      }))
    : [];
  const setup = unavailable
    ? false
    : checklist
      ? checklist.setup === true
      : row.lean === "long" || row.lean === "short";
  return {
    asset: row.asset,
    pair:
      typeof indicators["pair"] === "string" ? indicators["pair"] : (watch?.altname ?? row.asset),
    name: typeof indicators["name"] === "string" ? indicators["name"] : (watch?.name ?? row.asset),
    createdAt: row.createdAt,
    price: row.price,
    lean: row.lean,
    confidence: row.confidence,
    setup,
    unavailable,
    reason: row.reason,
    entryIdea: row.entryIdea,
    invalidation: row.invalidation,
    checks,
    indicators: indicators as ScanListRow["indicators"],
  };
}
