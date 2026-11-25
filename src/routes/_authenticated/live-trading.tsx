import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SectionTabs } from "@/components/SectionTabs";
import { MoneyMode } from "@/components/MoneyMode";
import { StrategyLink } from "@/components/StrategyLink";
import { DisarmEverything } from "@/components/DisarmEverything";
import { UnifiedProvidersSection } from "@/components/UnifiedProvidersSection";
import { UnifiedConfigForm } from "@/components/UnifiedConfigForm";
import { SafetyGateAuditPanel } from "@/components/SafetyGateAuditPanel";
import { LiveRoutePanel } from "@/components/LiveRoutePanel";
import { SigningKeyPanel } from "@/components/SigningKeyPanel";
import { KalshiPanel } from "@/components/KalshiPanel";
import { useConfirm } from "@/components/ConfirmDialog";
import {
  readUnifiedTradingDashboard,
  toggleUnifiedSuspension,
} from "@/lib/unified-config.functions";
import { stopLive } from "@/lib/go-live.functions";
import { setTradingState } from "@/lib/trading.functions";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/live-trading")({
  head: () => ({
    meta: [
      { title: "Unified Live Trading Configuration: TEMP Agency" },
      {
        name: "description",
        content:
          "Centralized control for paper/live environments, Robinhood Agentic and Kraken connections, strategy rules, sizing, risk limits, 15-Step Safety Gate audit, and emergency controls.",
      },
      { property: "og:title", content: "Unified Live Trading Configuration: TEMP Agency" },
      {
        property: "og:description",
        content: "One centralized screen for trading environment, providers, sizing, risk management, and safety gate enforcement.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LiveTradingPage,
});

const usdOrUnknown = (n: number | null) =>
  n === null
    ? "unknown"
    : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function LiveTradingPage() {
  const qc = useQueryClient();
  const readDash = useServerFn(readUnifiedTradingDashboard);
  const toggleSusp = useServerFn(toggleUnifiedSuspension);
  const stopLiveFn = useServerFn(stopLive);
  const setStateFn = useServerFn(setTradingState);
  const [askConfirm, confirmNode] = useConfirm();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [suspendingKey, setSuspendingKey] = useState<string | null>(null);
  const [emergencyNote, setEmergencyNote] = useState<string | null>(null);

  const dashQuery = useQuery({
    queryKey: ["unified-trading-dashboard"],
    queryFn: () => readDash(),
  });

  const refreshAll = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["unified-trading-dashboard"] }),
      qc.invalidateQueries({ queryKey: ["live-enabled"] }),
      qc.invalidateQueries({ queryKey: ["trading-control"] }),
      qc.invalidateQueries({ queryKey: ["kraken-status"] }),
      qc.invalidateQueries({ queryKey: ["robinhood-status"] }),
      qc.invalidateQueries({ queryKey: ["robinhood-mcp-status"] }),
    ]);

  const handleSuspension = async (
    kind: "provider" | "agent" | "strategy",
    id: string,
    suspended: boolean,
  ) => {
    const key = `${kind}:${id}`;
    setSuspendingKey(key);
    try {
      await toggleSusp({ data: { kind, id, suspended } });
      await qc.invalidateQueries({ queryKey: ["unified-trading-dashboard"] });
    } finally {
      setSuspendingKey(null);
    }
  };

  const stopLiveMut = useMutation({
    mutationFn: () => stopLiveFn(),
    onSuccess: (res) => {
      setEmergencyNote(res.detail);
      void refreshAll();
    },
  });

  const stateMut = useMutation({
    mutationFn: (state: "running" | "paused" | "stopped") =>
      setStateFn({ data: { state, via: "trading_bar" } }),
    onSuccess: (res) => {
      const summary = `Trading state set to ${res.control.state.toUpperCase()}. ${res.cancelled} open order(s) cancelled, ${res.expired} proposal(s) expired.${res.cancelFailures.length > 0 ? ` Cancel issues: ${res.cancelFailures.join("; ")}` : ""}`;
      setEmergencyNote(summary);
      void refreshAll();
    },
  });

  const snap = dashQuery.data;
  const live = snap?.environment.liveEnabled === true;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      {confirmNode}
      <SectionTabs section="agency" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="stencil text-xs text-ink-muted">Centralized Control</p>
          <h1 className="text-2xl">Unified Live Trading Configuration</h1>
        </div>
        {snap && (
          <div className="flex flex-wrap items-center gap-2">
            <MoneyMode mode={live ? "live" : "paper"} />
            <span className="stencil border-2 border-line bg-sunk px-2 py-1 text-[11px]">
              {live ? snap.environment.tradingState.toUpperCase() : "PAPER ISOLATED"}
            </span>
          </div>
        )}
      </div>
      <p className="mt-2 max-w-3xl text-sm text-ink-muted">
        Manage trading environment, Robinhood Agentic and Kraken connections, strategy rules,
        account sizing, centralized risk limits, agent governance, and the 15-Step Safety Gate from
        one place.
      </p>

      {dashQuery.isLoading ? (
        <section className="panel mt-6 p-5 font-mono text-xs">Loading unified configuration...</section>
      ) : dashQuery.isError || !snap ? (
        <section className="panel mt-6 p-5 font-mono text-xs text-tie" role="alert">
          Could not load unified trading configuration. Reload to try again.
        </section>
      ) : (
        <>
          {snap.environment.globalKillSwitch && (
            <div className="mt-4 border-2 border-tie bg-tie p-3 font-mono text-xs text-paper" role="alert">
              GLOBAL KILL SWITCH ACTIVE: all new live orders are blocked server-side.
            </div>
          )}

          <section aria-label="Trading environment" className="panel mt-6 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="stencil text-xs text-ink-muted">Section A</p>
                <h2 className="mt-0.5 text-lg">Trading Environment</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {live ? (
                  <button
                    type="button"
                    disabled={stopLiveMut.isPending}
                    onClick={async () => {
                      const yes = await askConfirm({
                        title: "Switch back to Paper / Stop Live?",
                        lines: [
                          "Stops new live entries and returns account to isolated paper mode.",
                          "Existing open positions keep their protective stop and take-profit exits.",
                        ],
                        confirmLabel: "Stop Live",
                      });
                      if (yes) stopLiveMut.mutate();
                    }}
                    className="stencil border-2 border-tie bg-tie px-3 py-1.5 text-[11px] text-paper disabled:opacity-50"
                  >
                    Stop Live
                  </button>
                ) : (
                  <StrategyLink className="stencil border-2 border-line bg-paper px-3 py-1.5 text-[11px]">
                    Go Live via Strategy
                  </StrategyLink>
                )}
              </div>
            </div>
            <p className="mt-2 text-sm text-ink-muted">
              {live
                ? "LIVE · real funds active under explicit Go live authorization, caps, and the 15-Step Safety Gate."
                : "PAPER mode is strictly isolated: fills simulate at live quotes and never touch live venue order endpoints."}
            </p>

            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="border-2 border-line bg-sunk p-3">
                <dt className="stencil text-[10px] text-ink-muted">Kraken Free Cash / Equity</dt>
                <dd className="mt-1 font-mono text-sm font-bold tabular-nums">
                  {snap.balances.krakenConnected
                    ? `${usdOrUnknown(snap.balances.krakenFreeCashUsd)} / ${usdOrUnknown(snap.balances.krakenTotalUsd)}`
                    : "Not connected"}
                </dd>
              </div>
              <div className="border-2 border-line bg-sunk p-3">
                <dt className="stencil text-[10px] text-ink-muted">Robinhood Buying Power</dt>
                <dd className="mt-1 font-mono text-sm font-bold tabular-nums">
                  {snap.balances.robinhoodCryptoConnected
                    ? usdOrUnknown(snap.balances.robinhoodFreeCashUsd)
                    : snap.balances.robinhoodAgenticConnected
                      ? `Agentic: ${snap.balances.robinhoodAgenticAccount ?? "Authorized"}`
                      : "Not connected"}
                </dd>
              </div>
              <div className="border-2 border-line bg-sunk p-3">
                <dt className="stencil text-[10px] text-ink-muted">Execution State</dt>
                <dd className="mt-1 font-mono text-sm font-bold uppercase">
                  {snap.environment.tradingState} · {snap.environment.automatic ? "Automatic ON" : "Manual Approval"}
                </dd>
              </div>
            </dl>
          </section>

          <UnifiedProvidersSection
            snapshot={snap}
            suspendingKey={suspendingKey}
            onToggleProvider={(provider, suspended) =>
              void handleSuspension("provider", provider, suspended)
            }
            onRefresh={refreshAll}
          />

          <UnifiedConfigForm
            snapshot={snap}
            suspendingKey={suspendingKey}
            onToggleStrategy={(strategyId, suspended) =>
              void handleSuspension("strategy", strategyId, suspended)
            }
          />

          <section aria-label="Agent governance" className="panel mt-6 p-4 sm:p-5">
            <p className="stencil text-xs text-ink-muted">Agent Governance</p>
            <h2 className="mt-0.5 text-lg">Active &amp; Suspended TEMPs</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Every agent inherits centralized risk caps and cannot override global limits.
            </p>
            {snap.agents.length === 0 ? (
              <p className="mt-3 font-mono text-xs text-ink-muted">No active TEMPs posted yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
                <table className="w-full border-collapse text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b-2 border-line bg-sunk">
                      {["TEMP", "Desk", "Provider", "Open Pos", "Exposure", "Status", "Action"].map((h) => (
                        <th key={h} className="stencil px-3 py-2 text-[10px] text-ink-muted">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.agents.map((a) => (
                      <tr key={a.tempId} className="border-b border-line-soft">
                        <td className="px-3 py-2 font-bold">#{padTokenId(a.tempId)}</td>
                        <td className="px-3 py-2">{a.desk}</td>
                        <td className="px-3 py-2 uppercase">{a.venue}</td>
                        <td className="px-3 py-2 tabular-nums">{a.openPositions}</td>
                        <td className="px-3 py-2 tabular-nums">{usdOrUnknown(a.exposureUsd)}</td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              "stencil border px-1.5 py-0.5 text-[10px]",
                              a.suspended
                                ? "border-tie bg-tie text-paper"
                                : "border-on bg-on text-paper",
                            )}
                          >
                            {a.suspended ? "SUSPENDED" : "ACTIVE"}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            disabled={suspendingKey === `agent:${a.tempId}`}
                            onClick={() =>
                              void handleSuspension("agent", String(a.tempId), !a.suspended)
                            }
                            className="stencil border-2 border-line px-2 py-1 text-[10px] disabled:opacity-50"
                          >
                            {a.suspended ? "Resume" : "Suspend"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <SafetyGateAuditPanel
            defaultEnvironment={live ? "live" : "paper"}
            defaultTempId={snap.agents[0]?.tempId ?? null}
          />

          <section aria-label="Additional venues and route checks" className="panel mt-6 p-4">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between font-mono text-xs"
            >
              <span className="stencil">Additional Venues (Polymarket, Kalshi) &amp; Live Route Check</span>
              <span className="stencil border-2 border-line px-2 py-1 text-[10px]">
                {showAdvanced ? "Hide" : "Expand"}
              </span>
            </button>
            {showAdvanced && (
              <div className="mt-4 space-y-6">
                <LiveRoutePanel />
                <div className="grid gap-6 lg:grid-cols-2">
                  <SigningKeyPanel />
                  <KalshiPanel />
                </div>
              </div>
            )}
          </section>

          <section
            aria-label="Emergency safety controls"
            className="mt-6 border-2 border-tie bg-paper p-4 sm:p-5"
          >
            <p className="stencil text-xs text-tie">Emergency Safety Controls</p>
            <h2 className="mt-0.5 text-lg">Immediate Halt &amp; Disarm</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Halts new live entries immediately without liquidating existing open positions.
              Protective stop-loss and take-profit exits stay active.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={stateMut.isPending || snap.environment.tradingState === "paused"}
                onClick={() => stateMut.mutate("paused")}
                className="stencil min-h-11 border-2 border-line bg-amber px-4 py-2 text-xs text-ink disabled:opacity-50"
              >
                Pause New Entries
              </button>
              <button
                type="button"
                disabled={stateMut.isPending || snap.environment.tradingState === "stopped"}
                onClick={async () => {
                  const yes = await askConfirm({
                    title: "Stop trading and cancel open buy orders?",
                    lines: [
                      "Blocks all new orders and cancels resting entry orders across connected venues.",
                      "Existing open positions are NOT liquidated and keep their protective exits.",
                    ],
                    confirmLabel: "Stop & Cancel Orders",
                  });
                  if (yes) stateMut.mutate("stopped");
                }}
                className="stencil min-h-11 border-2 border-tie bg-tie px-4 py-2 text-xs text-paper disabled:opacity-50"
              >
                Stop &amp; Cancel Open Orders
              </button>
              {snap.environment.tradingState !== "running" && (
                <button
                  type="button"
                  disabled={stateMut.isPending}
                  onClick={() => stateMut.mutate("running")}
                  className="stencil min-h-11 border-2 border-on bg-on px-4 py-2 text-xs text-paper disabled:opacity-50"
                >
                  Resume Running
                </button>
              )}
            </div>
            {emergencyNote && (
              <p className="mt-3 font-mono text-xs" role="status">{emergencyNote}</p>
            )}
            <div className="mt-4">
              <DisarmEverything onDone={() => void refreshAll()} />
            </div>
          </section>
        </>
      )}
    </main>
  );
}
