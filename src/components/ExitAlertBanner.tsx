import type { PositionAlert } from "@/domain/exit-guard";

/** Red banner naming each position whose exit keeps failing or that has no native stop. */
export function ExitAlertBanner({ alerts, compact = false }: { alerts: readonly PositionAlert[]; compact?: boolean }) {
  if (alerts.length === 0) return null;
  return (
    <div role="alert" className={compact ? "m-2 mt-0 border-2 border-tie bg-tie p-2 font-mono text-[10px] text-paper" : "mb-4 border-2 border-line bg-tie p-3 font-mono text-xs text-paper shadow-[4px_4px_0_0_var(--line)]"}>
      {!compact && <p className="stencil mb-1 font-bold uppercase">Action needed on a live position</p>}
      <ul className="space-y-1">
        {alerts.map((a) => (
          <li key={`${a.positionId}-${a.kind}`} className="break-words">
            {compact && a.kind === "unprotected" ? <strong>UNPROTECTED </strong> : null}
            {a.text}
          </li>
        ))}
      </ul>
    </div>
  );
}
