import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { evaluateShortEntry, shortVolume, type ShortParams } from "@/domain/short";
import { ruleExitParamsOf, shortExitLevels } from "@/domain/exits";
import { genericEntryFeatures } from "@/domain/trade-features";

/**
 * The Short (paper) desk pass. PAPER ONLY, whatever the holder's live
 * setting: there is no live short path anywhere in the app (Kraken spot
 * cannot short; margin and futures are leverage, which is never used). It
 * reads Kraken's public board, runs the short checklist per pair, and opens
 * paper shorts through `paper.server.ts`; the exits engine covers them.
 *
 * This module imports no venue order or credential code.
 */

export interface ShortPassInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly now: number;
  readonly worker: { readonly tempId: number };
  readonly strategy: { id: string; name: string; short: ShortParams };
  readonly checklist: string[];
  readonly ledgerInserts: unknown[];
}

export interface ShortPassOutcome {
  proposed: number;
  refused: number;
  capRefused: number;
  tooSmall: number;
  suppressed: number;
  stoodAside: number;
  priced: number;
  notes: string[];
}

export async function runShortPass(input: ShortPassInput): Promise<ShortPassOutcome> {
  const out: ShortPassOutcome = { proposed: 0, refused: 0, capRefused: 0, tooSmall: 0, suppressed: 0, stoodAside: 0, priced: 0, notes: [] };
  const { supabase, userId, now, worker, strategy } = input;
  const p = strategy.short;
  const { buildSpotBoard } = await import("@/lib/kraken-board.server");
  const { isRunning } = await import("@/lib/trading-state.server");
  const { simulatePaperShortOpen } = await import("@/lib/paper.server");
  const { createPendingPosition } = await import("@/lib/positions.server");
  const { proposalEvent, ledgerRow } = await import("@/lib/proposals.server");

  const pairIds = p.assets.map((a) => `${a === "BTC" ? "XBT" : a}/${p.quote}`);
  const settings = {
    intervalMinutes: p.candle_interval_minutes,
    meanBars: Math.round((p.mean_lookback_hours * 60) / p.candle_interval_minutes),
    rsiPeriod: p.rsi_period,
  };
  const board = await buildSpotBoard(pairIds, now, () => settings);
  for (const u of board.unpriceable) {
    input.checklist.push(`${u.pairId} short (PAPER): not priced: ${u.reason} ✗`);
    out.refused += 1;
  }

  const { data: openRows } = await supabase
    .from("positions")
    .select("pair")
    .eq("user_id", userId)
    .eq("mode", "paper")
    .eq("side", "short")
    .in("status", ["pending_entry", "open"]);
  const busy = new Set((openRows ?? []).map((r) => r.pair));
  let openShorts = busy.size;
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const { data: today } = await supabase
    .from("proposals")
    .select("limit_cents,size,bucket")
    .eq("user_id", userId)
    .eq("mode", "paper")
    .gte("decided_at", dayStart.toISOString());
  let spentTodayUsd = (today ?? [])
    .filter((r) => (r.bucket ?? "").endsWith(":short"))
    .reduce((s, r) => s + (r.limit_cents * Number(r.size)) / 100, 0);

  const { loadEntryBook, blockFromBook } = await import("@/lib/entry-quality.server");
  let entryBook: Awaited<ReturnType<typeof loadEntryBook>>;
  try {
    entryBook = await loadEntryBook(userId);
  } catch {
    out.notes.push("Open positions could not be read, so no new paper short was opened.");
    return out;
  }

  for (const m of board.priceable) {
    out.priced += 1;
    const ev = evaluateShortEntry({
      pairId: m.pairId,
      mean: m.assessment.fairValue,
      bid: m.liquidity.bid,
      ask: m.liquidity.ask,
      rsi: m.rsi,
      params: p,
      openShorts,
      spentTodayUsd,
      pairBusy: busy.has(m.pairId),
    });
    input.checklist.push(ev.line);
    if (!ev.pass) {
      if (ev.trigger === null) out.stoodAside += 1;
      else if (busy.has(m.pairId)) out.suppressed += 1;
      else out.capRefused += 1;
      continue;
    }
    const quality = blockFromBook(entryBook, {
      holderId: userId,
      family: "short",
      asset: m.spec.base,
      direction: "short",
      longOnly: false,
      stakeUsd: p.stake_usd,
      maxSymbolExposureUsd: null,
      availableCashUsd: null,
      cashRequired: false,
    });
    if (quality) {
      out.capRefused += 1;
      input.checklist.push(`${m.pairId} short (PAPER): ${quality} ✗`);
      continue;
    }
    const bid = m.liquidity.bid!;
    const volume = shortVolume(p.stake_usd, bid, m.spec.lotDecimals, m.spec.orderMin);
    if (volume === null) {
      out.tooSmall += 1;
      input.checklist.push(`${m.pairId} short (PAPER): $${p.stake_usd} is below Kraken's minimum of ${m.spec.orderMin} ${m.spec.base} ✗`);
      continue;
    }
    // The kill switch blocks paper entries too; exits are never blocked.
    if (!(await isRunning(userId))) {
      out.notes.push("Trading is paused or stopped; no new paper short was opened. Open shorts keep their exits.");
      break;
    }
    const rationale = `PAPER short: ${ev.trigger === "rsi" ? `RSI ${m.rsi?.toFixed(1)} ≥ ${p.rsi_enter_above}` : `price ${ev.premiumPct!.toFixed(2)}% above the hourly mean`}; stop ${p.stop_loss_pct}% above, take-profit ${p.take_profit_pct}% below.`;
    const fill = await simulatePaperShortOpen({
      supabase, userId, tempId: worker.tempId, strategyId: strategy.id, ruleIndex: 0, venue: "kraken",
      pair: m.pairId, symbol: m.spec.base, bidPrice: bid, volume, slippagePoints: 10,
      modelCents: m.assessment.fairValue * 100, edgePoints: ev.premiumPct ?? 0, rationale, now, ledgerInserts: input.ledgerInserts,
    });
    const entry = fill.priceCents / 100;
    const exitParams = ruleExitParamsOf(
      { stop_loss_pct: p.stop_loss_pct, take_profit_pct: p.take_profit_pct, trailing_stop_pct: p.trailing_stop_pct, max_hold_hours: p.max_hold_hours, min_profit_pct: p.min_profit_pct, force_exit_at_max_hold: p.force_exit_at_max_hold, slippage_bps: p.slippage_bps },
      null,
      p.exit_candle_minutes,
    );
    const levels = shortExitLevels(entry, exitParams);
    await createPendingPosition({
      userId, tempId: worker.tempId, proposalId: fill.proposalId, strategyId: strategy.id, venue: "kraken", mode: "paper",
      pair: m.pairId, symbol: m.spec.base, stop: levels.stop, target: levels.target, breakoutHigh: null,
      params: exitParams, openNow: { qty: volume, entry }, side: "short",
      features: genericEntryFeatures({
        price: bid, mean: m.assessment.fairValue, distance_pct: ev.premiumPct ?? null, entry_side: "premium", trigger: ev.trigger,
        rsi: m.rsi ?? null, rsi_period: p.rsi_period, spread_bps: m.liquidity.bid && m.liquidity.ask ? ((m.liquidity.ask - m.liquidity.bid) / ((m.liquidity.ask + m.liquidity.bid) / 2)) * 10_000 : null,
        fee_rate: DEFAULT_TAKER_RATE, stake_usd: p.stake_usd, stop: levels.stop, target: levels.target, candle_interval_minutes: p.candle_interval_minutes,
        mean_lookback_hours: p.mean_lookback_hours,
        thresholds: { entry_pct: p.entry_pct, rsi_enter_above: p.rsi_enter_above, stop_loss_pct: p.stop_loss_pct, take_profit_pct: p.take_profit_pct, min_profit_pct: p.min_profit_pct },
      }),
      strategyParams: p,
    });
    busy.add(m.pairId);
    openShorts += 1;
    spentTodayUsd += (fill.costCents + fill.feeCents) / 100;
    out.proposed += 1;
    input.ledgerInserts.push(
      ledgerRow({
        userId,
        event: proposalEvent({
          type: "placed", at: now, tempId: worker.tempId, proposalId: fill.proposalId, market: `${m.pairId} short (PAPER, Kraken prices)`,
          conditionId: null, outcome: null, limitCents: fill.priceCents, shares: volume, modelCents: m.assessment.fairValue * 100,
          venueCents: bid * 100, edgePoints: ev.premiumPct ?? 0, edgeFloorPoints: p.entry_pct, strategyId: strategy.id, ruleIndex: 0,
          detail: `PAPER short at ${entry}; stop ${levels.stop}, take-profit ${levels.target}. No real account was touched.`,
        }),
      }),
    );
  }
  return out;
}
