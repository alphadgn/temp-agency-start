import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { RECORDED_PAPER_FEE_RATE, feeForFill } from "@/domain/fees";
import { financialResultRow } from "@/lib/proposals.server";
import { recordFills } from "@/lib/fills.server";

/**
 * PAPER execution. The only paper path in the app.
 *
 * It receives a price the caller already read from the venue's public quote
 * (the same board the live desk prices from), adds modelled slippage and the
 * venue's fee, and writes a proposal row with mode 'paper' plus a PAPER
 * financial_result on the append-only record.
 *
 * GUARD: this module must never import a venue order API, a credential
 * loader or a signing module. `src/lib/__tests__/paper-guard.test.ts` reads
 * this file and fails the build's tests if it does.
 */

export interface PaperFillInput {
  readonly supabase: SupabaseClient<Database>;
  readonly userId: string;
  readonly tempId: number;
  readonly strategyId: string;
  readonly ruleIndex: number;
  readonly venue: "kraken" | "polymarket" | "robinhood";
  readonly pair: string;
  readonly symbol: string;
  /** The real ask at decision time, in quote units. */
  readonly askPrice: number;
  readonly volume: number;
  /** Strategy slippage. On spot one point is one basis point of price. */
  readonly slippagePoints: number;
  readonly modelCents: number;
  readonly edgePoints: number;
  readonly rationale: string;
  readonly now: number;
  readonly ledgerInserts: unknown[];
}

export interface PaperFill {
  readonly proposalId: string;
  readonly priceCents: number;
  readonly costCents: number;
  readonly feeCents: number;
}

