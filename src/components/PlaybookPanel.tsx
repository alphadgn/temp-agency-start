import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import { readPlaybook } from "@/lib/tournament.functions";
import { surfaceVenueOf } from "@/lib/venue-style";
import { playbookPaperOnlyReason } from "@/domain/playbook-live";
import { PREDICTION_OFF_TEXT } from "@/domain/paper-tournament";
import { setupVisible } from "@/domain/trading-type";
import { useTradingTypeFilter } from "@/components/useTradingType";

const MODE_LABEL: Record<string, string> = { paper: "Paper", manual: "Manual", automatic: "Automatic" };

const money = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`);
const when = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "never");
const STATUS_CLASS: Record<string, string> = { active: "bg-on text-paper", watch: "bg-amber", removed: "bg-sunk" };

type Ranges = Record<string, { lo: number; hi: number }>;

/** The Playbook: setups that passed the full gate, with their entry conditions, last match and forward record. */
export function PlaybookPanel() {
  const read = useServerFn(readPlaybook);
  const q = useQuery({ queryKey: ["playbook"], queryFn: () => read(), refetchInterval: 120_000, retry: false });
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [venue, setVenue] = useState("all");
  const [asset, setAsset] = useState("all");
  const [status, setStatus] = useState("all");
  const [typeFilter] = useTradingTypeFilter();
  const entries = useMemo(() => (q.data?.entries ?? []).filter((e) =>
    (category === "all" || e.category === category) && (venue === "all" || e.venue === venue) && (asset === "all" || e.asset === asset) && (status === "all" || e.status === status) &&
    setupVisible(e.name || e.strategy, typeFilter) &&
    (search.trim() === "" || `${e.name} ${e.strategy} ${e.asset} ${e.venue}`.toLowerCase().includes(search.trim().toLowerCase()))), [q.data, search, category, venue, asset, status, typeFilter]);

  const select = (label: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <label className="flex flex-col text-[10px]">
      <span className="stencil text-ink-muted">{label}</span>
      <select className="border-2 border-line bg-paper px-1 py-0.5 font-mono text-xs" value={value} onChange={(e) => set(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <section className="panel mt-6 p-4" aria-label="Playbook" id="playbook">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Playbook</h2>
        <span className="stencil border-2 border-line px-2 py-0.5 text-[10px]">Setups that passed the full gate</span>
      </div>
      <p className="mt-1 max-w-3xl text-sm">
        A setup enters only after passing the full profitability gate (100 or more trades, net above $0, profit factor 1.2 or more, positive in 60% of test windows, 90-day loss chance below 40%, drawdown within 8.5%). Each desk run checks Active entries: a match is always taken on paper, and the live side follows your own mode. Paper: it stays paper. Manual: it is sent to you as a proposal and you decide. Automatic: it places one real order through the normal live path with every check. It never changes your armed strategy or an open trade. Entries are re-checked daily: Active, Watch after a failed check, Removed after two in a row. Nothing is deleted.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-[10px]">
          <span className="stencil text-ink-muted">Search</span>
          <input className="border-2 border-line bg-paper px-1 py-0.5 font-mono text-xs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="name, asset, strategy" />
        </label>
        {select("Category", category, setCategory, [["all", "All"], ["crypto", "Crypto"], ["prediction", "Prediction markets"]])}
        {select("Venue", venue, setVenue, [["all", "All"], ["kraken", "Kraken"], ["kalshi", "Kalshi"]])}
        {select("Asset", asset, setAsset, [["all", "All"], ["BTC", "BTC"], ["ETH", "ETH"], ["SOL", "SOL"]])}
        {select("Status", status, setStatus, [["all", "All"], ["active", "Active"], ["watch", "Watch"], ["removed", "Removed"]])}
      </div>

      {q.isLoading ? (
        <p className="mt-3 text-sm">Loading.</p>
      ) : q.isError ? (
        <p className="mt-3 text-sm">Could not load the Playbook: {(q.error as Error).message}</p>
      ) : (q.data?.entries.length ?? 0) === 0 ? (
        <p className="mt-3 text-sm">Empty. No setup has passed the full gate yet: none of the 5,950 swept configurations, neither entry model, and no Think Tank setup (they need 100 or more closed trades first).</p>
      ) : entries.length === 0 ? (
        <p className="mt-3 text-sm">No entry matches these filters.</p>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {entries.map((e) => {
            const c = e.conditions as { signal?: string; ranges?: Ranges; hoursUtc?: number[] | null; weekdaysUtc?: number[] | null; timeframeMinutes?: number | null };
            const ev = e.evidence as { source?: string; trades?: number; netUsd?: number; profitFactor?: number | null; maxDrawdownUsd?: number; pLoss90?: number | null };
            return (
              <VenueSurface key={e.id} venue={surfaceVenueOf(e.venue)} className={`border-2 border-line p-3 ${e.off ? "opacity-50 grayscale" : ""}`} as="article">
                <div className="flex flex-wrap items-center gap-2">
                  <VenueChip venue={e.venue} />
                  <h3 className="text-base">{e.name}</h3>
                  <span className={`stencil border border-line px-1 text-[9px] ${STATUS_CLASS[e.status] ?? ""}`}>{e.status.toUpperCase()}</span>
                  <span className="font-mono text-[10px]">v{e.version}</span>
                </div>
                {e.off && <p className="mt-1 text-xs"><span className="stencil border border-line px-1 text-[9px]">OFF</span> {PREDICTION_OFF_TEXT}: it is not matched, not even on paper.</p>}
                {e.status_reason && <p className="mt-1 text-xs">Status: {e.status_reason}</p>}
                {playbookPaperOnlyReason(e.venue) && <p className="mt-1 text-xs"><span className="stencil border border-line px-1 text-[9px]">PAPER ONLY</span> {playbookPaperOnlyReason(e.venue)}.</p>}
                <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-[11px]">
                  <dt>Signal</dt><dd>{c.signal ?? e.strategy}{c.timeframeMinutes ? ` on ${c.timeframeMinutes >= 1440 ? "daily" : `${c.timeframeMinutes}-minute`} bars` : ""}</dd>
                  <dt>Asset</dt><dd>{e.asset}</dd>
                  <dt>Hours (UTC)</dt><dd>{c.hoursUtc ? c.hoursUtc.join(", ") : "any"}</dd>
                  <dt>Weekdays</dt><dd>{c.weekdaysUtc ? c.weekdaysUtc.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(", ") : "any"}</dd>
                  <dt>Passed</dt><dd>{when(e.passed_at)}</dd>
                  <dt>Evidence</dt><dd>{ev.source ?? e.source_kind}: {ev.trades ?? "n/a"} trades, {money(ev.netUsd ?? null)}, PF {ev.profitFactor ?? "n/a"}</dd>
                  <dt>Last match</dt><dd>{when(e.last_match_at)}</dd>
                  <dt>Forward record</dt><dd>{e.forward.trades} trades, {money(e.forward.netUsd)}, {e.forward.wins} wins</dd>
                  <dt>Last re-check</dt><dd>{e.lastCheck ? `${when(e.lastCheck.at)}: ${e.lastCheck.verdict}` : "not yet"}</dd>
                </dl>
                {c.ranges && Object.keys(c.ranges).length > 0 && (
                  <details className="mt-2 font-mono text-[11px]">
                    <summary className="stencil cursor-pointer">Entry ranges</summary>
                    <ul>{Object.entries(c.ranges).map(([k, r]) => <li key={k}>{k}: {r.lo} to {r.hi}</li>)}</ul>
                  </details>
                )}
                <details className="mt-1 font-mono text-[11px]">
                  <summary className="stencil cursor-pointer">Exits and sizing</summary>
                  <pre className="whitespace-pre-wrap break-words">{JSON.stringify({ exits: e.exits, sizing: e.sizing }, null, 1)}</pre>
                </details>
                {e.lastSignal && <p className="mt-1 text-[11px]">Last signal{e.lastSignal.live_mode ? ` (mode: ${MODE_LABEL[e.lastSignal.live_mode] ?? e.lastSignal.live_mode})` : ""}: paper {e.lastSignal.paper_detail}; live {e.lastSignal.live_detail}.</p>}
              </VenueSurface>
            );
          })}
        </div>
      )}

      <div className="mt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-base">Live proposals from the Playbook</h3>
          <span className="stencil border-2 border-line px-2 py-0.5 text-[10px]">LIVE · real funds</span>
        </div>
        <p className="mt-1 max-w-3xl text-xs">
          A live match is sized by your armed strategy's rule for that coin: its stake, daily cap, open-position limit, stop, minimum balance and the venue's own check. With Manual it waits for your approval on Proposals on your dashboard; with Automatic the server decides it with the same checks, including the kill switch right before the order.
        </p>
        {(q.data?.liveProposals.length ?? 0) === 0 ? (
          <p className="mt-2 text-sm">None yet. No Playbook entry has matched on the live book.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {q.data!.liveProposals.map((p) => {
              const filled = Number(p.filled_size ?? 0);
              const order = p.venue_order_id ?? p.order_id;
              return (
                <li key={p.id}>
                  <VenueSurface venue="kraken" className="border-2 border-line p-2 font-mono text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <VenueChip venue="kraken" />
                      <span className="font-sans text-sm">{p.entryName}</span>
                      <span className="stencil border border-line px-1 text-[9px]">{p.state.toUpperCase().replace("_", " ")}</span>
                    </div>
                    <p className="mt-1">{p.pair}: buy {p.size} at limit ${(p.limit_cents / 100).toFixed(2)} (${((p.limit_cents * p.size) / 100).toFixed(2)}); proposed {when(p.created_at)}</p>
                    {p.state === "pending" && <p>Waiting for your decision until {when(p.token_expires_at)}. <a className="underline" href="/dashboard#proposals">Review it</a></p>}
                    {p.decided_at && <p>Decided {when(p.decided_at)}{p.decided_via ? ` (${p.decided_via})` : ""}</p>}
                    {order && <p>Kraken order {order}{filled > 0 ? `: filled ${filled}${p.avg_fill_cents !== null ? ` at $${(Number(p.avg_fill_cents) / 100).toFixed(2)}` : ""}` : ": not filled yet"}</p>}
                    {p.error && <p>Reason: {p.error}</p>}
                  </VenueSurface>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
