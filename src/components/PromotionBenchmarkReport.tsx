import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { MonthPoint, PromotionBenchmarkView } from "@/domain/promotion-benchmark";

function CountChart({
  title,
  data,
  note,
}: {
  title: string;
  data: readonly {
    label: string;
    positive: number | null;
    negative: number | null;
    benchmark: number | null;
  }[];
  note: string;
}) {
  return (
    <section>
      <h3 className="text-lg">{title}</h3>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">{note}</p>
      <div className="mt-3 h-72 border-2 border-line bg-bg-raised p-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={[...data]}>
            <CartesianGrid stroke="var(--line-soft)" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Bar dataKey="positive" name="Positive trades" fill="var(--fg)" />
            <Bar dataKey="negative" name="Negative trades" fill="var(--fg-muted)" />
            <Line
              type="linear"
              dataKey="benchmark"
              name="Benchmark (negative × 1.05)"
              stroke="var(--status-on)"
              strokeDasharray="4 4"
              strokeWidth={2}
              dot
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

function monthStatus(month: MonthPoint): string {
  if (month.verdict === "pass") return "pass";
  if (month.verdict === "fail") return "fail";
  if (month.verdict === "unreadable") return "unreadable";
  return month.closed ? "missed" : "no trades";
}

/** Weekly, monthly, and annual counts on one view. No horizon switch. */
export function PromotionBenchmarkReport({ view }: { view: PromotionBenchmarkView }) {
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-xl">Promotion benchmark</h2>
        <p className="mt-1 max-w-3xl text-sm">
          {view.currentTitle} toward {view.promotionTitle}. The clock started 2026-12-02. Weekly,
          monthly, and annual counts are on this view together. Each 30-day month stands alone and
          resets. {view.countBarLabel}. That bar is not a compounding percentage and not win-rate
          percentage points. The evaluation looks across 6 to 12 months. A missed month does not by
          itself fail it. Research only: this graph does not place, approve, or cancel a trade.
        </p>
        <div className={`mt-3 border-2 border-line p-3 ${view.met ? "bg-lime" : "bg-bg-raised"}`}>
          <p className="stencil text-xs font-bold">Displayed title</p>
          <p className="mt-1 font-mono text-sm">{view.displayedTitle}</p>
          <p className="mt-1 text-sm">{view.reason}</p>
        </div>
      </section>
      <CountChart
        title="Weekly"
        data={view.weeks}
        note="Weeks since the clock. Counts stay at zero: trades are stored on the 30-day month and are not split into weeks."
      />
      <CountChart
        title="Monthly"
        data={view.months}
        note="One 30-day month per bar. The benchmark line is the positive count that month needs. Pass or fail is in the table."
      />
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead>
            <tr className="border-b-2 border-line text-left">
              <th className="p-1">Month</th>
              <th className="p-1">Window (UTC)</th>
              <th className="p-1">Positive</th>
              <th className="p-1">Negative</th>
              <th className="p-1">Benchmark</th>
              <th className="p-1">Status</th>
            </tr>
          </thead>
          <tbody>
            {view.months.map((month) => (
              <tr key={month.start} className="border-b border-line-soft">
                <td className="p-1">{month.label}</td>
                <td className="p-1">
                  {month.start.slice(0, 10)} to {month.end.slice(0, 10)}
                </td>
                <td className="p-1">{month.positive === null ? "unreadable" : month.positive}</td>
                <td className="p-1">{month.negative === null ? "unreadable" : month.negative}</td>
                <td className="p-1">{month.benchmark === null ? "unreadable" : month.benchmark}</td>
                <td className="p-1 font-bold">{monthStatus(month)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CountChart
        title="Annual"
        data={view.years}
        note="Each year adds that year's 30-day months. The line is the same +5% count bar on the summed counts, not a compounding rate. Promotion still follows the months."
      />
      <div className="overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead>
            <tr className="border-b-2 border-line text-left">
              <th className="p-1">Year</th>
              <th className="p-1">Positive</th>
              <th className="p-1">Negative</th>
              <th className="p-1">Benchmark</th>
              <th className="p-1">Passed</th>
              <th className="p-1">Failed</th>
              <th className="p-1">Missed</th>
              <th className="p-1">No trades yet</th>
            </tr>
          </thead>
          <tbody>
            {view.years.map((year) => (
              <tr key={year.start} className="border-b border-line-soft">
                <td className="p-1">{year.label}</td>
                <td className="p-1">{year.positive}</td>
                <td className="p-1">{year.negative}</td>
                <td className="p-1">{year.benchmark}</td>
                <td className="p-1">{year.passed}</td>
                <td className="p-1">{year.failed}</td>
                <td className="p-1">{year.missed}</td>
                <td className="p-1">{year.openEmpty}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
