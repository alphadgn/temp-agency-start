import type { SupabaseClient } from "@supabase/supabase-js";
import { robinhoodSpotRules, sizeVenueOrder } from "@/domain/venue-rules";
import type { Database } from "@/integrations/supabase/types";
import type { Desk, EmploymentEvent } from "@/domain/events";
import { ceilingFitLine, contextFor, ownerMandateContext, spotFloorFor } from "@/domain/desk";
import { adjudicate, parseIntent, stakeThatFitsUsd, worstCaseCents } from "@/domain/supervisor";
import { assetOf, commitToBudget, entryRationaleOf, evaluateSpotRule, formatChecklist, governingSpotRule, spreadBpsOf, type SpotBudget } from "@/domain/rule-check";
import { spotIndicatorsOf, type StrategyMode, type StrategyRule } from "@/domain/strategy";
import {
  ROBINHOOD_V1_FEE_RATE,
  chooseSpotVenue,
  robinhoodGate,
  robinhoodSymbolForAsset,
  spotEdgeAt,
  type RhTradingPair,
} from "@/domain/robinhood";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { buildSpotBoard, pairForAsset } from "@/lib/kraken-board.server";
import { checkVenueFunds, readVenueFunds } from "@/lib/funds.server";

/**
 * Robinhood spot on the desk run. Same pipeline as Kraken: the model's fair
 * value (mean of public hourly closes), a typed spot intent, parseIntent,
 * adjudicate, caps, funds, then a proposal that goes through confirmCore
 * (human click or Automatic). It can propose, or fill on PAPER, nothing else.
 *
 * The edge is measured against the price Robinhood itself quotes when the
 * holder has a connected key. Without a key, LIVE stands aside ("Robinhood
 * not connected") and PAPER prices at Kraken's public ask, labelled as such.
 */

export interface RobinhoodPassInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly mode: StrategyMode;
  readonly execution: "paper" | "live";
  readonly now: number;
  readonly origin: string;
  readonly desk: Desk;
  readonly worker: { readonly tempId: number };
  readonly events: readonly EmploymentEvent[];
  /** The one armed strategy. There is no other and no fallback. */
  readonly strategy: { id: string; name: string; rules: StrategyRule[] };
  readonly calibratedPoints: number;
  /** Shared with the Kraken pass and the prediction loop: one set of caps per run. */
  readonly budget: SpotBudget;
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
}

export interface RobinhoodPassOutcome {
  readonly proposed: number;
  readonly refused: number;
  readonly capRefused: number;
  readonly tooSmall: number;
  readonly suppressed: number;
  readonly stoodAside: number;
  readonly notes: readonly string[];
  readonly priced: number;
}

const assetKey = (a: string) => a.trim().toUpperCase();

async function connection(userId: string) {
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  try {
    return await loadRobinhood(userId);
  } catch {
    return null;
  }
}

/** Fallback spec when no key lets us read Robinhood's pair list (PAPER only). */
function paperPair(symbol: string): RhTradingPair {
  return { symbol, status: "unread", minOrderSize: null, maxOrderSize: null, assetIncrement: 1e-8, quoteIncrement: 0.01 };
}

/**
 * Per-asset venue choice for a TEMP posted to "both". Reads the Kraken public
 * ask and, when a key is connected, the Robinhood ask; picks the lower cost
 * after fees. The reason is written onto every decision event for that asset.
 */
