import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { DisarmEverything } from "@/components/DisarmEverything";
import { SectionTabs } from "@/components/SectionTabs";
import { VenueSurface } from "@/components/VenueSurface";
import { RobinhoodPanel } from "@/components/RobinhoodPanel";
import { KrakenPanel } from "@/components/KrakenPanel";
import { HolderBalanceConfirmation } from "@/components/HolderBalanceConfirmation";
import { SafetyGateAuditPanel } from "@/components/SafetyGateAuditPanel";
import { useConfirm } from "@/components/ConfirmDialog";
import { checklistPassed, DISPLAY_ORDER_TYPES, FULL_STRATEGY_ACTIONS, KRAKEN_CONNECTION_METHODS, orderTypeSupported, providerControlState, providerLabel, type LiveProviderChoice, type LiveSectionsInput, type SizingMethod } from "@/domain/live-sections";
import { activateLiveTrading, readUnifiedTradingDashboard, saveLiveTradingSections } from "@/lib/unified-config.functions";
import { stopLive } from "@/lib/go-live.functions";
import { setTradingState } from "@/lib/trading.functions";
import type { UnifiedDashboardSnapshot } from "@/lib/unified-config.server";
import { cn } from "@/lib/utils";
import {
  CONFIG_ASSET_CLASSES,
  CONFIG_STEP_COUNT,
  STEP_ASSET,
  STEP_AUTHORIZATION,
  STEP_ENVIRONMENT,
  STEP_EXECUTION,
  STEP_PROVIDER,
  STEP_RISK,
  completeStep,
  configAssetById,
  hashProvider,
  initialFlow,
  offeredProviders,
  openProviderStep,
  pickAsset,
  showActivation,
  showFinal,
  stepVisible,
  toggleStep,
  type ConfigAssetId,
  type StepFlow,
} from "@/domain/config-steps";

