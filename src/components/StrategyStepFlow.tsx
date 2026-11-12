import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, type ReactNode } from "react";

import {
  WALLET_CHAINS, evaluateLiveRoute, leverageCeiling, routeFor, LIVE_ROUTE_ACTIVE,
  type LiveMode, type WalletChain, type WalletTradingType,
} from "@/domain/live-route";
import { venueLabel, type NonSpotStyle } from "@/domain/style-rules";
import { useStrategies } from "@/lib/strategies";
import { readPlaybook } from "@/lib/tournament.functions";
import { readLiveRouteContext, submitLiveRoute } from "@/lib/live-route.functions";
import { HOLDER_STRATEGY_CHOICES } from "@/domain/holder-strategy";
import { saveHolderStrategySetup } from "@/lib/holder-strategy.functions";
import { Button } from "@/components/ui/button";

type Pick1 = "" | "think_tank" | "kraken" | "robinhood" | "kalshi" | "user";
type Through = "" | "kraken" | "robinhood" | "wallet" | "kalshi" | "research";
const TYPES: readonly WalletTradingType[] = ["spot", "margin", "options", "futures"];
const STYLE_OF: Partial<Record<WalletTradingType, NonSpotStyle>> = { margin: "margin", options: "options", futures: "futures" };

interface WalletSteps {
  asset: string; direction: "" | "long" | "short"; chain: "" | WalletChain; type: "" | WalletTradingType;
  entry: { logic: string; rsi: string; candle: string; lookback: string };
  size: { stake: string; dailyCap: string; maxOpen: string; leverage: string };
  exits: { tp: string; sl: string; trail: string; hold: string };
}
const EMPTY: WalletSteps = {
  asset: "", direction: "", chain: "", type: "",
  entry: { logic: "", rsi: "30", candle: "1h", lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};
const KEY = "temp-userdata-flow-v1";

function Sel({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly { v: string; l: string; disabled?: boolean }[] }) {
  return (
    <label className="mt-3 block">
      <span className="stencil text-ink-muted">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs">
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.v} value={o.v} disabled={o.disabled}>{o.l}</option>)}
      </select>
    </label>
  );
}
function Num({ label, value, onChange, max }: { label: string; value: string; onChange: (v: string) => void; max?: number }) {
  return (
    <label className="block">
      <span className="stencil text-[10px] text-ink-muted">{label}</span>
      <input type="number" min={0} {...(max ? { max } : {})} value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs" />
    </label>
  );
}

