import { uniqueStrategyOptions } from "@/domain/strategy-names";
import { scopeBuilderRules, strategyCategoryById, type StrategySource } from "@/domain/strategy-sources";
import type { StoredStrategy } from "@/lib/strategy.functions";

export interface StrategyView {
  readonly id: string;
  readonly label: string;
  readonly source: StrategySource;
  readonly strategy: StoredStrategy | null;
}

/** Display eligibility only. This never changes a strategy or trading authority. */
export function strategyMatchesSource(s: StoredStrategy, source: StrategySource): boolean {
  if (!source.kinds.includes(s.kind) || source.template === "prediction") return false;
  if (source.hedge) return s.hedge?.variant === source.hedge.variant && s.hedge?.venue === source.hedge.venue;
  if (source.template === "builder") {
    return s.source !== "house" && s.kind === "reentry" && !!source.builder &&
      scopeBuilderRules(s.rules, source.builder, strategyCategoryById(source.group)?.label ?? source.group).refused.length === 0;
  }
  return source.template === "paper" || s.source === "house";
}

export function strategyViews(sources: readonly StrategySource[], strategies: readonly StoredStrategy[]): StrategyView[] {
  const saved = uniqueStrategyOptions(strategies).flatMap((s) =>
    sources.filter((source) => strategyMatchesSource(s, source)).map((source) => ({
      id: `saved:${source.id}:${s.id}`, label: `${s.label}${s.paperOnly || source.template === "paper" ? " · PAPER ONLY" : ""}${s.armed ? "" : " · OFF"}`,
      source, strategy: s,
    })),
  );
  const configure = sources.flatMap((source): StrategyView[] => {
    const label = source.template === "builder" ? "+ Configure new strategy" :
      source.template === "prediction" ? source.label :
      source.template === "venue" && source.kinds.includes("pullback") ? "+ Configure Perfect Pullback" :
      source.template === "venue" ? null : `+ Configure ${source.label.replace(/\s*—\s*/g, ": ")}`;
    if (label === null && saved.some((v) => v.source.id === source.id)) return [];
    return [{ id: `source:${source.id}`, label: label ?? source.label, source, strategy: null }];
  });
  return [...saved, ...configure];
}

/** Explicit selection wins. Otherwise respect legacy anchors, then the armed saved strategy. */
export function selectedStrategyView(views: readonly StrategyView[], requested?: string, anchor?: string): StrategyView | null {
  return views.find((v) => v.id === requested) ??
    (anchor ? views.find((v) => v.source.anchor === anchor && v.strategy?.armed) ?? views.find((v) => v.source.anchor === anchor) : undefined) ??
    views.find((v) => v.strategy?.armed) ?? views.find((v) => v.strategy) ?? views[0] ?? null;
}