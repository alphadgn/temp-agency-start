import { strategyDisplayName } from "@/domain/strategy-names";
import { useMemo } from "react";
import type { EmploymentEvent } from "@/domain/events";
import { DESK_TITLE, PROPOSAL_OUTCOME_LABEL, proposalVerb } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";

function stamp(at: number): string {
  const d = new Date(at);
  const p = (n: number) => n.toString().padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function line(event: EmploymentEvent): {
  text: string;
  tone: "normal" | "aside" | "seal" | "money" | "refusal";
} {
  switch (event.type) {
    case "hired":
      return { text: `hired: ${event.note}`, tone: "seal" };
    case "assignment_changed":
      return { text: `posting: ${event.note}`, tone: "normal" };
    case "desk_run":
      return { text: `desk run: ${event.mode}: ${event.note}`, tone: "aside" };
    case "clock_in":
      return {
        text: `punch in: ${DESK_TITLE[event.desk]} desk, shift ${event.shiftId}`,
        tone: "normal",
      };
    case "clock_out":
      return {
        text: `punch out: ${DESK_TITLE[event.desk]} desk, shift ${event.shiftId}`,
        tone: "normal",
      };
    case "work_unit":
      return {
        text: `work unit: ${event.summary} (+${event.xp.amount} xp, ${event.xp.skill})`,
        tone: "normal",
      };
    case "decision":
      return event.stance === "stand_aside"
        ? {
            text: `stand aside: ${event.market}: venue ${event.venueCents}c, model ${event.modelCents}c, ${event.rationale}`,
            tone: "aside",
          }
        : {
            text: `decision ${event.stance === "buy_yes" ? "BUY YES" : "BUY NO"}: ${event.market}: venue ${event.venueCents}c, model ${event.modelCents}c, edge ${Math.abs(event.edgePoints).toFixed(1)}pt`,
            tone: "normal",
          };
    case "assignment_given":
      return {
        text: `assignment given: ${event.title}: ${DESK_TITLE[event.desk]} desk, ${event.decisionsRequired} decisions required, pays ${event.xpOnSeal} xp on seal`,
        tone: "seal",
      };
    case "assignment_sealed":
      return {
        text: `assignment sealed: ${event.title}: ${event.decisionsRecorded}/${event.decisionsRequired} decisions, drawdown ${event.peakDrawdownBps}bp of ${event.mandateDrawdownBps}bp mandate`,
        tone: "seal",
      };
    case "promotion_earned":
      return {
        text: `promotion earned: ${event.from} to ${event.to}, waiting for your countersign`,
        tone: "seal",
      };
    case "promotion_granted":
      return {
        text: `promotion: ${event.from} to ${event.to}, evidence ${event.evidence.join(", ")}`,
        tone: "seal",
      };
    case "adjudication":
      return {
        text:
          event.outcome === "refused"
            ? `supervisor REFUSED: ${event.market}: ${event.reason}: ${event.detail}`
            : `supervisor ${event.outcome.replace("_", " ")}: ${event.market}: ${event.detail}`,
        tone: event.outcome === "refused" ? "refusal" : "seal",
      };
    case "signature":
      return {
        text: `signature ${event.state}: ${event.market}: digest ${event.digest.slice(0, 18)}…${event.demo ? " (demo signature, not a real authorisation)" : ""}`,
        tone: "seal",
      };
    case "intel_published":
      return {
        text: `intel filed: ${event.question}: ${event.stance} at ${event.confidence.toFixed(2)} on ${event.basis.replace("_", " ")}: ${event.note} (no xp for filing)`,
        tone: "normal",
      };
    case "intel_cited":
      return {
        text: `intel cited: ${padTokenId(event.citedBy)} used note ${event.noteId} on ${event.question} (+${event.xp.amount} xp, ${event.xp.skill})`,
        tone: "seal",
      };
    case "financial_result":
      return {
        text: `financial result: ${event.market} ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} @ ${event.costCents}c, mark ${event.markCents === null ? "unpriced" : `${event.markCents}c`}`,
        tone: "money",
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
        text: `proposal ${PROPOSAL_OUTCOME_LABEL[event.type]}: ${event.market}: ${proposalVerb(event)} ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} @ ${event.limitCents}c, most it can lose $${(event.maxLossCents / 100).toFixed(2)}: ${event.detail}`,
        tone:
          event.type === "approved" || event.type === "placed"
            ? "seal"
            : event.type === "proposed" || event.type === "placing"
              ? "normal"
              : event.type === "suppressed_duplicate"
                ? "aside"
                : "refusal",
      };
    case "position_updated":
      return { text: `position updated: ${event.pair}: ${event.detail}`, tone: "normal" };
    case "strategy_updated":
      return { text: `strategy updated: ${strategyDisplayName(event.strategyName)}: ${event.detail}`, tone: "normal" };
    case "trading_state":
      return { text: event.detail, tone: event.state === "running" ? "normal" : "refusal" };
    case "governance":
      return { text: `governance: ${event.mark.replaceAll("_", " ")}: ${event.note}`, tone: event.mark === "violation" || event.mark === "risk_freeze" ? "refusal" : "normal" };
  }

}

export interface TerminalStatus {
  tempId: number;
  text: string;
}

export function WorkLogTerminal({
  events,
  statuses = [],
  className,
  maxLines = 220,
}: {
  events: readonly EmploymentEvent[];
  statuses?: readonly TerminalStatus[];
  className?: string;
  maxLines?: number;
}) {
  const rows = useMemo(() => {
    const ordered = [...events].sort((a, b) => a.at - b.at);
    return ordered.slice(Math.max(0, ordered.length - maxLines));
  }, [events, maxLines]);

  return (
    <div
      className={cn(
        "border-2 border-line bg-terminal font-mono text-[11px] leading-[1.6] text-terminal-foreground hard",
        className,
      )}
    >
      <div className="flex items-center justify-between border-b-2 border-terminal-line px-3 py-2">
        <span className="stencil text-terminal-foreground">work log: newest last</span>
        <span className="stencil text-terminal-foreground/60">{rows.length} lines</span>
      </div>

      {statuses.length > 0 && (
        <div className="border-b-2 border-terminal-line px-3 py-2">
          {statuses.map((s) => (
            <div key={s.tempId} className="text-terminal-foreground/80">
              <span className="text-terminal-foreground">{padTokenId(s.tempId)}</span> {s.text}
            </div>
          ))}
        </div>
      )}

      <div className="max-h-[26rem] overflow-y-auto px-3 py-2">
        {rows.map((event) => {
          const l = line(event);
          return (
            <div
              key={event.id}
              className={cn(
                "whitespace-pre-wrap break-words",
                l.tone === "aside" && "text-white/55",
                l.tone === "seal" && "text-white",
                l.tone === "money" && "text-white/70",
                l.tone === "refusal" && "text-tie",
              )}
            >
              <span className="text-white/40">{stamp(event.at)}</span>{" "}
              <span className="text-white/80">{padTokenId(event.tempId)}</span> {l.text}
            </div>
          );
        })}
      </div>
    </div>
  );
}
