import type { SupabaseClient } from "@supabase/supabase-js";
import { krakenSpotRules, sizeVenueOrder } from "@/domain/venue-rules";
import type { Database } from "@/integrations/supabase/types";
import type { Desk, EmploymentEvent } from "@/domain/events";
import type { StrategyRule } from "@/domain/strategy";
import { ceilingFitLine, contextFor, ownerMandateContext } from "@/domain/desk";
import { adjudicate, parseIntent, stakeThatFitsUsd, worstCaseCents } from "@/domain/supervisor";
import { assetOf, commitToBudget, evaluateSpotRule, formatChecklist, governingSpotRule, spreadBpsOf, type SpotBudget } from "@/domain/rule-check";
import { evaluatePullback, pullbackSize, type PullbackParams } from "@/domain/pullback";
import { allowlistPermits } from "@/domain/kraken";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { genericEntryFeatures } from "@/domain/trade-features";
import { worstCaseUsd } from "@/domain/risk-budget";
import { ema, rsi, sessionVwap } from "@/domain/indicators";
import { checkVenueFunds, readVenueFunds } from "@/lib/funds.server";

/**
 * The Perfect Pullback desk pass. Uses only the armed strategy's pullback
 * parameters and its rules (for the caps), and ends at the same typed intent,
 * adjudicate, shared rule checker and confirmCore as every other spot entry.
 * Exits are handled by positions.server.ts.
 */

export interface PullbackPassInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly execution: "paper" | "live";
  readonly now: number;
  readonly origin: string;
  readonly desk: Desk;
  readonly worker: { readonly tempId: number; readonly venue?: string | null };
  readonly events: readonly EmploymentEvent[];
  readonly strategy: { id: string; name: string; rules: StrategyRule[]; pullback: PullbackParams };
  readonly budget: SpotBudget;
  readonly checklist: string[];
  readonly approvalEmail: string | null;
  readonly emailing: boolean;
  readonly automatic: boolean;
  /** Automatic on: the owner authorised this TEMP to trade whatever its rank. */
  readonly ownerCleared?: boolean;
  readonly ledgerInserts: unknown[];
}

export interface PullbackPassOutcome {
  proposed: number;
  refused: number;
  capRefused: number;
  tooSmall: number;
  suppressed: number;
  stoodAside: number;
  priced: number;
  notes: string[];
}