export async function planSpotVenues(args: {
  userId: string;
  execution: "paper" | "live";
  strategies: readonly { rules: StrategyRule[] }[];
  now: number;
}): Promise<{ kraken: Set<string>; robinhood: Set<string>; reasons: Map<string, string> }> {
  const assets = new Set<string>();
  for (const s of args.strategies) for (const r of s.rules) assets.add(assetKey(r.asset));
  const kraken = new Set<string>();
  const robinhood = new Set<string>();
  const reasons = new Map<string, string>();
  if (assets.size === 0) return { kraken, robinhood, reasons };

  const board = await buildSpotBoard([...assets].map((a) => pairForAsset(a, "USD")), args.now);
  const krakenAsk = new Map<string, number>();
  for (const a of assets) {
    const m = board.priceable.find((p) => p.pairId === pairForAsset(a, "USD"));
    if (m) krakenAsk.set(a, m.assessment.costPrice);
  }

  const stored = await connection(args.userId);
  let rhAsk = new Map<string, number>();
  let missing = "Robinhood is not connected, so it has no quote";
  if (stored?.key) {
    try {
      const { bestBidAsk } = await import("@/lib/robinhood-api.server");
      const tops = await bestBidAsk(stored.key, [...assets].map(robinhoodSymbolForAsset));
      rhAsk = new Map(
        [...assets].flatMap((a) => {
          const ask = tops.find((t) => t.symbol === robinhoodSymbolForAsset(a))?.ask ?? null;
          return ask === null ? [] : [[a, ask] as const];
        }),
      );
      missing = "Robinhood quoted no ask";
    } catch (e) {
      missing = `Robinhood quote failed: ${e instanceof Error ? e.message : "error"}`;
    }
  }

  for (const a of assets) {
    const k = krakenAsk.get(a);
    const r = rhAsk.get(a);
    const pick = chooseSpotVenue({
      kraken: k !== undefined ? { ask: k, feeRate: DEFAULT_TAKER_RATE } : null,
      robinhood: r !== undefined ? { ask: r, feeRate: ROBINHOOD_V1_FEE_RATE } : null,
      robinhoodMissing: missing,
    });
    if (pick.venue === null) {
      // Kraken reports its own refusal reason for an unpriced pair.
      kraken.add(a);
      reasons.set(a, `venue choice: ${pick.reason}`);
      continue;
    }
    (pick.venue === "kraken" ? kraken : robinhood).add(a);
    reasons.set(a, `venue choice: ${pick.reason}`);
  }
  return { kraken, robinhood, reasons };
}

