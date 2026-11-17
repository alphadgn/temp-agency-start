import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * My Desk's "stake below Kraken's minimum" banner. Read from the desk's own
 * refusals on the record over the last 24 hours (the minimum each one needed,
 * fee buffer included) and the stake the armed strategy uses now, so it shows
 * exactly what the desk saw. Reads only the caller's own rows (RLS).
 */
export const krakenMinimumBanner = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ text: string | null; pairs: { pair: string; neededUsd: number; stakeUsd: number }[] }> => {
    const { supabase, userId } = context;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [{ data: refusals }, { data: strategy }] = await Promise.all([
      supabase
        .from("employment_events")
        .select("payload,at")
        .eq("user_id", userId)
        .eq("type", "cap_refused")
        .gte("at", since)
        .like("payload->>detail", "stake below Kraken minimum for %")
        .order("at", { ascending: false })
        .limit(200),
      supabase.from("strategies").select("params").eq("user_id", userId).eq("armed", true).limit(1).maybeSingle(),
    ]);
    const { minimumRefusals, minimumBannerText, governingSpotRule, assetOf } = await import("@/domain/rule-check");
    const { strategyRuleSchema } = await import("@/domain/strategy");
    const rules = (((strategy?.params as { rules?: unknown[] } | null)?.rules ?? []) as unknown[]).flatMap((r) => {
      const p = strategyRuleSchema.safeParse(r);
      return p.success ? [p.data] : [];
    });
    if (rules.length === 0) return { text: null, pairs: [] };
    const found = minimumRefusals((refusals ?? []).map((r) => String((r.payload as { detail?: unknown } | null)?.detail ?? ""))).filter((r) => r.venue === "Kraken");
    const pairs = found.flatMap((f) => {
      const coin = f.pair.split("/")[0]!;
      const g = governingSpotRule(rules, coin) ?? (coin === "XBT" ? governingSpotRule(rules, "BTC") : null);
      return g ? [{ pair: f.pair, neededUsd: f.neededUsd, stakeUsd: g.rule.max_stake_usd }] : [];
    });
    const coins = [...new Set(rules.map((r) => assetOf(r.asset)))];
    return { text: minimumBannerText(pairs, coins, "Kraken"), pairs };
  });
