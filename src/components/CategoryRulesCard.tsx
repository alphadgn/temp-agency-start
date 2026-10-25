import { categoryForGroup, categoryRuleSet } from "@/domain/category-rules";

/** The rule set this category's strategies are checked against. Its values never apply to another category. */
export function CategoryRulesCard({ group }: { group: string }) {
  const ids = group === "crypto" ? (["crypto_spot", "perps"] as const) : ([categoryForGroup(group)] as const);
  return (
    <section className="mt-8" aria-labelledby={`rules-${group}`}>
      <h2 id={`rules-${group}`} className="text-xl">Category rules</h2>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        {ids.map((id) => {
          const r = categoryRuleSet(id);
          return (
            <article key={id} className="panel p-3 text-sm">
              <p className="stencil">{r.label}</p>
              <p className="mt-1 text-xs text-ink-muted">{r.instrument}</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs">
                <dt className="text-ink-muted">Stop-loss</dt>
                <dd>{r.stop === "none" ? "never used" : r.houseStopPct !== null ? `required (house ${r.houseStopPct}%)` : "required"}</dd>
                <dt className="text-ink-muted">Leverage</dt>
                <dd>{r.maxLeverage === 1 ? "none" : `up to ${r.maxLeverage}x`}</dd>
                <dt className="text-ink-muted">Shorting</dt>
                <dd>{r.shorting === "never" ? "never" : r.shorting === "paper_only" ? "paper only" : "after acknowledgments"}</dd>
                <dt className="text-ink-muted">Sizing</dt>
                <dd>{r.sizing === "fractional_kelly_within_risk_budget" ? "fractional Kelly, within the risk budget" : "fixed stake, within the risk budget"}</dd>
                <dt className="text-ink-muted">Max loss</dt>
                <dd>{r.maxLoss}</dd>
              </dl>
              <ul className="mt-2 list-disc pl-4 text-xs">
                {r.rules.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
    </section>
  );
}
