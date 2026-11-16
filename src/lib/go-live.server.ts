import { strategyDisplayName } from "@/domain/strategy-names";
import type { EmploymentEvent } from "@/domain/events";
import {
  goLiveAcknowledgments,
  goLiveBlockers,
  type GoLiveCaps,
  type GoLiveFacts,
  type GoLiveReadiness,
  type GoLiveVenue,
  type SizeFact,
} from "@/domain/go-live";

/**
 * Go live / Go paper / Stop live. The facts are read here, the rules are the
 * pure ones in `domain/go-live.ts`, and the switches move together inside one
 * database function (`go_live`, `go_paper`, `stop_live`). Nothing is trusted
 * from the browser: readiness is re-read on every accept.
 */

export type { GoLiveReadiness } from "@/domain/go-live";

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
  const { SHORT_PAPER_ONLY_REASON } = await import("@/domain/short");
  const hedge = kind === "hedge_point" ? (await import("@/domain/hedge-point")).readHedgeParams((row?.params as { hedge?: unknown } | null)?.hedge) : null;
  const markedPaperOnly = (row?.params as { paper_only?: unknown } | null)?.paper_only;
  const paperOnly =
    kind === "short"
      ? SHORT_PAPER_ONLY_REASON
      : kind === "hedge_point" && hedge?.venue !== "kraken"
        ? "The Hedge Point on Kalshi CLI is paper only: Kalshi perps are not live in this app. Use the Kraken (API) listing for live (long only)."
        : typeof markedPaperOnly === "string" && markedPaperOnly.length > 0
          ? markedPaperOnly
          : null;
  // The Hedge Point always places a stop and has its own exits.
  const hasStops = kind === "pullback" || kind === "hedge_point" || rules.some((r) => r.stop_loss_pct !== null || r.trailing_stop_pct !== null);
  const hasExits = kind === "pullback" || kind === "hedge_point" || rules.some(ruleHasExits);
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
  let equityUsd: number | null = null;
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
        if (book.ok) {
          freeCashUsd = book.freeCashUsd;
          equityUsd = book.totalUsd;
        }
      } catch {
        freeCashUsd = null;
      }
    }
    // Minimum order and the stake the account risk budget lets through, per coin:
    // equity minus the minimum account balance minus what is already at risk.
    let leftUsd: number | null = null;
    if (equityUsd !== null) {
      const { floorUsdOf } = await import("@/domain/risk-budget");
      const { openWorstCaseUsd } = await import("@/lib/risk-budget.server");
      const openWorst = await openWorstCaseUsd(userId, "kraken", "live", DEFAULT_TAKER_RATE);
      leftUsd = Math.max(0, equityUsd - floorUsdOf(first?.min_account_balance_usd ?? null, equityUsd) - openWorst);
    }
    const { stakeThatFitsBudgetUsd } = await import("@/domain/risk-budget");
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
          if (top?.ask) {
            const { minimumOrderUsd } = await import("@/domain/exit-guard");
            minOrderUsd = minimumOrderUsd({ orderMin: spec.orderMin, costMin: spec.costMin ?? null, price: top.ask, usdRate: 1, feeRate: DEFAULT_TAKER_RATE });
          }
        }
        sizes.push({
          asset: r.asset,
          minOrderUsd,
          fitStakeUsd:
            kind === "pullback" || kind === "hedge_point" || leftUsd === null
              ? null
              : stakeThatFitsBudgetUsd({ leftUsd, stopPct: r.stop_loss_pct, feeRate: DEFAULT_TAKER_RATE }),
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
    paperOnly,
  };
  return {
    strategyId,
    strategyName: row?.name ? strategyDisplayName(row.name) : "",
    venue,
    hasExits,
    caps,
    acknowledgments: caps && !paperOnly ? goLiveAcknowledgments(facts, caps) : [],
    blockers: goLiveBlockers(facts),
    sizes,
  };
}