export async function runPullbackPass(input: PullbackPassInput): Promise<PullbackPassOutcome> {
  const out: PullbackPassOutcome = { proposed: 0, refused: 0, capRefused: 0, tooSmall: 0, suppressed: 0, stoodAside: 0, priced: 0, notes: [] };
  const { supabase, userId, now, worker, strategy } = input;
  const params = strategy.pullback;
  if (worker.venue === "robinhood") {
    out.notes.push("Robinhood is not configured yet for the Perfect Pullback strategy, so nothing was proposed. Post the TEMP to Kraken to trade it.");
    input.checklist.push("Perfect Pullback: Robinhood not configured yet ✗");
    return out;
  }
  const paper = input.execution === "paper";
  const { isRunning } = await import("@/lib/trading-state.server");
  const { assetPairs, ohlcCandles, ticker, bookDepthQuote, preflightOrder } = await import("@/lib/kraken.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { createPendingPosition } = await import("@/lib/positions.server");
  const { mintTokens, buildProposalEmail, sendProposalEmail, proposalEvent, ledgerRow, TOKEN_TTL_MS } = await import("@/lib/proposals.server");
  const { autoDecide } = await import("@/lib/approval.functions");

  let account: Awaited<ReturnType<typeof loadKraken>> = null;
  if (!paper) {
    account = await loadKraken(userId);
    if (!account?.key) {
      out.notes.push("Kraken is not connected, so the Perfect Pullback strategy proposed nothing.");
      return out;
    }
  }
  // The account risk budget (live only): equity, free cash and what is already at risk.
  let equityUsd: number | null = null;
  let freeUsd: number | null = null;
  let openWorstUsd = 0;
  if (!paper && account?.key) {
    const { readKrakenBook } = await import("@/lib/kraken-book.server");
    const book = await readKrakenBook(account.key).catch(() => null);
    if (book?.ok) {
      equityUsd = book.totalUsd;
      freeUsd = book.freeCashUsd;
    }
    openWorstUsd = await (await import("@/lib/risk-budget.server")).openWorstCaseUsd(userId, "kraken", "live", DEFAULT_TAKER_RATE);
  }
  const specs = await assetPairs();
  const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
  let entryBook: Awaited<ReturnType<typeof loadEntryBook>>;
  try {
    entryBook = await loadEntryBook(userId);
  } catch {
    out.notes.push("Open positions could not be read, so no new pullback entry was placed.");
    return out;
  }
  const { data: openRows } = await supabase.from("positions").select("pair,status").eq("user_id", userId).eq("mode", input.execution).in("status", ["pending_entry", "open"]);
  const busy = new Set((openRows ?? []).map((r) => r.pair));

  for (const asset of params.assets) {
    const g = governingSpotRule(strategy.rules, asset);
    if (!g) continue;
    const { rule, index } = g;
    const pairId = `${asset === "BTC" ? "XBT" : asset}/${params.quote}`;
    const spec = specs.get(pairId);
    if (!spec) {
      out.notes.push(`${pairId}: Kraken does not list this pair`);
      continue;
    }
    const [intraday, daily, top, depth] = await Promise.all([
      ohlcCandles(spec, params.timeframe_minutes),
      ohlcCandles(spec, 1440),
      ticker(spec),
      bookDepthQuote(spec).catch(() => null),
    ]);
    // Only closed candles: the last one may still be forming.
    const closed = intraday.filter((c) => c.t + params.timeframe_minutes * 60_000 <= now).slice(-Math.max(200, params.min_candles));
    out.priced += 1;
    const setup = evaluatePullback({ intraday: closed, daily, params, feeRate: DEFAULT_TAKER_RATE });
    const line = `${pairId} Perfect Pullback: ${setup.line}`;
    if (!setup.pass || setup.entry === null || setup.stop === null) {
      input.checklist.push(`${line} (stand aside)`);
      out.stoodAside += 1;
      continue;
    }
    const closes = closed.map((c) => c.c);
    const features = genericEntryFeatures({
      price: setup.entry,
      entry_side: "pullback",
      trigger: setup.line,
      ema_fast: ema(closes, params.ema_fast),
      ema_slow: ema(closes, params.ema_slow),
      vwap: sessionVwap(closed, params.vwap_session),
      rsi: rsi(closes, 14),
      rsi_period: 14,
      spread_bps: top.bid !== null && top.ask !== null && top.ask > top.bid ? ((top.ask - top.bid) / ((top.ask + top.bid) / 2)) * 10_000 : null,
      volume24h_usd: top.volume24h !== null && top.vwap24h !== null ? top.volume24h * top.vwap24h : null,
      depth_usd: depth,
      fee_rate: DEFAULT_TAKER_RATE,
      stop: setup.stop,
      target: setup.target,
      candle_interval_minutes: params.timeframe_minutes,
      thresholds: { min_reward_risk: params.min_reward_risk, reward_risk: setup.rewardRisk, stop_buffer_pct: params.stop_buffer_pct, trim_pct: params.trim_pct, min_profit_pct: params.min_profit_pct },
    });
    const permitted = allowlistPermits(paper ? null : account!.allowlist, pairId);
    if (!permitted.allowed) {
      out.refused += 1;
      input.checklist.push(`${line}; pair not permitted: ${permitted.detail} ✗`);
      continue;
    }
    if (busy.has(pairId)) {
      out.suppressed += 1;
      input.checklist.push(`${line}; a ${pairId} position is already open or waiting ✗`);
      continue;
    }
    const quality = blockFromBook(entryBook, {
      holderId: userId,
      family: "pullback",
      asset,
      direction: "long",
      longOnly: true,
      stakeUsd: rule.max_stake_usd,
      maxSymbolExposureUsd: rule.max_symbol_exposure_usd ?? null,
      availableCashUsd: paper ? null : freeUsd,
      cashRequired: !paper,
    });
    if (quality) {
      out.capRefused += 1;
      input.checklist.push(`${line}; ${quality} ✗`);
      continue;
    }
    // Post-only limits rest at the trigger close; "market" keeps the marketable limit.
    const maker = params.entry_order_type === "limit_post_only";
    const entry = maker ? setup.entry : top.ask !== null && top.ask <= setup.entry * (1 + (rule.slippage_bps ?? 50) / 10_000) ? top.ask : setup.entry;
    const rawSize = pullbackSize({ entry, stop: setup.stop, maxStakeUsd: rule.max_stake_usd, riskUsd: params.risk_per_trade_usd });
    const vs = sizeVenueOrder(krakenSpotRules(spec, Date.now()), { stakeUsd: rawSize * entry, price: entry, side: "buy", spec, feeRateEstimate: DEFAULT_TAKER_RATE });
    const sized = vs.ok ? { ok: true as const, volume: vs.qty, limitPrice: vs.limitPrice, costUsd: vs.costUsd } : vs;
    if (!sized.ok) {
      out.tooSmall += 1;
      input.checklist.push(`${line}; size: ${sized.reason} ✗`);
      continue;
    }
    const costCents = sized.costUsd * 100;
    const bucket = `kraken:${pairId}`;
    const rewardPct = setup.target === null ? 0 : ((setup.target - entry) / entry) * 100;
    // The reward-to-target is passed as the edge, so it is only ever read one way.
    const ev = evaluateSpotRule({ ...rule, spot_entry: "dip", rsi_buy_below: 0 }, {
      asset: pairId,
      signals: await (await import("@/lib/signals.server")).readSignalsFor(rule, pairId), nowMs: Date.now(),
      edgePoints: rewardPct,
      calibratedPmPoints: 0,
      costUsd: costCents / 100,
      volume: sized.volume,
      spreadBps: spreadBpsOf(top.bid, top.ask),
      volume24hUsd: top.volume24h !== null && top.vwap24h !== null ? top.volume24h * top.vwap24h : null,
      depthUsd: depth,
      openPositions: input.budget.openPositions,
      spentTodayCents: input.budget.spentTodayCents,
      symbolExposureCents: input.budget.symbolExposure.get(assetOf(asset)) ?? 0,
      bucketExposureCents: input.budget.bucketExposure.get(bucket) ?? 0,
      stopPrice: setup.stop,
      risk: paper ? undefined : { equityUsd, freeCashUsd: freeUsd, openWorstUsd, stopPrice: setup.stop, feeRate: DEFAULT_TAKER_RATE },
    });
    const full = `${line}; caps ${formatChecklist(index, ev.checks.filter((c) => c.pass !== null))}`;
    input.checklist.push(full);
    if (!ev.pass) {
      out.capRefused += 1;
      continue;
    }
    const limitCents = sized.limitPrice * 100;
    const parsed = parseIntent({
      kind: "spot_buy",
      tempId: worker.tempId,
      market: `${pairId} spot (Kraken)`,
      questionId: `kraken:${pairId}`,
      pair: pairId,
      limitCents,
      volume: sized.volume,
      edgePoints: rewardPct,
      rationale: `Perfect Pullback: ${setup.line}. Stop ${setup.stop.toFixed(spec.pairDecimals)}, target ${setup.target ?? "none"}.`,
      // The protective stop goes on at the venue after the fill: worst case = stop distance + fees.
      stopCents: setup.stop * 100,
      feeRate: DEFAULT_TAKER_RATE,
    });
    if (!parsed.ok) {
      out.refused += 1;
      continue;
    }
    const base = contextFor(worker.tempId, input.events, input.desk, now, now + 365 * 86_400_000);
    const ctx = ownerMandateContext(base, { desk: input.desk, edgeFloorPoints: 0, dailyCapUsd: rule.daily_cap_usd, ownerCleared: input.ownerCleared === true });
    const verdict = adjudicate(parsed.intent, ctx, now);
    if (verdict.kind === "stood_aside") { out.stoodAside += 1; continue; }
    if (verdict.kind === "refused") {
      out.refused += 1;
      input.checklist.push(
        verdict.reason === "drawdown_ceiling"
          ? ceilingFitLine({
              label: `${pairId} Kraken`,
              venueName: "Kraken",
              worstCaseUsd: worstCaseCents(parsed.intent) / 100,
              fitStakeUsd: stakeThatFitsUsd(parsed.intent, ctx),
              ctx,
              minOrderUsd: spec.orderMin * entry,
            })
          : `${pairId}: supervisor refused: ${verdict.reason}: ${verdict.detail}`,
      );
      continue;
    }
    if (!(await isRunning(userId))) {
      out.notes.push("Trading is paused or stopped; no new Pullback entry was made. Open positions keep their exits.");
      break;
    }
    const record = (type: Parameters<typeof proposalEvent>[0]["type"], detail: string, proposalId: string | null) =>
      input.ledgerInserts.push(ledgerRow({ userId, event: proposalEvent({
        type, at: now, tempId: worker.tempId, proposalId, market: `${pairId} spot (Kraken)`, conditionId: null, outcome: null,
        limitCents, shares: sized.volume, modelCents: (setup.target ?? entry) * 100, venueCents: entry * 100, edgePoints: rewardPct,
        edgeFloorPoints: 0, strategyId: strategy.id, ruleIndex: index, detail,
      }) }));

    if (paper) {
      const { simulatePaperFill } = await import("@/lib/paper.server");
      const fill = await simulatePaperFill({
        supabase, userId, tempId: worker.tempId, strategyId: strategy.id, ruleIndex: index, venue: "kraken", pair: pairId,
        symbol: spec.base, askPrice: entry, volume: sized.volume, slippagePoints: 10, modelCents: (setup.target ?? entry) * 100,
        edgePoints: rewardPct, rationale: parsed.intent.kind === "spot_buy" ? parsed.intent.rationale : "Perfect Pullback", now, ledgerInserts: input.ledgerInserts,
      });
      await createPendingPosition({
        userId, tempId: worker.tempId, proposalId: fill.proposalId, strategyId: strategy.id, venue: "kraken", mode: "paper", pair: pairId,
        symbol: spec.base, stop: setup.stop, target: setup.target, breakoutHigh: closed.at(-2)?.h ?? null, params,
        openNow: { qty: sized.volume, entry: fill.priceCents / 100 },
        features: { ...features, stake_usd: costCents / 100 }, strategyParams: params,
      });
      commitToBudget(input.budget, asset, bucket, fill.costCents + fill.feeCents);
      busy.add(pairId);
      out.proposed += 1;
      record("placed", `PAPER Pullback entry at ${entry}; stop ${setup.stop}, target ${setup.target}`, fill.proposalId);
      continue;
    }

    const short = checkVenueFunds(await readVenueFunds(supabase, userId, "kraken"), Math.round(costCents));
    if (short) { out.capRefused += 1; record("cap_refused", short.detail, null); continue; }
    if (!account!.canTrade || !account!.key) { out.refused += 1; record("cap_refused", "the Kraken key cannot create orders", null); continue; }
    const userref = Math.floor(now / 1000) % 2_000_000_000;
    const pre = await preflightOrder({ spec, volume: sized.volume, limitPrice: sized.limitPrice, userref, accountLabel: account!.accountLabel, postOnly: maker }, account!.key);
    if (!pre.ok) { out.refused += 1; record("cap_refused", `pre-flight rejected: ${pre.detail}`, null); continue; }

    const tokens = mintTokens();
    const expiresAt = new Date(now + TOKEN_TTL_MS);
    const { data: row, error } = await supabase.from("proposals").insert({
      user_id: userId, temp_id: worker.tempId, strategy_id: strategy.id, rule_index: index, venue: "kraken", pair: pairId, userref,
      question: `Buy ${pairId} spot on Kraken (${account!.accountLabel}): Perfect Pullback`, outcome: "spot",
      limit_cents: Math.round(limitCents), size: sized.volume, max_loss_cents: Math.round(costCents),
      model_cents: (setup.target ?? entry) * 100, venue_cents: entry * 100, edge_points: rewardPct,
      rationale: `Perfect Pullback: ${setup.line}. Stop ${setup.stop}, target ${setup.target ?? "none"}. Exits are automatic.`,
      state: "pending", approve_token_hash: tokens.approveHash, reject_token_hash: tokens.rejectHash,
      token_expires_at: expiresAt.toISOString(), symbol: spec.base, bucket, mode: "live",
      entry_order: maker ? "limit_post_only" : null,
      cancel_after_ms: maker ? params.cancel_after_bars * params.timeframe_minutes * 60_000 : null,
    }).select("id").single();
    if (error) throw new Error(error.message);
    await createPendingPosition({
      userId, tempId: worker.tempId, proposalId: row.id, strategyId: strategy.id, venue: "kraken", mode: "live", pair: pairId,
      symbol: spec.base, stop: setup.stop, target: setup.target, breakoutHigh: closed.at(-2)?.h ?? null, params,
      features: { ...features, stake_usd: costCents / 100 }, strategyParams: params,
    });
    commitToBudget(input.budget, asset, bucket, costCents);
    openWorstUsd += worstCaseUsd({ qty: sized.volume, entry: sized.limitPrice, stop: setup.stop, feeRate: DEFAULT_TAKER_RATE });
    if (freeUsd !== null) freeUsd = Math.max(0, freeUsd - costCents / 100);
    busy.add(pairId);
    out.proposed += 1;
    if (input.emailing && input.approvalEmail) {
      const mail = buildProposalEmail({
        question: `Buy ${pairId} spot on Kraken (Perfect Pullback)`, expiresIso: null, outcome: null, unitLabel: pairId,
        limitCents, shares: sized.volume, modelCents: (setup.target ?? entry) * 100, venueCents: entry * 100, edgePoints: rewardPct,
        floorPoints: 0, floorBound: "strategy", strategyName: strategy.name, ruleNumber: index + 1, tempId: worker.tempId,
        rationale: setup.line, approveUrl: `${input.origin}/approve/${tokens.approveToken}`, rejectUrl: `${input.origin}/reject/${tokens.rejectToken}`,
        deadlineUtc: expiresAt.toISOString(),
      });
      await sendProposalEmail({ to: input.approvalEmail, ...mail });
    }
    if (input.automatic) {
      const decided = await autoDecide(row.id, userId);
      out.notes.push(`placed automatically: ${pairId}: ${decided.headline}`);
    }
    record("proposed", input.automatic ? "kraken live: Perfect Pullback entry decided automatically" : "kraken live: Perfect Pullback entry waiting on your decision", row.id);
  }
  return out;
}
