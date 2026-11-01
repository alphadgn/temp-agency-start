import { SHORT_DEFAULTS, SHORT_NAME, SHORT_PAPER_ONLY_REASON, SHORT_THEME } from "@/domain/short";
import type { StoredStrategy } from "@/lib/strategy.functions";
import { GoLiveActions } from "@/components/GoLiveActions";
import { ShortSettings } from "@/components/StrategySettings";

/** Create a Short (paper) strategy. Saving does not arm it; it can only Go paper. */
export function ShortStrategyCard() {
  return (
    <section className="panel mt-6 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">{SHORT_NAME}</h2>
        <span className="stencil border-2 border-line bg-paper px-2 py-1">PAPER</span>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">{SHORT_THEME}</p>
      <ul className="mt-2 list-disc pl-5 text-sm">
        <li>Entry: the bid at least the entry % above the mean of the chosen candles, and/or RSI at or above the RSI level.</li>
        <li>Exits: stop-loss % above the entry, take-profit % below it, an optional trailing stop that only moves down, and an optional max hold. Checked every minute.</li>
        <li>Profit and loss: entry proceeds minus the cost to buy back, fees on both legs, shown on the Employment Record as PAPER.</li>
      </ul>
      <p className="mt-2 border-2 border-line p-2 font-mono text-xs">{SHORT_PAPER_ONLY_REASON}</p>
      <p className="mt-2 font-mono text-[11px] text-ink-muted">Markets: {SHORT_DEFAULTS.assets.join(", ")} vs {SHORT_DEFAULTS.quote}, priced from Kraken's public quotes.</p>
      <ShortSettings s={null} />
    </section>
  );
}

/** A saved Short (paper) strategy: every setting, editable, and Go paper. Go live is disabled. */
export function SavedShortCard({ s }: { s: StoredStrategy }) {
  const base = s.short ?? SHORT_DEFAULTS;
  return (
    <article className="panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base">{s.label}</h3>
        <span className="flex gap-2">
          <span className="stencil border-2 border-line bg-paper px-2 py-1">PAPER</span>
          <span className={`stencil border-2 border-line px-2 py-1 ${s.armed ? "bg-lime" : "bg-paper"}`}>{s.armed ? "armed" : "inert"}</span>
        </span>
      </div>
      <p className="mt-1 font-mono text-xs text-ink-muted">saved {new Date(s.createdAt).toISOString().slice(0, 16).replace("T", " ")} · {base.assets.join(", ")} vs {base.quote}</p>
      <ShortSettings s={s} />
      <p className="mt-3 text-sm">{s.armed ? "Armed: it trades paper money on every desk run." : "A saved strategy places nothing until you press Go paper."}</p>
      <GoLiveActions strategyId={s.id} venue="kraken" armed={s.armed} paperOnly={SHORT_PAPER_ONLY_REASON} />
    </article>
  );
}
