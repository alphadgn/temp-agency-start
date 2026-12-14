import type { ScanChecklist } from "./scan-checklist";
import { SCAN_CHECKLIST } from "./scan-checklist-config";
import type { FactCheck } from "./scan-pipeline";

export interface ScanProvenance {
  tickerReadAt: string;
  bookReadAt: string;
  candleCloses: { "4h": string | null; "1h": string | null; "1d": string | null };
}

/** Distinct book/ticker observations and disconfirming conditions, not another model vote. */
export function disconfirmScan(input: {
  checklist: ScanChecklist; now: number; provenance: ScanProvenance | null;
  bookBid: number | null; bookAsk: number | null;
}): FactCheck {
  const reasons: string[] = [];
  const p = input.provenance;
  const fresh = (at: string | null, age: number) => at !== null &&
    Number.isFinite(Date.parse(at)) && Date.parse(at) <= input.now && input.now - Date.parse(at) <= age;
  if (!p || !fresh(p.tickerReadAt, 5 * 60_000) || !fresh(p.bookReadAt, 5 * 60_000))
    reasons.push("Quote or book provenance is missing, future-dated or stale.");
  for (const [tf, ms] of [["4h", 4 * 60 * 60_000], ["1h", 60 * 60_000], ["1d", 24 * 60 * 60_000]] as const) {
    if (!p || !fresh(p.candleCloses[tf], 2 * ms)) reasons.push(`${tf} closed-bar provenance is missing or stale.`);
  }
  const c = input.checklist;
  // Non-setups still get freshness checks, but need not manufacture entry or exit values.
  if (c.setup) {
    const bid = input.bookBid; const ask = input.bookAsk;
    if (bid === null || ask === null || !(bid > 0) || !(ask >= bid)) {
      reasons.push("The independent depth endpoint did not supply a usable book.");
    } else if (c.price === null || c.price < bid * (1 - SCAN_CHECKLIST.cost.maxSpreadPct / 100) ||
      c.price > ask * (1 + SCAN_CHECKLIST.cost.maxSpreadPct / 100)) {
      reasons.push("The claimed entry is contradicted by the current public order book.");
    }
    const long = c.lean === "long";
    if (c.price === null || c.invalidation === null || c.target === null ||
      (long ? !(c.invalidation < c.price && c.target > c.price) : !(c.invalidation > c.price && c.target < c.price)))
      reasons.push("Stop or target is on the wrong side of entry.");
    if (c.checks.some((check) => check.blocking && check.state !== "pass"))
      reasons.push("A required checklist gate contradicts the setup claim.");
    for (const id of ["alignment_1h", "alignment_1d"] as const) {
      if (c.checks.find((check) => check.id === id)?.state === "fail")
        reasons.push(`${id} supplies disconfirming trend evidence.`);
    }
  }
  return { status: reasons.length ? "blocked" : "passed", reasons };
}

/** Kraken's final OHLC row is forming. The previous row's start plus interval is its close. */
export function ohlcLastClosedAt(payload: unknown, intervalMinutes: number): string | null {
  if (!payload || typeof payload !== "object") return null;
  const result = (payload as Record<string, unknown>)["result"];
  if (!result || typeof result !== "object") return null;
  const rows = Object.entries(result).find(([key, value]) => key !== "last" && Array.isArray(value))?.[1];
  if (!Array.isArray(rows) || rows.length < 2) return null;
  const last = rows[rows.length - 2];
  if (!Array.isArray(last)) return null;
  const start = Number(last[0]);
  const end = (start + intervalMinutes * 60) * 1000;
  return Number.isFinite(end) && end > 0 ? new Date(end).toISOString() : null;
}
