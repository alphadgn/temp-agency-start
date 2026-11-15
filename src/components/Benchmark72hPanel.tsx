import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { admin72hBenchmark } from "@/lib/admin.functions";
import { EXPECTANCY_HURDLE_PCT } from "@/domain/benchmark-72h";

export function Benchmark72hPanel() {
  const read = useServerFn(admin72hBenchmark);
  const q = useQuery({ queryKey: ["admin-72h-benchmark"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs">Loading...</p>;
  if (q.error || !q.data) return <p className="font-mono text-xs text-tie">Benchmark could not be read.</p>;
  const b = q.data;
  const data = b.epochs.map((e) => ({ name: `Ep ${e.index}`, expectancy: e.expectancyPct, qc: e.qcPassRate }));
  return (
    <section>
      <h2 className="text-xl">72-hour benchmark improvement checker</h2>
      <p className="mt-1 max-w-3xl text-sm">Super admin only. Each epoch is 72 hours. Expectancy is the mean realised return per closed position; QC pass rate is the share of risk reviews that passed inspection. No closed trades means expectancy unknown, never 0.</p>
      <div className={`mt-3 border-2 border-line p-3 ${b.degradation ? "bg-tie text-bg" : "bg-bg-raised"}`}>
        <p className="stencil text-xs font-bold">Written audit line item</p>
        <p className="mt-1 font-mono text-sm">{b.lineItem}</p>
      </div>
      <div className="mt-4 h-72 border-2 border-line bg-bg-raised p-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data}>
            <CartesianGrid stroke="var(--line-soft)" />
            <XAxis dataKey="name" tick={{ fontSize: 11 }} />
            <YAxis yAxisId="l" tick={{ fontSize: 11 }} unit="%" />
            <YAxis yAxisId="r" orientation="right" domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
            <Tooltip />
            <ReferenceLine yAxisId="l" y={EXPECTANCY_HURDLE_PCT} stroke="var(--fg-muted)" strokeDasharray="4 4" label={{ value: `Hurdle ${EXPECTANCY_HURDLE_PCT}%`, fontSize: 10 }} />
            <Line yAxisId="l" type="linear" dataKey="expectancy" name="Expectancy %" stroke="var(--fg)" strokeWidth={2} connectNulls dot />
            <Line yAxisId="r" type="linear" dataKey="qc" name="QC pass rate %" stroke="var(--status-on)" strokeDasharray="6 3" strokeWidth={2} connectNulls dot />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full font-mono text-xs">
          <thead><tr className="border-b-2 border-line text-left"><th className="p-1">Epoch</th><th className="p-1">Window (UTC)</th><th className="p-1">Expectancy</th><th className="p-1">Trades</th><th className="p-1">QC pass</th><th className="p-1">Delta</th><th className="p-1">Status</th></tr></thead>
          <tbody>
            {[...b.epochs].reverse().map((e) => (
              <tr key={e.index} className="border-b border-line-soft">
                <td className="p-1">Ep {e.index}</td>
                <td className="p-1">{e.start.slice(5, 16).replace("T", " ")} to {e.end.slice(5, 16).replace("T", " ")}</td>
                <td className="p-1">{e.expectancyPct === null ? "unknown" : `${e.expectancyPct}%`}</td>
                <td className="p-1">{e.trades}</td>
                <td className="p-1">{e.qcPassRate === null ? "unknown" : `${e.qcPassRate}% (${e.reviews})`}</td>
                <td className="p-1">{e.deltaPct === null ? "n/a" : `${e.deltaPct > 0 ? "+" : ""}${e.deltaPct}%`}</td>
                <td className="p-1 font-bold">{e.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
