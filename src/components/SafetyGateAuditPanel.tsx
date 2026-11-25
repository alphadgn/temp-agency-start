import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { listSafetyGateAudit, runSafetyGateDryRun } from "@/lib/unified-config.functions";
import { MoneyMode } from "@/components/MoneyMode";
import { padTokenId } from "@/domain/token";
import type { TradingProvider } from "@/domain/unified-config";
import { cn } from "@/lib/utils";

const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * 15-Step Centralized Safety Gate Audit view.
 * Displays real recorded gate evaluations and lets the holder run a
 * fail-closed dry-run against current account config and balances without placing any order.
 */
export function SafetyGateAuditPanel({
  defaultEnvironment,
  defaultTempId,
}: {
  defaultEnvironment: "paper" | "live";
  defaultTempId: number | null;
}) {
  const qc = useQueryClient();
  const readAudit = useServerFn(listSafetyGateAudit);
  const dryRun = useServerFn(runSafetyGateDryRun);

  const auditQuery = useQuery({
    queryKey: ["safety-gate-audit"],
    queryFn: () => readAudit(),
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [env, setEnv] = useState<"paper" | "live">(defaultEnvironment);
  const [provider, setProvider] = useState<TradingProvider>("kraken");
  const [symbol, setSymbol] = useState("BTC");
  const [stakeUsd, setStakeUsd] = useState("50");
  const [priceUsd, setPriceUsd] = useState("90000");
  const [err, setErr] = useState<string | null>(null);

  const runMut = useMutation({
    mutationFn: async () => {
      const stake = Number(stakeUsd);
      const price = Number(priceUsd);
      if (!Number.isFinite(stake) || stake <= 0) throw new Error("Stake must be a positive number.");
      if (!Number.isFinite(price) || price <= 0) throw new Error("Reference price must be a positive number.");
      if (!symbol.trim()) throw new Error("Symbol is required.");
      return dryRun({
        data: {
          environment: env,
          provider,
          symbol: symbol.trim().toUpperCase(),
          stakeUsd: stake,
          priceUsd: price,
          tempId: defaultTempId,
        },
      });
    },
    onSuccess: (created) => {
      setErr(null);
      setSelectedId(created.id);
      void qc.invalidateQueries({ queryKey: ["safety-gate-audit"] });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "Dry-run check failed."),
  });

  const rows = auditQuery.data ?? [];
  const active = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;

  return (
    <section id="safety-gate" className="panel mt-6 scroll-mt-24 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="stencil text-xs text-ink-muted">Centralized Enforcement</p>
          <h2 className="mt-0.5 text-lg">15-Step Safety Gate Audit</h2>
        </div>
        <span className="stencil border-2 border-line bg-sunk px-2 py-1 text-[10px]">
          Fail-Closed Sequence
        </span>
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        Every order passes these 15 server-side gates in sequence before reaching a provider. Run a
        dry-run below to test your current configuration without placing any order.
      </p>

      <form
        className="mt-4 grid grid-cols-2 gap-2 border-2 border-line bg-sunk p-3 sm:grid-cols-6"
        onSubmit={(e) => {
          e.preventDefault();
          runMut.mutate();
        }}
      >
        <label className="grid gap-1 font-mono text-[11px]">
          Mode
          <select
            value={env}
            onChange={(e) => setEnv(e.target.value === "live" ? "live" : "paper")}
            className="border-2 border-line bg-paper px-2 py-1.5 text-xs"
          >
            <option value="paper">Paper</option>
            <option value="live">Live</option>
          </select>
        </label>
        <label className="grid gap-1 font-mono text-[11px]">
          Provider
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as TradingProvider)}
            className="border-2 border-line bg-paper px-2 py-1.5 text-xs"
          >
            <option value="kraken">Kraken</option>
            <option value="robinhood">Robinhood</option>
            <option value="polymarket">Polymarket</option>
          </select>
        </label>
        <label className="grid gap-1 font-mono text-[11px]">
          Asset
          <input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="border-2 border-line bg-paper px-2 py-1.5 font-mono text-xs uppercase"
          />
        </label>
        <label className="grid gap-1 font-mono text-[11px]">
          Stake ($)
          <input
            type="number"
            step="any"
            min="1"
            value={stakeUsd}
            onChange={(e) => setStakeUsd(e.target.value)}
            className="border-2 border-line bg-paper px-2 py-1.5 font-mono text-xs"
          />
        </label>
        <label className="grid gap-1 font-mono text-[11px]">
          Price ($)
          <input
            type="number"
            step="any"
            min="0.01"
            value={priceUsd}
            onChange={(e) => setPriceUsd(e.target.value)}
            className="border-2 border-line bg-paper px-2 py-1.5 font-mono text-xs"
          />
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={runMut.isPending}
            className="stencil min-h-9 w-full border-2 border-line bg-lime px-2 py-1.5 text-[11px] text-ink disabled:opacity-50"
          >
            {runMut.isPending ? "Checking..." : "Run dry-run"}
          </button>
        </div>
      </form>
      {err && <p className="mt-2 font-mono text-xs text-tie" role="alert">{err}</p>}

      {rows.length > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="stencil text-[10px] text-ink-muted">Recent checks:</span>
          {rows.slice(0, 6).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelectedId(r.id)}
              className={cn(
                "border-2 px-2 py-0.5 font-mono text-[10px]",
                active?.id === r.id ? "border-line bg-sunk font-bold" : "border-line-soft bg-paper",
              )}
            >
              {r.passed ? "PASS" : `FAIL #${r.failedStep ?? "?"}`} · {r.symbol} ·{" "}
              {new Date(r.createdAt).toISOString().slice(11, 16)} UTC
            </button>
          ))}
        </div>
      )}

      {auditQuery.isLoading ? (
        <p className="mt-4 font-mono text-xs text-ink-muted">Loading audit ledger...</p>
      ) : !active ? (
        <p className="mt-4 border-2 border-line-soft bg-sunk p-3 font-mono text-xs text-ink-muted">
          No 15-step safety gate evaluations recorded yet. Run a dry-run above to inspect every
          gate against your live account state.
        </p>
      ) : (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-line bg-paper p-3">
            <div className="space-y-0.5 font-mono text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold uppercase">
                  {active.side} {active.qty} {active.symbol} @ {usd(active.priceUsd)}
                </span>
                <MoneyMode mode={active.environment} />
                {active.dryRun && (
                  <span className="stencil border border-line bg-sunk px-1.5 py-0.5 text-[10px]">
                    DRY RUN
                  </span>
                )}
              </div>
              <div className="text-ink-muted">
                Provider: {active.provider.toUpperCase()} · Stake: {usd(active.stakeUsd)}
                {active.tempId !== null ? ` · TEMP #${padTokenId(active.tempId)}` : ""} · Hash:{" "}
                {active.configHash}
              </div>
            </div>
            <div
              className={cn(
                "stencil border-2 px-3 py-1.5 text-xs",
                active.passed
                  ? "border-on bg-on text-paper"
                  : "border-tie bg-tie text-paper",
              )}
            >
              {active.passed
                ? `${active.passedCount}/15 GATES PASSED${active.orderRef ? ` · ${active.orderRef}` : active.dryRun ? " · READY" : " · EXECUTED"}`
                : `REJECTED AT GATE #${active.failedStep ?? "?"} (${active.passedCount}/15)`}
            </div>
          </div>

          {!active.passed && active.rejectionReason && (
            <div className="border-2 border-tie bg-sunk p-3 font-mono text-xs text-tie" role="alert">
              <div className="stencil font-bold">Fail-Closed Rejection</div>
              <p className="mt-1">{active.rejectionReason}</p>
            </div>
          )}

          <ol className="divide-y-2 divide-line-soft border-2 border-line bg-paper">
            {active.steps.map((step) => (
              <li
                key={step.step}
                className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 font-mono text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold">
                    {String(step.step).padStart(2, "0")}. {step.name}
                  </span>
                  <p className="mt-0.5 break-words text-[11px] text-ink-muted">{step.detail}</p>
                </div>
                <span
                  className={cn(
                    "stencil shrink-0 border px-2 py-0.5 text-[10px]",
                    step.status === "pass"
                      ? "border-on bg-on text-paper"
                      : step.status === "fail"
                        ? "border-tie bg-tie text-paper"
                        : "border-line bg-sunk text-ink-muted",
                  )}
                >
                  {step.status.toUpperCase()}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}