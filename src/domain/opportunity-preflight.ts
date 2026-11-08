export type OpportunityObservation = { pair: string; price: number | null; observedAt: string | null; source: string; makerRate: number | null; takerRate: number | null; feeSource: string };
export function opportunityPreflight(observations: readonly OpportunityObservation[], now: number) {
  const usable = observations.filter(o => o.price !== null && Number.isFinite(o.price) && o.price > 0 && o.observedAt !== null && Date.parse(o.observedAt) <= now && now - Date.parse(o.observedAt) <= 300_000 && o.makerRate !== null && Number.isFinite(o.makerRate) && o.makerRate >= 0 && o.takerRate !== null && Number.isFinite(o.takerRate) && o.takerRate >= 0);
  const ready = usable.length === observations.length && usable.length > 0;
  return { ready, stages: [
    { name: "Research", status: "prepared", reasons: ["Exact suggested exit configuration prepared as a separate paper experiment. This is a research opportunity, not an entry signal."] },
    { name: "Fact-check", status: ready ? "checked" : "waiting", reasons: ready ? ["Checked real public prices, observation times and declared fee assumptions for every supported pair."] : ["Waiting for fresh real prices and declared fees for all supported pairs."] },
    { name: "QC", status: ready ? "paper only" : "waiting", reasons: ["Pre-paper checks only. Holdout, walk-forward, benchmarks and actual closed-trade verification remain separate. No live authority."] },
  ] };
}