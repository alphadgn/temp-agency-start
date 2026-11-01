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
