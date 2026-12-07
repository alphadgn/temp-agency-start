import type { ResearcherPacket } from "@/domain/researcher-packet";

/** Four fields per indicator, plus the 21-item report. Informational only. */
export function ResearcherReadings({ packet }: { packet: ResearcherPacket | null | undefined }) {
  if (!packet) return null;
  const checked = packet.fields.filter((field) => field.checked);
  const missed = packet.fields.filter((field) => !field.checked);
  return (
    <div className="mt-3 border-t-2 border-line pt-2">
      <p className="stencil text-xs font-bold">
        Researcher · {packet.qualifyingSetup ? "setup" : "No qualifying setup"}
      </p>
      <p className="mt-1 font-mono text-[11px] text-ink-muted">{packet.standardId}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-4 font-mono text-[11px]">
        {packet.report.map((item) => (
          <li key={item.n}>
            <span className="text-ink-muted">{item.title}. </span>
            {item.text}
          </li>
        ))}
      </ol>
      <h3 className="mt-3 text-sm">Checked indicators</h3>
      <ul className="mt-2 space-y-2">
        {checked.map((field) => (
          <li key={field.id} className="border border-line p-2 font-mono text-[11px]">
            <p className="font-bold">
              {field.label}
              {field.kind === "estimate" ? " · estimate" : ""}
            </p>
            <p>Value: {String(field.value)}</p>
            <p>Source: {field.source}</p>
            <p>Timestamp: {field.observedAt}</p>
            <p>Interpretation: {field.interpretation}</p>
          </li>
        ))}
        {checked.length === 0 && (
          <li className="font-mono text-[11px]">No indicator was checked on this row.</li>
        )}
      </ul>
      <h3 className="mt-3 text-sm">Not checked</h3>
      <ul className="mt-2 space-y-1 font-mono text-[11px]">
        {missed.map((field) => (
          <li key={field.id}>
            {field.label}: {field.interpretation}
          </li>
        ))}
      </ul>
    </div>
  );
}
