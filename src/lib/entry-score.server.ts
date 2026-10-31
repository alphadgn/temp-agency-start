/**
 * The live entry score: the stored walk-forward model (backtests kind
 * "entry_model", scope "entry-model-...-spot") applied to features read at
 * the decision from closed Kraken candles (src/domain/entry-features.ts).
 * Enforced only when that model passed the profitability gate out of sample
 * (`passes`); otherwise the desk logs it (shadow) and never blocks on it.
 * Public data only; any failure returns null, which is shadow too.
 */

import { featuresAt, indicators, type EntryFeatures } from "@/domain/entry-features";
import { predict, rowFor, type LogisticModel } from "@/domain/entry-model";
import type { PairSpec } from "@/domain/kraken";

interface StoredModel {
  readonly id: string;
  readonly model: LogisticModel;
  readonly passes: boolean;
  readonly auc: number | null;
}

let cache: { at: number; value: StoredModel | null } | null = null;

export async function latestSpotModel(now = Date.now()): Promise<StoredModel | null> {
  if (cache && now - cache.at < 10 * 60_000) return cache.value;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("backtests")
    .select("id,result,computed_at")
    .eq("kind", "entry_model")
    .like("scope", "entry-model-%-spot")
    .order("computed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const r = (data?.result ?? null) as { model?: LogisticModel | null; passes?: boolean; oos?: { auc?: number | null } } | null;
  const value = data && r?.model ? { id: data.id, model: r.model, passes: r.passes === true, auc: r.oos?.auc ?? null } : null;
  cache = { at: now, value };
  return value;
}

export interface EntryScore {
  readonly score: number;
  readonly passes: boolean;
  readonly modelId: string;
  readonly features: EntryFeatures;
}

/** Score one Kraken spot entry for a strategy kind ("reentry" | "pullback" | "hedge"). */
export async function entryScoreFor(args: { readonly spec: PairSpec; readonly btcSpec: PairSpec | null; readonly kind: "reentry" | "pullback" | "hedge"; readonly now: number }): Promise<EntryScore | null> {
  const model = await latestSpotModel(args.now);
  if (!model) return null;
  const { ohlcCandles } = await import("@/lib/kraken.server");
  const [h1, h4, d1, b1] = await Promise.all([
    ohlcCandles(args.spec, 60),
    ohlcCandles(args.spec, 240),
    ohlcCandles(args.spec, 1440),
    args.btcSpec && args.btcSpec.canonicalId !== args.spec.canonicalId ? ohlcCandles(args.btcSpec, 60) : Promise.resolve(null),
  ]);
  const s1 = indicators(h1, 3_600_000);
  const f = featuresAt({ t: args.now, h1: s1, h4: indicators(h4, 4 * 3_600_000), d1: indicators(d1, 86_400_000), btc1h: b1 ? indicators(b1, 3_600_000) : s1 });
  const score = predict(model.model, rowFor(model.model, { ...f, is_pullback: args.kind === "pullback" ? 1 : 0, is_hedge: args.kind === "hedge" ? 1 : 0 }));
  return Number.isFinite(score) ? { score, passes: model.passes, modelId: model.id, features: f } : null;
}
