import { strategyDisplayName } from "@/domain/strategy-names";
import { useMemo, useState } from "react";
import type { EmploymentEvent } from "@/domain/events";
import { DESK_TITLE, PROPOSAL_OUTCOME_LABEL, RANK_TITLE, proposalVerb } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { formatCents } from "@/domain/financial";
import { cn } from "@/lib/utils";

const TYPE_LABEL: Record<EmploymentEvent["type"], string> = {
  hired: "hired",
  assignment_changed: "posting changed",
  clock_in: "punch in",
  clock_out: "punch out",
  work_unit: "work unit",
  decision: "decision",
  assignment_given: "assignment given",
  assignment_sealed: "assignment sealed",
  promotion_granted: "promotion",
  promotion_earned: "promotion earned",
  adjudication: "adjudication",
  signature: "signature",
  desk_run: "desk run",
  intel_published: "intel filed",
  intel_cited: "intel cited",
  financial_result: "financial result",
  proposed: "proposed",
  approved: "approved",
  rejected: "rejected",
  expired: "expired",
  stale_price: "price moved",
  cap_refused: "cap refused",
  suppressed_duplicate: "duplicate suppressed",
  concentration_skipped: "concentration skipped",
  resting: "resting at venue",
  filled: "filled",
  placing: "sending to venue",
  placed: "placed",
  failed: "venue refused",
  cancelled: "cancelled",
  unknown: "outcome unknown",
  position_updated: "position updated",
  strategy_updated: "strategy updated",
  trading_state: "trading switch",
  governance: "governance",
};

const PAGE = 200;

const TYPE_ORDER: readonly EmploymentEvent["type"][] = [
  "hired",
  "clock_in",
  "clock_out",
  "work_unit",
  "decision",
  "assignment_sealed",
  "promotion_granted",
  "promotion_earned",
  "adjudication",
  "signature",
  "intel_published",
  "intel_cited",
  "proposed",
  "approved",
  "rejected",
  "expired",
  "stale_price",
  "cap_refused",
  "suppressed_duplicate",
  "concentration_skipped",
  "resting",
  "filled",
  "financial_result",
];


