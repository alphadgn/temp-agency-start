import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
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

import {
  formatBenchmark,
  type MonthProgress,
  type PromotionBenchmark,
  type WeekProgress,
  type YearProgress,
} from "@/domain/promotion-benchmark";
import { adminPromotionBenchmark } from "@/lib/admin.functions";

const STANDING_LABEL: Record<MonthProgress["standing"], string> = {
  upcoming: "upcoming",
  in_progress: "in progress",
  passing: "passing",
  failing: "failing",
  missed: "missed",
  pass: "pass",
  fail: "fail",
};

function CountChart({
  title,
  caption,
  data,
  benchmark,
}: {
  title: string;
  caption: string;
  data: readonly {
    label: string;
    positive: number | null;
    negative: number | null;
    benchmarkPositive?: number;
  }[];
  benchmark: boolean;
}) {
  return (
    <section>
      <h3 className="text-lg">{title}</h3>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">{caption}</p>
      <div className="mt-3 h-72 overflow-x-auto border-2 border-line bg-bg-raised p-2">
        <div className="h-full min-w-[720px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.map((row) => ({ ...row }))}>
              <CartesianGrid stroke="var(--line-soft)" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={data.length > 16 ? 3 : 0} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Bar dataKey="positive" name="Positive trades" fill="var(--status-on)" />
              <Bar dataKey="negative" name="Negative trades" fill="var(--fg)" />
              {benchmark ? (
                <Line
                  type="linear"
                  dataKey="benchmarkPositive"
                  name="Benchmark (negative × 1.05)"
                  stroke="var(--fg-muted)"
                  strokeDasharray="4 4"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                />
              ) : null}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}

function weekCaption(week: WeekProgress): string {
  if (week.standing === "unsplit") return "not split from the month";
  if (week.positive === null || week.negative === null) return "not recorded";
  return `${week.positive} positive, ${week.negative} negative`;
}

function yearVerdict(year: YearProgress, promotionTitle: string): string {
  if (year.benchmarkMet)
    return `Benchmark met. Promotion is to ${promotionTitle}. This screen does not grant it.`;
  if (year.automaticFail)
    return "A completed month is below the +5% bar. A missed month is not what failed it.";
  if (year.openFailing > 0)
    return "The open month is below the +5% bar, so the benchmark is not met yet.";
  if (year.review === "before_review")
    return `${year.completed} completed months. The review starts after 6 completed months.`;
  if (year.passed === 0)
    return "Missed months do not fail this review. No traded month has met the bar, so the benchmark is not met.";
  return "Traded months met the bar so far.";
}

export function PromotionBenchmarkPanel() {
  const read = useServerFn(adminPromotionBenchmark);
  const q = useQuery({ queryKey: ["admin-promotion-benchmark"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs">Loading...</p>;
  if (q.error || !q.data)
    return <p className="font-mono text-xs text-tie">Promotion benchmark could not be read.</p>;
  return <PromotionBenchmarkCharts view={q.data} />;
}

/** Weekly, monthly, and annual charts together. There is no timeframe switch. */
export function PromotionBenchmarkCharts({ view }: { view: PromotionBenchmark }) {
  const monthRows = view.monthly.map((month) => ({
    label: month.label,
    positive: month.positive,
    negative: month.negative,
    benchmarkPositive: month.benchmarkPositive,
  }));
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-xl">Promotion benchmark</h2>
        <p className="mt-1 max-w-3xl text-sm">
          {view.liaison}, working toward {view.promotionTitle}. Set by {view.setBy}. Clock started{" "}
          {view.clock.slice(0, 10)}.
        </p>
        <p className="mt-2 max-w-3xl text-sm text-ink-muted">{view.rule}</p>
        <p className="mt-2 font-mono text-xs">
          {view.tradesRecorded === 0
            ? "No positive or negative trades are recorded yet. The graph starts at zero."
            : `${view.tradesRecorded} trades recorded.`}
        </p>
      </section>
      <CountChart
        title="Weekly"
        caption="Each week starts on the clock. A week is zero when every 30-day month it touches recorded zero trades. A week inside a month that has trades is left blank, because those trades are not split across weeks."
        data={view.weekly.map((week) => ({
          label: week.label,
          positive: week.positive,
          negative: week.negative,
        }))}
        benchmark={false}
      />
      <CountChart
        title="Monthly"
        caption="Each bar pair is one 30-day month. The dashed line is that month's own bar: negative trades × 1.05. The next month starts both counts again."
        data={monthRows}
        benchmark
      />
      <CountChart
        title="Annual"
        caption="Each year is twelve 30-day months added together. The dashed line is the sum of those months' own bars. It does not compound, and it is not the promotion verdict."
        data={view.annual.map((year) => ({
          label: year.label,
          positive: year.positive,
          negative: year.negative,
          benchmarkPositive: year.benchmarkPositive,
        }))}
        benchmark
      />
      <MonthTable months={view.monthly} />
      <AnnualTable years={view.annual} promotionTitle={view.promotionTitle} />
      <WeekTable weeks={view.weekly} />
    </div>
  );
}

function MonthTable({ months }: { months: readonly MonthProgress[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-mono text-xs">
        <thead>
          <tr className="border-b-2 border-line text-left">
            <th className="p-1">Month</th>
            <th className="p-1">Window (UTC)</th>
            <th className="p-1">Positive</th>
            <th className="p-1">Negative</th>
            <th className="p-1">Benchmark</th>
            <th className="p-1">Standing</th>
          </tr>
        </thead>
        <tbody>
          {months.map((month) => (
            <tr key={month.index} className="border-b border-line-soft">
              <td className="p-1">{month.label}</td>
              <td className="p-1">
                {month.start} to {month.end}
              </td>
              <td className="p-1">{month.positive}</td>
              <td className="p-1">{month.negative}</td>
              <td className="p-1">{formatBenchmark(month.benchmarkPositive)}</td>
              <td className="p-1 font-bold">{STANDING_LABEL[month.standing]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AnnualTable({
  years,
  promotionTitle,
}: {
  years: readonly YearProgress[];
  promotionTitle: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-mono text-xs">
        <thead>
          <tr className="border-b-2 border-line text-left">
            <th className="p-1">Year</th>
            <th className="p-1">Positive</th>
            <th className="p-1">Negative</th>
            <th className="p-1">Pass</th>
            <th className="p-1">Fail</th>
            <th className="p-1">Missed</th>
            <th className="p-1">Review</th>
          </tr>
        </thead>
        <tbody>
          {years.map((year) => (
            <tr key={year.index} className="border-b border-line-soft">
              <td className="p-1">{year.label}</td>
              <td className="p-1">{year.positive}</td>
              <td className="p-1">{year.negative}</td>
              <td className="p-1">{year.passed}</td>
              <td className="p-1">{year.failed}</td>
              <td className="p-1">{year.missed}</td>
              <td className="p-1">{yearVerdict(year, promotionTitle)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WeekTable({ weeks }: { weeks: readonly WeekProgress[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full font-mono text-xs">
        <thead>
          <tr className="border-b-2 border-line text-left">
            <th className="p-1">Week</th>
            <th className="p-1">Window (UTC)</th>
            <th className="p-1">Counts</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.index} className="border-b border-line-soft">
              <td className="p-1">{week.label}</td>
              <td className="p-1">
                {week.start} to {week.end}
              </td>
              <td className="p-1">
                {weekCaption(week)}
                {week.standing === "upcoming" ? " · upcoming" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
