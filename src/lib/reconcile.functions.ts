import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Reconciliation. Two jobs, both of which exist because the app must never
 * claim something the venue has not said.
 *
 *  - reconcileOrders: a GTC order rests until it fills. Resting is not owning.
 *    A position is written for the shares the venue reports as matched, at the
 *    price it reports, and never at submission.
 *  - reconcilePositions: a market that has closed with a readable outcome
 *    settles the position; anything else is left open and said to be unread.
 *
 * Silence is never a fill and never a settlement.
 */

export interface OrderReconciliation {
  readonly checked: number;
  readonly filled: number;
  readonly resting: number;
  readonly cancelled: number;
  readonly unreadable: number;
  readonly notes: readonly string[];
}

export interface PositionReconciliation {
  readonly checked: number;
  readonly settled: number;
  readonly marked: number;
  readonly unreadable: number;
  readonly notes: readonly string[];
}

export const reconcileOrders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<OrderReconciliation> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadCredentials } = await import("@/lib/credentials.server");
    const { orderStatus } = await import("@/lib/clob.server");
    const { liveSellCents } = await import("@/lib/board.server");
    const { ledgerRow, proposalEvent } = await import("@/lib/proposals.server");
    const { randomUUID } = await import("node:crypto");

    const notes: string[] = [];
    const { data: rows } = await supabaseAdmin
      .from("proposals")
      .select("*")
      .eq("user_id", context.userId)
      .in("state", ["placed", "resting"]);

    // Paper first: it needs no credentials, so it runs for a holder who has
    // connected nothing at all.
    const paper = await reconcilePaperOrders(
      context.userId,
      (rows ?? []).filter((r) => r.mode !== "live") as unknown as PaperOrderRow[],
    );
    notes.push(...paper.notes);

    // Kraken lives at another venue and answers to another API, but the rule
    // is identical: placed is not filled, and only what Kraken reports as
    // executed becomes a position.
    const kraken = await reconcileKrakenOrders(
      context.userId,
      (rows ?? []).filter((r) => r.mode === "live" && (r as { venue?: string }).venue === "kraken"),
    );
    notes.push(...kraken.notes);

    const open = (rows ?? []).filter(
      (r) => r.mode === "live" && r.order_id && (r as { venue?: string }).venue !== "kraken",
    );
    if (open.length === 0) {
      return {
        checked: paper.checked + kraken.checked,
        filled: paper.filled + kraken.filled,
        resting: paper.resting + kraken.resting,
        cancelled: kraken.cancelled,
        unreadable: kraken.unreadable,
        notes: notes.length > 0 ? notes : ["No order to reconcile, on either book."],
      };
    }

    const stored = await loadCredentials(context.userId);
    if (!stored) {
      return {
        checked: 0,
        filled: 0,
        resting: 0,
        cancelled: 0,
        unreadable: open.length,
        notes: [...notes, "No trading credentials are stored, so the venue cannot be asked about the live orders."],
      };
    }

    let filled = paper.filled + kraken.filled;
    let resting = paper.resting + kraken.resting;
    let cancelled = kraken.cancelled;
    let unreadable = kraken.unreadable;

    for (const p of open) {
      const at = new Date().toISOString();
      const status = await orderStatus({
        creds: stored.creds,
        address: stored.address,
        orderId: p.order_id as string,
      });

      if (status.kind === "unreadable") {
        unreadable++;
        // Leave the state exactly as it was. Stamp only that it was asked.
        await supabaseAdmin
          .from("proposals")
          .update({ last_reconciled_at: at, venue_status: "unknown" })
          .eq("id", p.id);
        notes.push(`${p.question.slice(0, 60)}: the venue's answer could not be read — ${status.detail}`);
        continue;
      }

      const previouslyFilled = p.filled_size ?? 0;
      const nowFilled = status.filledShares;
      const priceCents = status.priceCents > 0 ? status.priceCents : p.limit_cents;
      const done = status.cancelled || nowFilled >= p.size;

      if (status.cancelled && nowFilled === 0) cancelled++;
      else if (done) filled++;
      else resting++;

      if (nowFilled !== previouslyFilled || done) {
        const outcome = (p.outcome === "no" ? "no" : "yes") as "yes" | "no";
        // Sellable mark: what the position could be closed at, not re-bought at.
        const markCents = p.token_id ? await liveSellCents(p.token_id, outcome) : null;

        // One settlement path for both books: the same journal entries, the
        // same fee, the same record.
        const { settleFill } = await import("@/lib/settle.server");
        await settleFill({
          proposal: {
            id: p.id,
            userId: context.userId,
            tempId: p.temp_id,
            question: p.question,
            venue: "polymarket",
            mode: "live",
            limitCents: p.limit_cents,
            size: p.size,
            reservedCents: null,
          },
          outcome,
          filledSize: nowFilled,
          priceCents,
          restingSize: done ? 0 : Math.max(0, p.size - nowFilled),
          simulated: false,
          markCents,
        });

        await supabaseAdmin
          .from("proposals")
          .update({ venue_status: status.venueStatus, last_reconciled_at: at })
          .eq("id", p.id);

        await supabaseAdmin.from("employment_events").insert(
          ledgerRow({
            userId: context.userId,
            event: proposalEvent({
              type: done && nowFilled > 0 ? "filled" : "resting",
              at: Date.now(),
              tempId: p.temp_id,
              proposalId: p.id,
              market: p.question,
              conditionId: p.condition_id,
              outcome,
              limitCents: p.limit_cents,
              shares: nowFilled,
              modelCents: p.model_cents,
              venueCents: p.venue_cents,
              edgePoints: p.edge_points,
              edgeFloorPoints: null,
              strategyId: p.strategy_id,
              ruleIndex: p.rule_index,
              detail: `the venue reports ${nowFilled} of ${p.size} matched at ${priceCents.toFixed(1)}c (${status.venueStatus})`,
            }),
          }),
        );
        notes.push(
          `${p.question.slice(0, 60)}: ${nowFilled} of ${p.size} filled at ${priceCents.toFixed(1)}c.`,
        );
      }
    }


    return { checked: open.length + paper.checked, filled, resting, cancelled, unreadable, notes };
  });

