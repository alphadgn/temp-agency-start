import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { EmploymentEvent } from "@/domain/events";
import { foldFinancial, formatCents, formatUsd, type PositionValuation } from "@/domain/financial";
import { foldRoster } from "@/domain/roster";
import { padTokenId } from "@/domain/seed";
import { useLedger } from "@/lib/ledger";
import { combinedSeries, historySeries, type SeriesKey } from "@/domain/history";
import { toLedgers } from "@/domain/dashboard";
import { HistoryChart, type SeriesSpec } from "@/components/HistoryChart";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/performance")({
  head: () => ({
    meta: [
      { title: "Performance — the money book" },
      {
        name: "description",
        content:
          "Realised and unrealised P&L folded from the record. Positions with no usable price are excluded and named, never valued at a guess.",
      },
      { property: "og:title", content: "Performance — the money book" },
      {
        property: "og:description",
        content: "Cost basis, marked value, the position table and the equity curve.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PerformancePage,
});

interface Row extends PositionValuation {
  readonly tempId: number;
}

function markedValue(tempIds: readonly number[], events: readonly EmploymentEvent[]): number {
  return tempIds.reduce((sum, id) => sum + foldFinancial(id, events).markedValueUsd, 0);
}

function Tile({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "warn" | undefined;
}) {
  return (
    <div className="bg-paper p-4">
      <div className="stencil text-ink-muted">{label}</div>
      <div
        className={cn(
          "mt-2 font-mono text-2xl font-medium tabular-nums",
          tone === "warn" && "text-tie",
        )}
      >
        {value}
      </div>
      <div className="mt-1 font-mono text-[11px] text-ink-faint">{note}</div>
    </div>
  );
}

const SERIES: readonly SeriesSpec[] = [
  {
    key: "xp",
    label: "XP",
    kind: "career",
    format: (v) => `${Math.round(v)} xp`,
    axis: (v) => v,
  },
  {
    key: "unitsOfWork",
    label: "Units of work",
    kind: "career",
    format: (v) => `${Math.round(v)} units`,
    axis: (v) => v,
  },
  {
    key: "sealed",
    label: "Sealed assignments",
    kind: "career",
    format: (v) => `${Math.round(v)} sealed`,
    axis: (v) => v,
  },
  {
    key: "workedSecs",
    label: "Hours worked",
    kind: "career",
    format: (v) => `${v.toFixed(1)}h`,
    axis: (v) => v / 3600,
  },
  {
    key: "netPnlCents",
    label: "Net P&L",
    kind: "money",
    format: (v) => `${v >= 0 ? "+" : "-"}$${Math.abs(v).toFixed(2)}`,
    axis: (v) => v / 100,
  },
];

function PerformancePage() {
  const { events } = useLedger();
  const [seriesKey, setSeriesKey] = useState<SeriesKey>("xp");

  const history = useMemo(() => {
    const staff = foldRoster(events).map((r) => ({ tempId: r.tempId, name: r.name }));
    const h = historySeries(
      staff,
      toLedgers(
        staff.map((s) => s.tempId),
        events,
      ),
    );
    return { ...h, points: combinedSeries(h) };
  }, [events]);

  const spec = SERIES.find((s) => s.key === seriesKey) ?? SERIES[0]!;

  const model = useMemo(() => {
    const tempIds = foldRoster(events).map((r) => r.tempId);
    const books = tempIds.map((id) => foldFinancial(id, events));

    const rows: Row[] = books.flatMap((b) => b.positions.map((p) => ({ ...p, tempId: b.tempId })));

    const costBasisUsd = books.reduce((s, b) => s + b.costBasisUsd, 0);
    const markedValueUsd = books.reduce((s, b) => s + b.markedValueUsd, 0);
    const unpricedOpen = rows.filter((r) => !r.settled && r.markCents === null);
    const unpricedSettled = rows.filter((r) => r.settled && r.markCents === null);

    const realisedUsd =
      unpricedSettled.length > 0 ? null : books.reduce((s, b) => s + (b.realisedUsd ?? 0), 0);

    const pricedOpenCost = rows
      .filter((r) => !r.settled && r.markCents !== null)
      .reduce((s, r) => s + (r.shares * r.costCents) / 100, 0);
    const unrealisedUsd = unpricedOpen.length > 0 ? null : markedValueUsd - pricedOpenCost;

    // Equity curve: marked value of open positions at each instant the record
    // was written to. Unpriced positions are excluded from every point.
    const stamps = [
      ...new Set(events.filter((e) => e.type === "financial_result").map((e) => e.at)),
    ].sort((a, b) => a - b);
    const curve = stamps.map((at) => ({
      at,
      value: markedValue(
        tempIds,
        events.filter((e) => e.at <= at),
      ),
    }));

    return {
      rows: rows.sort((a, b) => a.tempId - b.tempId || a.market.localeCompare(b.market)),
      costBasisUsd,
      markedValueUsd,
      realisedUsd,
      unrealisedUsd,
      unpricedOpen,
      unpricedSettled,
      curve,
      simulated: rows.filter((r) => r.simulated).length,
      complete: books.every((b) => b.valuationComplete),
    };
  }, [events]);

  const incomplete = !model.complete;
  const width = 720;
  const height = 180;
  const values = model.curve.map((p) => p.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 1;
  const span = max - min || 1;
  const path = model.curve
    .map((p, i) => {
      const x = model.curve.length > 1 ? (i / (model.curve.length - 1)) * width : 0;
      const y = height - ((p.value - min) / span) * height;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Performance</h1>
      <p className="mt-2 max-w-3xl text-sm">
        Money only. Nothing on this page contributes to XP or rank; career is folded separately from
        work quality and never reads a number from here.
      </p>

      {incomplete && (
        <p className="mt-3 max-w-3xl border-2 border-tie bg-paper p-3 font-mono text-xs text-tie">
          This valuation is incomplete. {model.unpricedOpen.length} open and{" "}
          {model.unpricedSettled.length} settled position(s) had no usable price and are excluded
          from every total below. They are named in the table as unpriced.
        </p>
      )}

      <section className="mt-5 border-2 border-line bg-line">
        <div className="grid grid-cols-2 gap-[2px] md:grid-cols-4">
          <Tile
            label="Cost basis"
            value={formatUsd(model.costBasisUsd)}
            note="paid for open positions"
          />
          <Tile
            label="Marked value"
            value={formatUsd(model.markedValueUsd)}
            note={
              model.unpricedOpen.length === 0
                ? "every open position has a usable price"
                : `${model.unpricedOpen.length} open position(s) excluded — no usable price`
            }
          />
          <Tile
            label="Unrealised"
            value={formatUsd(model.unrealisedUsd, true)}
            note={
              model.unrealisedUsd === null
                ? "unpriced: an open position has no usable mark"
                : "marked value less the cost of priced open positions"
            }
            tone={model.unrealisedUsd === null ? "warn" : undefined}
          />
          <Tile
            label="Realised"
            value={formatUsd(model.realisedUsd, true)}
            note={
              model.realisedUsd === null
                ? `unpriced: ${model.unpricedSettled
                    .map((p) => `${padTokenId(p.tempId)} ${p.market}`)
                    .join(", ")} settled with no usable price`
                : "settled positions, proceeds less cost"
            }
            tone={model.realisedUsd === null ? "warn" : undefined}
          />
        </div>
      </section>

      {model.realisedUsd === null && (
        <p className="mt-3 max-w-3xl font-mono text-xs text-tie">
          Realised P&L is unpriced, not zero. These settled positions had no usable settlement
          price:{" "}
          {model.unpricedSettled
            .map(
              (p) =>
                `${padTokenId(p.tempId)} ${p.market} (${p.shares} shares at ${formatCents(p.costCents)})`,
            )
            .join("; ")}
          . Nothing is substituted for the missing mark.
        </p>
      )}

      <section className="panel mt-6 p-4">
        <h2 className="text-base">Equity curve</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Marked value of open positions across the seeded history. Points exclude any position
          without a usable price, so the line is a floor on value, not the whole book.
        </p>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Equity curve, ${model.curve.length} points, from ${formatUsd(min)} to ${formatUsd(max)}`}
          className="mt-3 w-full border-2 border-line bg-sunk"
          preserveAspectRatio="none"
          height={180}
        >
          <path
            d={path}
            fill="none"
            stroke="var(--line)"
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div className="mt-2 flex justify-between font-mono text-[11px] text-ink-muted">
          <span>{model.curve.length > 0 ? stampUtc(model.curve[0]!.at) : "no points"}</span>
          <span>
            {formatUsd(min)} to {formatUsd(max)}
          </span>
          <span>
            {model.curve.length > 0 ? stampUtc(model.curve[model.curve.length - 1]!.at) : ""}
          </span>
        </div>
      </section>

      <section className="mt-6">
        <h2 className="text-xl">Positions</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          {model.simulated} of {model.rows.length} row(s) are Paper desk fills and are simulated.
        </p>
        <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
          <table className="w-full min-w-[54rem] border-collapse text-left">
            <caption className="sr-only">
              Every position folded from the record, with unpriced rows named.
            </caption>
            <thead>
              <tr className="border-b-2 border-line">
                {["TEMP", "Market", "Outcome", "Shares", "Cost", "Mark", "State", "Unrealised"].map(
                  (h) => (
                    <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row) => (
                <tr key={`${row.tempId}-${row.positionId}`} className="border-b-2 border-line-soft">
                  <td className="px-3 py-2 font-mono text-xs">
                    <Link to="/temps/$id" params={{ id: String(row.tempId) }} className="underline">
                      {padTokenId(row.tempId)}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-sm">
                    {row.market}
                    {row.simulated && (
                      <span className="stencil ml-2 border-2 border-line px-1 py-0.5 text-ink-muted">
                        simulated
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs uppercase">{row.outcome}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">{row.shares}</td>
                  <td className="px-3 py-2 font-mono text-xs tabular-nums">
                    {formatCents(row.costCents)}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 font-mono text-xs tabular-nums",
                      row.markCents === null && "text-tie",
                    )}
                  >
                    {formatCents(row.markCents)}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {row.settled ? "settled" : "open"}
                    {row.markCents === null && " · excluded from totals"}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 font-mono text-xs tabular-nums",
                      row.unrealisedUsd === null && "text-ink-muted",
                    )}
                  >
                    {row.settled ? "—" : formatUsd(row.unrealisedUsd, true)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="mt-6 max-w-3xl text-sm text-ink-muted">
        The most any position here can lose is exactly what it cost. There is no borrow and no short
        on this venue: taking the other side means buying the opposite outcome. Career surfaces are
        on{" "}
        <Link to="/employment-record" className="underline">
          the employment record
        </Link>
        .
      </p>
    </main>
  );
}
