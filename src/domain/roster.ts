import type { EmploymentEvent, HiredEvent } from "./events";
import { DEMO_TEMPS } from "./seed";

/**
 * The roster, folded from the record like everything else. A TEMP is on the
 * roster because a `hired` event exists for it, or because it came seeded with
 * the demo book. Nothing here checks a chain.
 */
export interface RosterEntry {
  readonly tempId: number;
  readonly name: string;
  readonly hiredAt: number | null;
  /** True for the six TEMPs the demo record ships with. */
  readonly seeded: boolean;
}

function isHired(e: EmploymentEvent): e is HiredEvent {
  return e.type === "hired";
}

export function foldRoster(events: readonly EmploymentEvent[]): readonly RosterEntry[] {
  const entries = new Map<number, RosterEntry>();

  for (const temp of DEMO_TEMPS) {
    entries.set(temp.tempId, {
      tempId: temp.tempId,
      name: temp.name,
      hiredAt: null,
      seeded: true,
    });
  }

  for (const event of [...events].filter(isHired).sort((a, b) => a.at - b.at)) {
    if (entries.has(event.tempId)) continue;
    entries.set(event.tempId, {
      tempId: event.tempId,
      name: `TEMP ${event.tempId}`,
      hiredAt: event.at,
      seeded: false,
    });
  }

  return [...entries.values()].sort((a, b) => a.tempId - b.tempId);
}

export function isOnRoster(tempId: number, events: readonly EmploymentEvent[]): boolean {
  return foldRoster(events).some((r) => r.tempId === tempId);
}

export const ROSTER_NOTICE =
  "The roster is local to this session. Ownership is not verified on-chain: hiring records your own action and checks nothing on a chain.";
