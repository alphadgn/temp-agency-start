/**
 * The Intern: market data ingestion and feed integrity. Pure rules, no I/O.
 * The Intern pulls the feeds, checks that each one is present and recent,
 * and hands a clean packet to the Researcher. The Intern never forms a trade
 * idea, never computes a setup level, never fills a missing value, and
 * nothing here can place, approve or cancel an order.
 */
export type InternVenue = "kraken" | "robinhood";

/**
 * fresh: everything read and recent.
 * flagged: the 4h base is good; a secondary feed is missing or old and reads n/a downstream.
 * withheld: the 4h base is missing or old, so the Researcher does not get this asset.
 * unavailable: the venue did not return the asset.
 */
export type InternFeedState = "fresh" | "flagged" | "withheld" | "unavailable";

const MIN = 60_000;
const HOUR = 60 * MIN;

/**
 * Oldest a reading may be. Kraken trades around the clock, so a closed bar
 * older than two of its own intervals is stale. US stocks close overnight,
 * at weekends and on holidays, so a Robinhood bar may be up to four days old
 * (a three-day weekend) and the quote must be from the last 15 minutes.
 */
export const INTERN_LIMITS: Readonly<Record<InternVenue, { quoteMs: number; bars: Record<"4h" | "1h" | "1d", number> }>> = {
  kraken: { quoteMs: 5 * MIN, bars: { "4h": 8 * HOUR, "1h": 2 * HOUR, "1d": 48 * HOUR } },
  robinhood: { quoteMs: 15 * MIN, bars: { "4h": 96 * HOUR, "1h": 96 * HOUR, "1d": 120 * HOUR } },
};

export const INTERN_VENUE_LABEL: Readonly<Record<InternVenue, string>> = {
  kraken: "Kraken top 20",
  robinhood: "Robinhood top 10 stocks and ETFs",
};

export interface InternFeedInput {
  readonly venue: InternVenue;
  readonly asset: string;
  readonly now: number;
  readonly unavailable: boolean;
  readonly error: string | null;
  /** When the bid/ask was observed; null when no usable bid/ask was read. */
  readonly quoteAt: string | null;
  readonly candleCloses: { readonly "4h": string | null; readonly "1h": string | null; readonly "1d": string | null };
}

export interface InternFeedCheck {
  readonly venue: InternVenue;
  readonly asset: string;
  readonly state: InternFeedState;
  /** False means the bid/ask must not reach the Researcher; the spread gate then fails closed. */
  readonly quoteUsable: boolean;
  readonly notes: readonly string[];
  readonly checkedAt: string;
}

type Age = "ok" | "missing" | "future" | "old";

function ageOf(at: string | null, now: number, limitMs: number): Age {
  if (at === null) return "missing";
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return "missing";
  if (t > now + MIN) return "future";
  return now - t <= limitMs ? "ok" : "old";
}

function utc(at: string | null): string {
  return at && Number.isFinite(Date.parse(at)) ? `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC` : "an unreadable time";
}

function hours(ms: number): string {
  return ms >= HOUR ? `${Math.round(ms / HOUR)} hours` : `${Math.round(ms / MIN)} minutes`;
}

export function internFeedCheck(input: InternFeedInput): InternFeedCheck {
  const limits = INTERN_LIMITS[input.venue];
  const checkedAt = new Date(input.now).toISOString();
  const base = { venue: input.venue, asset: input.asset, checkedAt };
  if (input.unavailable) {
    return { ...base, state: "unavailable", quoteUsable: false, notes: [input.error ?? "The venue did not return this asset."] };
  }
  const notes: string[] = [];
  const four = ageOf(input.candleCloses["4h"], input.now, limits.bars["4h"]);
  if (four !== "ok") {
    const why =
      four === "missing"
        ? "No closed 4h bar was read."
        : four === "future"
          ? `The last 4h bar is dated in the future (${utc(input.candleCloses["4h"])}).`
          : `The last 4h bar closed ${utc(input.candleCloses["4h"])}, older than ${hours(limits.bars["4h"])}.`;
    return { ...base, state: "withheld", quoteUsable: false, notes: [`${why} Withheld from the Researcher.`] };
  }
  const quote = ageOf(input.quoteAt, input.now, limits.quoteMs);
  const quoteUsable = quote === "ok";
  if (!quoteUsable) {
    notes.push(
      quote === "missing"
        ? "Bid/ask was not read. The spread gate fails closed."
        : quote === "future"
          ? "The bid/ask is dated in the future. The spread gate fails closed."
          : `The bid/ask is from ${utc(input.quoteAt)}, older than ${hours(limits.quoteMs)}. The spread gate fails closed.`,
    );
  }
  for (const tf of ["1h", "1d"] as const) {
    const age = ageOf(input.candleCloses[tf], input.now, limits.bars[tf]);
    if (age === "ok") continue;
    const tail = `The ${tf} check cannot confirm a setup.`;
    notes.push(
      age === "missing"
        ? `No closed ${tf} bar was read. ${tail}`
        : age === "future"
          ? `The last ${tf} bar is dated in the future. ${tail}`
          : `The last ${tf} bar closed ${utc(input.candleCloses[tf])}, older than ${hours(limits.bars[tf])}. ${tail}`,
    );
  }
  return { ...base, state: notes.length ? "flagged" : "fresh", quoteUsable, notes };
}

