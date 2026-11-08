import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { agentTotal, type RecordVenue, type ReconciledFill, type SectionFigures } from "@/domain/venue-record";
import { formatQty } from "@/domain/live-marks";
import { readVenueRecord, type VenueSection } from "@/lib/venue-record.functions";
import { listOpenPositions, type OpenPositionView } from "@/lib/positions.functions";
import { planVsResult, type PlanVsResultRow } from "@/lib/plan-vs-result.functions";
import { VenueSurface } from "@/components/VenueSurface";
import { cn } from "@/lib/utils";

const NAMES: Record<RecordVenue, string> = { kraken: "Kraken", robinhood: "Robinhood", kalshi: "Kalshi" };

const usd = (n: number | null, sign = false) => {
  if (n === null) return "unknown";
  const abs = Math.abs(n);
  const s = `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: abs < 1 ? 4 : 2 })}`;
  return n < 0 ? `-${s}` : sign && n > 0 ? `+${s}` : s;
};
const at = (ms: number | null) => (ms === null ? "not read" : `read ${new Date(ms).toISOString().slice(11, 16)} UTC`);
const tone = (n: number | null) => (n === null ? "" : n < 0 ? "text-tie" : n > 0 ? "text-on" : "");

const STATUS: Record<ReconciledFill["status"], string> = {
  matched: "in the venue's history ✓",
  not_in_venue_history: "not in the venue's history ✗",
  venue_not_read: "venue history not read",
  paper: "paper (no venue)",
};

function sumUnrealised(rows: readonly OpenPositionView[], mode: "live" | "paper"): number | null {
  const mine = rows.filter((r) => r.mode === mode && r.status === "open");
  return mine.reduce<number | null>((x, r) => (x === null || r.unrealisedUsd === null ? null : x + r.unrealisedUsd), 0);
}

/**
 * The Employment Record by venue: Kraken, Robinhood and Kalshi, each with its
 * real balance, open positions and reconciled trade history, plus the TEMP
 * Agent total. Live and paper never mix; every figure shows when it was read.
 */
export function VenueRecordSections() {
  const recordFn = useServerFn(readVenueRecord);
  const positionsFn = useServerFn(listOpenPositions);
  const planFn = useServerFn(planVsResult);
  const record = useQuery({ queryKey: ["venue-record"], queryFn: () => recordFn(), refetchInterval: 60_000 });
  const positions = useQuery({ queryKey: ["open-positions"], queryFn: () => positionsFn(), refetchInterval: 60_000 });
  const plans = useQuery({ queryKey: ["plan-vs-result"], queryFn: () => planFn({ data: { summary: false } }), staleTime: 60_000 });

  if (record.isLoading) return <p className="mt-6 font-mono text-xs text-ink-muted">Reading each venue.</p>;
  if (record.error || !record.data) {
    return (
      <p role="alert" className="mt-6 font-mono text-xs text-tie">
        The venue record could not be read: {record.error instanceof Error ? record.error.message : "unknown error"}.{" "}
        <button type="button" className="underline" onClick={() => void record.refetch()}>Retry</button>
      </p>
    );
  }
  const open = positions.data ?? [];
  const figures: SectionFigures[] = record.data.sections.map((s) => {
    const rows = open.filter((p) => p.venue === s.venue);
    return {
      venue: s.venue,
      balanceUsd: s.balance.totalUsd,
      balanceComplete: s.balance.complete,
      live: { realisedUsd: s.totals.live.realisedUsd, feesUsd: s.totals.live.feesUsd, unrealisedUsd: sumUnrealised(rows, "live") },
      paper: { realisedUsd: s.totals.paper.realisedUsd, feesUsd: s.totals.paper.feesUsd, unrealisedUsd: sumUnrealised(rows, "paper") },
    };
  });
  const total = agentTotal(figures);

  return (
    <section className="mt-8" aria-labelledby="by-venue">
      <h2 id="by-venue" className="text-2xl">By venue</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">
        Balances are read from each venue. Trade history is our record checked against the venue&rsquo;s own. Live and paper are never added together.
      </p>

      <div className="panel mt-4 p-3 sm:p-4">
        <h3 className="stencil">TEMP Agent total</h3>
        <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-3">
          <Fig label="Balance, all venues read" value={total.balanceUsd === null ? "no venue read" : `${usd(total.balanceUsd)}${total.balanceComplete ? "" : " (incomplete)"}`} />
          <Fig label="Not read" value={total.balancesMissing.length ? total.balancesMissing.map((v) => NAMES[v]).join(", ") : "none"} />
          <Fig label="Read at" value={at(record.data.readAtMs)} />
          <Fig label="LIVE realised, after fees" value={usd(total.live.realisedUsd, true)} cls={tone(total.live.realisedUsd)} />
          <Fig label="LIVE open P&L" value={usd(total.live.unrealisedUsd, true)} cls={tone(total.live.unrealisedUsd)} />
          <Fig label="LIVE fees paid" value={usd(total.live.feesUsd)} />
          <Fig label="PAPER realised" value={usd(total.paper.realisedUsd, true)} cls={tone(total.paper.realisedUsd)} />
          <Fig label="PAPER open P&L" value={usd(total.paper.unrealisedUsd, true)} cls={tone(total.paper.unrealisedUsd)} />
          <Fig label="PAPER fees (modelled)" value={usd(total.paper.feesUsd)} />
        </dl>
      </div>

      {record.data.sections.map((s, i) => (
        <VenueBlock key={s.venue} section={s} figures={figures[i]!} open={open.filter((p) => p.venue === s.venue)} plans={(plans.data ?? []).filter((p) => p.venue === s.venue)} />
      ))}
    </section>
  );
}

