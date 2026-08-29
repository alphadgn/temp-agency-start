import { useState } from "react";
import { WorkLogTerminal, type TerminalStatus } from "@/components/WorkLogTerminal";
import type { EmploymentEvent } from "@/domain/events";

export function AutomationStrip({
  events,
  statuses,
}: {
  events: readonly EmploymentEvent[];
  statuses: readonly TerminalStatus[];
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b-2 border-line bg-sunk">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2">
        <span className="stencil text-ink-muted">
          Automation — {statuses.length} TEMPs on shift, {events.length} events on the record
        </span>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="stencil border-2 border-line bg-paper px-3 py-1.5"
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <div className="mx-auto max-w-6xl px-4 pb-4">
          <WorkLogTerminal events={events} statuses={statuses} maxLines={80} />
        </div>
      )}
    </div>
  );
}
