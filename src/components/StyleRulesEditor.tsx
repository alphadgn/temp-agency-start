import { WALLET_CHAINS, MARGIN_CHAINS, leverageCeiling, type LiveMode, type WalletChain } from "@/domain/live-route";
import { cn } from "@/lib/utils";
import { STYLE_MODES, styleRoute, styleRulesProblem, venueLabel, type StyleRules } from "@/domain/style-rules";

const MODE_LABEL: Record<LiveMode, string> = { kraken: "Kraken trading", robinhood: "Robinhood trading", wallet: "User strategy (your wallet)" };

function Num({ label, value, onChange, step = "any", min, usd = false }: { label: string; value: number | null | undefined; onChange: (n: number) => void; step?: string; min?: number; usd?: boolean }) {
  return (
    <label className="block font-mono text-xs">
      <span className="block text-ink-muted">{label}</span>
      <span className={cn("mt-1", usd ? "usd-amount" : "flex min-h-11 w-full items-center border-2 border-line bg-background px-2")}>
        {usd ? <span className="usd-prefix">$</span> : null}
        <input type="number" inputMode={usd ? "decimal" : undefined} step={step} min={min} value={value ?? ""} onChange={(e) => onChange(Number(e.target.value))}
          className={usd ? "" : "min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-base"} />
      </span>
    </label>
  );
}

export function StyleRulesEditor({ rules, onChange, country }: { rules: StyleRules; onChange: (r: StyleRules) => void; country: string | null }) {
  const set = (patch: Partial<StyleRules>) => onChange({ ...rules, ...patch });
  const route = styleRoute(rules);
  const cap = route ? leverageCeiling(route) : null;
  const chains = route === "wallet_margin" ? WALLET_CHAINS.filter((c) => MARGIN_CHAINS.includes(c.id)) : WALLET_CHAINS;
  const issue = styleRulesProblem(rules, country);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block font-mono text-xs">
          <span className="block text-ink-muted">Trading mode</span>
          <select value={rules.mode} disabled={STYLE_MODES[rules.style].length === 1}
            onChange={(e) => { const mode = e.target.value as LiveMode; const nextRoute = styleRoute({ style: rules.style, mode }); const ceiling = nextRoute ? leverageCeiling(nextRoute) : null; set({ mode, chain: mode === "wallet" ? rules.chain ?? "base" : null, leverage: ceiling === null ? rules.leverage : Math.min(rules.leverage, ceiling) }); }}
            className="mt-1 w-full border-2 border-line bg-background px-2 py-1.5 text-sm">
            {STYLE_MODES[rules.style].map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
          </select>
        </label>
        {rules.mode === "wallet" && (
          <label className="block font-mono text-xs">
            <span className="block text-ink-muted">Chain</span>
            <select value={rules.chain ?? ""} onChange={(e) => set({ chain: e.target.value as WalletChain })}
              className="mt-1 w-full border-2 border-line bg-background px-2 py-1.5 text-sm">
              {chains.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <p className="border-2 border-line bg-sunk p-2 font-mono text-xs">Venue: {venueLabel(rules)}</p>
      {cap !== null ? (
        <label className="block font-mono text-xs">
          <span className="block text-ink-muted">Leverage: {rules.leverage}x</span>
          <input type="range" min={1} max={cap} step={1} value={rules.leverage} onChange={(e) => set({ leverage: Number(e.target.value) })} className="mt-1 w-full" />
        </label>
      ) : (
        <Num label="Leverage (x)" value={rules.leverage} min={1} onChange={(n) => set({ leverage: n })} />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Num usd label="Per Trade Amount in USD" value={rules.stakeUsd} onChange={(n) => set({ stakeUsd: n })} />
        <Num usd label="Daily cap (USD)" value={rules.dailyCapUsd} onChange={(n) => set({ dailyCapUsd: n })} />
        <Num label="Stop-loss %" value={rules.stopLossPct} onChange={(n) => set({ stopLossPct: n })} />
        <Num label="Take-profit %" value={rules.takeProfitPct} onChange={(n) => set({ takeProfitPct: n })} />
        {rules.style === "perps" && <>
          <Num label="Funding guard (max % per period)" value={rules.fundingGuardPct} onChange={(n) => set({ fundingGuardPct: n })} />
          <Num label="Liquidation buffer %" value={rules.liquidationBufferPct} onChange={(n) => set({ liquidationBufferPct: n })} />
        </>}
        {rules.style === "margin" && route === "wallet_margin" && (
          <Num label="Borrowing limit (USD)" value={rules.borrowLimitUsd} onChange={(n) => set({ borrowLimitUsd: n })} />
        )}
        {rules.style === "futures" && (
          <label className="block font-mono text-xs">
            <span className="block text-ink-muted">Contract expiry</span>
            <select value={rules.expiry ?? "nearest"} onChange={(e) => set({ expiry: e.target.value as "nearest" | "next" | "quarterly" })}
              className="mt-1 w-full border-2 border-line bg-background px-2 py-1.5 text-sm">
              <option value="nearest">Nearest</option><option value="next">Next</option><option value="quarterly">Quarterly</option>
            </select>
          </label>
        )}
        {rules.style === "options" && <>
          <Num label="Premium cap (USD)" value={rules.maxPremiumUsd} onChange={(n) => set({ maxPremiumUsd: n })} />
          <Num label="Max days to expiry" value={rules.maxDaysToExpiry} step="1" onChange={(n) => set({ maxDaysToExpiry: n })} />
          <Num label="Max delta (0 to 1)" value={rules.maxAbsDelta} onChange={(n) => set({ maxAbsDelta: n })} />
        </>}
      </div>
      {rules.style === "options" && (
        <label className="flex items-center gap-2 font-mono text-xs">
          <input type="checkbox" checked={!!rules.optionsApproved} onChange={(e) => set({ optionsApproved: e.target.checked })} />
          My Robinhood account is approved for options trading.
        </label>
      )}
      <p className={issue ? "font-mono text-xs text-tie" : "font-mono text-xs text-ink-muted"}>
        {issue ?? "These rules save with this hire. Live trading is off: nothing is placed."}
      </p>
    </div>
  );
}