/** User data builder: Strategy, then Trade through, then (wallet only) the remaining steps. */
export function StrategyStepFlow({ assets, filePicker }: { assets: readonly string[]; filePicker: ReactNode }) {
  const strategies = useStrategies();
  const readPb = useServerFn(readPlaybook);
  const pb = useQuery({ queryKey: ["playbook"], queryFn: () => readPb() });
  const readCtx = useServerFn(readLiveRouteContext);
  const ctx = useQuery({ queryKey: ["live-route-context"], queryFn: () => readCtx() });
  const submit = useServerFn(submitLiveRoute);
  const saveSetup = useServerFn(saveHolderStrategySetup);
  const [userInput, setUserInput] = useState("");
  const [saveMessage, setSaveMessage] = useState("");

  const [source, setSource] = useState<Pick1>("");
  const [strategyId, setStrategyId] = useState("");
  const [through, setThrough] = useState<Through>("");
  const [w, setW] = useState<WalletSteps>(EMPTY);
  const [saved, setSaved] = useState(false);
  const [goLive, setGoLive] = useState<string | null>(null);

  const all = strategies.data ?? [];
  const list =
    source === "think_tank" ? all.filter((s) => s.source === "house").map((s) => ({ v: s.id, l: s.label }))
    : source === "user" ? all.filter((s) => s.source !== "house").map((s) => ({ v: s.id, l: s.label }))
    : source === "kraken" || source === "robinhood" ? all.filter((s) => s.venue === source).map((s) => ({ v: s.id, l: s.label }))
    : [];
  const strategyDone = source === "kalshi" || source === "think_tank" || source === "kraken" || source === "robinhood" || (source === "user" && (userInput === "build" || strategyId !== ""));

  const route = through === "wallet" && w.type ? routeFor("wallet", w.type) : null;
  const cap = route ? leverageCeiling(route) : null;
  const walletDone = !!(w.asset && w.direction && w.chain && w.type && w.entry.logic && w.size.stake && w.exits.sl);
  const ready = strategyDone && (through === "kraken" || through === "robinhood" || (through === "wallet" && walletDone));
  const lev = Number(w.size.leverage) || 1;
  const mode: LiveMode | null = through === "kraken" || through === "robinhood" || through === "wallet" ? through : null;
  const gate = mode ? evaluateLiveRoute({
    mode, chain: through === "wallet" ? (w.chain || null) : null, type: through === "wallet" ? (w.type || null) : null,
    leverage: through === "wallet" ? lev : 1, country: ctx.data?.country ?? null, tradingState: ctx.data?.tradingState ?? "running",
  }) : null;

  function reset(from: "source" | "through") {
    setSaved(false); setGoLive(null);
    if (from === "source") { setStrategyId(""); setThrough(""); }
    setW(EMPTY);
  }
  const set = (patch: Partial<WalletSteps>) => { setSaved(false); setGoLive(null); setW((p) => ({ ...p, ...patch })); };

  async function onSave() {
    if (!source || !through) return;
    try { await saveSetup({ data: { source, strategyId, through, wallet: through === "wallet" ? w : null } }); setSaved(true); setSaveMessage("Saved to your account."); }
    catch (e) { setSaveMessage(e instanceof Error ? e.message : "Save failed."); }
  }
  async function onGoLive() {
    if (!mode) return;
    setGoLive("Checking the safety gates.");
    try {
      const r = await submit({ data: { mode, chain: through === "wallet" ? (w.chain || null) : null, type: through === "wallet" ? (w.type || null) : null, leverage: through === "wallet" ? lev : 1 } });
      setGoLive(r.allowed ? r.note : `Not allowed: ${r.reasons.join(" ")}`);
    } catch (e) { setGoLive(e instanceof Error ? e.message : "The check failed."); }
  }

  return (
    <div>
      <Sel label="1. Strategy" value={source} onChange={(v) => { setSource(v as Pick1); reset("source"); if (v === "kraken" || v === "robinhood") setThrough(v); }} options={HOLDER_STRATEGY_CHOICES} />
      {source === "user" && <Sel label="User strategy" value={userInput} onChange={setUserInput} options={[{ v: "build", l: "Build rules" }, { v: "saved", l: "Saved strategy" }, { v: "upload", l: "Upload" }]} />}
      {source && (source !== "user" || userInput === "saved") && (
        list.length === 0
          ? <p className="mt-2 font-mono text-xs text-ink-muted">None here yet.</p>
          : <Sel label="Which one" value={strategyId} onChange={(v) => { setStrategyId(v); reset("through"); setThrough(""); }} options={list} />
      )}
      {source === "user" && userInput === "upload" && <div className="mt-3">{filePicker}</div>}
      {source === "kalshi" && <p className="mt-3 font-mono text-xs">Kalshi MCP is read-only. Bring-your-own-key trading is not enabled in this preview.</p>}

      {strategyDone && source !== "kalshi" && source !== "think_tank" && (
        <Sel label="2. Trade through" value={through} onChange={(v) => { setThrough(v as Through); reset("through"); }} options={[
          { v: "kraken", l: "Kraken" }, { v: "robinhood", l: "Robinhood" }, { v: "wallet", l: "Wallet" },
        ]} />
      )}
      {(through === "kraken" || through === "robinhood") && (
        <p className="mt-2 border-2 border-line-soft p-2 font-mono text-xs">
          {through === "kraken" ? "Kraken" : "Robinhood"} handles the asset, direction, entries and exits. You authorize {through === "kraken" ? "Kraken" : "Robinhood"} to trade on your behalf.
        </p>
      )}

      {through === "wallet" && (
        <>
          <Sel label="a. Asset" value={w.asset} onChange={(v) => set({ asset: v })} options={assets.map((a) => ({ v: a, l: a }))} />
          {w.asset && <Sel label="b. Direction" value={w.direction} onChange={(v) => set({ direction: v as WalletSteps["direction"] })} options={[{ v: "long", l: "Long" }, { v: "short", l: "Short" }]} />}
          {w.direction && <Sel label="c. Chain" value={w.chain} onChange={(v) => set({ chain: v as WalletChain })} options={WALLET_CHAINS.map((c) => ({ v: c.id, l: c.label }))} />}
          {w.chain && <Sel label="d. Trading type" value={w.type} onChange={(v) => set({ type: v as WalletTradingType, size: { ...w.size, leverage: "1" } })} options={TYPES.filter((t) => t !== "margin" || w.chain !== "robinhood_chain").map((t) => ({ v: t, l: t.charAt(0).toUpperCase() + t.slice(1) }))} />}
          {w.type && <p className="mt-1 font-mono text-[11px] text-ink-muted">Venue: {w.type === "spot" ? "Your wallet" : venueLabel({ style: w.type === "perpetuals" ? "perps" : w.type, mode: "wallet" })}</p>}
          {w.type && (
            <Sel label="e. Entry" value={w.entry.logic} onChange={(v) => set({ entry: { ...w.entry, logic: v } })} options={[
              { v: "rsi", l: "RSI level" }, { v: "mean", l: "Distance from the mean" }, { v: "breakout", l: "Breakout" },
            ]} />
          )}
          {w.type && w.entry.logic && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              {w.entry.logic === "rsi" && <Num label="RSI level" value={w.entry.rsi} onChange={(v) => set({ entry: { ...w.entry, rsi: v } })} />}
              <label className="block"><span className="stencil text-[10px] text-ink-muted">Candle size</span>
                <select value={w.entry.candle} onChange={(e) => set({ entry: { ...w.entry, candle: e.target.value } })} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs">
                  {["1m", "5m", "15m", "1h", "4h", "1d"].map((c) => <option key={c}>{c}</option>)}
                </select></label>
              <Num label="Lookback (candles)" value={w.entry.lookback} onChange={(v) => set({ entry: { ...w.entry, lookback: v } })} />
            </div>
          )}
          {w.entry.logic && (
            <>
              <p className="stencil mt-3 text-ink-muted">f. Size and risk</p>
              <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Num label="Max stake $" value={w.size.stake} onChange={(v) => set({ size: { ...w.size, stake: v } })} />
                <Num label="Daily cap $" value={w.size.dailyCap} onChange={(v) => set({ size: { ...w.size, dailyCap: v } })} />
                <Num label="Max open positions" value={w.size.maxOpen} onChange={(v) => set({ size: { ...w.size, maxOpen: v } })} />
                {cap !== null
                  ? <label className="block"><span className="stencil text-[10px] text-ink-muted">Leverage {lev}x</span>
                      <input type="range" min={1} max={cap} step={1} value={lev} onChange={(e) => set({ size: { ...w.size, leverage: e.target.value } })} className="mt-3 block w-full" /></label>
                  : <Num label="Leverage" value={w.size.leverage} onChange={(v) => set({ size: { ...w.size, leverage: v } })} />}
              </div>
              <p className="stencil mt-3 text-ink-muted">g. Exits</p>
              <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Num label="Take profit %" value={w.exits.tp} onChange={(v) => set({ exits: { ...w.exits, tp: v } })} />
                <Num label="Stop loss %" value={w.exits.sl} onChange={(v) => set({ exits: { ...w.exits, sl: v } })} />
                <Num label="Trailing stop %" value={w.exits.trail} onChange={(v) => set({ exits: { ...w.exits, trail: v } })} />
                <Num label="Max hold (hours)" value={w.exits.hold} onChange={(v) => set({ exits: { ...w.exits, hold: v } })} />
              </div>
            </>
          )}
        </>
      )}

      {ready && (
        <div className="mt-4 border-2 border-line p-3">
          <h3 className="text-lg">Review and save</h3>
          <ul className="mt-1 font-mono text-xs">
            <li>Strategy: {HOLDER_STRATEGY_CHOICES.find((o) => o.v === source)?.l}</li>
            <li>Trade through: {through}</li>
            {through === "wallet" && <li>{w.asset} {w.direction}, {WALLET_CHAINS.find((c) => c.id === w.chain)?.label}, {w.type}, stake ${w.size.stake}, daily ${w.size.dailyCap}, {lev}x, TP {w.exits.tp}% SL {w.exits.sl}% trail {w.exits.trail}%</li>}
            {gate && !gate.allowed && <li className="text-tie">Not allowed live: {gate.reasons.join(" ")}</li>}
          </ul>
          <Button type="button" onClick={() => void onSave()} variant="outline" className="stencil mt-2 rounded-none">Save</Button>
          {saveMessage && <p role="status" className="mt-2 font-mono text-xs">{saveMessage}</p>}
          {saved && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to="/hire" className="stencil border-2 border-line bg-paper px-3 py-2 text-xs hard-sm">Paper trade</Link>
              <button type="button" onClick={() => void onGoLive()} className="stencil border-2 border-line bg-paper px-3 py-2 text-xs hard-sm">Go live</button>
            </div>
          )}
          {saved && <p className="mt-2 font-mono text-[11px] text-ink-muted">Paper needs a Holder + Analyst agent. Live needs a live unlock or Analyst override, a currently held Analyst agent and approval. Location rules{cap !== null || through !== "wallet" ? ", leverage up to 5x" : ""} and the kill switch apply.{LIVE_ROUTE_ACTIVE ? "" : " Live trading is not active, so no order is placed."}</p>}
          {goLive && <p className="mt-2 font-mono text-xs">{goLive}</p>}
        </div>
      )}
    </div>
  );
}
