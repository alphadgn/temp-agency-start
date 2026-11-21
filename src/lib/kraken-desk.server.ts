import { minimumOrderUsd } from "@/domain/exit-guard";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { Desk, EmploymentEvent } from "@/domain/events";
import { ceilingFitLine, contextFor, ownerMandateContext, spotFloorFor } from "@/domain/desk";
import { adjudicate, parseIntent, stakeThatFitsUsd, worstCaseCents } from "@/domain/supervisor";
import { checkVenueFunds, readVenueFunds } from "@/lib/funds.server";
import { assetOf, commitToBudget, entryRationaleOf, evaluateSpotRule, formatChecklist, governingSpotRule, minimumRefusals, spreadBpsOf, venueMinimumShortfall, type SpotBudget } from "@/domain/rule-check";
import {
  type StrategyMode,
  type StrategyRule,
  slippageBps,
} from "@/domain/strategy";
import { allowlistPermits } from "@/domain/kraken";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { takerRateFor, withHolderFees } from "@/domain/fee-tier";
import { startOfUtcDay } from "@/domain/desk-run";
import { buildSpotBoard, pairForAsset } from "@/lib/kraken-board.server";
import { preflightOrder, type KrakenKey } from "@/lib/kraken.server";
import type { PairAllowlist } from "@/domain/kraken";
import { loadKraken } from "@/lib/kraken-credentials.server";
import { ruleHasExits, rsiSellAboveOf, spotIndicatorsOf } from "@/domain/strategy";
import { ruleExitLevels, ruleExitParamsOf, type RuleExitParams } from "@/domain/exits";
import { createPendingPosition } from "@/lib/positions.server";
import { krakenSpotRules, sizeVenueOrder } from "@/domain/venue-rules";
import { spotEntryFeatures } from "@/domain/trade-features";
import { worstCaseUsd } from "@/domain/risk-budget";
import { entryOrderOf } from "@/domain/maker-orders";
import { entryScoreDecision } from "@/domain/entry-model";
import { playbookAutoOutcome } from "@/domain/playbook-live";

/** The exit columns of a rule, as the positions engine stores them: stop, take-profit, trailing and max hold all carry over. */
function ruleExitParams(rule: StrategyRule): RuleExitParams {
  return ruleExitParamsOf({ ...rule, slippage_bps: slippageBps(rule) }, rsiSellAboveOf(rule));
}

/**
 * Kraken spot on the desk run. This is not a second order flow: it builds the
 * same typed intent, hands it to the same `parseIntent` and `adjudicate`, and
 * ends at the same holder approval. It can propose and nothing else.
 */

export interface KrakenPassInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly mode: StrategyMode;
  /** PAPER fills at the real quote and never touches the account; LIVE is opt-in. */
  readonly execution: "paper" | "live";
  readonly now: number;
  readonly origin: string;
  readonly desk: Desk;
  readonly worker: { readonly tempId: number };
  readonly events: readonly EmploymentEvent[];
  /** The one armed strategy. There is no other and no fallback. */
  readonly strategy: { id: string; name: string; rules: StrategyRule[] };
  readonly calibratedPoints: number;
  /** Shared with the other spot pass and the prediction loop: one set of caps per run. */
  readonly budget: SpotBudget;
  /** Every rule check is appended here for the run record. */
  readonly checklist: string[];
  readonly approvalEmail: string | null;
  readonly emailing: boolean;
  readonly automatic: boolean;
  /** Automatic on: the owner authorised this TEMP to trade whatever its rank. */
  readonly ownerCleared?: boolean;
  readonly ledgerInserts: unknown[];
  /** For a TEMP posted to both spot venues: only these assets, and why. */
  readonly onlyAssets?: ReadonlySet<string>;
  readonly venueReason?: (asset: string) => string | undefined;
  /**
   * Playbook matches (live only): each asset's entry comes from its Playbook
   * signal instead of the armed rule's mean/RSI check. Sizing, caps, stop,
   * risk budget, funds and the venue pre-flight are the armed rule's. It
   * follows the holder's mode like any proposal: Manual waits for the holder,
   * Automatic is decided by autoDecide -> confirmCore (one order, every check).
   */
  readonly playbook?: {
    readonly signals: ReadonlyMap<string, PlaybookLiveSignal>;
    readonly outcomes: Map<string, PlaybookLiveOutcome>;
  };
}

