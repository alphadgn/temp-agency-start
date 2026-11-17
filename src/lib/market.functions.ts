import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { DeskBoard, PriceFeed } from "@/domain/board";

/**
 * The board, read live. The read itself lives in `board.server.ts` so the
 * desk run and this surface share one code path and can never disagree about
 * what the venue said.
 */

const SYMBOL = z.enum(["BTC", "ETH", "SOL"]);
export type FeedSymbol = z.infer<typeof SYMBOL>;

export const priceFeed = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ symbol: SYMBOL }).parse(data))
  .handler(async ({ data }): Promise<PriceFeed> => {
    const { readFeed } = await import("@/lib/board.server");
    return readFeed(data.symbol);
  });

export const deskBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<DeskBoard> => {
    const { buildBoard } = await import("@/lib/board.server");
    const now = Date.now();
    const board = await buildBoard(now);

    // The audit trail: what the desk saw at this instant.
    if (board.priceable.length > 0) {
      const rows = board.priceable.slice(0, 60).map((p) => ({
        user_id: context.userId,
        at: new Date(now).toISOString(),
        market_id: p.marketId,
        condition_id: p.conditionId,
        token_id: p.tokenId,
        question: p.question.text,
        venue_yes_cents: p.venueYesCents,
        spot: p.spot,
        sigma: p.sigma,
        model_yes_cents: p.assessment.modelYesCents,
        source: "polymarket+coinbase",
      }));
      await (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("market_snapshots").insert(rows);
    }

    return board;
  });