/**
 * Paper orders. There is no venue to ask, so the book is read instead: a
 * resting limit fills only if the ask has actually come down to it, and only
 * for the size the book is showing. Nothing is filled at the mid, and an
 * order whose market has expired unfilled simply expired — which is what
 * happens to most of them.
 */
interface PaperOrderRow {
  id: string;
  temp_id: number;
  question: string;
  outcome: string;
  token_id: string | null;
  condition_id: string | null;
  limit_cents: number;
  size: number;
  filled_size: number | null;
  avg_fill_cents: number | null;
  model_cents: number | null;
  venue_cents: number | null;
  edge_points: number | null;
  strategy_id: string | null;
  rule_index: number | null;
  expiry_at: string | null;
}

async function reconcilePaperOrders(
  userId: string,
  rows: readonly PaperOrderRow[],
): Promise<{ checked: number; filled: number; resting: number; notes: string[] }> {
  const notes: string[] = [];
  const outstanding = rows.filter((r) => (r.filled_size ?? 0) < r.size && r.token_id);
  if (outstanding.length === 0) return { checked: 0, filled: 0, resting: 0, notes };

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { clobBook, gammaMarketByCondition } = await import("@/lib/board.server");
  const { simulateFill } = await import("@/domain/paper-fill");
  const { ledgerRow, proposalEvent } = await import("@/lib/proposals.server");
  const { randomUUID } = await import("node:crypto");

  let filled = 0;
  let resting = 0;

  for (const p of outstanding) {
    const at = new Date().toISOString();
    const expiryMs = p.expiry_at ? Date.parse(p.expiry_at) : NaN;
    if (Number.isFinite(expiryMs) && Date.now() > expiryMs) {
      await supabaseAdmin
        .from("proposals")
        .update({ state: "expired", venue_status: "paper_expired", last_reconciled_at: at })
        .eq("id", p.id);
      notes.push(`${p.question.slice(0, 60)}: paper order expired unfilled at settlement.`);
      continue;
    }

    const read = await clobBook(p.token_id as string);
    if (!read.ok) {
      await supabaseAdmin
        .from("proposals")
        .update({ last_reconciled_at: at, venue_status: "paper_no_book" })
        .eq("id", p.id);
      notes.push(`${p.question.slice(0, 60)}: no readable book, so the paper order is left exactly as it was.`);
      continue;
    }
    const yes = p.outcome !== "no";
    const askCents = yes ? read.book.askCents : Math.round((100 - read.book.bidCents) * 10) / 10;
    const askShares = yes ? read.book.askShares : read.book.bidShares;
    const remaining = p.size - (p.filled_size ?? 0);

    const gamma = p.condition_id ? await gammaMarketByCondition(p.condition_id) : null;
    const fill = simulateFill({
      limitCents: p.limit_cents,
      shares: remaining,
      book: { askCents, askShares },
      orderMinSizeShares: gamma?.orderMinSize ?? null,
      tickCents: gamma?.tickCents ?? null,
    });

    if (fill.kind !== "filled") {
      resting++;
      await supabaseAdmin
        .from("proposals")
        .update({ state: "resting", last_reconciled_at: at, venue_status: "paper_resting" })
        .eq("id", p.id);
      continue;
    }

    const previous = p.filled_size ?? 0;
    const priceCents = fill.priceCents;
    const nowFilled = previous + fill.filledShares;
    const done = nowFilled >= p.size;
    // Blended cost: earlier fills happened at their own ask, not this one.
    const avg =
      previous > 0 && p.avg_fill_cents !== null
        ? Math.round(((previous * p.avg_fill_cents + fill.filledShares * priceCents) / nowFilled) * 10) / 10
        : priceCents;

    await supabaseAdmin
      .from("proposals")
      .update({
        state: done ? "filled" : "resting",
        filled_size: nowFilled,
        avg_fill_cents: avg,
        venue_status: done ? "paper_filled" : "paper_partial",
        last_reconciled_at: at,
      })
      .eq("id", p.id);

    await supabaseAdmin.from("employment_events").insert(
      ledgerRow({
        userId,
        event: {
          id: `ev-${randomUUID()}`,
          at: Date.now(),
          tempId: p.temp_id,
          type: "financial_result" as const,
          positionId: p.id,
          market: p.question,
          outcome: (p.outcome === "no" ? "no" : "yes") as "yes" | "no",
          shares: nowFilled,
          costCents: avg,
          markCents: yes ? read.book.midCents : Math.round((100 - read.book.midCents) * 10) / 10,
          settled: false,
          simulated: true,
        },
      }),
    );
    await supabaseAdmin.from("employment_events").insert(
      ledgerRow({
        userId,
        event: proposalEvent({
          type: done ? "filled" : "resting",
          at: Date.now(),
          tempId: p.temp_id,
          proposalId: p.id,
          market: p.question,
          conditionId: p.condition_id,
          outcome: p.outcome === "no" ? "no" : "yes",
          limitCents: p.limit_cents,
          shares: nowFilled,
          modelCents: p.model_cents,
          venueCents: p.venue_cents,
          edgePoints: p.edge_points,
          edgeFloorPoints: null,
          strategyId: p.strategy_id,
          ruleIndex: p.rule_index,
          detail: `paper: ${fill.detail}`,
        }),
      }),
    );
    filled++;
    notes.push(`${p.question.slice(0, 60)}: paper — ${fill.detail}.`);
  }

  return { checked: outstanding.length, filled, resting, notes };
}

