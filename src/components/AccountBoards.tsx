import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { readAccountBoards } from "@/lib/account-boards.functions";
export function AccountBoards() {
  const read = useServerFn(readAccountBoards);
  const q = useQuery({ queryKey: ["account-boards-v14"], queryFn: () => read(), refetchInterval: 60_000 });
  return <div>
    <p className="mt-2 max-w-3xl text-sm">Accounts score 100 points for closes earning at least $5 net after fees. Paper and live each allow 20 scoring closes per New York day. Ranks come from work quality, never these points.</p>
    {q.error && <p role="alert" className="mt-3 font-mono text-xs text-tie">{q.error.message}</p>}
    {(["paper", "live"] as const).map((pool) => <section key={pool} className="mt-8 border-y-2 border-line py-4">
      <h2 className="text-xl">{pool === "paper" ? "Weekly PAPER champion" : "Monthly LIVE champion"}</h2>
      <p className="stencil mt-1 text-ink-muted">{pool === "paper" ? q.data?.week : q.data?.month}</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left font-mono text-xs"><thead><tr className="border-b-2 border-line-soft"><th className="py-2">Account</th><th>Period points</th><th>All-time</th></tr></thead><tbody>
        {(q.data?.rows ?? []).filter((r) => r.pool === pool).map((r) => <tr key={r.account_label} className="border-b border-line-soft"><td className="py-3">{r.account_label}</td><td>{r.period_points}</td><td>{r.all_time_points}</td></tr>)}
      </tbody></table></div>
      {q.isSuccess && !(q.data?.rows ?? []).some((r) => r.pool === pool) && <p className="mt-3 font-mono text-xs text-ink-muted">No eligible account scores recorded.</p>}
    </section>)}
  </div>;
}