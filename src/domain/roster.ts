import type { EmploymentEvent, HiredEvent } from "./events";

/**
 * The roster, folded from the record like everything else. A TEMP is on the
 * roster because a `hired` event exists for it. Nothing is seeded, and nothing
 * here checks a chain.
 */
export interface RosterEntry {
  readonly tempId: number;
  readonly name: string;
  readonly hiredAt: number;
}

function isHired(e: EmploymentEvent): e is HiredEvent {
  return e.type === "hired";
}

export function foldRoster(events: readonly EmploymentEvent[]): readonly RosterEntry[] {
  const entries = new Map<number, RosterEntry>();

  for (const event of [...events].filter(isHired).sort((a, b) => a.at - b.at)) {
    if (entries.has(event.tempId)) continue;
    entries.set(event.tempId, {
      tempId: event.tempId,
      name: `TEMP ${event.tempId}`,
      hiredAt: event.at,
    });
  }

  return [...entries.values()].sort((a, b) => a.tempId - b.tempId);
}

export function isOnRoster(tempId: number, events: readonly EmploymentEvent[]): boolean {
  return foldRoster(events).some((r) => r.tempId === tempId);
}

export const ROSTER_NOTICE =
  "Hiring records your own action. Ownership is not verified on-chain: nothing here reads a wallet or a contract.";

export const EMPTY_ROSTER = "No TEMPs hired yet.";
