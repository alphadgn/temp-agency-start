import { useState } from "react";
import { DESK_TITLE, type Desk } from "@/domain/events";
import { DESK_ORDER, deskGateReason, rankReaches } from "@/domain/desks";
import type { CareerRecord } from "@/domain/career";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";

/**
 * Punch in and punch out. Both append an event; neither mutates anything.
 * The persisted event types stay clock_in / clock_out.
 */
export function ShiftControls({
  career,
  className,
}: {
  career: CareerRecord;
  className?: string;
}) {
  const { append, nextEventId } = useLedger();
  const qualified = DESK_ORDER.filter((d) => rankReaches(career.rank, d));
  const [desk, setDesk] = useState<Desk>(qualified[0] ?? "training");

  const punchIn = () => {
    const at = Date.now();
    append({
      id: nextEventId(),
      at,
      tempId: career.tempId,
      type: "clock_in",
      desk,
      shiftId: `S-${career.tempId}-${at}`,
    });
  };

  const punchOut = () => {
    append({
      id: nextEventId(),
      at: Date.now(),
      tempId: career.tempId,
      type: "clock_out",
      desk: career.currentDesk ?? desk,
      shiftId: `S-${career.tempId}-open`,
    });
  };

  if (career.onShift) {
    return (
      <div className={cn("flex flex-wrap items-center gap-2", className)}>
        <span className="font-mono text-xs text-on">
          on shift at {DESK_TITLE[career.currentDesk ?? "research"]}
        </span>
        <button
          type="button"
          onClick={punchOut}
          className="stencil border-2 border-line bg-paper px-3 py-2 hard-sm"
        >
          Punch out
        </button>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <label className="stencil text-ink-muted" htmlFor={`desk-${career.tempId}`}>
        Desk
      </label>
      <select
        id={`desk-${career.tempId}`}
        value={desk}
        onChange={(e) => setDesk(e.target.value as Desk)}
        className="border-2 border-line bg-paper px-2 py-2 font-mono text-xs"
      >
        {DESK_ORDER.map((d) => {
          const reason = deskGateReason(career.rank, d);
          return (
            <option key={d} value={d} disabled={reason !== null}>
              {DESK_TITLE[d]}
              {reason ? " — rank too low" : ""}
            </option>
          );
        })}
      </select>
      <button
        type="button"
        onClick={punchIn}
        className="stencil border-2 border-line bg-lime px-3 py-2 text-ink hard-sm"
      >
        Punch in
      </button>
    </div>
  );
}
