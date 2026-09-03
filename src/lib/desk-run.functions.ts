import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { EmploymentEvent, Desk } from "@/domain/events";
import { foldRoster } from "@/domain/roster";
import { foldCareer } from "@/domain/career";
import { foldFinancial } from "@/domain/financial";
import { rankReaches } from "@/domain/desks";
import { contextFor, edgeFloorFor, intentFrom, tradableAssessment } from "@/domain/desk";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { effectiveEdgeFloor, matchRule, strategyRuleSchema, type MarketFacts, type StrategyMode, type StrategyRule } from "@/domain/strategy";
import {
  bucketLabel,
  capBreach,
  concentrationBreach,
  sizeShares,
  startOfUtcDay,
} from "@/domain/desk-run";
import type { Assessment } from "@/domain/pricing";
import type { PriceableMarket } from "@/domain/board";

/**
 * The desk run. A holder presses a button; nothing here is on a schedule.
 * Automatic running against real money is a later decision and is not made
 * here.
 *
 * Every market that clears the effective floor is turned into a typed intent
 * and passed through the same `parseIntent` and `adjudicate` the rest of the
 * app uses. A refusal, a stand-aside and a suppressed duplicate are all
 * written to the record; none of them is a silent skip.
 */

export interface DeskRunOutcome {
  readonly proposed: number;
  readonly refused: number;
  readonly stoodAside: number;
  readonly suppressed: number;
  readonly capRefused: number;
  readonly tooSmall: number;
  readonly concentrationSkipped: number;
  readonly bookSizeSource: string;
  readonly notes: readonly string[];
}

function factsFor(m: PriceableMarket): MarketFacts {
  const q = m.question;
  return {
    symbol: q.symbol,
    direction:
      q.kind === "terminal"
        ? q.direction
        : q.kind === "barrier"
          ? q.towards === "up"
            ? "above"
            : "below"
          : null,
    daysToExpiry: m.assessment.tYears * 365,
    liquidityUsd: m.liquidityUsd,
    volume24hUsd: m.volume24hUsd,
    spreadCents: m.book.spreadCents,
    depthUsd: m.book.depthUsd,
  };
}

const SIX_HOURS = 6 * 60 * 60 * 1000;

function rulesOf(params: unknown): StrategyRule[] {
  const rows = (params as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rows)) return [];
  const out: StrategyRule[] = [];
  for (const row of rows) {
    const parsed = strategyRuleSchema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function highestDesk(rank: Parameters<typeof rankReaches>[0]): Desk {
  if (rankReaches(rank, "floor")) return "floor";
  if (rankReaches(rank, "copilot")) return "copilot";
  if (rankReaches(rank, "paper")) return "paper";
  return "research";
}
export const runDesk = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ mode: z.enum(["paper", "live"]).default("paper") }).parse(data ?? {}),
  )
  .handler(async ({ data, context }): Promise<DeskRunOutcome> => {
    const { runDeskFor } = await import("@/lib/desk-run.server");
    const origin =
      getRequestHeader("origin") ??
      (getRequestHeader("host") ? `https://${getRequestHeader("host")}` : "");
    return runDeskFor({
      supabase: context.supabase,
      userId: context.userId,
      mode: data.mode,
      now: Date.now(),
      origin,
    });
  });

export interface ProposalRow {
  readonly id: string;
  readonly tempId: number;
  readonly question: string;
  readonly outcome: string;
  readonly venue: string;
  readonly pair: string | null;
  readonly volume: number | null;
  readonly limitCents: number;
  readonly shares: number;
  readonly maxLossCents: number;
  readonly modelCents: number | null;
  readonly venueCents: number | null;
  readonly edgePoints: number | null;
  readonly state: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly tokenExpiresAt: string | null;
  readonly decidedVia: string | null;
  readonly orderId: string | null;
  readonly ruleNumber: number | null;
  readonly error: string | null;
  readonly mode: StrategyMode;
  readonly filledShares: number;
  readonly avgFillCents: number | null;
}

export const listProposals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ProposalRow[]> => {
    const { data, error } = await context.supabase
      .from("proposals")
      .select(
        "id,temp_id,question,outcome,venue,pair,volume,limit_cents,shares,max_loss_cents,model_cents,venue_cents,edge_points,state,created_at,decided_at,token_expires_at,decided_via,error,order_id,rule_index,mode,filled_shares,avg_fill_cents",
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      tempId: r.temp_id,
      question: r.question,
      outcome: r.outcome,
      venue: (r as { venue?: string | null }).venue ?? "polymarket",
      pair: (r as { pair?: string | null }).pair ?? null,
      volume: (r as { volume?: number | null }).volume ?? null,
      limitCents: r.limit_cents,
      shares: r.shares,
      maxLossCents: r.max_loss_cents,
      modelCents: r.model_cents,
      venueCents: r.venue_cents,
      edgePoints: r.edge_points,
      state: r.state,
      createdAt: r.created_at,
      decidedAt: r.decided_at,
      tokenExpiresAt: r.token_expires_at,
      decidedVia: r.decided_via,
      orderId: r.order_id,
      ruleNumber: r.rule_index === null ? null : r.rule_index + 1,
      error: r.error,
      mode: r.mode === "live" ? "live" : "paper",
      filledShares: r.filled_shares ?? 0,
      avgFillCents: r.avg_fill_cents,
    }));
  });


/* ------------------------------------------------------- Kraken spot board */

export interface SpotBoardRow {
  readonly pairId: string;
  readonly fairValue: number;
  readonly costPrice: number;
  readonly edgePoints: number;
  readonly zScore: number | null;
  readonly rationale: string;
}

export interface SpotBoardView {
  readonly readAt: number;
  readonly priceable: readonly SpotBoardRow[];
  readonly unpriceable: readonly { pairId: string; reason: string }[];
}

/**
 * The Kraken side of the board, read live. Public market data only: it needs
 * no credentials, because reading a price is not trading.
 */
export const listSpotBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<SpotBoardView> => {
    const { buildSpotBoard, pairForAsset } = await import("@/lib/kraken-board.server");
    const now = Date.now();
    try {
      const board = await buildSpotBoard(
        ["BTC", "ETH", "SOL"].map((asset) => pairForAsset(asset)),
        now,
      );
      return {
        readAt: board.readAt,
        priceable: board.priceable.map((m) => ({
          pairId: m.pairId,
          fairValue: m.assessment.fairValue,
          costPrice: m.assessment.costPrice,
          edgePoints: m.assessment.edgePoints,
          zScore: m.assessment.zScore,
          rationale: m.assessment.rationale,
        })),
        unpriceable: board.unpriceable.map((u) => ({ pairId: u.pairId, reason: u.reason })),
      };
    } catch {
      return {
        readAt: now,
        priceable: [],
        unpriceable: [{ pairId: "kraken", reason: "Kraken could not be read just now, so no spot price is shown" }],
      };
    }
  });
