import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Unavailable taps explain the blocker locally; they never call the assignment writer. */
export function attemptAssignment(reason: string | null, onAssign: () => void): boolean {
  if (reason) return false;
  onAssign();
  return true;
}
export function AssignAction({ reason, onAssign }: { reason: string | null; onAssign: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [highlight, setHighlight] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { setHighlight(false); }, [reason]);
  return (
    <div className="assign-action mt-4 flex flex-col items-start gap-2">
      <Button variant="ghost" type="button" aria-describedby={reason ? id : undefined}
        onClick={() => {
          if (attemptAssignment(reason, onAssign)) return;
          if (timer.current) clearTimeout(timer.current);
          setAttempt((value) => value + 1);
          setHighlight(true);
          timer.current = setTimeout(() => setHighlight(false), 1600);
        }}
        className={cn("assign-button stencil h-auto border-2 border-line px-3 py-2",
          reason ? "bg-sunk text-ink-faint" : "bg-lime text-ink hard-sm")}>
        Assign
      </Button>
      {reason && <p key={attempt} id={id} role="status"
        className={cn("assign-reason font-mono text-xs text-ink-muted", highlight && "assign-feedback")}>{reason}</p>}
    </div>
  );
}