export interface PlaybookLiveSignal {
  readonly signalId: string;
  readonly entryId: string;
  readonly entryName: string;
  readonly status: string;
}
export interface PlaybookLiveOutcome {
  readonly action: "proposed" | "placed" | "skipped";
  readonly detail: string;
  readonly proposalId: string | null;
}

export interface KrakenPassOutcome {
  readonly proposed: number;
  readonly refused: number;
  readonly capRefused: number;
  readonly tooSmall: number;
  readonly suppressed: number;
  readonly notes: readonly string[];
  /** Spot pairs the model priced this pass. */
  readonly priced: number;
}

const NONE: KrakenPassOutcome = {
  proposed: 0,
  refused: 0,
  capRefused: 0,
  tooSmall: 0,
  suppressed: 0,
  notes: [],
  priced: 0,
};

export async function runKrakenPass(input: KrakenPassInput): Promise<KrakenPassOutcome> {
  const { supabase, userId, mode, now, desk, worker, events, strategy } = input;
  const budget = input.budget;

  const paper = input.execution === "paper";
  // Playbook matches are already taken on paper by the tournament; this pass is live only.
  if (input.playbook && (paper || mode !== "live")) return NONE;
  const { isRunning } = await import("@/lib/trading-state.server");
  const { autoDecide } = await import("@/lib/approval.functions");

  // PAPER never reads the key or the account: it prices in USD at the
  // public quote. LIVE buys with the cash the holder actually has.
  let account: { accountLabel: string; key: KrakenKey | null; canTrade: boolean; allowlist: PairAllowlist };
  let quote: { asset: string; usdRate: number; free: number | null };
  let equityUsd: number | null = null;
  if (paper) {
    account = { accountLabel: "PAPER", key: null, canTrade: false, allowlist: null };
    quote = { asset: "USD", usdRate: 1, free: null };
  } else {
    const stored = await loadKraken(userId);
    if (stored === null || stored.key === null) {
      input.checklist.push("Kraken: not connected, so no pair was priced");
      return { ...NONE, notes: ["Kraken is not connected, so no spot order could be proposed this run."] };
    }
    account = stored;
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const book = await readKrakenBook(stored.key);
    if (!book.ok) {
      input.checklist.push(`Kraken: balance read failed, so no pair was priced (${book.error})`);
      return { ...NONE, notes: [`Kraken balance read failed: ${book.error}`] };
    }
    if (book.quote === null) {
      input.checklist.push("Kraken: no free cash in USD, USDC, USDT, EUR, GBP or CAD, so no pair was priced");
      return { ...NONE, notes: ["Kraken reports no free cash in USD, USDC, USDT, EUR, GBP or CAD, so nothing can be bought."] };
    }
    quote = book.quote;
    equityUsd = book.totalUsd;
  }
  // The holder's own Kraken fee tier (TradeVolume), live only; the published
  // estimate is used only when it cannot be read.
  const { krakenFeeTier } = await import("@/lib/fee-tier.server");
  const feeTier = paper ? null : await krakenFeeTier(userId, { key: account.key }).catch(() => null);
  const accountFeeRate = takerRateFor(feeTier, null) ?? DEFAULT_TAKER_RATE;
  // The account risk budget (live only): worst cases already open or resting.
  const openWorstAtStart = paper ? 0 : await (await import("@/lib/risk-budget.server")).openWorstCaseUsd(userId, "kraken", "live", accountFeeRate);
  let runWorstUsd = 0;

  const { mintTokens, buildProposalEmail, sendProposalEmail, proposalEvent, ledgerRow, TOKEN_TTL_MS } =
    await import("@/lib/proposals.server");

  // Which pairs the armed strategy asks for. Rule order: the first rule
  // naming an asset governs it; later rules for the same asset never do.
  const wanted = new Map<string, { rule: StrategyRule; index: number }>();
  const assets = [...new Set(strategy.rules.map((r) => assetOf(r.asset)))];
  for (const asset of assets) {
    if (input.onlyAssets && !input.onlyAssets.has(asset)) continue;
    const g = governingSpotRule(strategy.rules, asset);
    if (!g) continue;
    const pairId = pairForAsset(asset, quote.asset);
    if (!wanted.has(pairId)) wanted.set(pairId, { rule: g.rule, index: g.index });
  }
  if (wanted.size === 0) {
    input.checklist.push("Kraken: the armed strategy names no asset this venue was asked to trade");
    return NONE;
  }

  const board = await buildSpotBoard([...wanted.keys()], now, (pairId) => {
    const w = wanted.get(pairId);
    return w ? spotIndicatorsOf(w.rule) : undefined;
  });
  // Every pair skipped before pricing is on the run record with its reason.
  for (const u of board.unpriceable) {
    input.checklist.push(`${u.pairId} Kraken skipped before pricing: ${u.reason}`);
  }
  for (const pairId of wanted.keys()) {
    if (!board.priceable.some((m) => m.pairId === pairId) && !board.unpriceable.some((u) => u.pairId === pairId)) {
      input.checklist.push(`${pairId} Kraken skipped before pricing: the pair name did not map to a Kraken spot pair`);
    }
  }

  // What is already committed at this venue in this book.
  const { data: openRows, error: openError } = await supabase
    .from("proposals")
    .select("pair,state")
    .eq("user_id", userId)
    .eq("venue", "kraken")
    .eq("mode", input.execution);
  if (openError) throw new Error(openError.message);
  const pendingPairs = new Set(
    (openRows ?? [])
      .filter((r) => ["pending", "approved", "placing", "placed", "resting"].includes(r.state))
      .map((r) => r.pair ?? ""),
  );

  const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
  let entryBook: Awaited<ReturnType<typeof loadEntryBook>>;
  try {
    entryBook = await loadEntryBook(userId);
  } catch (e) {
    const why = e instanceof Error ? e.message : "failed";
    input.checklist.push(`Kraken: open positions could not be read, so no new entry was placed (${why})`);
    return { ...NONE, notes: [`Open positions could not be read, so no new Kraken entry was placed.`] };
  }

  let proposed = 0;
  let refused = 0;
  let capRefused = 0;
  let tooSmall = 0;
  let suppressed = 0;
  let committedThisRunCents = 0;

  const notes: string[] = [];

  // Pairs already refused today for being under Kraken's minimum: the refusal is
  // written once per pair per UTC day, not on every run.
  const minimumRefusedToday = new Set<string>();
  {
    const { data: todays } = await supabase
      .from("employment_events")
      .select("payload")
      .eq("user_id", userId)
      .eq("type", "cap_refused")
      .gte("at", new Date(startOfUtcDay(Date.now())).toISOString())
      .like("payload->>detail", "stake below Kraken minimum for %")
      .limit(200);
    for (const d of minimumRefusals((todays ?? []).map((r) => String((r.payload as { detail?: unknown } | null)?.detail ?? "")))) minimumRefusedToday.add(d.pair);
  }

  for (const market of board.priceable) {
    const entry = wanted.get(market.pairId);
    if (!entry) continue;
    const { rule, index } = entry;
    const pb = input.playbook?.signals.get(assetOf(rule.asset)) ?? null;
    if (input.playbook && !pb) continue;
    const feeRate = takerRateFor(feeTier, market.spec.krakenName) ?? DEFAULT_TAKER_RATE;
    const spec = withHolderFees(market.spec, feeTier);
    // Spot is measured against a mean, not a share price: its own floor applies.
    const floor = spotFloorFor(rule, input.calibratedPoints);

    const record = (
      type: Parameters<typeof proposalEvent>[0]["type"],
      detail: string,
      proposalId: string | null,
      limitCents: number,
      volume: number,
    ) => {
      const shown = pb ? `Playbook "${pb.entryName}": ${detail}` : detail;
      if (pb && input.playbook) {
        input.playbook.outcomes.set(pb.signalId, type === "proposed" ? { action: "proposed", detail, proposalId } : { action: "skipped", detail, proposalId: null });
      }
      input.ledgerInserts.push(
        ledgerRow({
          userId,
          event: proposalEvent({
            type,
            at: now,
            tempId: worker.tempId,
            proposalId,
            market: `${market.pairId} spot (Kraken)`,
            conditionId: null,
            outcome: null,
            limitCents,
            shares: volume,
            modelCents: Math.round(market.assessment.fairValue * 100),
            venueCents: Math.round(market.assessment.costPrice * 100),
            edgePoints: market.assessment.edgePoints,
            edgeFloorPoints: floor.points,
            strategyId: strategy.id,
            ruleIndex: index,
            detail: input.venueReason?.(rule.asset.trim().toUpperCase())
              ? `${shown} (${input.venueReason(rule.asset.trim().toUpperCase())})`
              : shown,
          }),
        }),
      );
    };

    // A pair restriction of nothing is not the same as no restriction.
    const permitted = allowlistPermits(account.allowlist, market.pairId);
    if (!permitted.allowed) {
      refused += 1;
      input.checklist.push(`${market.pairId} Kraken skipped: pair not on your allowed list (${permitted.detail})`);
      record(
        "cap_refused",
        `pair not permitted: ${permitted.detail}. Your free cash is ${quote.asset}, so this desk buys ${quote.asset}-quoted pairs; add ${market.pairId} to your allowed pairs on the Live Trading Settings page to let it trade`,
        null,
        0,
        0,
      );
      continue;
    }

    // The rule's stake is in dollars; convert it to the quote held.
    // A stake above available cash is skipped. The order is not sized down.
    const ruleStake = rule.max_stake_usd / quote.usdRate;
    // A stake under the venue minimum is reported by name, never skipped silently.
    const minShort = venueMinimumShortfall({
      venueName: "Kraken",
      pair: market.pairId,
      stakeUsd: rule.max_stake_usd,
      minOrderUsd: minimumOrderUsd({ orderMin: market.spec.orderMin, costMin: market.spec.costMin ?? null, price: market.assessment.costPrice, usdRate: quote.usdRate, feeRate: feeRate }),
    });
    if (minShort) {
      tooSmall += 1;
      input.checklist.push(`${market.pairId} Kraken skipped: ${minShort}${minimumRefusedToday.has(market.pairId) ? " (already on today's record)" : ""}`);
      if (!minimumRefusedToday.has(market.pairId)) {
        record("cap_refused", minShort, null, 0, 0);
        minimumRefusedToday.add(market.pairId);
      }
      continue;
    }
    const availableUsd = quote.free === null ? null : Math.max(0, quote.free * quote.usdRate - committedThisRunCents / 100);
    const quality = blockFromBook(entryBook, {
      holderId: userId,
      family: "reentry",
      asset: assetOf(rule.asset),
      direction: "long",
      longOnly: true,
      stakeUsd: rule.max_stake_usd,
      maxSymbolExposureUsd: rule.max_symbol_exposure_usd ?? null,
      availableCashUsd: availableUsd,
      cashRequired: !paper,
    });
    if (quality) {
      capRefused += 1;
      input.checklist.push(`${market.pairId} Kraken skipped: ${quality}`);
      record("cap_refused", quality, null, 0, 0);
      continue;
    }
    // Sized through the venue-rules module: Kraken's lot, tick, ordermin and costmin.
    // The stake is never reduced to fit cash: a stake above available cash was skipped above.
    // Limit (maker, post-only) entries rest at the bid; absent = today's marketable limit.
    const entryOrder = entryOrderOf(rule);
    const makerBid = market.liquidity.bid;
    if (entryOrder.type === "limit_post_only" && !(makerBid !== null && makerBid > 0)) {
      input.checklist.push(`${market.pairId} Kraken skipped: no bid to rest a post-only limit at`);
      record("cap_refused", "no bid to rest a post-only limit at", null, 0, 0);
      continue;
    }
    const vs = sizeVenueOrder(krakenSpotRules(spec, Date.now()), {
      stakeUsd: ruleStake,
      price: entryOrder.type === "limit_post_only" ? makerBid! : market.assessment.costPrice,
      side: "buy",
      spec: market.spec,
      feeRateEstimate: feeRate,
    });
    const sized = vs.ok ? { ok: true as const, volume: vs.qty, limitPrice: vs.limitPrice, costUsd: vs.costUsd } : vs;
    if (!sized.ok) {
      tooSmall += 1;
      input.checklist.push(`${market.pairId} Kraken skipped: ${sized.reason}`);
      record("cap_refused", sized.reason, null, 0, 0);
      continue;
    }

    const limitCents = sized.limitPrice * 100;
    // Caps and funds are counted in dollars whatever the quote currency.
    const costCents = sized.costUsd * 100 * quote.usdRate;
    const bucket = `kraken:${market.pairId}`;

    // Every field of the governing rule, checked and written to the record.
    const evaluation = evaluateSpotRule(rule, {
      asset: market.pairId,
      signals: await (await import("@/lib/signals.server")).readSignalsFor(rule, market.pairId), nowMs: Date.now(),
      ...(pb ? { playbookEntry: { name: pb.entryName, status: pb.status } } : {}),
      edgePoints: market.assessment.edgePoints,
      calibratedPmPoints: input.calibratedPoints,
      costUsd: costCents / 100,
      volume: sized.volume,
      spreadBps: spreadBpsOf(market.liquidity.bid, market.liquidity.ask),
      volume24hUsd: market.liquidity.volume24hQuote === null ? null : market.liquidity.volume24hQuote * quote.usdRate,
      depthUsd: market.liquidity.depthQuote === null ? null : market.liquidity.depthQuote * quote.usdRate,
      openPositions: budget.openPositions,
      spentTodayCents: budget.spentTodayCents,
      symbolExposureCents: budget.symbolExposure.get(assetOf(rule.asset)) ?? 0,
      bucketExposureCents: budget.bucketExposure.get(bucket) ?? 0,
      rsi: market.rsi,
      // LIVE: the daily cap is never more than today's spend plus the free cash.
      availableUsd: quote.free === null ? null : Math.max(0, quote.free * quote.usdRate - committedThisRunCents / 100),
      risk: paper
        ? undefined
        : {
            equityUsd,
            freeCashUsd: quote.free === null ? null : Math.max(0, quote.free * quote.usdRate - committedThisRunCents / 100),
            openWorstUsd: openWorstAtStart + runWorstUsd,
            stopPrice: rule.stop_loss_pct !== null ? sized.limitPrice * quote.usdRate * (1 - rule.stop_loss_pct / 100) : null,
            feeRate: feeRate,
          },
    });
    const line = `${market.pairId} Kraken ${formatChecklist(index, evaluation.checks)}`;
    // Dip or breakout: the strength of the entry, in the entry's own direction.
    const entryPoints = evaluation.entry.points;
    const entryRationale = `${market.assessment.rationale}; ${entryRationaleOf(evaluation)}`;
    input.checklist.push(line);
    if (!evaluation.pass) {
      // Below the floor is a stand-aside: the checklist on the run record says so.
      if (evaluation.firstFail?.field === "spot_edge_floor_points") continue;
      capRefused += 1;
      record("cap_refused", `${evaluation.firstFail?.field} blocked: ${line}`, null, limitCents, sized.volume);
      continue;
    }

    // Entry score (walk-forward model): enforced only when the stored model passed the gate; otherwise shadow, logged here.
    let scored: Awaited<ReturnType<typeof import("@/lib/entry-score.server").entryScoreFor>> = null;
    try {
      const { entryScoreFor } = await import("@/lib/entry-score.server");
      const btcSpec = board.priceable.find((m) => m.spec.base === "XBT" || m.spec.base === "XXBT")?.spec ?? null;
      scored = await entryScoreFor({ spec: market.spec, btcSpec, kind: "reentry", now });
    } catch {
      scored = null;
    }
    const scoreDecision = entryScoreDecision({ score: scored?.score ?? null, threshold: rule.entry_score_min ?? null, modelPasses: scored?.passes === true });
    input.checklist.push(`${market.pairId} Kraken ${scoreDecision.detail}`);
    if (!scoreDecision.allow) {
      capRefused += 1;
      record("cap_refused", scoreDecision.detail, null, limitCents, sized.volume);
      continue;
    }
    const featuresFor = (entryPx: number) => ({
      ...baseFeaturesFor(entryPx),
      model_features: (scored?.features ?? {}) as Record<string, number | null>,
      entry_score: scored?.score ?? null,
      entry_model_id: scored?.modelId ?? null,
      entry_score_enforced: scoreDecision.enforced,
    });
    function baseFeaturesFor(entryPx: number) {
      const levels = ruleExitLevels(entryPx, rule);
      return spotEntryFeatures({
        price: market.assessment.costPrice,
        mean: market.assessment.fairValue,
        entry: evaluation.entry,
        trigger: evaluation.trigger,
        rsi: market.rsi ?? null,
        spreadBps: spreadBpsOf(market.liquidity.bid, market.liquidity.ask),
        volume24hUsd: market.liquidity.volume24hQuote === null ? null : market.liquidity.volume24hQuote * quote.usdRate,
        depthUsd: market.liquidity.depthQuote === null ? null : market.liquidity.depthQuote * quote.usdRate,
        feeRate: feeRate,
        stakeUsd: costCents / 100,
        stop: levels.stop > 0 ? levels.stop : null,
        target: levels.target,
        settings: spotIndicatorsOf(rule),
        rule: rule as unknown as Record<string, unknown>,
      });
    }
    const parsed = parseIntent({
      kind: "spot_buy",
      tempId: worker.tempId,
      market: `${market.pairId} spot (Kraken)`,
      questionId: `kraken:${market.pairId}`,
      pair: market.pairId,
      limitCents,
      volume: sized.volume,
      edgePoints: entryPoints,
      rationale: entryRationale,
      ...(!pb && evaluation.trigger === "rsi" && evaluation.rsi !== null && evaluation.rsiBuyBelow !== null
        ? { rsiSignal: { rsi: evaluation.rsi, buyBelow: evaluation.rsiBuyBelow } }
        : {}),
      ...(pb ? { playbookSignal: { entryId: pb.entryId, status: pb.status } } : {}),
      // A rule with a stop carries a protective stop: the worst case is the stop distance.
      ...(rule.stop_loss_pct !== null
        ? { stopCents: limitCents * (1 - rule.stop_loss_pct / 100), feeRate: feeRate }
        : {}),
    });
    if (!parsed.ok) {
      refused += 1;
      record("cap_refused", parsed.reason, null, limitCents, sized.volume);
      continue;
    }

    // Spot has no expiry, so nothing here can be "settled" or "expired".
    const base = contextFor(worker.tempId, events, desk, now, now + 365 * 24 * 60 * 60 * 1000);
    const ctx = ownerMandateContext(base, { desk, edgeFloorPoints: floor.points, dailyCapUsd: rule.daily_cap_usd, ownerCleared: input.ownerCleared === true });
    const verdict = adjudicate(parsed.intent, ctx, now);
    if (verdict.kind === "stood_aside") continue;
    if (verdict.kind === "refused") {
      refused += 1;
      if (verdict.reason === "drawdown_ceiling") {
        input.checklist.push(
          ceilingFitLine({
            label: `${market.pairId} Kraken`,
            venueName: "Kraken",
            worstCaseUsd: worstCaseCents(parsed.intent) / 100,
            fitStakeUsd: stakeThatFitsUsd(parsed.intent, ctx),
            ctx,
            minOrderUsd: minimumOrderUsd({ orderMin: market.spec.orderMin, costMin: market.spec.costMin ?? null, price: market.assessment.costPrice, usdRate: quote.usdRate, feeRate: feeRate }),
          }),
        );
      } else {
        input.checklist.push(`${market.pairId} Kraken: supervisor refused: ${verdict.reason}: ${verdict.detail}`);
      }
      record(
        "cap_refused",
        `supervisor refused: ${verdict.reason}: ${verdict.detail}`,
        null,
        limitCents,
        sized.volume,
      );
      continue;
    }

    if (pendingPairs.has(market.pairId)) {
      suppressed += 1;
      record(
        "suppressed_duplicate",
        `a ${market.pairId} spot order is already open or waiting for your decision`,
        null,
        limitCents,
        sized.volume,
      );
      continue;
    }

    if (!(sized.volume > 0)) {
      tooSmall += 1;
      record("cap_refused", "the sized order came out at nothing", null, limitCents, 0);
      continue;
    }

    if (paper) {
      if (!(await isRunning(userId))) {
        notes.push("Trading was paused during this run; nothing further was filled on paper.");
        break;
      }
      const { simulatePaperFill } = await import("@/lib/paper.server");
      const fill = await simulatePaperFill({
        supabase,
        userId,
        tempId: worker.tempId,
        strategyId: strategy.id,
        ruleIndex: index,
        venue: "kraken",
        pair: market.pairId,
        symbol: market.spec.base,
        askPrice: market.assessment.costPrice,
        volume: sized.volume,
        slippagePoints: rule.slippage_points ?? 0,
        modelCents: market.assessment.fairValue * 100,
        edgePoints: entryPoints,
        rationale: entryRationale,
        now,
        ledgerInserts: input.ledgerInserts,
      });
      if (ruleHasExits(rule)) {
        const entryPx = fill.priceCents / 100;
        const levels = ruleExitLevels(entryPx, rule);
        await createPendingPosition({
          userId, tempId: worker.tempId, proposalId: fill.proposalId, strategyId: strategy.id, venue: "kraken", mode: "paper",
          pair: market.pairId, symbol: market.spec.base, stop: levels.stop, target: levels.target, breakoutHigh: null,
          params: ruleExitParams(rule), openNow: { qty: sized.volume, entry: entryPx },
          features: featuresFor(entryPx), strategyParams: rule,
        });
      }
      commitToBudget(budget, rule.asset, bucket, fill.costCents + fill.feeCents);
      committedThisRunCents += Math.round(fill.costCents + fill.feeCents);
      pendingPairs.add(market.pairId);
      proposed += 1;
      record(
        "placed",
        `PAPER fill at the real Kraken ask ${market.assessment.costPrice} plus ${rule.slippage_points ?? 0} points slippage and a modelled fee; no real account was touched`,
        fill.proposalId,
        fill.priceCents,
        sized.volume,
      );
      continue;
    }

    const shortfall = checkVenueFunds(
      await readVenueFunds(supabase, userId, "kraken"),
      Math.round(costCents),
    );
    if (shortfall) {
      capRefused += 1;
      record("cap_refused", shortfall.detail, null, limitCents, sized.volume);
      continue;
    }

    // `validate=true`: the venue checks the order and places nothing, so a
    // rejection surfaces before the holder's approval is consumed.
    const userref = Math.floor(now / 1000) % 2_000_000_000;
    if (mode === "live") {
      if (!account.canTrade || account.key === null) {
        refused += 1;
        record(
          "cap_refused",
          `the Kraken connection on ${account.accountLabel} cannot place orders, so nothing was proposed into the live book`,
          null,
          limitCents,
          sized.volume,
        );
        continue;
      }
      const pre = await preflightOrder(
        {
          spec: market.spec,
          volume: sized.volume,
          limitPrice: sized.limitPrice,
          userref,
          accountLabel: account.accountLabel,
          postOnly: entryOrder.type === "limit_post_only",
        },
        account.key,
      );
      if (!pre.ok) {
        refused += 1;
        record("cap_refused", `the venue's own pre-flight rejected it: ${pre.detail}`, null, limitCents, sized.volume);
        continue;
      }
    }

    if (!(await isRunning(userId))) {
      notes.push("Trading was paused during this run; nothing further was proposed.");
      break;
    }
    const tokens = mintTokens();
    const expiresAt = new Date(now + TOKEN_TTL_MS);
    const { data: row, error: insertError } = await supabase
      .from("proposals")
      .insert({
        user_id: userId,
        temp_id: worker.tempId,
        strategy_id: strategy.id,
        rule_index: index,
        venue: "kraken",
        pair: market.pairId,
        userref,
        question: pb
          ? `Buy ${market.pairId} spot on Kraken (${account.accountLabel}), Playbook: ${pb.entryName}`
          : `Buy ${market.pairId} spot on Kraken (${account.accountLabel})`,
        ...(pb ? { playbook_entry_id: pb.entryId, playbook_signal_id: pb.signalId } : {}),
        outcome: "spot",
        limit_cents: Math.round(limitCents),
        // Fractional. 0.0031 XBT is the order; rounding it to a whole unit
        // would be a different trade by three orders of magnitude.
        size: sized.volume,
        max_loss_cents: Math.round(costCents),
        model_cents: market.assessment.fairValue * 100,
        venue_cents: market.assessment.costPrice * 100,
        edge_points: entryPoints,
        rationale: entryRationale,
        state: "pending",
        approve_token_hash: tokens.approveHash,
        reject_token_hash: tokens.rejectHash,
        token_expires_at: expiresAt.toISOString(),
        symbol: market.spec.base,
        bucket,
        mode,
        entry_order: entryOrder.type === "limit_post_only" ? "limit_post_only" : null,
        cancel_after_ms: entryOrder.cancelAfterBars === null ? null : entryOrder.cancelAfterBars * spotIndicatorsOf(rule).intervalMinutes * 60_000,
      })
      .select("id")
      .single();
    if (insertError) throw new Error(insertError.message);
    {
      const { notifyProposal } = await import("@/lib/notify.server");
      await notifyProposal(userId, {
        proposalId: row.id,
        mode: "live",
        title: pb ? `Playbook match: buy ${market.pairId} spot on Kraken (${pb.entryName})` : `Buy ${market.pairId} spot on Kraken`,
        automatic: input.automatic,
      });
    }
    // A rule with exit columns: the fill opens a position on the exits engine.
    if (ruleHasExits(rule)) {
      const levels = ruleExitLevels(sized.limitPrice, rule);
      await createPendingPosition({
        userId, tempId: worker.tempId, proposalId: row.id, strategyId: strategy.id, venue: "kraken", mode: "live",
        pair: market.pairId, symbol: market.spec.base, stop: levels.stop, target: levels.target, breakoutHigh: null,
        params: ruleExitParams(rule), features: featuresFor(sized.limitPrice), strategyParams: rule,
      });
    }

    // Counted against the caps for the rest of this run.
    runWorstUsd += worstCaseUsd({
      qty: sized.volume,
      entry: sized.limitPrice * quote.usdRate,
      stop: rule.stop_loss_pct !== null ? sized.limitPrice * quote.usdRate * (1 - rule.stop_loss_pct / 100) : null,
      feeRate: feeRate,
    });
    commitToBudget(budget, rule.asset, bucket, costCents);
    committedThisRunCents += Math.round(costCents);

    if (input.emailing && input.approvalEmail) {
      const mail = buildProposalEmail({
        question: `Buy ${market.pairId} spot on Kraken: account ${account.accountLabel}`,
        expiresIso: null,
        outcome: null,
        unitLabel: market.pairId,
        limitCents,
        shares: sized.volume,
        modelCents: market.assessment.fairValue * 100,
        venueCents: market.assessment.costPrice * 100,
        edgePoints: entryPoints,
        floorPoints: floor.points,
        floorBound: floor.bound,
        strategyName: strategy.name,
        ruleNumber: index + 1,
        tempId: worker.tempId,
        rationale: entryRationale,
        approveUrl: `${input.origin}/approve/${tokens.approveToken}`,
        rejectUrl: `${input.origin}/reject/${tokens.rejectToken}`,
        deadlineUtc: expiresAt.toISOString(),
      });
      await sendProposalEmail({ to: input.approvalEmail, ...mail });
    }

    pendingPairs.add(market.pairId);
    proposed += 1;
    // Automatic decides here, Playbook match or not; Manual waits for the holder.
    const decideAutomatically = input.automatic;
    let autoOutcome: PlaybookLiveOutcome | null = null;
    if (decideAutomatically) {
      const decided = await autoDecide(row.id, userId);
      notes.push(`placed automatically: ${market.pairId}: ${decided.headline}`);
      if (pb) autoOutcome = { ...playbookAutoOutcome(decided.state, decided.headline), proposalId: row.id };
    }
    record(
      "proposed",
      decideAutomatically
        ? `kraken ${mode}: decided automatically by the server inside the strategy caps`
        : input.emailing
        ? `kraken ${mode}: emailed to ${input.approvalEmail}; the links expire in 24 hours`
        : `kraken ${mode}: waiting on your decision in the app; it expires in 24 hours`,
      row.id,
      limitCents,
      sized.volume,
    );
    if (pb && autoOutcome && input.playbook) input.playbook.outcomes.set(pb.signalId, autoOutcome);
  }

  for (const u of board.unpriceable) notes.push(`${u.pairId}: ${u.reason}`);
  // Every Playbook signal leaves with an outcome and its reason.
  if (input.playbook) {
    for (const [asset, s] of input.playbook.signals) {
      if (input.playbook.outcomes.has(s.signalId)) continue;
      const pairId = pairForAsset(asset, quote.asset);
      const why = board.unpriceable.find((u) => u.pairId === pairId)?.reason
        ?? [...input.checklist].reverse().find((l) => l.startsWith(`${pairId} Kraken`))
        ?? (governingSpotRule(strategy.rules, asset) ? "no rule check was reached for this pair" : `your armed strategy has no rule for ${asset}, so there are no caps to size it with`);
      input.playbook.outcomes.set(s.signalId, { action: "skipped", detail: why, proposalId: null });
    }
  }

  return { proposed, refused, capRefused, tooSmall, suppressed, notes, priced: board.priceable.length };
}
