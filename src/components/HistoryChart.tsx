import { useId } from "react";
import type { HistoryPoint, SeriesKey } from "@/domain/history";
import { stampUtc } from "@/components/EmploymentRecordTable";

/**
 * Inline SVG, no charting library. The line is a step function drawn straight
 * between marks: a point exists where an event moved the total and nowhere
 * else, and nothing is invented between them.
 */

export interface SeriesSpec {
  readonly key: SeriesKey;
  readonly label: string;
  readonly kind: "career" | "money";
  readonly format: (value: number) => string;
  readonly axis: (value: number) => number;
}

const W = 720;
const H = 200;

export function HistoryChart({
  points,
  spec,
}: {
  points: readonly HistoryPoint[];
  spec: SeriesSpec;
}) {
  const tableId = useId();

  if (points.length === 0) {
    return (
      <p className="mt-3 border-2 border-line bg-sunk p-4 font-mono text-xs">
        Nothing on the record yet.
      </p>
    );
  }

  const values = points.map((p) => spec.axis(p[spec.key]));
  const min = Math.min(0, ...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const firstAt = points[0]!.atMs;
  const lastAt = points[points.length - 1]!.atMs;
  const timeSpan = lastAt - firstAt || 1;

  const x = (at: number) => ((at - firstAt) / timeSpan) * W;
  const y = (v: number) => H - ((v - min) / span) * H;

  const d = points
    .map((p, i) => `${i === 0 ? "M" : "L"}${x(p.atMs).toFixed(1)},${y(values[i]!).toFixed(1)}`)
    .join(" ");

  return (
    <div className="mt-3">
      <div className="overflow-x-auto border-2 border-line bg-sunk">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-describedby={tableId}
          aria-label={`${spec.label} over the record, ${points.length} marks, from ${spec.format(
            values[0]!,
          )} to ${spec.format(values[values.length - 1]!)}`}
          className="block h-[200px] w-full min-w-[20rem]"
          preserveAspectRatio="none"
        >
          <line
            x1={0}
            y1={y(0)}
            x2={W}
            y2={y(0)}
            stroke="var(--line-soft)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={d}
            fill="none"
            stroke="var(--color-lime)"
            strokeWidth={3}
            strokeLinecap="butt"
            strokeLinejoin="miter"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 font-mono text-[11px] text-ink-muted">
        <span>{stampUtc(firstAt)}</span>
        <span>
          {spec.format(min)} to {spec.format(max)}
        </span>
        <span>{stampUtc(lastAt)}</span>
      </div>

      <table id={tableId} className="sr-only">
        <caption>
          {spec.label}: every mark on the record, one row per instant a total moved.
        </caption>
        <thead>
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">{spec.label}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.atMs}>
              <td>{stampUtc(p.atMs)}</td>
              <td>{spec.format(values[i]!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