const money = (value: number | null) =>
  `$${(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const toNum = (value: string): number | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

function Tag({ children, tone = "app" }: { children: string; tone?: "app" | "broker" }) {
  return (
    <span className={cn("stencil rounded-full border px-2 py-0.5 text-[10px]", tone === "broker" ? "border-line bg-sunk" : "border-line bg-paper")}>
      {children}
    </span>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="text-ink-muted">{label}</span>
      {children}
    </label>
  );
}

/** One dropdown of the configuration flow. Hidden until every step before it is completed. */
function Step({ index, title, summary, flow, onToggle, children }: { index: number; title: string; summary: string; flow: StepFlow; onToggle: (index: number) => void; children: ReactNode }) {
  if (!stepVisible(flow, index)) return null;
  const open = flow.open === index;
  const done = index < flow.done;
  return (
    <section className="panel" aria-label={title}>
      <h2 className="text-lg">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`config-step-${index}`}
          onClick={() => onToggle(index)}
          className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-left"
        >
          <span className="min-w-0">
            <span className="stencil block text-[10px] text-ink-muted">Step {index + 1} of {CONFIG_STEP_COUNT}</span>
            <span className="block">{title}</span>
            {done && !open ? <span className="mt-1 block truncate text-sm font-normal normal-case text-ink-muted">{summary}</span> : null}
          </span>
          <span aria-hidden="true" className={cn("shrink-0 text-xl", open ? "rotate-180" : "")}>▾</span>
        </button>
      </h2>
      {open ? <div id={`config-step-${index}`} className="mt-3">{children}</div> : null}
    </section>
  );
}

const continueClass = "mt-4 min-h-11 w-full rounded-2xl border-2 border-line px-4 font-semibold";

const inputClass = "min-h-11 w-full border-2 border-line bg-paper px-3 py-2 text-base";

export function LiveTradingScreen() {
  const qc = useQueryClient();
  const readDash = useServerFn(readUnifiedTradingDashboard);
  const saveFn = useServerFn(saveLiveTradingSections);
  const activateFn = useServerFn(activateLiveTrading);
  const stopLiveFn = useServerFn(stopLive);
  const setStateFn = useServerFn(setTradingState);
  const [askConfirm, confirmNode] = useConfirm();
  const dash = useQuery({ queryKey: ["unified-trading-dashboard"], queryFn: () => readDash() });

  const refresh = () => qc.invalidateQueries({ queryKey: ["unified-trading-dashboard"] });

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:max-w-5xl">
      {confirmNode}
      <SectionTabs section="agency" />
      <h1 className="text-2xl sm:text-3xl">Trading Configuration</h1>
      {dash.isLoading ? <p className="mt-6 font-mono text-xs">Loading trading configuration…</p> : null}
      {dash.isError || (!dash.isLoading && !dash.data) ? (
        <p className="mt-6 font-mono text-xs" role="alert">Could not load trading configuration.</p>
      ) : null}
      {dash.data ? (
        <Configurator
          snap={dash.data}
          askConfirm={askConfirm}
          onSaved={refresh}
          saveFn={saveFn}
          activateFn={activateFn}
          stopLiveFn={stopLiveFn}
          setStateFn={setStateFn}
        />
      ) : null}
    </main>
  );
}

function Configurator({
  snap,
  askConfirm,
  onSaved,
  saveFn,
  activateFn,
  stopLiveFn,
  setStateFn,
}: {
  snap: UnifiedDashboardSnapshot;
  askConfirm: (opts: { title: string; lines: string[]; confirmLabel: string }) => Promise<boolean>;
  onSaved: () => Promise<unknown> | unknown;
  saveFn: (opts: { data: LiveSectionsInput }) => Promise<{ ok: boolean; detail: string; errors: readonly string[] }>;
  activateFn: () => Promise<{ ok: boolean; detail: string; blockers: readonly string[] }>;
  stopLiveFn: () => Promise<{ ok: boolean; detail: string }>;
  setStateFn: (opts: { data: { state: "running" | "paused" | "stopped"; via: "trading_bar" } }) => Promise<unknown>;
}) {
  const sections = snap.sections;
  const signature = JSON.stringify(sections);
  const [environment, setEnvironment] = useState(sections.environmentChoice);
  const [provider, setProvider] = useState<LiveProviderChoice>(sections.providerChoice);
  const [sizing, setSizing] = useState<SizingMethod>(sections.sizingMethod);
  const [maxAllocated, setMaxAllocated] = useState(sections.maxAllocatedCapitalUsd?.toString() ?? "");
  const [reserve, setReserve] = useState(sections.reserveBalanceUsd?.toString() ?? "");
  const [perTrade, setPerTrade] = useState(sections.perTradeAmountUsd?.toString() ?? "");
  const [exposure, setExposure] = useState(sections.maxTotalExposureUsd?.toString() ?? "");
  const [instruments, setInstruments] = useState(sections.approvedInstruments.join(", "));
  const [quantity, setQuantity] = useState(sections.fixedAssetQuantity?.toString() ?? "");
  const [percent, setPercent] = useState(sections.percentOfCapital?.toString() ?? "");
  const [dailyTrades, setDailyTrades] = useState(sections.maxDailyTrades?.toString() ?? "");
  const [slippage, setSlippage] = useState(sections.maxSlippagePct?.toString() ?? "");
  const [duration, setDuration] = useState(sections.orderDuration);
  const [riskPerTrade, setRiskPerTrade] = useState(snap.config.maxLossPerTradeUsd?.toString() ?? "");
  const [stopFloor, setStopFloor] = useState(sections.accountStopFloorPct?.toString() ?? "");
  const [dailyLoss, setDailyLoss] = useState(snap.config.maxDailyLossUsd?.toString() ?? "");
  const [drawdown, setDrawdown] = useState(snap.config.maxDrawdownPct.toString());
  const [concurrent, setConcurrent] = useState(sections.maxConsecutiveLosses === null && snap.config.maxConcurrentPositions !== null ? snap.config.maxConcurrentPositions.toString() : (snap.config.maxConcurrentPositions?.toString() ?? ""));
  const [losingTrades, setLosingTrades] = useState(sections.maxConsecutiveLosses?.toString() ?? "");
  const [executionMode, setExecutionMode] = useState(sections.executionMode);
  const [openPos, setOpenPos] = useState(sections.permOpenPositions);
  const [closePos, setClosePos] = useState(sections.permClosePositions);
  const [modifyOrders, setModifyOrders] = useState(sections.permModifyOrders);
  const [protective, setProtective] = useState(sections.permManageProtective);
  const [executeStrategies, setExecuteStrategies] = useState(sections.permExecuteStrategies);
  const [note, setNote] = useState<string | null>(null);
  const [showConnect, setShowConnect] = useState(false);
  const [showKrakenConnect, setShowKrakenConnect] = useState(false);
  const [flow, setFlow] = useState<StepFlow>(initialFlow);
  const [asset, setAsset] = useState<ConfigAssetId | null>(null);
  const advance = (index: number) => setFlow((current) => completeStep(current, index));
  const toggle = (index: number) => setFlow((current) => toggleStep(current, index));

  // Old links to a provider connection (#robinhood, #kraken-pairs) open the provider step.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    const target = hashProvider(hash);
    if (!target) return;
    setFlow(openProviderStep);
    if (target === "robinhood") setShowConnect(true);
    else setShowKrakenConnect(true);
    const frame = requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    setEnvironment(sections.environmentChoice);
    setProvider(sections.providerChoice);
    setSizing(sections.sizingMethod);
    setMaxAllocated(sections.maxAllocatedCapitalUsd?.toString() ?? "");
    setReserve(sections.reserveBalanceUsd?.toString() ?? "");
    setPerTrade(sections.perTradeAmountUsd?.toString() ?? "");
    setExposure(sections.maxTotalExposureUsd?.toString() ?? "");
    setInstruments(sections.approvedInstruments.join(", "));
    setQuantity(sections.fixedAssetQuantity?.toString() ?? "");
    setPercent(sections.percentOfCapital?.toString() ?? "");
    setDailyTrades(sections.maxDailyTrades?.toString() ?? "");
    setSlippage(sections.maxSlippagePct?.toString() ?? "");
    setDuration(sections.orderDuration);
    setStopFloor(sections.accountStopFloorPct?.toString() ?? "");
    setLosingTrades(sections.maxConsecutiveLosses?.toString() ?? "");
    setExecutionMode(sections.executionMode);
    setOpenPos(sections.permOpenPositions);
    setClosePos(sections.permClosePositions);
    setModifyOrders(sections.permModifyOrders);
    setProtective(sections.permManageProtective);
    setExecuteStrategies(sections.permExecuteStrategies);
  }, [signature]);

  const payload = (): LiveSectionsInput => {
    const numberOrNull = (value: string) => {
      const parsed = toNum(value);
      if (typeof parsed === "number" && Number.isNaN(parsed)) throw new Error("Enter a valid number.");
      return parsed;
    };
    return {
      maxAllocatedCapitalUsd: numberOrNull(maxAllocated),
      perTradeAmountUsd: numberOrNull(perTrade),
      reserveBalanceUsd: numberOrNull(reserve),
      maxTotalExposureUsd: numberOrNull(exposure),
      approvedInstruments: instruments.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean),
      sizingMethod: sizing,
      fixedAssetQuantity: numberOrNull(quantity),
      percentOfCapital: numberOrNull(percent),
      maxDailyTrades: numberOrNull(dailyTrades),
      maxSlippagePct: numberOrNull(slippage),
      orderDuration: duration,
      orderTypes: ["limit"],
      strategyActions: [...FULL_STRATEGY_ACTIONS],
      accountStopFloorPct: numberOrNull(stopFloor),
      maxConsecutiveLosses: numberOrNull(losingTrades),
      pauseOnMaxDailyLoss: true,
      pauseOnPeakDrawdown: true,
      pauseOnConsecutiveLosses: true,
      executionMode,
      permOpenPositions: openPos,
      permClosePositions: closePos,
      permModifyOrders: modifyOrders,
      permManageProtective: protective,
      permExecuteStrategies: executeStrategies,
      withdrawalsLocked: true,
      environmentChoice: environment,
      providerChoice: provider,
      permissionsConfirmed: true,
      maxLossPerTradeUsd: numberOrNull(riskPerTrade),
      maxDailyLossUsd: numberOrNull(dailyLoss),
      maxDrawdownPct: Number(drawdown),
      maxConcurrentPositions: numberOrNull(concurrent),
    };
  };

  const save = useMutation({
    mutationFn: () => saveFn({ data: payload() }),
    onSuccess: async (result) => {
      setNote(result.ok ? result.detail : result.errors.join(" "));
      if (result.ok) await onSaved();
    },
    onError: (error) => setNote(error instanceof Error ? error.message : "Could not save."),
  });

  const activate = useMutation({
    mutationFn: () => activateFn(),
    onSuccess: async (result) => {
      setNote(result.ok ? result.detail : [result.detail, ...result.blockers].join(" "));
      await onSaved();
    },
  });

  const pause = useMutation({
    mutationFn: () => setStateFn({ data: { state: "paused", via: "trading_bar" } }),
    onSuccess: async () => {
      setNote("New live orders are paused. Open positions were not liquidated.");
      await onSaved();
    },
  });

  const stop = useMutation({
    mutationFn: () => stopLiveFn(),
    onSuccess: async (result) => {
      setNote(result.detail);
      setEnvironment("paper");
      await onSaved();
    },
  });

  const passed = snap.checklist.filter((item) => item.ok).length;
  const ready = checklistPassed(snap.checklist);
  const armed = snap.strategies.find((strategy) => strategy.armed) ?? null;
  const kraken = providerControlState("kraken");
  const kalshi = providerControlState("kalshi");
  const robinhood = providerControlState("robinhood");
  const onKraken = provider === "kraken";
  const providerName = providerLabel(provider);
  const providerUnsaved = provider !== sections.providerChoice;
  const assetClass = configAssetById(asset);
  const offered = offeredProviders(asset);
  const activationShown = showActivation(environment, snap.environment.liveEnabled);
  const buyingPower = onKraken ? snap.balances.krakenFreeCashUsd : snap.balances.robinhoodFreeCashUsd;
  const accountBalance = onKraken ? snap.balances.krakenTotalUsd : null;

  const choiceButton = (selected: boolean, label: string, detail: string, onPick: () => void) => (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={cn("min-h-11 w-full rounded-2xl border-2 p-3 text-left", selected ? "border-lime bg-lime/20" : "border-line bg-paper")}
    >
      <span className="block font-semibold">{label}</span>
      <span className="mt-1 block text-xs text-ink-muted">{detail}</span>
    </button>
  );

  return (
    <div className="mt-6 space-y-6">
      {snap.environment.globalKillSwitch ? (
        <p className="border-2 border-tie bg-tie p-3 text-sm text-paper" role="alert">Global kill switch is on. New live orders stay blocked.</p>
      ) : null}

      <Step index={STEP_ENVIRONMENT} title="Paper or Live" summary={environment === "live" ? "Live · real funds" : "Paper"} flow={flow} onToggle={toggle}>
        <p className="text-sm text-ink-muted">Paper is the default. PAPER mode is strictly isolated: fills simulate at live quotes and never touch live venue order endpoints. A change takes effect only after Save configuration.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {choiceButton(environment === "paper", "Paper", "Simulated fills. No live order.", () => { setEnvironment("paper"); advance(STEP_ENVIRONMENT); })}
          {choiceButton(environment === "live", "Live", "Real funds only after the 12-check activation.", () => { setEnvironment("live"); advance(STEP_ENVIRONMENT); })}
        </div>
      </Step>

      <Step index={STEP_ASSET} title="Asset class" summary={assetClass?.label ?? "Not chosen"} flow={flow} onToggle={toggle}>
        <ul className="flex flex-wrap gap-2">
          {CONFIG_ASSET_CLASSES.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={item.id === asset}
                onClick={() => { setAsset(item.id); setFlow((current) => pickAsset(current, item.id, provider)); }}
                className={cn("stencil flex min-h-11 items-center whitespace-nowrap rounded-full border-2 border-line px-4 text-xs", item.id === asset ? "bg-ink text-paper" : "bg-paper text-ink")}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
        {assetClass && assetClass.providers.length === 0 ? (
          <p className="mt-3 border-2 border-line bg-sunk p-3 text-sm" role="status">No provider in this app trades {assetClass.label} yet, so there is nothing more to set. Pick another asset class to continue.</p>
        ) : null}
      </Step>

      <Step index={STEP_PROVIDER} title="Select a provider" summary={providerName} flow={flow} onToggle={toggle}>
        <p className="text-sm text-ink-muted">{assetClass ? `Providers for ${assetClass.label}. ` : ""}Choose Robinhood Agentic or Kraken. Live orders go only to the selected provider; an order for the other one is refused. Kalshi cannot be selected.</p>
        {providerUnsaved ? <p className="mt-2 border-2 border-amber p-2 text-sm" role="status">{providerName} is selected but not saved. Press Save configuration to keep it.</p> : null}
        <div className="mt-3 grid gap-3">
          {offered.includes("robinhood_mcp") ? (
          <VenueSurface venue="robinhood" as="div" id="robinhood" className={cn("rounded-2xl border-line p-4", !onKraken ? "border-4" : "border-2")}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-ink-muted">OAuth 2.1 PKCE · MCP</p>
                <h3 className="text-base font-bold">Robinhood Agentic MCP</h3>
                <p className="mt-1 text-sm">{snap.balances.robinhoodAgenticConnected ? `Connected. ${snap.balances.robinhoodAgenticAccount ?? "Account authorized."}` : "Not connected."}</p>
                <p className="text-sm text-ink-muted">Buying power loads from the account. A balance that could not be read shows $0.00.</p>
              </div>
              <span className={cn("stencil shrink-0 rounded-full border-2 border-line px-2 py-1 text-[10px]", !onKraken ? "bg-ink text-paper" : "")}>{!onKraken ? "Selected" : "Off"}</span>
            </div>
            {robinhood.clickable ? (
              <button type="button" className="stencil mt-3 mr-3 min-h-11 border-2 border-line px-3" onClick={() => { setProvider("robinhood_mcp"); advance(STEP_PROVIDER); }}>Use Robinhood Agentic</button>
            ) : null}
            <button type="button" className="mt-3 min-h-11 text-sm underline" onClick={() => setShowConnect((value) => !value)}>{showConnect ? "Hide connection" : "Connection"}</button>
            {showConnect ? <div className="mt-3"><RobinhoodPanel /></div> : null}
          </VenueSurface>
          ) : null}
          {offered.includes("kraken") ? (
          <VenueSurface venue="kraken" as="div" id="kraken" className={cn("rounded-2xl border-line p-4", onKraken ? "border-4" : "border-2")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-ink-muted">API key · spot · limit orders</p>
                <h3 className="text-base font-bold">Kraken</h3>
                <p className="mt-1 text-sm">
                  {!snap.balances.krakenConnected
                    ? "Not connected."
                    : snap.balances.krakenCanTrade
                      ? `Connected. ${snap.balances.krakenAccountLabel ?? "Key saved."}`
                      : `Connected, but the key is not confirmed able to trade. ${snap.balances.krakenAccountLabel ?? ""}`}
                </p>
                <p className="text-sm text-ink-muted">{kraken.reason} Free cash: {money(snap.balances.krakenFreeCashUsd)}.</p>
              </div>
              <span className={cn("stencil shrink-0 rounded-full border-2 border-line px-2 py-1 text-[10px]", onKraken ? "bg-ink text-paper" : "")}>{onKraken ? "Selected" : "Off"}</span>
            </div>
            <ul className="mt-3 space-y-2" aria-label="Kraken connection methods">
              {KRAKEN_CONNECTION_METHODS.map((method) => (
                <li key={method.id} className={cn("grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-2 p-2 text-sm", method.available ? "border-line" : "border-line-soft text-ink-muted")} aria-disabled={method.available ? undefined : true}>
                  <span className="min-w-0"><span className="block font-semibold">{method.label}</span><span className="block text-xs text-ink-muted">{method.detail}</span></span>
                  <span className="stencil shrink-0 rounded-full border border-line px-2 py-0.5 text-[10px]">{method.available ? "In use" : "Not set up"}</span>
                </li>
              ))}
            </ul>
            {kraken.clickable ? (
              <button type="button" className="stencil mt-3 mr-3 min-h-11 border-2 border-line px-3" onClick={() => { setProvider("kraken"); advance(STEP_PROVIDER); }}>Use Kraken</button>
            ) : null}
            <button type="button" className="mt-3 min-h-11 text-sm underline" onClick={() => setShowKrakenConnect((value) => !value)}>{showKrakenConnect ? "Hide connection" : "Connection"}</button>
            {showKrakenConnect ? (
              <div className="mt-3 space-y-3">
                <KrakenPanel />
                <HolderBalanceConfirmation venue="kraken" />
              </div>
            ) : null}
          </VenueSurface>
          ) : null}
          <VenueSurface venue="kalshi" as="div" className="rounded-2xl border-2 border-line p-4" >
            <div className="flex items-start justify-between gap-3" aria-disabled="true">
              <div className="min-w-0">
                <h3 className="text-base font-bold">Kalshi</h3>
                <p className="mt-1 text-sm">{kalshi.reason} It cannot be selected here.</p>
              </div>
              <span className="stencil shrink-0 rounded-full border-2 border-line px-2 py-1 text-[10px]">Locked</span>
            </div>
          </VenueSurface>
        </div>
      </Step>

      <Step index={STEP_EXECUTION} title="Trade Execution Preferences" summary="Reviewed. Tap to edit." flow={flow} onToggle={toggle}>
        <h3 className="text-base">Capital allocation</h3>
        <p className="mt-1 text-sm text-ink-muted">Balances come from the selected provider ({providerName}). A figure that could not be read shows $0.00.</p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border-2 border-line p-3"><dt className="text-xs text-ink-muted">Account balance</dt><dd className="mt-1 font-semibold">{money(accountBalance)}</dd></div>
          <div className="rounded-2xl border-2 border-line p-3"><dt className="text-xs text-ink-muted">Buying power</dt><dd className="mt-1 font-semibold">{money(buyingPower)}</dd></div>
        </dl>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left text-xs text-ink-muted">Existing positions recorded by this app. P&amp;L is not invented.</caption>
            <thead><tr className="text-xs text-ink-muted"><th className="py-1">Symbol</th><th>Qty</th><th>P&amp;L</th></tr></thead>
            <tbody>
              {snap.openPositions.length === 0 ? <tr><td colSpan={3} className="py-2 text-ink-muted">No open positions loaded.</td></tr> : snap.openPositions.map((position) => (
                <tr key={`${position.venue}-${position.symbol}-${position.qty}`} className="border-t border-line">
                  <td className="py-2">{position.symbol}</td>
                  <td>{position.qty}</td>
                  <td>—</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Max allocated capital"><input className={inputClass} inputMode="decimal" value={maxAllocated} onChange={(event) => setMaxAllocated(event.target.value)} /></Field>
          <Field label="Reserve balance that cannot be traded"><input className={inputClass} inputMode="decimal" value={reserve} onChange={(event) => setReserve(event.target.value)} /></Field>
          <Field label="Per Trade Amount in USD">
            <span className="flex min-h-11 items-center border-2 border-line bg-paper">
              <span className="px-3 text-ink-muted">$</span>
              <input className="min-h-11 w-full bg-transparent py-2 pr-3" inputMode="decimal" aria-label="Per Trade Amount in USD" value={perTrade} onChange={(event) => setPerTrade(event.target.value)} />
            </span>
          </Field>
          <Field label="Max total capital exposure"><input className={inputClass} inputMode="decimal" value={exposure} onChange={(event) => setExposure(event.target.value)} /></Field>
        </div>
        <h3 className="mt-6 mb-2 text-base">Execution</h3>
        <Field label="Approved trading instruments">
          <input className={inputClass} value={instruments} placeholder={onKraken ? "BTC, ETH, SOL" : "AAPL, MSFT, BTC"} onChange={(event) => setInstruments(event.target.value)} />
        </Field>
        <p className="mt-3 text-sm">Full strategy parameters. Buy, hold, DCA, sell, stop-loss, and take-profit stay available. Buy-only is refused.</p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {FULL_STRATEGY_ACTIONS.map((action) => <li key={action} className="stencil rounded-full border border-line px-2 py-1 text-[11px]">{action.replaceAll("_", " ")}</li>)}
        </ul>
        <p className="mt-3 text-sm">Order types for {providerName}. Limit can be sent. Other types stay locked in this app.</p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {DISPLAY_ORDER_TYPES.map((type) => (
            <li key={type} className={cn("rounded-full border px-2 py-1 text-xs", orderTypeSupported(type) ? "border-lime" : "border-line text-ink-muted opacity-60")} aria-disabled={orderTypeSupported(type) ? undefined : true}>
              {type.replaceAll("_", " ")} <Tag tone="broker">Broker-native</Tag>
            </li>
          ))}
        </ul>
        <h3 className="mt-4 text-base">Position sizing method</h3>
        <div className="mt-2 grid gap-2">
          {([
            ["fixed_dollar", "Fixed dollar, using Per Trade Amount in USD"],
            ["fixed_quantity", "Fixed asset quantity"],
            ["percent_capital", "Percent of allocated capital"],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={sizing === id} onClick={() => setSizing(id)} className={cn("min-h-11 rounded-2xl border-2 px-3 text-left", sizing === id ? "border-lime bg-lime/20" : "border-line")}>{label}</button>
          ))}
        </div>
        {sizing === "fixed_quantity" ? <div className="mt-3"><Field label="Fixed asset quantity"><input className={inputClass} inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></Field></div> : null}
        {sizing === "percent_capital" ? <div className="mt-3"><Field label="Percent of allocated capital"><input className={inputClass} inputMode="decimal" value={percent} onChange={(event) => setPercent(event.target.value)} /></Field></div> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Max daily trades"><input className={inputClass} inputMode="numeric" value={dailyTrades} onChange={(event) => setDailyTrades(event.target.value)} /></Field>
          <Field label="Max acceptable slippage %"><input className={inputClass} inputMode="decimal" value={slippage} onChange={(event) => setSlippage(event.target.value)} /></Field>
          <Field label="Order duration">
            <select className={inputClass} value={duration} onChange={(event) => setDuration(event.target.value === "gtc" ? "gtc" : "gfd")}>
              <option value="gfd">Day (GFD)</option>
              <option value="gtc">Good til canceled</option>
            </select>
          </Field>
        </div>
        <p className="mt-3 text-sm text-ink-muted">Trading frequency stays in <Link to="/strategy" className="underline">Strategy Builder</Link>. Live trading follows that cadence.</p>
        <button type="button" className={continueClass} onClick={() => advance(STEP_EXECUTION)}>Continue</button>
      </Step>

      <Step index={STEP_RISK} title="Risk Management" summary="Reviewed. Tap to edit." flow={flow} onToggle={toggle}>
        <p className="text-sm text-ink-muted">Strategies can tighten these account limits. They cannot loosen them. Suspensions stay on.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Max risk per trade"><input className={inputClass} inputMode="decimal" value={riskPerTrade} onChange={(event) => setRiskPerTrade(event.target.value)} /></Field>
          <Field label="Account stop-loss floor %"><span className="mb-1"><Tag>App-managed</Tag></span><input className={inputClass} inputMode="decimal" value={stopFloor} onChange={(event) => setStopFloor(event.target.value)} /></Field>
          <Field label="Max daily loss"><input className={inputClass} inputMode="decimal" value={dailyLoss} onChange={(event) => setDailyLoss(event.target.value)} /></Field>
          <Field label="Peak-to-trough portfolio drawdown %"><input className={inputClass} inputMode="decimal" value={drawdown} onChange={(event) => setDrawdown(event.target.value)} /></Field>
          <Field label="Max concurrent positions"><input className={inputClass} inputMode="numeric" value={concurrent} onChange={(event) => setConcurrent(event.target.value)} /></Field>
          <Field label="Max consecutive losing trades"><input className={inputClass} inputMode="numeric" value={losingTrades} onChange={(event) => setLosingTrades(event.target.value)} /></Field>
        </div>
        {armed ? (
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
            <div><dt className="text-xs text-ink-muted">Strategy stop-loss <Tag>App-managed</Tag></dt><dd>{armed.stopLossPct ?? "—"}%</dd></div>
            <div><dt className="text-xs text-ink-muted">Strategy take-profit <Tag>App-managed</Tag></dt><dd>{armed.takeProfitPct ?? "—"}%</dd></div>
            <div><dt className="text-xs text-ink-muted">Order duration <Tag tone="broker">Broker-native</Tag></dt><dd>{duration.toUpperCase()}</dd></div>
          </dl>
        ) : <p className="mt-3 text-sm text-ink-muted">No armed strategy. Stops are edited in Strategy Builder and stay app-managed.</p>}
        <ul className="mt-4 space-y-2 text-sm">
          <li className="flex items-center justify-between gap-3">Pause on max daily loss <span className="stencil rounded-full bg-lime px-2 py-1 text-[10px]">Always on</span></li>
          <li className="flex items-center justify-between gap-3">Pause on peak-to-trough drawdown <span className="stencil rounded-full bg-lime px-2 py-1 text-[10px]">Always on</span></li>
          <li className="flex items-center justify-between gap-3">Pause on consecutive-loss lockout <span className="stencil rounded-full bg-lime px-2 py-1 text-[10px]">Always on</span></li>
        </ul>
        <button type="button" className={continueClass} onClick={() => advance(STEP_RISK)}>Continue</button>
      </Step>

      <Step index={STEP_AUTHORIZATION} title="Agent Authorization" summary={executionMode === "autonomous" ? "Autonomous Execution" : "Manual Approval"} flow={flow} onToggle={toggle}>
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" className={cn("min-h-11 rounded-2xl border-2 px-3 text-left", executionMode === "manual" ? "border-lime" : "border-line opacity-60")} onClick={() => setExecutionMode("manual")}>Manual Approval</button>
          <button type="button" className={cn("min-h-11 rounded-2xl border-2 px-3 text-left", executionMode === "autonomous" ? "border-lime" : "border-line opacity-60")} onClick={() => setExecutionMode("autonomous")}>Autonomous Execution</button>
        </div>
        {onKraken ? (
          <>
            <p className="mt-3 text-sm">Kraken key able to trade: <span className="stencil rounded-full border border-amber px-2 py-0.5 text-[11px]">{snap.balances.krakenConnected && snap.balances.krakenCanTrade ? "Confirmed" : "Not confirmed"}</span></p>
            <p className="mt-1 text-sm text-ink-muted">Autonomous mode places orders without asking, inside your caps and the 15-Step Safety Gate. It never overrides the exchange. Permissions are off until you turn them on.</p>
          </>
        ) : (
          <>
            <p className="mt-3 text-sm">Robinhood Trade Approvals: <span className="stencil rounded-full border border-amber px-2 py-0.5 text-[11px]">{snap.brokerApprovalKnown ? "Confirmed" : "Not confirmed"}</span></p>
            <p className="mt-1 text-sm text-ink-muted">Autonomous mode does not override Robinhood&apos;s account approval. Permissions are off until you turn them on.</p>
          </>
        )}
        <ul className="mt-3 space-y-2">
          {([
            ["Open positions", openPos, setOpenPos],
            ["Close positions", closePos, setClosePos],
            ["Modify existing orders", modifyOrders, setModifyOrders],
            ["Manage protective orders", protective, setProtective],
            ["Execute selected strategies", executeStrategies, setExecuteStrategies],
          ] as const).map(([label, value, setValue]) => (
            <li key={label} className="flex items-center justify-between gap-3">
              <span>{label}</span>
              <button type="button" aria-pressed={value} className={cn("min-h-11 min-w-16 rounded-full border-2 px-3", value ? "border-lime bg-lime/30" : "border-line")} onClick={() => setValue(!value)}>{value ? "On" : "Off"}</button>
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 text-ink-muted"><span>Withdrawals, external transfers, and funding</span><span className="stencil text-[11px]">Locked off</span></li>
        </ul>
        <button type="button" className={continueClass} onClick={() => advance(STEP_AUTHORIZATION)}>Continue</button>
      </Step>

      {showFinal(flow) ? (
        <>
      {activationShown ? (
      <section className="panel" aria-label="Live trading activation">
        <h2 className="text-lg">Live Trading Activation</h2>
        <p className="mt-1 text-sm">{passed}/12 checks passed.</p>
        <ul className="mt-3 space-y-2">
          {snap.checklist.map((item) => (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className={cn("mt-1 h-3 w-3 shrink-0 rounded-full", item.ok ? "bg-lime" : "bg-amber")} aria-hidden="true" />
              <span><span className="font-semibold">{item.label}.</span> <span className="text-ink-muted">{item.detail}</span></span>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <button type="button" disabled={!ready || activate.isPending} className="min-h-11 rounded-2xl bg-lime px-4 font-semibold disabled:opacity-40" onClick={() => activate.mutate()}>Activate Live Trading</button>
          <button type="button" className="min-h-11 rounded-2xl border-2 border-line px-4" disabled={pause.isPending} onClick={() => pause.mutate()}>Pause new entries</button>
          <button
            type="button"
            className="min-h-11 rounded-2xl border-2 border-tie px-4"
            disabled={stop.isPending}
            onClick={async () => {
              const yes = await askConfirm({ title: "Stop live trading?", lines: ["New live orders stop. Open positions are not liquidated. Protective stop-loss and take-profit exits stay in place."], confirmLabel: "Stop Live" });
              if (yes) stop.mutate();
            }}
          >Stop Live</button>
        </div>
        <p className="mt-3 text-sm text-ink-muted">Stop Live and Pause do not auto-liquidate open positions.</p>
        <div className="mt-4"><DisarmEverything onDone={() => void onSaved()} /></div>
      </section>
      ) : null}

      <button type="button" className="min-h-11 w-full rounded-2xl bg-ink px-4 font-semibold text-paper disabled:opacity-50" disabled={save.isPending} onClick={() => save.mutate()}>Save configuration</button>
      {note ? <p className="text-sm" role="status">{note}</p> : null}
      <SafetyGateAuditPanel defaultEnvironment={snap.environment.liveEnabled ? "live" : "paper"} defaultTempId={snap.agents[0]?.tempId ?? null} />
        </>
      ) : null}
    </div>
  );
}