export const reconcilePositions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<PositionReconciliation> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { gammaMarketByCondition, liveSellCents } = await import("@/lib/board.server");
    const { ledgerRow } = await import("@/lib/proposals.server");
    const { randomUUID } = await import("node:crypto");

    const notes: string[] = [];
    const { data: rows } = await supabaseAdmin
      .from("proposals")
      .select("*")
      .eq("user_id", context.userId)
      .in("state", ["filled", "placed", "resting"]);

    const positions = (rows ?? []).filter((r) => (r.filled_size ?? 0) > 0);
    if (positions.length === 0) {
      return { checked: 0, settled: 0, marked: 0, unreadable: 0, notes: ["No filled position to value."] };
    }

    // Already-settled positions are not touched again.
    const { data: events } = await supabaseAdmin
      .from("employment_events")
      .select("payload")
      .eq("user_id", context.userId)
      .eq("type", "financial_result");
    const settledIds = new Set<string>();
    for (const e of events ?? []) {
      const payload = e.payload as { positionId?: string; settled?: boolean };
      if (payload?.settled === true && payload.positionId) settledIds.add(payload.positionId);
    }

    let settled = 0;
    let marked = 0;
    let unreadable = 0;

    for (const p of positions) {
      if (settledIds.has(p.id)) continue;
      const shares = p.filled_size ?? 0;
      const costCents = p.avg_fill_cents ?? p.limit_cents;
      const outcome: "yes" | "no" = p.outcome === "no" ? "no" : "yes";

      const market = p.condition_id ? await gammaMarketByCondition(p.condition_id) : null;
      let markCents: number | null = null;
      let isSettled = false;

      if (market?.closed === true) {
        const resolved = readResolution(market.outcomes, market.outcomePrices, outcome);
        if (resolved === null) {
          unreadable++;
          notes.push(
            `${p.question.slice(0, 60)}: the market has closed but its resolution is not readable yet — the position is left open.`,
          );
        } else {
          // A share pays $1 on the winning outcome and nothing on the other.
          markCents = resolved ? 100 : 0;
          isSettled = true;
        }
      }

      if (!isSettled) {
        markCents = p.token_id ? await liveSellCents(p.token_id, outcome) : null;
        if (markCents === null) {
          unreadable++;
          notes.push(`${p.question.slice(0, 60)}: no usable price, so this position is excluded from the valuation.`);
        }
      }

      await supabaseAdmin.from("employment_events").insert(
        ledgerRow({
          userId: context.userId,
          event: {
            id: `ev-${randomUUID()}`,
            at: Date.now(),
            tempId: p.temp_id,
            type: "financial_result",
            positionId: p.id,
            market: p.question,
            outcome,
            shares,
            costCents,
            markCents,
            settled: isSettled,
            simulated: p.mode !== "live",
          },
        }),
      );
      if (isSettled) {
        settled++;
        notes.push(
          `${p.question.slice(0, 60)}: settled — ${outcome.toUpperCase()} paid ${markCents === 100 ? "$1.00" : "$0.00"} a share.`,
        );
      } else if (markCents !== null) {
        marked++;
      }
    }

    return { checked: positions.length, settled, marked, unreadable, notes };
  });

