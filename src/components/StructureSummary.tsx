import type { PairStructureSummary } from "@/domain/review-structure";

const STATE: Record<string, string> = { pass: "pass", fail: "fail", na: "n/a" };
const price = (value: number | null | undefined) => (value === null || value === undefined ? "none" : value.toLocaleString(undefined, { maximumFractionDigits: 2 }));

/** Per-pair market structure. Informational. It does not place or block an order. */
export function StructureSummary({ summary }: { summary: PairStructureSummary | null | undefined }) {
  if (!summary) return <p className="mt-2 font-mono text-[11px] text-ink-muted">Market structure arrives with the next review.</p>;
  const liq = summary.liquidation;
  return (
    <div className="mt-3 border-t-2 border-line pt-2 font-mono text-[11px]">
      <p className="stencil text-xs font-bold">Market structure · confluence only</p>
      <p className="mt-1 text-ink-muted">These readings add weight. None of them is a gate, and a missing feed is n/a.</p>
      <section className="mt-2">
        <h3 className="stencil font-bold">CME gaps (BTC)</h3>
        {summary.cme.status === "na" ? <p>{summary.cme.reason}</p> : (
          <p>
            {summary.cme.note} Unfilled {summary.cme.unfilled}. Above {price(summary.cme.nearest.above?.low)}–{price(summary.cme.nearest.above?.high)}. Below {price(summary.cme.nearest.below?.low)}–{price(summary.cme.nearest.below?.high)}.
            {summary.cme.nearest.inside ? ` Price is inside ${price(summary.cme.nearest.inside.low)}–${price(summary.cme.nearest.inside.high)}.` : ""}
          </p>
        )}
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">Order book</h3>
        <p>Spread gate {summary.book.spreadGate}{summary.book.spreadPct === null ? "" : ` (${summary.book.spreadPct.toFixed(3)}%)`} · thin book {summary.book.thinBook}</p>
        <p>
          Imbalance {summary.book.imbalance.map((row) => `${row.bandPct}% ${row.value === null ? "n/a" : row.value.toFixed(2)}`).join(" · ") || "n/a"}
        </p>
        <p>
          Walk ${summary.book.walk.quoteUsd.toLocaleString()} slippage {summary.book.walk.slippagePct === null ? "n/a" : `${summary.book.walk.slippagePct.toFixed(3)}%`}
          {summary.book.walk.complete ? "" : " (book could not fill the size)"}
          {summary.book.makerRatioWithWalk === null ? "" : ` · after-cost R:R with that slippage ${summary.book.makerRatioWithWalk.toFixed(2)} (the checklist gate is unchanged)`}
        </p>
        {summary.book.walls.length > 0 && <p>Walls {summary.book.walls.map((wall) => `${wall.side} ${price(wall.price)} $${Math.round(wall.quoteUsd).toLocaleString()}${wall.persistent ? " persistent" : ""}`).join("; ")}</p>}
        {summary.book.spoofs.length > 0 && <p>Spoof heuristic {summary.book.spoofs.map((wall) => `${wall.side} ${price(wall.price)}`).join("; ")}</p>}
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">Liquidation clusters</h3>
        <p>{liq.label}</p>
        {liq.source !== "na" && <p>Above {price(liq.above?.price)} · below {price(liq.below?.price)}</p>}
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">Volume profile</h3>
        <p>POC {price(summary.volumeProfile.poc)} · VAL {price(summary.volumeProfile.val)} · VAH {price(summary.volumeProfile.vah)}</p>
        <p>High-volume {summary.volumeProfile.hvn.map(price).join(", ") || "none"} · low-volume {summary.volumeProfile.lvn.map(price).join(", ") || "none"}</p>
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">COT</h3>
        <p>BTC {cotText(summary.cot.btc)} · ETH {cotText(summary.cot.eth)}</p>
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">Scored overlays</h3>
        <ul className="mt-1 space-y-1">
          {summary.overlays.map((row) => <li key={row.id}>{row.label}: {STATE[row.state] ?? row.state} · {row.detail}</li>)}
        </ul>
      </section>
      <section className="mt-2">
        <h3 className="stencil font-bold">Filters {summary.filters.score === null ? "n/a" : summary.filters.score.toFixed(2)} · {summary.filters.excluded} n/a excluded</h3>
        <ul className="mt-1 flex flex-wrap gap-1">
          {summary.filters.rows.map((row) => <li key={row.id} className="border border-line px-1 py-0.5">{row.label} {STATE[row.state] ?? row.state}</li>)}
        </ul>
      </section>
    </div>
  );
}

function cotText(row: PairStructureSummary["cot"]["btc"]): string {
  if (row.extreme === "na" || row.percentile === null) return "n/a";
  return `${row.extreme.replace("_", " ")} ${row.percentile}%`;
}
