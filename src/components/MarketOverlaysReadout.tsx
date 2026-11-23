import type { MarketOverlays } from "@/domain/market-overlays";

const value = (n: number | null) => n === null ? "unknown" : n.toLocaleString(undefined, { maximumFractionDigits: 4 });

export function MarketOverlaysReadout({ overlays }: { overlays: MarketOverlays | undefined }) {
  if (!overlays) return <p className="mt-2 font-mono text-[11px] text-ink-muted">Fibonacci, Bollinger Bands and Ichimoku: awaiting the next 4-hour update.</p>;
  const { fibonacci: fib, bollinger: bb, ichimoku: ichi } = overlays;
  return <details className="mt-3 border-t-2 border-line pt-2">
    <summary className="stencil cursor-pointer text-xs font-bold">Fibonacci · Bollinger Bands · Ichimoku</summary>
    <div className="mt-2 space-y-3 break-words font-mono text-[11px]">
      <p className="text-ink-muted">{overlays.source} · {overlays.bars} bars · analysis only</p>
      <div><h4 className="stencil font-bold">Fibonacci zones</h4>
        {fib ? <><p>Confirmed {fib.direction} leg: {value(fib.start)} → {value(fib.end)} · bars {fib.startBar + 1} to {fib.endBar + 1}</p>
          <dl className="mt-1 grid grid-cols-2 gap-x-2">{fib.levels.map(l => <div key={l.ratio} className="contents"><dt>{(l.ratio * 100).toFixed(1)}% retracement</dt><dd>{value(l.price)}</dd></div>)}{fib.extensions.map(l => <div key={l.ratio} className="contents"><dt>{(l.ratio * 100).toFixed(1)}% extension</dt><dd>{value(l.price)}</dd></div>)}</dl>
          <p className="mt-1 text-ink-muted">Potential reaction levels, not measured liquidity or confirmed reversals.</p></> : <p>Unknown: no unambiguous confirmed swing leg in the last 120 bars.</p>}
      </div>
      <div><h4 className="stencil font-bold">Bollinger Bands · 20 / 2σ</h4>{bb ? <><p>Lower {value(bb.lower)} · SMA20 {value(bb.middle)} · Upper {value(bb.upper)}</p><p>Price {bb.position} bands · width {value(bb.widthPct)}% · z {value(bb.z)}</p></> : <p>Unknown: 20 valid closed bars required.</p>}</div>
      <div><h4 className="stencil font-bold">Ichimoku · 9 / 26 / 52 · shift 26</h4>{ichi ? <><p>Tenkan {value(ichi.tenkan)} · Kijun {value(ichi.kijun)}</p><p>Current cloud {value(ichi.cloudBottom)} to {value(ichi.cloudTop)} · price {ichi.position}</p><p>Projected spans A {value(ichi.projectedSpanA)} / B {value(ichi.projectedSpanB)}</p><p>Chikou {ichi.chikouVsPastClose} the close 26 bars ago</p></> : <p>Unknown: 78 valid closed bars required for the displaced cloud.</p>}</div>
    </div>
  </details>;
}