/**
 * True when the holder's outcome won, false when it lost, null when the venue's
 * answer is not clean enough to act on. Never a guess.
 */
function readResolution(
  outcomes: readonly string[] | null,
  prices: readonly string[] | null,
  outcome: "yes" | "no",
): boolean | null {
  if (!outcomes || !prices || outcomes.length !== prices.length || outcomes.length === 0) return null;
  const index = outcomes.findIndex((o) => o.toLowerCase() === outcome);
  if (index < 0) return null;
  const values = prices.map((p) => Number(p));
  if (values.some((v) => !Number.isFinite(v))) return null;
  const isOneOrZero = values.every((v) => v === 0 || v === 1);
  if (!isOneOrZero) return null;
  if (values.filter((v) => v === 1).length !== 1) return null;
  return values[index] === 1;
}

/* --------------------------------------------------------------- exposure */

export interface ExposureLine {
  readonly key: string;
  readonly label: string;
  /** Cents committed on filled shares — actually owned. */
  readonly ownedCents: number;
  /** Cents committed to orders resting at the venue, unfilled. */
  readonly restingCents: number;
}

export interface ExposureSummary {
  readonly bySymbol: readonly ExposureLine[];
  readonly byBucket: readonly ExposureLine[];
}

/** What is committed, by symbol and by (symbol, expiry) bucket. */
export const exposureSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ExposureSummary> => {
    const { bucketLabel } = await import("@/domain/desk-run");
    const { data } = await context.supabase
      .from("proposals")
      .select("state,symbol,bucket,limit_cents,size,filled_size,avg_fill_cents")
      .in("state", ["approved", "placing", "placed", "resting", "filled"]);

    const symbols = new Map<string, ExposureLine>();
    const buckets = new Map<string, ExposureLine>();
    const add = (
      map: Map<string, ExposureLine>,
      key: string,
      label: string,
      owned: number,
      resting: number,
    ) => {
      const prev = map.get(key) ?? { key, label, ownedCents: 0, restingCents: 0 };
      map.set(key, {
        key,
        label,
        ownedCents: prev.ownedCents + owned,
        restingCents: prev.restingCents + resting,
      });
    };

    for (const r of data ?? []) {
      const filled = r.filled_size ?? 0;
      const owned = filled * (r.avg_fill_cents ?? r.limit_cents);
      const resting = Math.max(0, r.size - filled) * r.limit_cents;
      if (r.symbol) add(symbols, r.symbol, r.symbol, owned, resting);
      if (r.bucket) add(buckets, r.bucket, bucketLabel(r.bucket), owned, resting);
    }

    const sort = (m: Map<string, ExposureLine>) =>
      [...m.values()].sort(
        (a, b) => b.ownedCents + b.restingCents - (a.ownedCents + a.restingCents),
      );
    return { bySymbol: sort(symbols), byBucket: sort(buckets) };
  });


/* ------------------------------------------------------------------ Kraken */

interface KrakenReconciliation {
  checked: number;
  filled: number;
  resting: number;
  cancelled: number;
  unreadable: number;
  notes: string[];
}

