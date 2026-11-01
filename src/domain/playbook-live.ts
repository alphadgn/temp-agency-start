/**
 * Which queued Playbook matches go to the live desk this run (pure).
 *
 * A match is queued by the Playbook matcher and proposed by the next desk run,
 * sized and capped by the armed strategy. A match is never taken late, never
 * from an entry that is no longer Active, and at most one per coin per run.
 */

export const PLAYBOOK_LIVE_TTL_MS = 60 * 60_000;
/** Venues with a live spot order path in this app. */
export const PLAYBOOK_LIVE_VENUES: readonly string[] = ["kraken"];

export interface QueuedPlaybookSignal {
  readonly id: string;
  readonly entryId: string;
  readonly asset: string;
  readonly venue: string;
  /** When the match was recorded, ms. */
  readonly at: number;
}

export interface PlaybookEntryInfo {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly venue: string;
}

export interface PlaybookLiveTake {
  readonly signalId: string;
  readonly entryId: string;
  readonly entryName: string;
  readonly status: string;
}

export interface PlaybookLivePlan {
  /** By coin: the match the desk sizes and proposes. */
  readonly take: Map<string, PlaybookLiveTake>;
  /** Matches settled without a proposal, each with its reason. */
  readonly settle: { readonly id: string; readonly action: "skipped" | "expired"; readonly detail: string }[];
}

export function planPlaybookLive(
  queued: readonly QueuedPlaybookSignal[],
  entries: ReadonlyMap<string, PlaybookEntryInfo>,
  now: number,
): PlaybookLivePlan {
  const take = new Map<string, PlaybookLiveTake & { at: number }>();
  const settle: PlaybookLivePlan["settle"] = [];
  for (const s of [...queued].sort((a, b) => b.at - a.at)) {
    if (now - s.at > PLAYBOOK_LIVE_TTL_MS) {
      settle.push({ id: s.id, action: "expired", detail: `not proposed within ${PLAYBOOK_LIVE_TTL_MS / 60_000} minutes of the match, so it was not taken late` });
      continue;
    }
    const e = entries.get(s.entryId);
    if (!e) {
      settle.push({ id: s.id, action: "skipped", detail: "the Playbook entry could not be read" });
      continue;
    }
    if (!PLAYBOOK_LIVE_VENUES.includes(e.venue)) {
      settle.push({ id: s.id, action: "skipped", detail: `${e.venue} has no live order path in this app, so it stays paper only` });
      continue;
    }
    if (e.status !== "active") {
      settle.push({ id: s.id, action: "skipped", detail: `the entry is ${e.status} now, not Active` });
      continue;
    }
    const asset = s.asset.toUpperCase();
    if (take.has(asset)) {
      settle.push({ id: s.id, action: "skipped", detail: `a newer Playbook match for ${asset} was proposed instead` });
      continue;
    }
    take.set(asset, { signalId: s.id, entryId: e.id, entryName: e.name, status: e.status, at: s.at });
  }
  return { take: new Map([...take].map(([k, v]) => [k, { signalId: v.signalId, entryId: v.entryId, entryName: v.entryName, status: v.status }])), settle };
}

/**
 * The holder's own mode decides what a Playbook match does (founder,
 * 2026-11-01). Paper: it stays paper. Manual: a proposal the holder approves
 * or declines. Automatic: one real order through the normal live path, with
 * every existing check (venue rules, stake, caps, daily cap, minimum balance,
 * Go-live acknowledgement, kill switch and the last-moment check, stops).
 */
export type PlaybookMode = "paper" | "manual" | "automatic";

export function playbookModeOf(h: { readonly liveEnabled: boolean; readonly automatic: boolean }): PlaybookMode {
  if (!h.liveEnabled) return "paper";
  return h.automatic ? "automatic" : "manual";
}

export interface PlaybookRoute {
  /** The mode logged on the signal. A venue without a live path is always paper. */
  readonly mode: PlaybookMode;
  /** paper_only: taken on paper and nothing else; propose: waits for the holder; place: decided by the server. */
  readonly live: "paper_only" | "propose" | "place";
  readonly detail: string;
}

/** Why an entry on this venue can never go live, or null when it can. */
export function playbookPaperOnlyReason(venue: string): string | null {
  if (PLAYBOOK_LIVE_VENUES.includes(venue)) return null;
  const name = venue === "kalshi" ? "Kalshi" : venue;
  return `${name} has no live order path in this app yet, so this entry stays paper only`;
}

export function playbookRoute(mode: PlaybookMode, venue: string): PlaybookRoute {
  const paperOnly = playbookPaperOnlyReason(venue);
  if (paperOnly) return { mode: "paper", live: "paper_only", detail: paperOnly };
  if (mode === "paper") return { mode, live: "paper_only", detail: "your mode is Paper, so it stayed paper" };
  if (mode === "manual") return { mode, live: "propose", detail: "your mode is Manual: sent to you as a proposal; you approve or decline" };
  return { mode, live: "place", detail: "your mode is Automatic: one real order through the normal live path and all its checks" };
}

export type PlaybookSettleAction = "proposed" | "placed" | "skipped";

/** What an automatic decision on a Playbook proposal settles the signal as. */
export function playbookAutoOutcome(state: string, headline: string): { action: PlaybookSettleAction; detail: string } {
  if (state === "placed" || state === "resting") return { action: "placed", detail: `placed automatically: ${headline}` };
  if (state === "unknown") return { action: "placed", detail: `sent automatically, result not confirmed yet (order reconciliation settles it): ${headline}` };
  return { action: "skipped", detail: `decided automatically and not placed: ${headline}` };
}