/** Which secondary bar sets the Researcher may use. A stale set is handed over empty, never as if current. */
export function usableTimeframes(input: InternFeedInput): { "1h": boolean; "1d": boolean } {
  const limits = INTERN_LIMITS[input.venue];
  return {
    "1h": ageOf(input.candleCloses["1h"], input.now, limits.bars["1h"]) === "ok",
    "1d": ageOf(input.candleCloses["1d"], input.now, limits.bars["1d"]) === "ok",
  };
}

export interface InternFeedReport {
  readonly venue: InternVenue;
  readonly total: number;
  readonly fresh: number;
  readonly flagged: number;
  readonly withheld: number;
  readonly unavailable: number;
  readonly assets: readonly InternFeedCheck[];
  readonly summary: string;
}

/** Later checks replace earlier ones for the same asset, so a resumed run keeps one line per asset. */
export function mergeInternChecks(
  existing: readonly InternFeedCheck[],
  incoming: readonly InternFeedCheck[],
): InternFeedCheck[] {
  const byAsset = new Map<string, InternFeedCheck>();
  for (const check of [...existing, ...incoming]) byAsset.set(check.asset, check);
  return [...byAsset.values()].sort((a, b) => a.asset.localeCompare(b.asset));
}

export function internFeedReport(venue: InternVenue, checks: readonly InternFeedCheck[]): InternFeedReport {
  const count = (state: InternFeedState) => checks.filter((check) => check.state === state).length;
  const report = {
    venue,
    total: checks.length,
    fresh: count("fresh"),
    flagged: count("flagged"),
    withheld: count("withheld"),
    unavailable: count("unavailable"),
    assets: checks,
  };
  const handed = report.fresh + report.flagged;
  return {
    ...report,
    summary: `${INTERN_VENUE_LABEL[venue]}: ${report.total} pulled, ${handed} handed to the Researcher (${report.fresh} fresh, ${report.flagged} flagged), ${report.withheld} withheld as stale, ${report.unavailable} unavailable.`,
  };
}

/** Reads a stored check list back. Anything that is not a check is dropped. */
export function internChecksFromStored(value: unknown, venue: InternVenue): InternFeedCheck[] {
  if (!Array.isArray(value)) return [];
  const out: InternFeedCheck[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const state = row["state"];
    if (typeof row["asset"] !== "string") continue;
    if (state !== "fresh" && state !== "flagged" && state !== "withheld" && state !== "unavailable") continue;
    out.push({
      venue,
      asset: row["asset"],
      state,
      quoteUsable: row["quoteUsable"] === true,
      notes: Array.isArray(row["notes"]) ? row["notes"].filter((note): note is string => typeof note === "string") : [],
      checkedAt: typeof row["checkedAt"] === "string" ? row["checkedAt"] : "",
    });
  }
  return out;
}

const CONFIDENCE_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

/**
 * The one setup to show first for a venue: highest confidence, then the best
 * reward to risk after costs, then the asset name. Null when the venue has
 * no setup, which is a valid result. A display pick only; it arms nothing.
 */
export function bestSetup<T extends { asset: string; setup: boolean; unavailable: boolean; confidence: string }>(
  rows: readonly T[],
  ratioOf: (row: T) => number | null,
): T | null {
  const setups = rows.filter((row) => row.setup && !row.unavailable);
  if (setups.length === 0) return null;
  return (
    [...setups].sort((a, b) => {
      const byConfidence = (CONFIDENCE_RANK[a.confidence] ?? 3) - (CONFIDENCE_RANK[b.confidence] ?? 3);
      if (byConfidence !== 0) return byConfidence;
      const byRatio = (ratioOf(b) ?? -Infinity) - (ratioOf(a) ?? -Infinity);
      if (byRatio !== 0 && Number.isFinite(byRatio)) return byRatio;
      return a.asset.localeCompare(b.asset);
    })[0] ?? null
  );
}