/**
 * Kraken orders, reconciled through QueryOrders and matched by the `userref`
 * stamped on the order. The financial result is written on the venue's own
 * average price, never on submission.
 */
async function reconcileKrakenOrders(
  userId: string,
  rows: readonly Record<string, unknown>[],
): Promise<KrakenReconciliation> {
  const out: KrakenReconciliation = { checked: 0, filled: 0, resting: 0, cancelled: 0, unreadable: 0, notes: [] };
  if (rows.length === 0) return out;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { queryOrder } = await import("@/lib/kraken.server");
  const { ledgerRow, financialResultRow, proposalEvent } = await import("@/lib/proposals.server");

  const account = await loadKraken(userId);
  if (!account || account.key === null) {
    out.unreadable = rows.length;
    out.notes.push("Kraken is not configured, so its open orders could not be read.");
    return out;
  }

  for (const row of rows) {
    const id = row["id"] as string;
    const txid = (row["venue_order_id"] ?? row["order_id"]) as string | null;
    const question = (row["question"] as string) ?? "a Kraken order";
    out.checked += 1;
    if (!txid) {
      out.unreadable += 1;
      continue;
    }

    let state: Awaited<ReturnType<typeof queryOrder>>;
    try {
      state = await queryOrder(txid, account.key);
    } catch {
      state = null;
    }
    if (state === null) {
      out.unreadable += 1;
      await supabaseAdmin
        .from("proposals")
        .update({ last_reconciled_at: new Date().toISOString(), venue_status: "unknown" })
        .eq("id", id);
      out.notes.push(`${question.slice(0, 60)}: Kraken's answer could not be read, so nothing was changed.`);
      continue;
    }

    const previous = Number(row["filled_size"] ?? 0);
    const executed = state.volumeExecuted;
    const priceCents = state.averagePrice === null ? null : state.averagePrice * 100;
    const closed = state.status === "closed";
    const cancelled = state.status === "canceled" || state.status === "expired";
    const nextState = closed ? "filled" : cancelled ? (executed > 0 ? "filled" : "failed") : "resting";

    if (cancelled && executed === 0) out.cancelled += 1;
    else if (nextState === "filled") out.filled += 1;
    else out.resting += 1;

    if (executed !== previous || closed || cancelled) {
      // Kraken reports the fee it actually charged; it is never assumed away.
      const { settleFill } = await import("@/lib/settle.server");
      // A spot position is marked at what it could be sold for: the bid.
      let markCents: number | null = priceCents;
      try {
        const { spotMarkCents } = await import("@/lib/kraken-board.server");
        markCents = await spotMarkCents((row["pair"] as string | null) ?? "");
      } catch {
        markCents = priceCents;
      }
      await settleFill({
        proposal: {
          id,
          userId,
          tempId: row["temp_id"] as number,
          question,
          venue: "kraken",
          mode: "live",
          limitCents: Number(row["limit_cents"] ?? 0),
          size: Number(row["size"] ?? 0),
          reservedCents: null,
        },
        outcome: null,
        filledSize: executed,
        priceCents: priceCents ?? Number(row["limit_cents"] ?? 0),
        restingSize: closed || cancelled ? 0 : Math.max(0, Number(row["size"] ?? 0) - executed),
        simulated: false,
        venueFeeCents: state.feeQuote > 0 ? state.feeQuote * 100 : null,
        markCents,
      });

      await supabaseAdmin
        .from("proposals")
        .update({
          state: nextState,
          venue_status: state.status,
          last_reconciled_at: new Date().toISOString(),
        })
        .eq("id", id);
    }

    if (executed > 0 && executed !== previous && priceCents !== null) {
      await supabaseAdmin.from("employment_events").insert([
        ledgerRow({
          userId,
          event: proposalEvent({
            type: "placed",
            at: Date.now(),
            tempId: row["temp_id"] as number,
            proposalId: id,
            market: question,
            conditionId: null,
            outcome: null,
            limitCents: Number(row["limit_cents"] ?? 0),
            shares: executed,
            modelCents: (row["model_cents"] as number | null) ?? null,
            venueCents: priceCents,
            edgePoints: (row["edge_points"] as number | null) ?? null,
            edgeFloorPoints: null,
            strategyId: (row["strategy_id"] as string | null) ?? null,
            ruleIndex: (row["rule_index"] as number | null) ?? null,
            detail: `Kraken reports ${executed} filled at ${(priceCents / 100).toFixed(2)}, fee ${state.feeQuote.toFixed(4)}`,
          }),
        }),
      ]);
    }

  }

  return out;
}
