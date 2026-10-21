import type { EmploymentEvent } from "@/domain/events";
import {
  fitStakeUsd,
  goLiveAcknowledgments,
  goLiveBlockers,
  type GoLiveCaps,
  type GoLiveFacts,
  type GoLiveVenue,
  type SizeFact,
} from "@/domain/go-live";

/**
 * Go live / Go paper / Stop live. The facts are read here, the rules are the
 * pure ones in `domain/go-live.ts`, and the switches move together inside one
 * database function (`go_live`, `go_paper`, `stop_live`). Nothing is trusted
 * from the browser: readiness is re-read on every accept.
 */

export interface GoLiveReadiness {
  readonly strategyId: string;
  readonly strategyName: string;
  readonly venue: GoLiveVenue;
  readonly hasExits: boolean;
  readonly caps: GoLiveCaps | null;
  readonly acknowledgments: readonly string[];
  readonly blockers: readonly string[];
  readonly sizes: readonly SizeFact[];
}

export async function readGoLive(userId: string, strategyId: string, venue: GoLiveVenue): Promise<GoLiveReadiness> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { strategyRuleSchema, ruleHasExits, strategyVenueOf, slippageBps } = await import("@/domain/strategy");
  const { symbolCapUsd, bucketCapUsd } = await import("@/domain/desk-run");
  const { strategyKindOf } = await import("@/domain/pullback");
  const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");

  const { data: row } = await db
    .from("strategies")
    .select("id,name,kind,params")
    .eq("id", strategyId)
    .eq("user_id", userId)
    .maybeSingle();
  const rules = (((row?.params as { rules?: unknown[] } | null)?.rules ?? []) as unknown[])
    .map((r) => strategyRuleSchema.safeParse(r))
    .filter((p) => p.success)
    .map((p) => p.data!);
  const kind = strategyKindOf(row?.kind);
  const hasStops = kind === "pullback" || rules.some((r) => r.stop_loss_pct !== null || r.trailing_stop_pct !== null);
  const hasExits = kind === "pullback" || rules.some(ruleHasExits);
  const first = rules[0];
  const caps: GoLiveCaps | null = first
    ? {
        maxStakeUsd: first.max_stake_usd,
        dailyCapUsd: first.daily_cap_usd,
        maxOpenPositions: first.max_open_positions,
        slippageBps: slippageBps(first),
        symbolCapUsd: symbolCapUsd(first),
        bucketCapUsd: bucketCapUsd(first),
      }
    : null;

  const [{ killSwitchActive }, posted, wallets] = await Promise.all([
    import("@/lib/admin.server"),
    db.from("assignments").select("temp_id").eq("user_id", userId).eq("active", true),
    db.from("wallet_links").select("user_id").eq("user_id", userId).limit(1),
  ]);
  const killSwitch = await killSwitchActive();
  const postedTemps = (posted.data ?? []).length;

  let venueConnected = false;
  let venueCanTrade = false;
  let canCancel: boolean | null = null;
  let freeCashUsd: number | null = null;
  const sizes: SizeFact[] = [];

  if (venue === "kraken") {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(userId);
    venueConnected = stored !== null && stored.key !== null;
    venueCanTrade = stored?.canTrade === true;
    if (stored?.key) {
      if (hasStops) {
        const { probeCancel } = await import("@/lib/kraken.server");
        canCancel = (await probeCancel(stored.key)).canCancel;
      }
      try {
        const { readKrakenBook } = await import("@/lib/kraken-book.server");
        const book = await readKrakenBook(stored.key);
        if (book.ok) freeCashUsd = book.freeCashUsd;
      } catch {
        freeCashUsd = null;
      }
    }
    // Minimum order and the stake the drawdown ceiling lets through, per coin.
    const firstTemp = posted.data?.[0]?.temp_id;
    let ceiling: { ceilingBps: number; usedBps: number } | null = null;
    if (firstTemp !== undefined) {
      const { fetchAllPages } = await import("@/lib/paged");
      const { contextFor } = await import("@/domain/desk");
      const evRows = await fetchAllPages((from, to) =>
        db.from("employment_events").select("payload").eq("user_id", userId).eq("temp_id", firstTemp)
          .order("at", { ascending: true }).order("id", { ascending: true }).range(from, to),
      );
      const ctx = contextFor(firstTemp, evRows.map((r) => r.payload as unknown as EmploymentEvent), "research_ii", Date.now());
      ceiling = { ceilingBps: ctx.mandate.drawdownBps, usedBps: ctx.usedDrawdownBps };
    }
    try {
      const { assetPairs, ticker } = await import("@/lib/kraken.server");
      const { pairForAsset } = await import("@/lib/kraken-board.server");
      const specs = await assetPairs();
      const seen = new Set<string>();
      for (const r of rules) {
        if (seen.has(r.asset)) continue;
        seen.add(r.asset);
        const spec = specs.get(pairForAsset(r.asset, "USDC")) ?? specs.get(pairForAsset(r.asset, "USD"));
        let minOrderUsd: number | null = null;
        if (spec) {
          const top = await ticker(spec).catch(() => null);
          if (top?.ask) minOrderUsd = Math.round(spec.orderMin * top.ask * 100) / 100;
        }
        sizes.push({
          asset: r.asset,
          minOrderUsd,
          fitStakeUsd:
            kind === "pullback" || ceiling === null
              ? null
              : fitStakeUsd({ ...ceiling, bookUsd: r.daily_cap_usd, stopPct: r.stop_loss_pct, feeRate: DEFAULT_TAKER_RATE }),
        });
      }
    } catch {
      // Unknown minimums are shown as unknown; they never block on a guess.
    }
  } else {
    const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
    const stored = await loadRobinhood(userId);
    venueConnected = stored !== null && stored.key !== null;
    venueCanTrade = stored?.canTrade === true;
  }

  const facts: GoLiveFacts = {
    venue,
    strategyFound: row !== null && row !== undefined,
    strategyVenue: strategyVenueOf(rules),
    hasExits,
    hasStops,
    venueConnected,
    venueCanTrade,
    canCancel,
    killSwitch,
    postedTemps,
    linkedWallet: (wallets.data ?? []).length > 0,
    capsComplete: rules.length > 0 && rules.every((r) => r.max_stake_usd > 0 && r.daily_cap_usd > 0),
    freeCashUsd,
    sizes,
  };
  return {
    strategyId,
    strategyName: row?.name ?? "",
    venue,
    hasExits,
    caps,
    acknowledgments: caps ? goLiveAcknowledgments(facts, caps) : [],
    blockers: goLiveBlockers(facts),
    sizes,
  };
}