export async function runRobinhoodPass(input: RobinhoodPassInput): Promise<RobinhoodPassOutcome> {
  const { supabase, userId, mode, now, desk, worker, events, strategy } = input;
  const budget = input.budget;
  const paper = input.execution === "paper";
  const { isRunning } = await import("@/lib/trading-state.server");
  const { autoDecide } = await import("@/lib/approval.functions");
  const { mintTokens, buildProposalEmail, sendProposalEmail, proposalEvent, ledgerRow, TOKEN_TTL_MS } =
    await import("@/lib/proposals.server");

  let priced = 0;
  let proposed = 0, refused = 0, capRefused = 0, tooSmall = 0, suppressed = 0, stoodAside = 0;
  const notes: string[] = [];

  // Rule order: the first rule naming an asset governs it.
  const wanted = new Map<string, { rule: StrategyRule; index: number }>();
  for (const a of [...new Set(strategy.rules.map((r) => assetOf(r.asset)))]) {
    if (input.onlyAssets && !input.onlyAssets.has(a)) continue;
    const g = governingSpotRule(strategy.rules, a);
    if (g) wanted.set(a, { rule: g.rule, index: g.index });
  }
  if (wanted.size === 0) return { proposed, refused, capRefused, tooSmall, suppressed, stoodAside, notes, priced };
  const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
  let entryBook: Awaited<ReturnType<typeof loadEntryBook>>;
  try {
    entryBook = await loadEntryBook(userId);
  } catch {
    notes.push("Open positions could not be read, so no new Robinhood entry was placed.");
    return { proposed, refused, capRefused, tooSmall, suppressed, stoodAside, notes, priced };
  }
  let availableUsd: number | null = null;
  if (!paper) {
    const { holderBalance } = await import("@/lib/holder-balance.server");
    const snap = await holderBalance(userId, "robinhood");
    availableUsd = snap.complete ? snap.availableUsd : null;
  }

  const stored = await connection(userId);
  const gate = robinhoodGate({ execution: input.execution, connected: Boolean(stored?.key) });

  const record = (
    asset: string,
    type: Parameters<typeof proposalEvent>[0]["type"],
    detail: string,
    proposalId: string | null,
    limitCents: number,
    volume: number,
    extra: { modelCents: number | null; venueCents: number | null; edge: number | null; floor: number | null; strategyId: string; ruleIndex: number },
  ) => {
    const why = input.venueReason?.(asset);
    input.ledgerInserts.push(
      ledgerRow({
        userId,
        event: proposalEvent({
          type,
          at: now,
          tempId: worker.tempId,
          proposalId,
          market: `${robinhoodSymbolForAsset(asset)} spot (Robinhood)`,
          conditionId: null,
          outcome: null,
          limitCents,
          shares: volume,
          modelCents: extra.modelCents,
          venueCents: extra.venueCents,
          edgePoints: extra.edge,
          edgeFloorPoints: extra.floor,
          strategyId: extra.strategyId,
          ruleIndex: extra.ruleIndex,
          detail: why ? `${detail} (${why})` : detail,
        }),
      }),
    );
  };

  if (!gate.ok) {
    // Never silently skipped: one logged stand-aside per asset asked for.
    for (const [asset, { index }] of wanted) {
      stoodAside += 1;
      record(asset, "cap_refused", `stand aside: ${gate.standAside}; connect a Robinhood key to trade it live`, null, 0, 0, {
        modelCents: null, venueCents: null, edge: null, floor: null, strategyId: strategy.id, ruleIndex: index,
      });
    }
    input.checklist.push("Robinhood: not connected (add your Robinhood Crypto API key on Live Trading Settings); nothing was traded there");
    notes.push("Robinhood not connected: add your Robinhood Crypto API key. Every Robinhood decision this run was logged as a stand-aside.");
    return { proposed, refused, capRefused, tooSmall, suppressed, stoodAside, notes, priced };
  }

  // The model: fair value from public hourly closes, the same as Kraken.
  const board = await buildSpotBoard([...wanted.keys()].map((a) => pairForAsset(a, "USD")), now, (pairId) => {
    for (const [a, w] of wanted) if (pairForAsset(a, "USD") === pairId) return spotIndicatorsOf(w.rule);
    return undefined;
  });
  priced = board.priceable.length;
  const symbols = [...wanted.keys()].map(robinhoodSymbolForAsset);

  // Robinhood's own pair list and quotes, when a key is connected.
  let pairs = new Map<string, RhTradingPair>();
  let rhAsk = new Map<string, number>();
  let rhBid = new Map<string, number>();
  if (gate.priceSource === "robinhood" && stored?.key) {
    try {
      const { getTradingPairs, bestBidAsk } = await import("@/lib/robinhood-api.server");
      const [list, tops] = await Promise.all([getTradingPairs(stored.key, symbols), bestBidAsk(stored.key, symbols)]);
      pairs = new Map(list.map((p) => [p.symbol, p]));
      rhAsk = new Map(tops.filter((t) => t.ask !== null).map((t) => [t.symbol, t.ask as number]));
      rhBid = new Map(tops.filter((t) => t.bid !== null).map((t) => [t.symbol, t.bid as number]));
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Robinhood could not be read";
      if (!paper) {
        notes.push(`Robinhood read failed, nothing proposed there: ${msg}`);
        return { proposed, refused, capRefused, tooSmall, suppressed, stoodAside, notes, priced };
      }
      notes.push(`Robinhood read failed (${msg}); PAPER priced at Kraken's public ask instead.`);
    }
  }

  const { data: openRows, error: openError } = await supabase
    .from("proposals")
    .select("pair,state")
    .eq("user_id", userId)
    .eq("venue", "robinhood")
    .eq("mode", input.execution);
  if (openError) throw new Error(openError.message);
  const pending = new Set(
    (openRows ?? []).filter((r) => ["pending", "approved", "placing", "placed", "resting"].includes(r.state)).map((r) => r.pair ?? ""),
  );

  for (const [asset, { rule, index }] of wanted) {
    const symbol = robinhoodSymbolForAsset(asset);
    const market = board.priceable.find((p) => p.pairId === pairForAsset(asset, "USD"));
    const floor = spotFloorFor(rule, input.calibratedPoints);
    const base = { strategyId: strategy.id, ruleIndex: index, floor: floor.points };
    if (!market) {
      notes.push(`${symbol}: the model has no public price history for it, so it was not priced`);
      continue;
    }
    const fair = market.assessment.fairValue;

    // Which pair rules and which ask apply.
    let pair: RhTradingPair;
    let ask: number;
    let priceLabel: string;
    const listed = pairs.get(symbol);
    const quoted = rhAsk.get(symbol);
    if (listed && quoted !== undefined) {
      if (listed.status !== "tradable") {
        refused += 1;
        record(asset, "cap_refused", `Robinhood lists ${symbol} as ${listed.status}, not tradable`, null, 0, 0, { ...base, modelCents: fair * 100, venueCents: null, edge: null });
        continue;
      }
      pair = listed;
      ask = quoted;
      priceLabel = `Robinhood ask ${quoted}`;
    } else if (paper) {
      pair = paperPair(symbol);
      ask = market.assessment.costPrice;
      priceLabel = `Kraken public ask ${ask} (no Robinhood quote; PAPER marked at Kraken price)`;
    } else {
      refused += 1;
      record(asset, "cap_refused", `${symbol} is not in Robinhood's tradable pair list or has no ask`, null, 0, 0, { ...base, modelCents: fair * 100, venueCents: null, edge: null });
      continue;
    }

    const edge = spotEdgeAt(fair, ask);
    const facts = { ...base, modelCents: fair * 100, venueCents: ask * 100, edge };
    const quality = blockFromBook(entryBook, {
      holderId: userId,
      family: "reentry",
      asset,
      direction: "long",
      longOnly: true,
      stakeUsd: rule.max_stake_usd,
      maxSymbolExposureUsd: rule.max_symbol_exposure_usd ?? null,
      availableCashUsd: availableUsd,
      cashRequired: !paper,
    });
    if (quality) {
      capRefused += 1;
      record(asset, "cap_refused", quality, null, 0, 0, facts);
      continue;
    }

    if (stored && stored.allowlist !== null && !stored.allowlist.map((s) => s.toUpperCase()).includes(symbol)) {
      refused += 1;
      record(asset, "cap_refused", `${symbol} is not on your Robinhood allowlist`, null, 0, 0, facts);
      continue;
    }

    // Sized through the venue-rules module: Robinhood's asset and quote increments and its minimum.
    const vs = sizeVenueOrder(robinhoodSpotRules(pair, Date.now()), { stakeUsd: rule.max_stake_usd, price: ask, side: "buy", pair });
    const sized = vs.ok ? { ok: true as const, quantity: vs.qty, limitPrice: vs.limitPrice, costUsd: vs.costUsd } : vs;
    if (!sized.ok) {
      tooSmall += 1;
      record(asset, "cap_refused", sized.reason, null, 0, 0, facts);
      continue;
    }
    const limitCents = sized.limitPrice * 100;
    const costCents = sized.costUsd * 100;
    const bucket = `robinhood:${symbol}`;

    // The same evaluator as Kraken. Robinhood publishes no 24h volume or book
    // depth, so those two come from Kraken's public book for the same asset
    // (USD pair) and the record says so.
    const top = rhAsk.get(symbol) !== undefined ? { bid: rhBid.get(symbol) ?? null, ask: rhAsk.get(symbol) ?? null } : { bid: market.liquidity.bid, ask: market.liquidity.ask };
    const evaluation = evaluateSpotRule(rule, {
      asset,
      signals: await (await import("@/lib/signals.server")).readSignalsFor(rule, asset), nowMs: Date.now(),
      edgePoints: edge,
      calibratedPmPoints: input.calibratedPoints,
      costUsd: costCents / 100,
      volume: sized.quantity,
      spreadBps: spreadBpsOf(top.bid, top.ask),
      volume24hUsd: market.liquidity.volume24hQuote,
      depthUsd: market.liquidity.depthQuote,
      openPositions: budget.openPositions,
      spentTodayCents: budget.spentTodayCents,
      symbolExposureCents: budget.symbolExposure.get(assetOf(asset)) ?? 0,
      bucketExposureCents: budget.bucketExposure.get(bucket) ?? 0,
      rsi: market.rsi,
    });
    const line = `${symbol} Robinhood ${formatChecklist(index, evaluation.checks)} (volume and depth from Kraken's public ${asset}/USD book)`;
    const entryPoints = evaluation.entry.points;
    const entryNote = ` ${entryRationaleOf(evaluation).replace(/^e/, "E")} (RSI from Kraken's public hourly candles).`;
    input.checklist.push(line);
    if (!evaluation.pass) {
      if (evaluation.firstFail?.field === "spot_edge_floor_points") {
        stoodAside += 1;
        continue;
      }
      capRefused += 1;
      record(asset, "cap_refused", `${evaluation.firstFail?.field} blocked: ${line}`, null, limitCents, sized.quantity, facts);
      continue;
    }

    const parsed = parseIntent({
      kind: "spot_buy",
      tempId: worker.tempId,
      market: `${symbol} spot (Robinhood)`,
      questionId: `robinhood:${symbol}`,
      pair: symbol,
      limitCents,
      volume: sized.quantity,
      edgePoints: entryPoints,
      rationale: `${market.assessment.rationale} Priced at ${priceLabel}.${entryNote}`,
      ...(evaluation.trigger === "rsi" && evaluation.rsi !== null && evaluation.rsiBuyBelow !== null
        ? { rsiSignal: { rsi: evaluation.rsi, buyBelow: evaluation.rsiBuyBelow } }
        : {}),
    });
    if (!parsed.ok) {
      refused += 1;
      record(asset, "cap_refused", parsed.reason, null, limitCents, sized.quantity, facts);
      continue;
    }
    const baseCtx = contextFor(worker.tempId, events, desk, now, now + 365 * 24 * 60 * 60 * 1000);
    const ctx = ownerMandateContext(baseCtx, { desk, edgeFloorPoints: floor.points, dailyCapUsd: rule.daily_cap_usd, ownerCleared: input.ownerCleared === true });
    const verdict = adjudicate(parsed.intent, ctx, now);
    if (verdict.kind === "stood_aside") {
      stoodAside += 1;
      continue;
    }
    if (verdict.kind === "refused") {
      refused += 1;
      if (verdict.reason === "drawdown_ceiling") {
        input.checklist.push(
          ceilingFitLine({
            label: `${symbol} Robinhood`,
            venueName: "Robinhood",
            worstCaseUsd: worstCaseCents(parsed.intent) / 100,
            fitStakeUsd: stakeThatFitsUsd(parsed.intent, ctx),
            ctx,
            minOrderUsd: null,
          }),
        );
      }
      record(asset, "cap_refused", `supervisor refused: ${verdict.reason}: ${verdict.detail}`, null, limitCents, sized.quantity, facts);
      continue;
    }
    if (pending.has(symbol)) {
      suppressed += 1;
      record(asset, "suppressed_duplicate", `a ${symbol} order is already open or waiting for your decision`, null, limitCents, sized.quantity, facts);
      continue;
    }
    if (!(await isRunning(userId))) {
      notes.push("Trading was paused during this run; nothing further was proposed on Robinhood.");
      break;
    }

    if (paper) {
      const { simulatePaperFill } = await import("@/lib/paper.server");
      const fill = await simulatePaperFill({
        supabase,
        userId,
        tempId: worker.tempId,
        strategyId: strategy.id,
        ruleIndex: index,
        venue: "robinhood",
        pair: symbol,
        symbol,
        askPrice: ask,
        volume: sized.quantity,
        slippagePoints: rule.slippage_points ?? 0,
        modelCents: fair * 100,
        edgePoints: entryPoints,
        rationale: `${market.assessment.rationale} Priced at ${priceLabel}.${entryNote}`,
        now,
        ledgerInserts: input.ledgerInserts,
      });
      // An app-managed stop is recorded on every Robinhood paper position (no venue order exists for paper).
      {
        const { createPendingPosition } = await import("@/lib/positions.server");
        const { ruleExitLevels, ruleExitParamsOf } = await import("@/domain/exits");
        const { rsiSellAboveOf, slippageBps: slip } = await import("@/domain/strategy");
        const entryPx = fill.priceCents / 100;
        const levels = ruleExitLevels(entryPx, rule);
        await createPendingPosition({
          userId, tempId: worker.tempId, proposalId: fill.proposalId, strategyId: strategy.id, venue: "robinhood", mode: "paper",
          pair: symbol, symbol, stop: levels.stop, target: levels.target, breakoutHigh: null,
          params: ruleExitParamsOf({ ...rule, slippage_bps: slip(rule) }, rsiSellAboveOf(rule)), openNow: { qty: sized.quantity, entry: entryPx },
          strategyParams: rule,
        });
      }
      commitToBudget(budget, asset, bucket, fill.costCents + fill.feeCents);
      pending.add(symbol);
      proposed += 1;
      record(asset, "placed", `PAPER fill on Robinhood at ${priceLabel} plus ${rule.slippage_points ?? 0} points slippage; app-managed stop recorded; no real account was touched`, fill.proposalId, fill.priceCents, sized.quantity, facts);
      continue;
    }

    const shortfall = checkVenueFunds(await readVenueFunds(supabase, userId, "robinhood"), Math.round(costCents));
    if (shortfall) {
      capRefused += 1;
      record(asset, "cap_refused", shortfall.detail, null, limitCents, sized.quantity, facts);
      continue;
    }

    const tokens = mintTokens();
    const expiresAt = new Date(now + TOKEN_TTL_MS);
    const label = stored?.accountLabel ?? "Robinhood";
    const { data: row, error: insertError } = await supabase
      .from("proposals")
      .insert({
        user_id: userId,
        temp_id: worker.tempId,
        strategy_id: strategy.id,
        rule_index: index,
        venue: "robinhood",
        pair: symbol,
        question: `Buy ${symbol} spot on Robinhood (${label})`,
        outcome: "spot",
        limit_cents: Math.round(limitCents),
        size: sized.quantity,
        max_loss_cents: Math.round(costCents),
        model_cents: fair * 100,
        venue_cents: ask * 100,
        edge_points: entryPoints,
        rationale: `${market.assessment.rationale} Priced at ${priceLabel}.${entryNote}`,
        state: "pending",
        approve_token_hash: tokens.approveHash,
        reject_token_hash: tokens.rejectHash,
        token_expires_at: expiresAt.toISOString(),
        symbol,
        bucket,
        mode,
      })
      .select("id")
      .single();
    if (insertError) throw new Error(insertError.message);
    {
      const { notifyProposal } = await import("@/lib/notify.server");
      await notifyProposal(userId, { proposalId: row.id, mode: "live", title: `Buy ${symbol} spot on Robinhood`, automatic: input.automatic });
    }
    commitToBudget(budget, asset, bucket, costCents);

    if (input.emailing && input.approvalEmail) {
      const mail = buildProposalEmail({
        question: `Buy ${symbol} spot on Robinhood: account ${label}`,
        expiresIso: null,
        outcome: null,
        unitLabel: symbol,
        limitCents,
        shares: sized.quantity,
        modelCents: fair * 100,
        venueCents: ask * 100,
        edgePoints: entryPoints,
        floorPoints: floor.points,
        floorBound: floor.bound,
        strategyName: strategy.name,
        ruleNumber: index + 1,
        tempId: worker.tempId,
        rationale: market.assessment.rationale,
        approveUrl: `${input.origin}/approve/${tokens.approveToken}`,
        rejectUrl: `${input.origin}/reject/${tokens.rejectToken}`,
        deadlineUtc: expiresAt.toISOString(),
      });
      await sendProposalEmail({ to: input.approvalEmail, ...mail });
    }
    pending.add(symbol);
    proposed += 1;
    if (input.automatic) {
      const decided = await autoDecide(row.id, userId);
      notes.push(`placed automatically: ${symbol} on Robinhood: ${decided.headline}`);
    }
    record(
      asset,
      "proposed",
      input.automatic
        ? `robinhood ${mode}: decided automatically by the server inside the strategy caps`
        : input.emailing
          ? `robinhood ${mode}: emailed to ${input.approvalEmail}; the links expire in 24 hours`
          : `robinhood ${mode}: waiting on your decision in the app; it expires in 24 hours`,
      row.id,
      limitCents,
      sized.quantity,
      facts,
    );
  }

  return { proposed, refused, capRefused, tooSmall, suppressed, stoodAside, notes, priced };
}
