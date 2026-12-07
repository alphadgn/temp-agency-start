import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { StrategyRule } from "@/domain/strategy";
import { effectiveDailyCapUsd } from "@/domain/desk-run";
import {
  FIXED_NOTES,
  PULLBACK_CAP_PARAMS,
  PULLBACK_PARAMS,
  REENTRY_PARAMS,
  SHORT_PARAMS,
  pullbackPatch,
  pullbackValues,
  reentryEffective,
  reentryValues,
  shortPatch,
  shortValues,
} from "@/domain/strategy-params";
import { PULLBACK_DEFAULTS, type PullbackParams } from "@/domain/pullback";
import { SHORT_DEFAULTS, type ShortParams } from "@/domain/short";
import { readFunds } from "@/lib/funds.functions";
import {
  savePullbackStrategy,
  saveShortStrategy,
  setPullbackSettings,
  setShortParams,
  setStrategyParams,
  type StoredStrategy,
} from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";
import { StrategyParamsEditor } from "@/components/StrategyParamsEditor";
import { ConfluenceFiltersCard } from "@/components/ConfluenceFiltersCard";
import { SignalFiltersEditor } from "@/components/SignalFiltersEditor";

/** Re-entry and User data strategies: every setting of the spot evaluator, applied to every rule. */
export function ReentrySettings({ s, rule }: { s: StoredStrategy; rule: StrategyRule }) {
  const qc = useQueryClient();
  const save = useServerFn(setStrategyParams);
  const funds = useServerFn(readFunds);
  const fundsQ = useQuery({ queryKey: ["funds"], queryFn: () => funds(), staleTime: 60_000, retry: false });
  const kraken = fundsQ.data?.find((f) => f.venue === "kraken");
  const effective = { ...reentryEffective(rule) };
  if (kraken?.connected && kraken.availableUsd !== null) {
    const day = effectiveDailyCapUsd(rule.daily_cap_usd, kraken.availableUsd, 0);
    effective["daily_cap_usd"] = day.limitedByBalance
      ? `effective $${day.usd.toFixed(2)} (limited by balance) on live Kraken`
      : `effective $${day.usd} on live Kraken`;
  }
  const na = [
    { label: "edge_floor_points", value: `${rule.edge_floor_points}pt` },
    { label: "slippage_points", value: `${rule.slippage_points}pt` },
    { label: "direction", value: rule.direction },
    { label: "outcome", value: rule.outcome },
    { label: "days", value: `${rule.min_days}-${rule.max_days}` },
  ];
  return (
    <>
    <StrategyParamsEditor
      key={JSON.stringify(rule)}
      title={`Every setting this strategy uses (applied to all ${s.rules.length} rules)`}
      specs={REENTRY_PARAMS}
      values={reentryValues(rule)}
      effective={effective}
      fixedNotes={FIXED_NOTES.reentry}
      naOnSpot={na}
      onSave={async (values) => {
        const r = await save({ data: { id: s.id, values } });
        if (r.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
        return r;
      }}
    />
    <SignalFiltersEditor key={`sf-${JSON.stringify(rule.signal_filters ?? null)}`} strategyId={s.id} current={rule.signal_filters ?? null} />
    <ConfluenceFiltersCard key={`cf-${s.id}-${s.confluenceAdopted ? "1" : "0"}`} strategy={s} />
    </>
  );
}

/** A saved Perfect Pullback strategy: every checklist and exit setting plus its caps. */
export function SavedPullbackSettings({ s, params, rule }: { s: StoredStrategy; params: PullbackParams; rule: StrategyRule | undefined }) {
  const qc = useQueryClient();
  const save = useServerFn(setPullbackSettings);
  return (
    <>
    <StrategyParamsEditor
      key={JSON.stringify([params, rule])}
      title="Every setting this strategy uses"
      specs={[...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS]}
      values={pullbackValues(params, rule)}
      fixedNotes={FIXED_NOTES.pullback}
      onSave={async (values) => {
        const r = await save({ data: { id: s.id, ...pullbackPatch(values, params) } });
        if (r.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
        return r;
      }}
    />
    <ConfluenceFiltersCard key={`cf-${s.id}-${s.confluenceAdopted ? "1" : "0"}`} strategy={s} />
    </>
  );
}

/** Create a Perfect Pullback strategy with every setting shown. */
export function NewPullbackSettings() {
  const qc = useQueryClient();
  const save = useServerFn(savePullbackStrategy);
  return (
    <StrategyParamsEditor
      title="Settings"
      specs={[...PULLBACK_PARAMS, ...PULLBACK_CAP_PARAMS]}
      values={pullbackValues(PULLBACK_DEFAULTS, undefined)}
      fixedNotes={FIXED_NOTES.pullback}
      requireChange={false}
      saveLabel="Save Perfect Pullback strategy"
      savedText="Saved. Press Go live (or Go paper) on it below; the Go live dialog asks you to agree to automatic exits."
      onSave={async (values) => {
        const patch = pullbackPatch(values, PULLBACK_DEFAULTS);
        await save({ data: patch as never });
        await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
        return { ok: true };
      }}
    />
  );
}

/** Short (paper): every setting, for a new or a saved strategy. */
export function ShortSettings({ s }: { s: StoredStrategy | null }) {
  const qc = useQueryClient();
  const create = useServerFn(saveShortStrategy);
  const update = useServerFn(setShortParams);
  const base: ShortParams = s?.short ?? SHORT_DEFAULTS;
  return (
    <>
    <StrategyParamsEditor
      key={JSON.stringify(base)}
      title={s ? "Every setting this strategy uses" : "Settings"}
      specs={SHORT_PARAMS}
      values={shortValues(base)}
      fixedNotes={FIXED_NOTES.short}
      requireChange={s !== null}
      saveLabel={s ? "Save settings" : "Save Short (paper) strategy"}
      savedText={s ? "Saved. It applies from the next run; open shorts keep the exits they opened with." : "Saved. Press Go paper on it below to arm it."}
      onSave={async (values) => {
        const params = shortPatch(values, base);
        if (s) {
          const r = await update({ data: { id: s.id, params } });
          if (r.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
          return r;
        }
        await create({ data: { params } });
        await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
        return { ok: true };
      }}
    />
    {s ? <ConfluenceFiltersCard key={`cf-${s.id}-${s.confluenceAdopted ? "1" : "0"}`} strategy={s} /> : null}
    </>
  );
}
