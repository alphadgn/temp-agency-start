import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { WALLET_CHAINS, routeFor, isHandoff, leverageCeiling, modesForType, LIVE_MAX_LEVERAGE, type LiveMode, type WalletChain, type WalletTradingType } from "@/domain/live-route";
import { Button } from "@/components/ui/button";
import { readLiveRouteContext, setTradingCountry, submitLiveRoute } from "@/lib/live-route.functions";
import { robinhoodStatus } from "@/lib/venues.functions";
import { robinhoodMcpStatus } from "@/lib/robinhood-mcp.functions";
import { RobinhoodEquityOrderPanel } from "@/components/RobinhoodEquityOrderPanel";

const MODES: { id: LiveMode; label: string; note: string }[] = [
  { id: "kraken", label: "Kraken trading", note: "Existing Direct API path. This path is how the trade is sent." },
  { id: "robinhood", label: "Robinhood trading", note: "Crypto: Crypto API key. Equities: Agentic (MCP) OAuth." },
  { id: "wallet", label: "User strategy", note: "Trades from your own connected personal wallet." },
];
const TYPES: { id: WalletTradingType; label: string; status: string; tone: string; note: string }[] = [
  { id: "spot", label: "Spot", status: "AVAILABLE", tone: "text-on", note: "Wallet swaps through a DEX aggregator, more pairs across 4 chains." },
  { id: "margin", label: "Margin", status: "NOT WIRED", tone: "text-destructive", note: "No wallet margin order path. A route check can be saved; no borrow is sent." },
  { id: "options", label: "Options", status: "SENT TO ROBINHOOD", tone: "text-primary", note: "Stock, ETF and index options. Needs your Robinhood options approval." },
  { id: "futures", label: "Futures", status: "SENT TO KRAKEN", tone: "text-primary", note: "Kraken Derivatives US crypto and CME futures." },
  { id: "perpetuals", label: "Perpetuals", status: "NOT WIRED", tone: "text-destructive", note: "No perpetuals order path. Wallet perps stay blocked. A route check can be saved; no order is sent." },
];

const btn = (on: boolean) => `h-auto min-h-11 w-full min-w-0 flex-col items-start justify-start whitespace-normal break-words border-2 border-foreground px-3 py-2 text-left text-sm ${on ? "bg-foreground text-background" : "bg-card"}`;

