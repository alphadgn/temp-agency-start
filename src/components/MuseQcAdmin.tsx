import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { validateLiveIndicatorScorecard, type LiveIndicatorScorecard } from "@/domain/muse-qc";
import { adminMuseQc, decideMuseRecommendation } from "@/lib/muse-qc.functions";
import { cn } from "@/lib/utils";

type FilterId = "pending" | "live" | "sent" | "stricken" | "filed";

const FILTERS: { id: FilterId; label: string }[] = [
  { id: "pending", label: "Pending QC" },
  { id: "filed", label: "Filed" },
  { id: "live", label: "Live-Indicator Eval" },
  { id: "sent", label: "Sent Back (1/2)" },
  { id: "stricken", label: "Stricken · Backtest Only" },
];

interface Recommendation {
  id: string;
  findingKey: string;
  kind: string;
  status: string;
  title: string;
  rationale: string;
  failCount: number;
  blockedFromReentry: boolean;
  liveIndicatorScorecard: unknown;
}

function cardOf(value: unknown): LiveIndicatorScorecard | null {
  const checked = validateLiveIndicatorScorecard(value);
  return checked.ok ? checked.scorecard : null;
}

function matches(row: Recommendation, filter: FilterId): boolean {
  if (filter === "pending") return row.status === "pending";
  if (filter === "filed") return row.status === "filed";
  if (filter === "live") return row.status === "live_indicator_eval";
  if (filter === "sent") return row.status === "sent_back" && row.failCount === 1 && !row.blockedFromReentry;
  return row.status === "stricken_backtest_only" || row.blockedFromReentry;
}

function pct(value: number): string {
  return `${Math.round(value * 1000) / 10}%`;
}

function Scorecard({ card }: { card: LiveIndicatorScorecard }) {
  const rows: [string, string][] = [
    ["Win rate", pct(card.win_rate)],
    ["Realized P&L", card.realized_pnl.toFixed(2)],
    ["Drawdown", card.drawdown.toFixed(2)],
    ["Stop-loss hit rate", pct(card.stop_loss_hit_rate)],
    ["Take-profit hit rate", pct(card.take_profit_hit_rate)],
    ["Execution vs signal slippage", pct(card.execution_vs_signal_slippage)],
    ["Baseline delta", card.baseline_delta.toFixed(2)],
    ["Trades opened", String(card.trades_opened)],
  ];
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {rows.map(([label, value]) => (
        <div key={label} className="border border-line bg-paper p-2">
          <dt className="text-[11px] text-ink-muted">{label}</dt>
          <dd className="font-mono text-sm">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Super admin only. The server function checks the role again. */
export function MuseQcAdmin() {
  const list = useServerFn(adminMuseQc);
  const decide = useServerFn(decideMuseRecommendation);
  const qc = useQueryClient();
  const board = useQuery({ queryKey: ["admin-muse-qc"], queryFn: () => list(), refetchInterval: 15_000 });
  const [filter, setFilter] = useState<FilterId>("pending");
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: (input: { id: string; decision: "accept" | "reject" }) => decide({ data: input }),
    onSuccess: (result) => {
      setNote(result.handoff.next);
      void qc.invalidateQueries({ queryKey: ["admin-muse-qc"] });
    },
  });

  if (board.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading Muse QC.</p>;
  if (board.isError) return <p className="font-mono text-xs">Muse QC could not be read.</p>;

  const rows = (board.data?.recommendations ?? []) as Recommendation[];
  const visible = rows.filter((row) => matches(row, filter));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl">Muse QC</h2>
        <span className="stencil rounded-full border border-line px-3 py-1 text-xs">/mcp/think-tank · Independent QC</span>
      </div>
      <p className="max-w-3xl text-sm text-ink-muted">
        Super admin only. A pass files a paper setup and does not wait here. Accept and Reject still apply only to a leftover pending row, and accepting does not arm a strategy.
      </p>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={cn("stencil min-h-11 border-2 border-line px-3 py-1 text-xs", filter === item.id ? "bg-lime" : "bg-bg-raised")}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {note ? <p className="border-2 border-line bg-bg-raised p-3 text-sm">{note}</p> : null}
      <ul className="space-y-3">
        {visible.map((row) => {
          const card = cardOf(row.liveIndicatorScorecard);
          const strike = row.blockedFromReentry || row.status === "stricken_backtest_only";
          const canDecide = row.status === "pending" || row.status === "live_indicator_eval";
          return (
            <li key={row.id} className="border-2 border-line bg-bg-raised p-3">
              <p className="font-mono text-xs text-ink-muted">{row.kind} · {row.status} · {row.findingKey}</p>
              <h3 className="mt-1 text-base">{row.title}</h3>
              <p className="mt-1 text-sm">{row.rationale}</p>
              {row.status === "sent_back" && row.failCount === 1 ? <p className="stencil mt-2 text-xs">Strike 1/2</p> : null}
              {strike ? (
                <p className="mt-2 flex flex-wrap gap-2">
                  <span className="stencil border-2 border-line bg-tie px-2 py-1 text-xs text-paper">Strike 2/2</span>
                  <span className="stencil border-2 border-line px-2 py-1 text-xs">BLOCKED FROM RE-ENTRY</span>
                  <span className="stencil border-2 border-line px-2 py-1 text-xs">PRESERVED IN DB FOR BACKTESTING</span>
                </p>
              ) : null}
              {card ? <Scorecard card={card} /> : null}
              {canDecide ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="stencil min-h-11 border-2 border-line bg-lime px-3" disabled={save.isPending} onClick={() => save.mutate({ id: row.id, decision: "accept" })}>
                    Accept
                  </button>
                  <button type="button" className="stencil min-h-11 border-2 border-line bg-paper px-3" disabled={save.isPending} onClick={() => save.mutate({ id: row.id, decision: "reject" })}>
                    Reject
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {visible.length === 0 ? <p className="text-sm">Nothing in this filter.</p> : null}
    </section>
  );
}
