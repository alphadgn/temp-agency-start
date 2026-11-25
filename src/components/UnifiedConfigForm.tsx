import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { saveUnifiedTradingConfig } from "@/lib/unified-config.functions";
import type { UnifiedDashboardSnapshot } from "@/lib/unified-config.server";
import { StrategyLink } from "@/components/StrategyLink";
import { cn } from "@/lib/utils";

const toStr = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const parseOptNum = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
};

/**
 * Sections C (Strategy Configuration), D (Account & Position Sizing), and
 * E (Centralized Risk Management) with one atomic server-validated save action.
 */
export function UnifiedConfigForm({
  snapshot,
  suspendingKey,
  onToggleStrategy,
}: {
  snapshot: UnifiedDashboardSnapshot;
  suspendingKey: string | null;
  onToggleStrategy: (strategyId: string, suspended: boolean) => void;
}) {
  const qc = useQueryClient();
  const saveFn = useServerFn(saveUnifiedTradingConfig);
  const { config, strategies } = snapshot;
  const armed = strategies.find((s) => s.armed) ?? null;

  const [totalCapitalUsd, setTotalCapitalUsd] = useState(toStr(config.totalCapitalUsd));
  const [maxAllocatedCapitalUsd, setMaxAllocatedCapitalUsd] = useState(toStr(config.maxAllocatedCapitalUsd));
  const [maxCapitalPerAgentUsd, setMaxCapitalPerAgentUsd] = useState(toStr(config.maxCapitalPerAgentUsd));
  const [maxCapitalPerStrategyUsd, setMaxCapitalPerStrategyUsd] = useState(toStr(config.maxCapitalPerStrategyUsd));
  const [maxPositionSizeUsd, setMaxPositionSizeUsd] = useState(toStr(config.maxPositionSizeUsd));
  const [maxConcurrentPositions, setMaxConcurrentPositions] = useState(toStr(config.maxConcurrentPositions));
  const [maxDailyExposureUsd, setMaxDailyExposureUsd] = useState(toStr(config.maxDailyExposureUsd));
  const [maxLossPerTradeUsd, setMaxLossPerTradeUsd] = useState(toStr(config.maxLossPerTradeUsd));
  const [maxDailyLossUsd, setMaxDailyLossUsd] = useState(toStr(config.maxDailyLossUsd));
  const [maxDrawdownPct, setMaxDrawdownPct] = useState(toStr(config.maxDrawdownPct));
  const [minCashReservePct, setMinCashReservePct] = useState(toStr(config.minCashReservePct));
  const [maxAssetExposureUsd, setMaxAssetExposureUsd] = useState(toStr(config.maxAssetExposureUsd));

  const [stopLossPct, setStopLossPct] = useState(toStr(armed?.stopLossPct ?? 3.5));
  const [trailingStopPct, setTrailingStopPct] = useState(toStr(armed?.trailingStopPct ?? 3.5));
  const [takeProfitPct, setTakeProfitPct] = useState(toStr(armed?.takeProfitPct ?? 7));
  const [entryDipPct, setEntryDipPct] = useState(toStr(armed?.spotEdgeFloorPoints ?? 2.8));
  const [feedback, setFeedback] = useState<{ ok: boolean; lines: readonly string[] } | null>(null);

  useEffect(() => {
    setTotalCapitalUsd(toStr(config.totalCapitalUsd));
    setMaxAllocatedCapitalUsd(toStr(config.maxAllocatedCapitalUsd));
    setMaxCapitalPerAgentUsd(toStr(config.maxCapitalPerAgentUsd));
    setMaxCapitalPerStrategyUsd(toStr(config.maxCapitalPerStrategyUsd));
    setMaxPositionSizeUsd(toStr(config.maxPositionSizeUsd));
    setMaxConcurrentPositions(toStr(config.maxConcurrentPositions));
    setMaxDailyExposureUsd(toStr(config.maxDailyExposureUsd));
    setMaxLossPerTradeUsd(toStr(config.maxLossPerTradeUsd));
    setMaxDailyLossUsd(toStr(config.maxDailyLossUsd));
    setMaxDrawdownPct(toStr(config.maxDrawdownPct));
    setMinCashReservePct(toStr(config.minCashReservePct));
    setMaxAssetExposureUsd(toStr(config.maxAssetExposureUsd));
  }, [config.configHash]);

  useEffect(() => {
    if (!armed?.editable) return;
    setStopLossPct(toStr(armed.stopLossPct ?? 3.5));
    setTrailingStopPct(toStr(armed.trailingStopPct ?? 3.5));
    setTakeProfitPct(toStr(armed.takeProfitPct ?? 7));
    setEntryDipPct(toStr(armed.spotEdgeFloorPoints ?? 2.8));
  }, [armed?.id, armed?.stopLossPct, armed?.trailingStopPct, armed?.takeProfitPct, armed?.spotEdgeFloorPoints]);

  const saveMut = useMutation({
    mutationFn: async () => {
      const parsed = {
        totalCapitalUsd: parseOptNum(totalCapitalUsd),
        maxAllocatedCapitalUsd: parseOptNum(maxAllocatedCapitalUsd),
        maxCapitalPerAgentUsd: parseOptNum(maxCapitalPerAgentUsd),
        maxCapitalPerStrategyUsd: parseOptNum(maxCapitalPerStrategyUsd),
        maxPositionSizeUsd: parseOptNum(maxPositionSizeUsd),
        maxConcurrentPositions: parseOptNum(maxConcurrentPositions),
        maxDailyExposureUsd: parseOptNum(maxDailyExposureUsd),
        maxLossPerTradeUsd: parseOptNum(maxLossPerTradeUsd),
        maxDailyLossUsd: parseOptNum(maxDailyLossUsd),
        maxDrawdownPct: Number(maxDrawdownPct),
        minCashReservePct: Number(minCashReservePct),
        maxAssetExposureUsd: parseOptNum(maxAssetExposureUsd),
      };
      for (const [k, v] of Object.entries(parsed)) {
        if (v !== null && !Number.isFinite(v)) {
          throw new Error(`Invalid numeric value for ${k}.`);
        }
      }
      if (parsed.maxConcurrentPositions !== null && !Number.isInteger(parsed.maxConcurrentPositions)) {
        throw new Error("Max concurrent positions must be a whole number.");
      }

      let strategyPatch: {
        strategyId: string;
        stopLossPct: number;
        trailingStopPct: number;
        takeProfitPct: number;
        spotEdgeFloorPoints: number;
      } | null = null;
      if (armed?.editable) {
        const sl = Number(stopLossPct);
        const tr = Number(trailingStopPct);
        const tp = Number(takeProfitPct);
        const dip = Number(entryDipPct);
        if (![sl, tr, tp, dip].every(Number.isFinite)) {
          throw new Error("Strategy stop-loss, trailing stop, take-profit, and dip floor must be valid numbers.");
        }
        strategyPatch = {
          strategyId: armed.id,
          stopLossPct: sl,
          trailingStopPct: tr,
          takeProfitPct: tp,
          spotEdgeFloorPoints: dip,
        };
      }
      return saveFn({ data: { config: parsed, strategyPatch } });
    },
    onSuccess: (res) => {
      setFeedback(
        res.ok
          ? { ok: true, lines: [res.detail] }
          : { ok: false, lines: res.errors.length > 0 ? res.errors : [res.detail] },
      );
      if (res.ok) {
        void Promise.all([
          qc.invalidateQueries({ queryKey: ["unified-trading-dashboard"] }),
          qc.invalidateQueries({ queryKey: ["strategies"] }),
        ]);
      }
    },
    onError: (e) => {
      setFeedback({ ok: false, lines: [e instanceof Error ? e.message : "Could not save configuration."] });
    },
  });

  const field = (label: string, val: string, set: (v: string) => void, placeholder: string, step = "any") => (
    <label className="grid gap-1 font-mono text-[11px] text-ink-muted">
      {label}
      <input
        type="number"
        step={step}
        min="0"
        value={val}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder}
        className="border-2 border-line bg-paper px-2.5 py-2 font-mono text-xs text-ink"
      />
    </label>
  );

  return (
    <form
      className="mt-6 space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        saveMut.mutate();
      }}
    >
      <section aria-label="Strategy configuration" className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="stencil text-xs text-ink-muted">Section C</p>
            <h2 className="mt-0.5 text-lg">Strategy Configuration</h2>
          </div>
          <StrategyLink className="stencil border-2 border-line bg-paper px-3 py-1.5 text-[11px]">
            Open Strategy Builder
          </StrategyLink>
        </div>

        {strategies.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">
            No saved strategies yet. Create and arm one on the Strategy page.
          </p>
        ) : (
          <ul className="mt-3 divide-y-2 divide-line-soft border-2 border-line bg-paper">
            {strategies.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-sm font-black uppercase">{s.name}</span>
                    {s.armed && (
                      <span className="stencil border border-on bg-on px-1.5 py-0.5 text-[10px] text-paper">
                        ARMED
                      </span>
                    )}
                    {s.paperOnly && (
                      <span className="stencil border border-line bg-sunk px-1.5 py-0.5 text-[10px]">
                        PAPER ONLY
                      </span>
                    )}
                    {s.suspended && (
                      <span className="stencil border border-tie bg-tie px-1.5 py-0.5 text-[10px] text-paper">
                        SUSPENDED
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                    Kind: {s.kind}
                    {s.stopLossPct !== null ? ` · Hard stop ${s.stopLossPct}%` : ""}
                    {s.trailingStopPct !== null ? ` · Trailing ${s.trailingStopPct}%` : ""}
                    {s.takeProfitPct !== null ? ` · TP ${s.takeProfitPct}%` : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={suspendingKey === `strategy:${s.id}`}
                  onClick={() => onToggleStrategy(s.id, !s.suspended)}
                  className={cn(
                    "stencil border-2 px-2.5 py-1 text-[10px] disabled:opacity-50",
                    s.suspended ? "border-line bg-paper text-ink" : "border-tie text-tie",
                  )}
                >
                  {s.suspended ? "Resume" : "Suspend"}
                </button>
              </li>
            ))}
          </ul>
        )}

        {armed?.editable && (
          <div className="mt-4 border-2 border-line bg-sunk p-3">
            <div className="stencil text-[11px] text-ink">
              Armed Re-entry Parameters ({armed.name}) · Both stops required (default 3.5%)
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {field("Hard Stop-Loss (%)", stopLossPct, setStopLossPct, "3.5", "0.1")}
              {field("Trailing Stop (%)", trailingStopPct, setTrailingStopPct, "3.5", "0.1")}
              {field("Take-Profit (%)", takeProfitPct, setTakeProfitPct, "7.0", "0.1")}
              {field("Entry Dip Floor (%)", entryDipPct, setEntryDipPct, "2.8", "0.1")}
            </div>
          </div>
        )}
      </section>

      <section aria-label="Account and position sizing" className="panel p-4 sm:p-5">
        <p className="stencil text-xs text-ink-muted">Section D</p>
        <h2 className="mt-0.5 text-lg">Account &amp; Position Sizing</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Validated server-side against available capital. Agents may never exceed these global allocations.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field("Total Trading Capital ($)", totalCapitalUsd, setTotalCapitalUsd, "Live equity")}
          {field("Max Allocated Capital ($)", maxAllocatedCapitalUsd, setMaxAllocatedCapitalUsd, "No extra cap")}
          {field("Max Capital Per Agent ($)", maxCapitalPerAgentUsd, setMaxCapitalPerAgentUsd, "e.g. 1000")}
          {field("Max Capital Per Strategy ($)", maxCapitalPerStrategyUsd, setMaxCapitalPerStrategyUsd, "e.g. 2500")}
          {field("Max Position Size ($)", maxPositionSizeUsd, setMaxPositionSizeUsd, "e.g. 500")}
          {field("Max Concurrent Positions", maxConcurrentPositions, setMaxConcurrentPositions, "4", "1")}
          {field("Max Daily Exposure ($)", maxDailyExposureUsd, setMaxDailyExposureUsd, "e.g. 2000")}
        </div>
      </section>

      <section aria-label="Centralized risk management" className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="stencil text-xs text-ink-muted">Section E</p>
            <h2 className="mt-0.5 text-lg">Centralized Risk Management</h2>
          </div>
          <span className="font-mono text-[11px] text-ink-muted">
            Hash: {config.configHash || "default"}
          </span>
        </div>
        <p className="mt-1 text-sm text-ink-muted">
          Enforced inside the 15-Step Safety Gate before any live order leaves the server.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {field("Max Loss Per Trade ($)", maxLossPerTradeUsd, setMaxLossPerTradeUsd, "e.g. 50")}
          {field("Max Daily Loss ($)", maxDailyLossUsd, setMaxDailyLossUsd, "e.g. 250")}
          {field("Max Drawdown Lock (%)", maxDrawdownPct, setMaxDrawdownPct, "8.5", "0.1")}
          {field("Min Cash Reserve (%)", minCashReservePct, setMinCashReservePct, "30", "1")}
          {field("Max Asset Exposure ($)", maxAssetExposureUsd, setMaxAssetExposureUsd, "e.g. 1500")}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saveMut.isPending}
            className="stencil min-h-11 border-2 border-line bg-lime px-4 py-2 text-xs text-ink disabled:opacity-50"
          >
            {saveMut.isPending ? "Saving configuration..." : "Save Unified Configuration"}
          </button>
          {config.updatedAt && (
            <span className="font-mono text-[11px] text-ink-muted">
              Last saved: {new Date(config.updatedAt).toISOString().replace("T", " ").slice(0, 16)} UTC
            </span>
          )}
        </div>

        {feedback && (
          <div
            role={feedback.ok ? "status" : "alert"}
            className={cn(
              "mt-3 border-2 p-3 font-mono text-xs",
              feedback.ok ? "border-on bg-sunk text-on" : "border-tie bg-sunk text-tie",
            )}
          >
            {feedback.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        )}
      </section>
    </form>
  );
}