export async function simulatePaperFill(input: PaperFillInput): Promise<PaperFill> {
  const { holderEntryProblem } = await import("@/lib/holder-policy.server");
  const problem = await holderEntryProblem(input.userId, "paper");
  if (problem) throw new Error(problem);
  if (!(input.askPrice > 0) || !(input.volume > 0)) {
    throw new Error("PAPER fill refused: no usable quote");
  }
  // Slippage always works against the buyer.
  const filled = input.askPrice * (1 + Math.max(0, input.slippagePoints) / 10_000);
  const priceCents = filled * 100;
  const costCents = priceCents * input.volume;
  const feeCents = feeForFill({
    venue: input.venue === "polymarket" ? "polymarket" : "kraken",
    size: input.volume,
    priceCents,
    rate: RECORDED_PAPER_FEE_RATE,
  });

  const { data, error } = await input.supabase
    .from("proposals")
    .insert({
      user_id: input.userId,
      temp_id: input.tempId,
      strategy_id: input.strategyId,
      rule_index: input.ruleIndex,
      venue: input.venue,
      pair: input.pair,
      question: `PAPER: buy ${input.pair} spot (${input.venue})`,
      outcome: "spot",
      limit_cents: Math.round(priceCents),
      size: input.volume,
      filled_size: input.volume,
      avg_fill_cents: priceCents,
      fee_cents: feeCents,
      max_loss_cents: Math.round(costCents),
      model_cents: input.modelCents,
      venue_cents: input.askPrice * 100,
      edge_points: input.edgePoints,
      rationale: input.rationale,
      state: "filled",
      decided_at: new Date(input.now).toISOString(),
      decided_via: "paper",
      symbol: input.symbol,
      bucket: `${input.venue}:${input.pair}`,
      mode: "paper",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  input.ledgerInserts.push(
    financialResultRow({
      userId: input.userId,
      at: input.now,
      tempId: input.tempId,
      positionId: `paper:${data.id}`,
      market: `${input.pair} spot (${input.venue})`,
      outcome: null,
      shares: input.volume,
      costCents: priceCents,
      markCents: input.askPrice * 100,
      settled: false,
      mode: "paper",
      venue: input.venue,
      feeCents,
    }),
  );

  // Same fill shape as a venue fill, mode "paper": it stays on the paper lines.
  await recordFills(input.userId, input.tempId, [
    {
      mode: "paper",
      venue: input.venue,
      symbol: input.pair,
      side: "buy",
      size: input.volume,
      price: filled,
      notionalUsd: costCents / 100,
      feeUsd: feeCents / 100,
      orderId: `paper:${data.id}`,
      tradeId: `paper:${data.id}`,
      filledAt: new Date(input.now).toISOString(),
    },
  ]);

  return { proposalId: data.id, priceCents, costCents, feeCents };
}

/**
 * PAPER exit: sells part or all of a paper position at a price the caller
 * read from public candles, slippage against the seller, modelled fee. The
 * quantity is already capped at the position's remaining quantity by
 * positions.server.ts. Idempotent on (position, step).
 */
export async function simulatePaperSell(input: {
  readonly userId: string;
  readonly tempId: number;
  readonly positionId: string;
  readonly step: number;
  readonly venue: "kraken" | "robinhood";
  readonly pair: string;
  readonly price: number;
  readonly volume: number;
  readonly slippageBps: number;
  readonly now: number;
}): Promise<{ price: number; feeUsd: number; notionalUsd: number }> {
  if (!(input.price > 0) || !(input.volume > 0)) throw new Error("PAPER sell refused: no usable price");
  const filled = input.price * (1 - Math.max(0, input.slippageBps) / 10_000);
  const notionalUsd = filled * input.volume;
  const feeUsd = notionalUsd * RECORDED_PAPER_FEE_RATE;
  await recordFills(input.userId, input.tempId, [
    {
      mode: "paper",
      venue: input.venue,
      symbol: input.pair,
      side: "sell",
      size: input.volume,
      price: filled,
      notionalUsd,
      feeUsd,
      orderId: `paper-exit:${input.positionId}:${input.step}`,
      tradeId: `paper-exit:${input.positionId}:${input.step}`,
      filledAt: new Date(input.now).toISOString(),
    },
  ]);
  return { price: filled, feeUsd, notionalUsd };
}

/**
 * PAPER short entry: sells borrowed-in-simulation units at the real bid less
 * slippage, modelled fee. No venue is touched and no money moves. The fill is
 * marked position "short", so FIFO matches it against the later cover (a
 * buy) instead of against any long lot.
 */
export async function simulatePaperShortOpen(input: Omit<PaperFillInput, "askPrice"> & { readonly bidPrice: number }): Promise<PaperFill> {
  const { holderEntryProblem } = await import("@/lib/holder-policy.server");
  const problem = await holderEntryProblem(input.userId, "paper");
  if (problem) throw new Error(problem);
  if (!(input.bidPrice > 0) || !(input.volume > 0)) throw new Error("PAPER short refused: no usable quote");
  // Slippage always works against the seller.
  const filled = input.bidPrice * (1 - Math.max(0, input.slippagePoints) / 10_000);
  const priceCents = filled * 100;
  const costCents = priceCents * input.volume;
  const feeCents = feeForFill({ venue: "kraken", size: input.volume, priceCents, rate: RECORDED_PAPER_FEE_RATE });
  const { data, error } = await input.supabase
    .from("proposals")
    .insert({
      user_id: input.userId,
      temp_id: input.tempId,
      strategy_id: input.strategyId,
      rule_index: input.ruleIndex,
      venue: input.venue,
      pair: input.pair,
      question: `PAPER: short ${input.pair} (${input.venue} prices, simulated)`,
      outcome: "spot",
      limit_cents: Math.round(priceCents),
      size: input.volume,
      filled_size: input.volume,
      avg_fill_cents: priceCents,
      fee_cents: feeCents,
      max_loss_cents: Math.round(costCents),
      model_cents: input.modelCents,
      venue_cents: input.bidPrice * 100,
      edge_points: input.edgePoints,
      rationale: input.rationale,
      state: "filled",
      decided_at: new Date(input.now).toISOString(),
      decided_via: "paper",
      symbol: input.symbol,
      bucket: `${input.venue}:${input.pair}:short`,
      mode: "paper",
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  await recordFills(input.userId, input.tempId, [
    {
      mode: "paper",
      venue: input.venue,
      symbol: input.pair,
      side: "sell",
      position: "short",
      size: input.volume,
      price: filled,
      notionalUsd: costCents / 100,
      feeUsd: feeCents / 100,
      orderId: `paper-short:${data.id}`,
      tradeId: `paper-short:${data.id}`,
      filledAt: new Date(input.now).toISOString(),
    },
  ]);
  return { proposalId: data.id, priceCents, costCents, feeCents };
}

/** PAPER cover of a short: buys back at the price the caller read, slippage against the buyer. Idempotent on (position, step). */
export async function simulatePaperCover(input: {
  readonly userId: string;
  readonly tempId: number;
  readonly positionId: string;
  readonly step: number;
  readonly venue: "kraken" | "robinhood";
  readonly pair: string;
  readonly price: number;
  readonly volume: number;
  readonly slippageBps: number;
  readonly now: number;
}): Promise<{ price: number; feeUsd: number; notionalUsd: number }> {
  if (!(input.price > 0) || !(input.volume > 0)) throw new Error("PAPER cover refused: no usable price");
  const filled = input.price * (1 + Math.max(0, input.slippageBps) / 10_000);
  const notionalUsd = filled * input.volume;
  const feeUsd = notionalUsd * RECORDED_PAPER_FEE_RATE;
  await recordFills(input.userId, input.tempId, [
    {
      mode: "paper",
      venue: input.venue,
      symbol: input.pair,
      side: "buy",
      position: "short",
      size: input.volume,
      price: filled,
      notionalUsd,
      feeUsd,
      orderId: `paper-cover:${input.positionId}:${input.step}`,
      tradeId: `paper-cover:${input.positionId}:${input.step}`,
      filledAt: new Date(input.now).toISOString(),
    },
  ]);
  return { price: filled, feeUsd, notionalUsd };
}