export function LiveRoutePanel() {
  const qc = useQueryClient();
  const read = useServerFn(readLiveRouteContext);
  const submit = useServerFn(submitLiveRoute);
  const saveCountry = useServerFn(setTradingCountry);
  const ctx = useQuery({ queryKey: ["live-route"], queryFn: () => read() });
  const readCrypto = useServerFn(robinhoodStatus);
  const readAgentic = useServerFn(robinhoodMcpStatus);
  const crypto = useQuery({ queryKey: ["robinhood-status"], queryFn: () => readCrypto() });
  const agentic = useQuery({ queryKey: ["robinhood-mcp-status"], queryFn: () => readAgentic() });
  const [mode, setMode] = useState<LiveMode | null>(null);
  const [chain, setChain] = useState<WalletChain | null>(null);
  const [type, setType] = useState<WalletTradingType | null>(null);
  const [leverage, setLeverage] = useState(1);
  const [country, setCountry] = useState("");
  const [result, setResult] = useState<{ allowed: boolean; reasons: string[]; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const route = mode ? routeFor(mode, type) : null;
  const cap = route ? leverageCeiling(route) : LIVE_MAX_LEVERAGE;
  const ready = mode === "kraken" || mode === "robinhood" || (mode === "wallet" && chain && type);
  const gates = route && isHandoff(route) ? ["Location rules", "Kill switch"] : ["Leverage up to 5x", "Location rules", "Kill switch"];

  async function run() {
    if (!mode) return;
    setBusy(true);
    try {
      const r = await submit({ data: { mode, chain, type, leverage } });
      setResult(r);
      await qc.invalidateQueries({ queryKey: ["live-route"] });
    } finally { setBusy(false); }
  }

  return (
    <section className="mt-6 min-w-0 overflow-hidden border-2 border-foreground bg-card p-4">
      <h2 className="text-xl">Live trading route</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Checking a route runs the safety gates and saves the setup; no order is placed.
      </p>

      <div className="mt-3 text-sm">
        Location: <span className="stencil">{ctx.data?.country ?? "unknown"}</span> · Trading state: <span className="stencil">{ctx.data?.tradingState ?? "unknown"}</span>
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label="Country code" maxLength={2} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="US" className="w-20 border-2 border-foreground bg-background px-2 py-1 uppercase" />
          <Button variant="outline" className={`${btn(false)} w-auto`} disabled={country.length !== 2} onClick={async () => { await saveCountry({ data: { country } }); setCountry(""); await qc.invalidateQueries({ queryKey: ["live-route"] }); }}>Save country</Button>
        </div>
      </div>

      <h3 className="mt-4 stencil text-xs">1. Select trading mode</h3>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {MODES.map((m) => (
          <Button variant="outline" key={m.id} className={btn(mode === m.id)} onClick={() => { setMode(m.id); setChain(null); setType(null); setResult(null); }}>
            <div className="font-bold">{m.label}</div><div className="text-xs">{m.note}</div>
          </Button>
        ))}
      </div>

      {mode === "robinhood" && <div className="mt-3 border-y-2 border-line py-3 text-sm">
        <p>Crypto pairs · Robinhood Crypto API key · {crypto.isPending || crypto.isError ? "status unknown" : crypto.data?.connected ? "connected" : "not connected"}</p>
        <p className="mt-1">Equities · Robinhood Agentic (MCP) OAuth · {agentic.isPending || agentic.isError ? "status unknown" : agentic.data?.connected ? "connected" : "not connected"}</p>
        {agentic.data?.accountLabel && <p className="mt-1 font-mono text-xs">{agentic.data.accountLabel}</p>}
        <p className="mt-2 text-xs text-ink-muted">Agentic uses its dedicated account. Checking a route below saves the setup and places no order. When Agentic is connected, equity orders run Robinhood's advertised order-review tool before placement behind all live and kill-switch gates; pending Robinhood approval is not a failure or a fill.</p>
        {agentic.data?.connected && <RobinhoodEquityOrderPanel accountLabel={agentic.data.accountLabel ?? null} />}
      </div>}

      {mode && mode !== "wallet" && (
        <label className="mt-4 block text-sm">
          Trading type
          <select aria-label="Venue trading type" value={type ?? "spot"} onChange={(e) => { setType(e.target.value as WalletTradingType); setResult(null); }} className="mt-1 block w-full border-2 border-foreground bg-background px-2 py-2">
            {TYPES.filter((t) => modesForType(t.id).includes(mode)).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          {type === "perpetuals" && <span className="mt-1 block font-mono text-xs">No perpetuals order path is wired. A route check can be saved; no order is sent.</span>}
        </label>
      )}

      {mode === "wallet" && (
        <>
          <h3 className="mt-4 stencil text-xs">2. Select chain</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-4">
            {WALLET_CHAINS.map((c) => (
              <Button variant="outline" key={c.id} className={btn(chain === c.id)} onClick={() => { setChain(c.id); setResult(null); }}>{c.label}</Button>
            ))}
          </div>
          {chain && (
            <>
              <h3 className="mt-4 stencil text-xs">3. Select trading type</h3>
              <div className="mt-2 grid gap-2 sm:grid-cols-5">
                {TYPES.map((t) => (
                  <Button variant="outline" key={t.id} className={btn(type === t.id)} onClick={() => { setType(t.id); setResult(null); }}>
                    <div className="font-bold">{t.label}</div>
                    <div className={`stencil text-xs ${type === t.id ? "" : t.tone}`}>{t.status}</div>
                    <div className="text-xs">{t.note}</div>
                  </Button>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {ready && (
        <div className="mt-4 border-t-2 border-foreground pt-3">
          <label className="block text-sm">
            Leverage: <span className="stencil">{leverage}x</span>
            {cap !== null ? (
              <input type="range" min={1} max={cap} step={1} value={Math.min(leverage, cap)} onChange={(e) => setLeverage(Number(e.target.value))} className="block w-full" />
            ) : (
              <input type="number" min={1} step={1} value={leverage} onChange={(e) => setLeverage(Number(e.target.value))} className="mt-1 block w-28 border-2 border-foreground bg-background px-2 py-1" />
            )}
          </label>
          <p className="mt-2 text-sm">Safety gates: {gates.join(", ")}.</p>
          <Button variant="outline" className={`${btn(true)} mt-3 w-auto`} disabled={busy} onClick={run}>{busy ? "Checking…" : "Check gates and save setup"}</Button>
        </div>
      )}

      {result && (
        <div className={`mt-3 border-2 p-3 text-sm ${result.allowed ? "border-on" : "border-destructive"}`}>
          <div className="font-bold">{result.allowed ? "Allowed" : "Trade not allowed"}</div>
          {result.reasons.map((r) => <div key={r}>{r}</div>)}
          <div className="mt-1 text-muted-foreground">{result.note}</div>
        </div>
      )}

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <h3 className="stencil text-xs">Saved setups</h3>
          {(ctx.data?.recent ?? []).length === 0 ? <p className="text-sm">None yet.</p> : (
            <ul className="break-words text-xs">{ctx.data?.recent.map((s) => <li key={s.id} className="stencil">{s.created_at.slice(0, 16)} · {s.route} · {s.leverage}x · {s.allowed ? "allowed" : "blocked"} · {s.placed ? "placed" : "not placed"}</li>)}</ul>
          )}
        </div>
        <div>
          <h3 className="stencil text-xs">Live Leaderboard (Live XP)</h3>
          {(ctx.data?.leaderboard ?? []).length === 0 ? <p className="text-sm">No live trades placed yet.</p> : (
            <ol className="break-words text-xs">{ctx.data?.leaderboard.map((b) => <li key={b.token_id} className="stencil">TEMP #{b.token_id} · {b.live_xp} XP · {b.placed_trades} trades</li>)}</ol>
          )}
        </div>
      </div>
    </section>
  );
}
