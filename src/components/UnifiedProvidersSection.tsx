import { useState } from "react";
import { VenueSurface } from "@/components/VenueSurface";
import { KrakenPanel } from "@/components/KrakenPanel";
import { KrakenTradingPairs } from "@/components/KrakenTradingPairs";
import { RobinhoodPanel } from "@/components/RobinhoodPanel";
import type { UnifiedDashboardSnapshot } from "@/lib/unified-config.server";
import type { TradingProvider } from "@/domain/unified-config";
import { cn } from "@/lib/utils";

const usdOrUnknown = (n: number | null) =>
  n === null
    ? "unknown"
    : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Section B of Unified Live Trading Configuration.
 * Preserves separate provider workflows (Robinhood Agentic MCP OAuth + Crypto API,
 * Kraken Spot API Key + collapsed Permitted Trading Pairs accordion) with per-provider suspension.
 */
export function UnifiedProvidersSection({
  snapshot,
  suspendingKey,
  onToggleProvider,
  onRefresh,
}: {
  snapshot: UnifiedDashboardSnapshot;
  suspendingKey: string | null;
  onToggleProvider: (provider: TradingProvider, suspended: boolean) => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [showKrakenPairs, setShowKrakenPairs] = useState(false);
  const [showKrakenSetup, setShowKrakenSetup] = useState(false);
  const [showRobinhoodSetup, setShowRobinhoodSetup] = useState(false);

  const { balances, config } = snapshot;
  const rhSuspended = config.suspendedProviders.includes("robinhood");
  const krSuspended = config.suspendedProviders.includes("kraken");
  const pairsSummary =
    balances.krakenAllowedPairsCount === null
      ? "Unrestricted"
      : `${balances.krakenAllowedPairsCount}`;

  return (
    <section aria-label="Trading providers" className="mt-6">
      <p className="stencil text-xs text-ink-muted">Section B</p>
      <h2 className="mt-0.5 text-lg">Trading Providers</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Each provider keeps its own authentication, permissions, and verification path.
      </p>

      <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <VenueSurface venue="robinhood" className="panel flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="stencil text-[10px]">OAuth 2.1 PKCE · MCP + Crypto API</div>
              <h3 className="mt-0.5 text-base font-black uppercase">Robinhood</h3>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "stencil border-2 px-2 py-0.5 text-[10px]",
                  rhSuspended
                    ? "border-tie bg-tie text-paper"
                    : balances.robinhoodAgenticConnected || balances.robinhoodCryptoConnected
                      ? "border-line bg-paper text-ink"
                      : "border-line-soft bg-sunk text-ink-muted",
                )}
              >
                {rhSuspended
                  ? "SUSPENDED"
                  : balances.robinhoodAgenticConnected || balances.robinhoodCryptoConnected
                    ? "CONNECTED"
                    : "NOT CONNECTED"}
              </span>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-2 border-2 border-line bg-paper p-3 font-mono text-xs text-ink">
            <div>
              <dt className="text-[10px] uppercase text-ink-muted">Agentic (MCP) Account</dt>
              <dd className="mt-0.5 font-bold">
                {balances.robinhoodAgenticConnected
                  ? balances.robinhoodAgenticAccount ?? "Authorized"
                  : "Not connected"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase text-ink-muted">Crypto API Cash</dt>
              <dd className="mt-0.5 font-bold tabular-nums">
                {balances.robinhoodCryptoConnected
                  ? usdOrUnknown(balances.robinhoodFreeCashUsd)
                  : "Not connected"}
              </dd>
            </div>
          </dl>

          {balances.robinhoodAgenticCapabilities.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {balances.robinhoodAgenticCapabilities.map((cap) => (
                <span
                  key={cap}
                  className="border border-line bg-paper px-2 py-0.5 font-mono text-[10px] text-ink"
                >
                  {cap}
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowRobinhoodSetup((v) => !v)}
              className="stencil border-2 border-line bg-paper px-3 py-1.5 text-[11px] text-ink"
            >
              {showRobinhoodSetup ? "Hide Robinhood controls" : "Connect / Verify Robinhood"}
            </button>
            <button
              type="button"
              disabled={suspendingKey === "provider:robinhood"}
              onClick={() => onToggleProvider("robinhood", !rhSuspended)}
              className={cn(
                "stencil border-2 px-3 py-1.5 text-[11px] disabled:opacity-50",
                rhSuspended
                  ? "border-line bg-paper text-ink"
                  : "border-tie bg-tie text-paper",
              )}
            >
              {rhSuspended ? "Resume Robinhood" : "Suspend Robinhood"}
            </button>
          </div>

          {showRobinhoodSetup && (
            <div className="mt-1 border-t-2 border-line pt-3">
              <RobinhoodPanel />
            </div>
          )}
        </VenueSurface>

        <VenueSurface venue="kraken" className="panel flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="stencil text-[10px]">Scoped API Key · Spot Only</div>
              <h3 className="mt-0.5 text-base font-black uppercase">Kraken Spot</h3>
            </div>
            <span
              className={cn(
                "stencil border-2 px-2 py-0.5 text-[10px]",
                krSuspended
                  ? "border-tie bg-tie text-paper"
                  : balances.krakenConnected
                    ? "border-line bg-paper text-ink"
                    : "border-line-soft bg-sunk text-ink-muted",
              )}
            >
              {krSuspended
                ? "SUSPENDED"
                : balances.krakenConnected
                  ? balances.krakenCanTrade
                    ? "CONNECTED"
                    : "READ-ONLY"
                  : "NOT CONNECTED"}
            </span>
          </div>

          <dl className="grid grid-cols-2 gap-2 border-2 border-line bg-paper p-3 font-mono text-xs text-ink">
            <div>
              <dt className="text-[10px] uppercase text-ink-muted">Account</dt>
              <dd className="mt-0.5 font-bold">
                {balances.krakenConnected
                  ? balances.krakenAccountLabel ?? "Connected"
                  : "Not connected"}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase text-ink-muted">Free Cash / Equity</dt>
              <dd className="mt-0.5 font-bold tabular-nums">
                {balances.krakenConnected
                  ? `${usdOrUnknown(balances.krakenFreeCashUsd)} / ${usdOrUnknown(balances.krakenTotalUsd)}`
                  : "Not connected"}
              </dd>
            </div>
          </dl>

          <button
            type="button"
            aria-expanded={showKrakenPairs}
            onClick={() => setShowKrakenPairs((v) => !v)}
            className="flex w-full items-center justify-between border-2 border-line bg-paper px-3 py-2 font-mono text-xs text-ink"
          >
            <span>Permitted Trading Pairs ({pairsSummary})</span>
            <span className="stencil text-[10px]">{showKrakenPairs ? "Hide" : "Expand"}</span>
          </button>

          {showKrakenPairs && balances.krakenConnected && (
            <div className="bg-paper p-1 text-ink">
              <KrakenTradingPairs onChanged={onRefresh} />
            </div>
          )}
          {showKrakenPairs && !balances.krakenConnected && (
            <p className="border-2 border-line bg-paper p-3 font-mono text-xs text-ink-muted">
              Connect Kraken first to inspect or edit permitted spot pairs.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowKrakenSetup((v) => !v)}
              className="stencil border-2 border-line bg-paper px-3 py-1.5 text-[11px] text-ink"
            >
              {showKrakenSetup ? "Hide Kraken key setup" : "Manage Kraken API Key"}
            </button>
            <button
              type="button"
              disabled={suspendingKey === "provider:kraken"}
              onClick={() => onToggleProvider("kraken", !krSuspended)}
              className={cn(
                "stencil border-2 px-3 py-1.5 text-[11px] disabled:opacity-50",
                krSuspended
                  ? "border-line bg-paper text-ink"
                  : "border-tie bg-tie text-paper",
              )}
            >
              {krSuspended ? "Resume Kraken" : "Suspend Kraken"}
            </button>
          </div>

          {showKrakenSetup && (
            <div className="mt-1 border-t-2 border-line pt-3">
              <KrakenPanel />
            </div>
          )}
        </VenueSurface>
      </div>
    </section>
  );
}