function Fig({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-line-soft py-1">
      <dt className="text-ink-muted">{label}</dt>
      <dd className={cn("text-right tabular-nums", cls)}>{value}</dd>
    </div>
  );
}

function VenueBlock({ section: s, figures: f, open, plans }: { section: VenueSection; figures: SectionFigures; open: OpenPositionView[]; plans: PlanVsResultRow[] }) {
  const fills = s.reconciliation.rows.slice(0, 50);
  return (
    <VenueSurface venue={s.venue} className="panel mt-4 p-3 sm:p-4" id={`venue-${s.venue}`}>
      <h3 className="text-xl">{NAMES[s.venue]}</h3>

      <h4 className="stencil mt-3">Balance</h4>
      <dl className="mt-1 grid grid-cols-1 gap-x-6 font-mono text-xs sm:grid-cols-3">
        <Fig label="Total at the venue" value={s.balance.totalUsd === null ? s.balance.note : `${usd(s.balance.totalUsd)}${s.balance.complete ? "" : " (incomplete)"}`} />
        <Fig label="Cash" value={s.balance.cashUsd === null ? "unknown" : usd(s.balance.cashUsd)} />
        <Fig label="Source" value={`${s.balance.totalUsd === null ? "" : `${s.balance.note}, `}${at(s.balance.readAtMs)}`} />
      </dl>

      <h4 className="stencil mt-4">Open positions ({open.length})</h4>
      {open.length === 0 ? (
        <p className="mt-1 font-mono text-xs text-ink-muted">None open.</p>
      ) : (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b-2 border-line text-left">{["Pair", "Mode", "Size", "Entry", "Mark", "Open P&L", "Stop", "Target", "Protection"].map((h) => <th key={h} className="px-1.5 py-1">{h}</th>)}</tr>
            </thead>
            <tbody>
              {open.map((p) => (
                <tr key={p.id} className="border-b border-line-soft">
                  <td className="px-1.5 py-1">{p.pair}</td>
                  <td className="px-1.5 py-1">{p.mode === "live" ? "LIVE" : "PAPER"}</td>
                  <td className="px-1.5 py-1">{formatQty(p.remainingQty, p.lotDecimals)}</td>
                  <td className="px-1.5 py-1">{p.entry ?? "pending"}</td>
                  <td className="px-1.5 py-1">{p.mark ?? "no price"}</td>
                  <td className={cn("px-1.5 py-1", tone(p.unrealisedUsd))}>{usd(p.unrealisedUsd, true)}</td>
                  <td className="px-1.5 py-1">{p.stop > 0 ? p.stop : "none"}</td>
                  <td className="px-1.5 py-1">{p.target ?? "none"}</td>
                  <td className={cn("px-1.5 py-1", p.unprotected && "font-semibold text-tie")}>
                    {p.mode === "paper" ? "app-managed stop (paper)" : p.unprotected ? `UNPROTECTED${p.protectionError ? `: ${p.protectionError}` : ""}` : p.protectiveOrder ? "native stop at the venue" : "app-managed"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h4 className="stencil mt-4">Trade history</h4>
      <dl className="mt-1 grid grid-cols-1 gap-x-6 font-mono text-xs sm:grid-cols-2">
        <Fig label="LIVE realised, after fees" value={usd(f.live.realisedUsd, true)} cls={tone(f.live.realisedUsd)} />
        <Fig label="LIVE fees paid" value={usd(f.live.feesUsd)} />
        <Fig label="PAPER realised" value={usd(f.paper.realisedUsd, true)} cls={tone(f.paper.realisedUsd)} />
        <Fig label="PAPER fees (modelled)" value={usd(f.paper.feesUsd)} />
      </dl>
      <p className="mt-2 font-mono text-[11px] text-ink-muted">{s.historyNote}{s.historyReadAtMs !== null ? ` ${at(s.historyReadAtMs)}.` : ""}</p>
      {s.reconciliation.missingFromRecord.length > 0 && (
        <p role="alert" className="mt-1 font-mono text-[11px] text-tie">
          {s.reconciliation.missingFromRecord.length} {NAMES[s.venue]} trade{s.reconciliation.missingFromRecord.length === 1 ? "" : "s"} on orders this app placed {s.reconciliation.missingFromRecord.length === 1 ? "is" : "are"} not on our record yet: {s.reconciliation.missingFromRecord.map((t) => `${t.side} ${t.volume} ${t.pair} at ${t.price}`).join("; ")}.
        </p>
      )}
      {s.reconciliation.otherTrades > 0 && (
        <p className="mt-1 font-mono text-[11px] text-ink-muted">{s.reconciliation.otherTrades} other trade{s.reconciliation.otherTrades === 1 ? "" : "s"} on this account were not placed by the app and are not counted.</p>
      )}
      {fills.length === 0 ? (
        <p className="mt-1 font-mono text-xs text-ink-muted">No fills on the record for {NAMES[s.venue]}.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b-2 border-line text-left">{["When (UTC)", "Mode", "Side", "Pair", "Size", "Price", "Fee", "Realised", "Venue check"].map((h) => <th key={h} className="px-1.5 py-1">{h}</th>)}</tr>
            </thead>
            <tbody>
              {fills.map((r) => (
                <tr key={`${r.fill.tradeId}:${r.fill.filledAt}`} className="border-b border-line-soft">
                  <td className="px-1.5 py-1">{r.fill.filledAt.slice(0, 16).replace("T", " ")}</td>
                  <td className="px-1.5 py-1">{r.fill.mode === "live" ? "LIVE" : "PAPER"}</td>
                  <td className="px-1.5 py-1">{r.fill.side}</td>
                  <td className="px-1.5 py-1">{r.fill.symbol}</td>
                  <td className="px-1.5 py-1">{r.fill.size}</td>
                  <td className="px-1.5 py-1">{r.fill.price}</td>
                  <td className="px-1.5 py-1">{usd(r.fill.feeUsd)}</td>
                  <td className={cn("px-1.5 py-1", tone(r.fill.realisedUsd ?? null))}>{r.fill.realisedUsd === undefined ? "opening" : usd(r.fill.realisedUsd, true)}</td>
                  <td className={cn("px-1.5 py-1", r.status === "not_in_venue_history" && "text-tie")}>{STATUS[r.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {s.reconciliation.rows.length > fills.length && <p className="mt-1 font-mono text-[11px] text-ink-muted">Newest 50 of {s.reconciliation.rows.length} fills shown; the full record is below.</p>}
        </div>
      )}

      <h4 className="stencil mt-4">Plan vs result</h4>
      {plans.length === 0 ? (
        <p className="mt-1 font-mono text-xs text-ink-muted">No positions on {NAMES[s.venue]} to check against their plan.</p>
      ) : (
        <ul className="mt-1 space-y-1 font-mono text-[11px]">
          {plans.slice(0, 20).map((p) => (
            <li key={p.id} className={cn(p.followed === false && "text-tie")}>
              {p.openedAt?.slice(0, 10) ?? ""} {p.pair} {p.mode === "live" ? "LIVE" : "PAPER"}: {p.verdict}{p.reason ? ` (${p.reason})` : ""}
            </li>
          ))}
        </ul>
      )}
    </VenueSurface>
  );
}