export function stampUtc(at: number): string {
  const d = new Date(at);
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}Z`;
}

/** What happened, plus the stated reason for any XP award. */
function describe(event: EmploymentEvent): { what: string; reason: string | null } {
  switch (event.type) {
    case "hired":
      return { what: event.note, reason: null };
    case "assignment_changed":
      return { what: event.note, reason: null };
    case "desk_run":
      return {
        what: `${event.mode} desk run at the ${DESK_TITLE[event.desk]} desk: ${event.note}`,
        reason: null,
      };
    case "clock_in":
      return {
        what: `punched in at the ${DESK_TITLE[event.desk]} desk, shift ${event.shiftId}`,
        reason: null,
      };
    case "clock_out":
      return {
        what: `punched out of the ${DESK_TITLE[event.desk]} desk, shift ${event.shiftId}`,
        reason: null,
      };
    case "work_unit":
      return {
        what: event.summary,
        reason: `+${event.xp.amount} xp (${event.xp.skill}): ${event.xp.reason}`,
      };
    case "decision":
      return {
        what:
          event.stance === "stand_aside"
            ? `stood aside on ${event.market}: venue ${formatCents(event.venueCents)}, model ${formatCents(event.modelCents)}, edge ${Math.abs(event.edgePoints).toFixed(1)}pt under the ${event.edgeFloorPoints}pt floor`
            : `${event.stance === "buy_yes" ? "BUY YES" : "BUY NO"} on ${event.market}: venue ${formatCents(event.venueCents)}, model ${formatCents(event.modelCents)}, edge ${Math.abs(event.edgePoints).toFixed(1)}pt against a ${event.edgeFloorPoints}pt floor`,
        reason: `+${event.xp.amount} xp (${event.xp.skill}): ${event.xp.reason}`,
      };
    case "assignment_given":
      return {
        what: `${event.title} assigned to the ${DESK_TITLE[event.desk]} desk: ${event.decisionsRequired} decisions required, mandate ${event.mandateDrawdownBps}bp drawdown and ${event.mandateTurnoverTurns} turns`,
        reason: `pays ${event.xpOnSeal} xp (${event.xpSkill}) once sealed`,
      };
    case "assignment_sealed":
      return {
        what: `${event.title} sealed: ${event.decisionsRecorded} of ${event.decisionsRequired} decisions recorded, drawdown ${event.peakDrawdownBps}bp of ${event.mandateDrawdownBps}bp mandate, turnover ${event.turnoverTurns} of ${event.mandateTurnoverTurns} turns`,
        reason: `+${event.xp.amount} xp (${event.xp.skill}): ${event.xp.reason}`,
      };
    case "promotion_earned":
      return {
        what: `earned ${RANK_TITLE[event.from]} to ${RANK_TITLE[event.to]}, waiting for your countersign`,
        reason: null,
      };
    case "promotion_granted":
      return {
        what: `${RANK_TITLE[event.from]} to ${RANK_TITLE[event.to]}, evidence ${event.evidence.join(", ")}`,
        reason: null,
      };
    case "adjudication": {
      const worst =
        event.maxLossCents === null
          ? ""
          : `, worst case exactly $${(event.maxLossCents / 100).toFixed(2)}`;
      return {
        what: `${event.market}: supervisor ${event.outcome.replace("_", " ")}: ${event.detail}${worst}`,
        reason: event.outcome === "refused" ? `refused: ${event.reason}` : null,
      };
    }
    case "signature":
      return {
        what: `${event.market}: holder ${event.state} the order, digest ${event.digest.slice(0, 18)}…${event.demo ? " (demo signature, not a real authorisation)" : ""}`,
        reason: null,
      };
    case "intel_published":
      return {
        what: `filed intel on ${event.question}: ${event.stance} at ${event.confidence.toFixed(2)}, basis ${event.basis.replace("_", " ")}: ${event.note}`,
        reason: "no xp for filing: a note earns only when a trader uses it",
      };
    case "intel_cited":
      return {
        what: `note ${event.noteId} on ${event.question} was used by ${padTokenId(event.citedBy)}`,
        reason: `+${event.xp.amount} xp (${event.xp.skill}): ${event.xp.reason}`,
      };
    case "financial_result":
      return {
        what: `${event.market}: ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} at ${formatCents(event.costCents)}, mark ${formatCents(event.markCents)}${event.settled ? ", settled" : ""}`,
        reason: null,
      };
    case "proposed":
    case "approved":
    case "rejected":
    case "expired":
    case "stale_price":
    case "cap_refused":
    case "suppressed_duplicate":
    case "concentration_skipped":
    case "resting":
    case "filled":
    case "placing":
    case "placed":
    case "failed":
    case "cancelled":
    case "unknown":
      return {
        what: `${event.market}: proposal ${PROPOSAL_OUTCOME_LABEL[event.type]}: ${proposalVerb(event)} ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} at ${formatCents(event.limitCents)}, most it can lose $${(event.maxLossCents / 100).toFixed(2)}: ${event.detail}`,
        reason: null,
      };
    case "position_updated":
      return {
        what: `${event.pair} position (${event.mode === "paper" ? "PAPER" : "LIVE"}): ${event.detail}`,
        reason: null,
      };
    case "strategy_updated":
      return { what: `${strategyDisplayName(event.strategyName)}: ${event.detail}`, reason: null };
    case "trading_state":
      return { what: event.detail, reason: null };
    case "governance":
      return { what: `${event.mark.replaceAll("_", " ")}: ${event.note}`, reason: "no xp: a governance mark is evidence, not a reward" };
  }

}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "stencil border-2 border-line px-2 py-1.5",
        active ? "bg-lime text-ink" : "bg-paper text-ink-muted",
      )}
    >
      {children}
    </button>
  );
}

export function EmploymentRecordTable({
  events,
  tempIds,
  className,
}: {
  events: readonly EmploymentEvent[];
  /** When given, a TEMP filter row is shown. */
  tempIds?: readonly number[];
  className?: string;
}) {
  const [type, setType] = useState<EmploymentEvent["type"] | "all">("all");
  const [temp, setTemp] = useState<number | "all">("all");
  // A long record renders in pages, newest first on screen: thousands of rows
  // at once stall a phone. Nothing is dropped; "Show older" reveals more.
  const [limit, setLimit] = useState(PAGE);

  const rows = useMemo(() => {
    return [...events]
      .filter((e) => (type === "all" ? true : e.type === type))
      .filter((e) => (temp === "all" ? true : e.tempId === temp))
      .sort((a, b) => a.at - b.at);
  }, [events, type, temp]);
  const shown = rows.length > limit ? rows.slice(rows.length - limit) : rows;
  const older = rows.length - shown.length;

  return (
    <div className={className}>
      {tempIds && tempIds.length > 0 && (
        <div className="flex flex-wrap gap-[2px]">
          <Chip active={temp === "all"} onClick={() => { setTemp("all"); setLimit(PAGE); }}>
            all temps
          </Chip>
          {tempIds.map((id) => (
            <Chip key={id} active={temp === id} onClick={() => { setTemp(id); setLimit(PAGE); }}>
              {padTokenId(id)}
            </Chip>
          ))}
        </div>
      )}

      <div className="mt-[2px] flex flex-wrap gap-[2px]">
        <Chip active={type === "all"} onClick={() => { setType("all"); setLimit(PAGE); }}>
          all events
        </Chip>
        {TYPE_ORDER.map((t) => (
          <Chip key={t} active={type === t} onClick={() => { setType(t); setLimit(PAGE); }}>
            {TYPE_LABEL[t]}
          </Chip>
        ))}
      </div>

      <p className="mt-3 font-mono text-xs text-ink-muted">
        {rows.length} of {events.length} events on the record, newest last
        {older > 0 ? `; showing the newest ${shown.length}` : ""}. Entries are appended only: none
        of them can be edited or deleted.
      </p>
      {older > 0 && (
        <button
          type="button"
          onClick={() => setLimit((l) => l + PAGE)}
          className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2 text-ink"
        >
          Show {Math.min(PAGE, older)} older ({older} not shown)
        </button>
      )}

      <div className="mt-2 overflow-x-auto border-2 border-line bg-paper">
        <table className="stack-sm w-full sm:min-w-[44rem] border-collapse text-left">
          <thead>
            <tr className="border-b-2 border-line">
              <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                timestamp
              </th>
              {tempIds && (
                <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                  temp
                </th>
              )}
              <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                event
              </th>
              <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                what happened
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((event) => {
              const d = describe(event);
              return (
                <tr key={event.id} className="border-b-2 border-line-soft align-top">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-ink-muted">
                    {stampUtc(event.at)}
                  </td>
                  {tempIds && (
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                      {padTokenId(event.tempId)}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                    {TYPE_LABEL[event.type]}
                  </td>
                  <td className="px-3 py-2 text-sm">
                    {d.what}
                    {d.reason && (
                      <div className="mt-1 font-mono text-[11px] text-ink-muted">{d.reason}</div>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={tempIds ? 4 : 3} className="px-3 py-4 text-sm text-ink-muted">
                  No events match this filter. Nothing was removed from the record.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
