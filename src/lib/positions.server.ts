import { decideExit, decideRuleExit, decideShortExit, isRuleExitParams, capSellQty, positionExitPlan, ruleExitParamsOf, type PositionState } from "@/domain/exits";
import { readPullbackParams } from "@/domain/pullback";
import type { Candle } from "@/domain/indicators";
import type { VenueExitAdapter } from "@/domain/venue";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { decideHedgeExit, isHedgeExitParams, partialFillStep, revalidateFill } from "@/domain/hedge-point";

/**
 * The exits engine. The ONLY path that sells, and it only sells to close or
 * trim a position this app opened: every quantity is capped at the
 * position's remaining_qty (and a database trigger refuses a row that goes
 * below zero or above opened_qty). It never reads the trading state: the
 * kill switch blocks entries, never protective exits.
 *
 * Run by the per-minute reconcile cron for every holder with an open
 * position, live or paper.
 */

type Row = {
  id: string;
  user_id: string;
  temp_id: number;
  proposal_id: string | null;
  venue: string;
  mode: string;
  pair: string;
  symbol: string;
  status: string;
  opened_qty: number;
  remaining_qty: number;
  entry_price: number | null;
  initial_stop: number;
  stop_price: number;
  target_price: number | null;
  last_breakout_high: number | null;
  trims_done: number;
  params: unknown;
  protective_order_id: string | null;
  exit_seq: number;
  realised_usd: number;
  strategy_id: string | null;
  opened_at: string | null;
  side: string;
};

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

async function exitsFor(venue: string): Promise<VenueExitAdapter> {
  if (venue === "kraken") return (await import("@/lib/kraken-exits.server")).krakenExits;
  return (await import("@/lib/robinhood-exits.server")).robinhoodExits;
}

/** Candles always come from Kraken public data (the robinhood skeleton has none yet). */
async function candlesFor(pair: string, minutes: number): Promise<Candle[]> {
  const { krakenExits } = await import("@/lib/kraken-exits.server");
  const r = await krakenExits.ohlc(pair, minutes);
  return r.ok ? [...r.value] : [];
}

function clientRef(positionId: string, step: number): number {
  let h = 0;
  for (const ch of positionId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ((h % 1_000_000) * 1000 + (step % 1000)) % 2_000_000_000;
}

async function note(id: string, text: string, extra: Record<string, unknown> = {}) {
  const d = await db();
  await d.from("positions").update({ last_note: text.slice(0, 400), last_evaluated_at: new Date().toISOString(), ...extra } as never).eq("id", id);
}

/** Pending entries whose buy has filled become open positions; live Kraken gets a native stop. */
export async function activateFilled(userId: string): Promise<string[]> {
  const d = await db();
  const notes: string[] = [];
  const { data: pending } = await d.from("positions").select("*").eq("user_id", userId).eq("status", "pending_entry");
  for (const p of (pending ?? []) as unknown as Row[]) {
    if (!p.proposal_id) continue;
    const { data: prop } = await d.from("proposals").select("state,filled_size,avg_fill_cents,decided_at").eq("id", p.proposal_id).maybeSingle();
    if (!prop) continue;
    if (["rejected", "expired", "failed", "cancelled", "stale_price", "cap_refused"].includes(prop.state) && !(Number(prop.filled_size) > 0)) {
      await d.from("positions").update({ status: "cancelled", close_reason: `entry ${prop.state}` }).eq("id", p.id);
      continue;
    }
    const qty = Number(prop.filled_size ?? 0);
    if (!(qty > 0) || prop.avg_fill_cents === null) continue;
    const hedge = isHedgeExitParams(p.params) ? p.params : null;
    // Wait for the whole buy before protecting it; The Hedge Point protects a partial fill immediately.
    if (prop.state !== "filled" && !(hedge && prop.state === "resting")) continue;
    const entry = Number(prop.avg_fill_cents) / 100;
    // A rule's stop and take-profit follow the real fill, not the limit price.
    const plan = isRuleExitParams(p.params) ? positionExitPlan(p.params, entry) : null;
    const stop = plan ? plan.stop : Number(p.stop_price);
    let target = plan ? plan.target : p.target_price;
    // The Hedge Point: R, target and the opposing-level test are rechecked from the real fill.
    let hedgeParams: Record<string, unknown> | null = null;
    if (hedge) {
      const re = revalidateFill({ side: hedge.side, fill: entry, stop, params: hedge.params, levels: hedge.levels.map((price) => ({ price, kind: "level" })), ownLevel: hedge.signal_level });
      if (re.ok) target = re.target;
      hedgeParams = re.ok ? { ...hedge, r: re.r, first_target: re.first, revalidation: "ok" } : { ...hedge, revalidation: "failed", revalidation_note: re.reason };
    }
    const { data: claimed } = await d
      .from("positions")
      .update({
        status: "open", opened_qty: qty, remaining_qty: qty, entry_price: entry, opened_at: new Date().toISOString(),
        ...(plan ? { stop_price: stop, initial_stop: stop, target_price: target } : {}),
        ...(hedgeParams ? { target_price: target, params: hedgeParams as never } : {}),
      })
      .eq("id", p.id)
      .eq("status", "pending_entry")
      .select("id");
    if (!claimed || claimed.length === 0) continue;
    notes.push(`${p.pair}: position opened, ${qty} at ${entry}, stop ${stop}${target === null ? "" : `, take-profit ${target}`}`);
    if (p.mode === "live") await replaceProtectiveStop({ ...p, opened_qty: qty, remaining_qty: qty, entry_price: entry, stop_price: stop, target_price: target }, stop, qty);
  }
  notes.push(...(await topUpPartialFills(userId)));
  return notes;
}

/**
 * The Hedge Point opens on a partial fill; as more of the buy fills, the
 * position grows and the native stop is replaced to cover all of it at once.
 */
async function topUpPartialFills(userId: string): Promise<string[]> {
  const d = await db();
  const notes: string[] = [];
  const { data: open } = await d.from("positions").select("*").eq("user_id", userId).eq("status", "open").eq("mode", "live");
  for (const p of (open ?? []) as unknown as Row[]) {
    if (!isHedgeExitParams(p.params) || !p.proposal_id) continue;
    const { data: prop } = await d.from("proposals").select("state,filled_size").eq("id", p.proposal_id).maybeSingle();
    if (!prop) continue;
    const step = partialFillStep({ filledQty: Number(prop.filled_size ?? 0), protectedQty: Number(p.opened_qty) });
    if (!step.protect) continue;
    const delta = step.qty - Number(p.opened_qty);
    const remaining = Number(p.remaining_qty) + delta;
    const { data: claimed } = await d.from("positions").update({ opened_qty: step.qty, remaining_qty: remaining }).eq("id", p.id).eq("opened_qty", p.opened_qty).select("id");
    if (!claimed || claimed.length === 0) continue;
    await replaceProtectiveStop({ ...p, opened_qty: step.qty, remaining_qty: remaining }, Number(p.stop_price), remaining);
    notes.push(`${p.pair}: partial fill grew to ${step.qty}; stop now covers ${remaining}`);
  }
  return notes;
}

/** Cancel the old native stop (if any) and place a new one for `qty` at `stop`. */
async function replaceProtectiveStop(p: Row, stop: number, qty: number): Promise<void> {
  const venue = await exitsFor(p.venue);
  if (p.protective_order_id) {
    const c = await venue.cancelOrder(p.user_id, p.protective_order_id).catch((e) => ({ ok: false as const, configured: true, reason: String(e) }));
    if (!c.ok) await note(p.id, `old protective stop not cancelled: ${c.reason}`);
  }
  if (!(qty > 0)) {
    await note(p.id, "no quantity left to protect", { protective_order_id: null, protective_qty: null, protective_price: null });
    return;
  }
  if (!(stop > 0)) {
    // A rule with a take-profit but no stop: nothing to protect at the venue.
    await note(p.id, "no stop on this rule; exits are managed each minute", { protective_order_id: null, protective_qty: null, protective_price: null });
    return;
  }
  const placed = await venue
    .placeStop(p.user_id, { symbol: p.pair, volume: capSellQty(qty, p.remaining_qty), stopPrice: stop, clientRef: clientRef(p.id, 900 + p.exit_seq) })
    .catch((e) => ({ ok: false as const, configured: true, reason: e instanceof Error ? e.message : String(e) }));
  if (placed.ok) {
    await note(p.id, `protective stop at ${stop} for ${qty}`, { protective_order_id: placed.value.orderId, protective_qty: qty, protective_price: stop });
  } else {
    // The managed stop in the cron still protects the position.
    await note(p.id, `native stop not placed (${placed.reason}); the per-minute check still enforces the stop`, { protective_order_id: null });
  }
}

/** RSI(14) of closed hourly candles, only when the rule sells on RSI. null = not read: it never sells. */
async function hourlyRsi(
  pair: string,
  params: { rsi_sell_above?: number | null; rsi_period?: number | null; rsi_interval_minutes?: number | null },
  now: number,
): Promise<number | null> {
  if (params.rsi_sell_above === null || params.rsi_sell_above === undefined) return null;
  try {
    const interval = params.rsi_interval_minutes ?? 60;
    const closed = (await candlesFor(pair, interval)).filter((c) => c.t + interval * 60_000 <= now);
    const { rsi } = await import("@/domain/indicators");
    const { RSI_PERIOD } = await import("@/domain/strategy");
    return rsi(closed.map((c) => c.c), params.rsi_period ?? RSI_PERIOD);
  } catch {
    return null;
  }
}

export interface ManageResult {
  readonly evaluated: number;
  readonly exits: number;
  readonly notes: readonly string[];
}

/** Evaluate every open position of one holder. Idempotent: each exit claims exit_seq first. */
export async function managePositionsFor(userId: string, now = Date.now()): Promise<ManageResult> {
  const notes = await activateFilled(userId);
  const d = await db();
  const { data: open } = await d.from("positions").select("*").eq("user_id", userId).eq("status", "open");
  let evaluated = 0;
  let exits = 0;
  for (const p of (open ?? []) as unknown as Row[]) {
    evaluated += 1;
    try {
      const hedgePlan = isHedgeExitParams(p.params) ? p.params : null;
      const ruleExits = isRuleExitParams(p.params) ? p.params : null;
      const params = readPullbackParams(p.params);
      const timeframe = hedgePlan ? 1 : ruleExits ? ruleExits.timeframe_minutes : params.timeframe_minutes;
      const candles = await candlesFor(p.pair, timeframe);
      // Decide on closed candles only.
      const closed = candles.filter((c) => c.t + timeframe * 60_000 <= now);
      const state: PositionState = {
        openedQty: Number(p.opened_qty),
        remainingQty: Number(p.remaining_qty),
        entry: Number(p.entry_price ?? 0),
        stop: Number(p.stop_price),
        target: p.target_price === null ? null : Number(p.target_price),
        lastBreakoutHigh: p.last_breakout_high === null ? null : Number(p.last_breakout_high),
        trimsDone: p.trims_done,
        openedAt: p.opened_at ? Date.parse(p.opened_at) : now,
      };
      const orderMin = p.venue === "kraken" ? await (await import("@/lib/kraken-exits.server")).krakenOrderMin(p.pair) : 0;
      const isShort = p.side === "short";
      let exitRsi: number | null = null;
      if (isShort && p.mode !== "paper") {
        // Never reached: a database check refuses a live short. Refuse here too.
        await note(p.id, "a short can only be paper; this position is left alone");
        continue;
      }
      // A user strategy's own exit columns, the Pullback exits, or the mirrored
      // paper-short exits: one engine either way.
      const action = hedgePlan
        // The Hedge Point: only the plan stored at entry, never the options feed.
        ? decideHedgeExit({ plan: hedgePlan, position: state, candles: closed, now, orderMin })
        : isShort
        ? decideShortExit({ position: state, candles: closed, params: ruleExits ?? ruleExitParamsOf({ stop_loss_pct: null, take_profit_pct: null, trailing_stop_pct: null, max_hold_hours: null }, null), now, feeRate: DEFAULT_TAKER_RATE })
        : ruleExits
          ? decideRuleExit({ position: state, candles: closed, params: ruleExits, now, rsi: (exitRsi = await hourlyRsi(p.pair, ruleExits, now)), feeRate: DEFAULT_TAKER_RATE })
          : decideExit({ position: state, candles: closed, params, orderMin, now, feeRate: DEFAULT_TAKER_RATE });
      if (action.kind === "hold") {
        await note(p.id, action.detail);
        continue;
      }
      // Claim this step: a second cron run racing on the same position loses here.
      const step = p.exit_seq + 1;
      const { data: claimed } = await d.from("positions").update({ exit_seq: step }).eq("id", p.id).eq("exit_seq", p.exit_seq).select("id");
      if (!claimed || claimed.length === 0) continue;
      const row = { ...p, exit_seq: step };

      if (action.kind === "raise_stop") {
        await d.from("positions").update({ stop_price: action.newStop, last_breakout_high: action.newBreakoutHigh }).eq("id", p.id);
        if (p.mode === "live" && action.newStop !== state.stop) await replaceProtectiveStop(row, action.newStop, state.remainingQty);
        await note(p.id, action.detail);
        notes.push(`${p.pair}: ${action.detail}`);
        continue;
      }

      const qty = capSellQty(action.qty, state.remainingQty);
      if (!(qty > 0)) continue;
      const last = closed.at(-1);
      const actionPrice = (action as { price?: number }).price;
      const price = actionPrice !== undefined
        ? actionPrice
        : action.kind === "sell_all" && action.reason === "stop"
          ? state.stop
          : action.kind === "sell_all" && action.reason === "target" && state.target !== null
            ? state.target
            : last?.c ?? null;
      const sold = isShort ? await coverPaperShort(row, qty, price, now) : await sell(row, qty, price, now, action.kind === "trim" ? "trim" : action.reason);
      if (!sold.ok) {
        await note(p.id, `exit not placed: ${sold.reason}`);
        notes.push(`${p.pair}: exit not placed: ${sold.reason}`);
        continue;
      }
      exits += 1;
      const remaining = Math.max(0, state.remainingQty - qty);
      const realised = sold.notionalUsd === null
        ? 0
        : isShort
          ? qty * state.entry - sold.notionalUsd - (sold.feeUsd ?? 0)
          : sold.notionalUsd - qty * state.entry - (sold.feeUsd ?? 0);
      {
        // The exit snapshot: price, reason, RSI if read, and the outcome when it closes.
        const reason = action.kind === "trim" ? "trim" : action.reason;
        const totalRealised = Number(p.realised_usd) + realised;
        const cost = state.openedQty * state.entry;
        const { recordExitFeatures } = await import("@/lib/trade-features.server");
        await recordExitFeatures({
          userId, positionId: p.id, strategyId: p.strategy_id, tempId: p.temp_id, venue: p.venue, mode: p.mode, pair: p.pair,
          side: isShort ? "short" : "long", seq: step,
          features: {
            price, reason, qty, remaining_qty: remaining, entry: state.entry, stop: state.stop, target: state.target,
            rsi: exitRsi, fee_rate: DEFAULT_TAKER_RATE, timeframe_minutes: timeframe, detail: action.detail,
          },
          outcome: {
            pnl_usd: sold.notionalUsd === null ? null : Math.round(totalRealised * 100) / 100,
            pnl_pct: sold.notionalUsd === null || !(cost > 0) ? null : Math.round((totalRealised / cost) * 10_000) / 100,
            hold_hours: Math.round(((now - state.openedAt) / 3_600_000) * 100) / 100,
            exit_reason: reason,
            closed: remaining <= 0 && action.kind !== "trim",
          },
        });
      }
      if (action.kind === "trim") {
        await d
          .from("positions")
          .update({ remaining_qty: remaining, trims_done: p.trims_done + 1, stop_price: action.newStop, last_breakout_high: action.newBreakoutHigh, realised_usd: Number(p.realised_usd) + realised })
          .eq("id", p.id);
        if (p.mode === "live") await replaceProtectiveStop({ ...row, remaining_qty: remaining }, action.newStop, remaining);
        await note(p.id, action.detail);
      } else {
        await d
          .from("positions")
          .update({ remaining_qty: remaining, status: remaining > 0 ? "open" : "closed", closed_at: remaining > 0 ? null : new Date(now).toISOString(), close_reason: action.reason, realised_usd: Number(p.realised_usd) + realised })
          .eq("id", p.id);
        await note(p.id, action.detail);
      }
      notes.push(`${p.pair}: ${action.detail}`);
    } catch (e) {
      await note(p.id, `evaluation failed: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  return { evaluated, exits, notes };
}

/**
 * Buy back (cover) `qty` of a PAPER short. Never touches a venue: only the
 * paper module, which imports no order or key code. A live short cannot
 * exist (database check), and this refuses one anyway.
 */
async function coverPaperShort(p: Row, qty: number, price: number | null, now: number): Promise<{ ok: true; notionalUsd: number | null; feeUsd: number | null } | { ok: false; reason: string }> {
  if (p.mode !== "paper" || p.side !== "short") return { ok: false, reason: "only a paper short can be covered" };
  const capped = capSellQty(qty, Number(p.remaining_qty));
  if (!(capped > 0)) return { ok: false, reason: "nothing left to cover" };
  if (price === null) return { ok: false, reason: "no price to fill the paper cover at" };
  const { simulatePaperCover } = await import("@/lib/paper.server");
  const r = await simulatePaperCover({
    userId: p.user_id, tempId: p.temp_id, positionId: p.id, step: p.exit_seq,
    venue: p.venue === "robinhood" ? "robinhood" : "kraken", pair: p.pair, price, volume: capped, slippageBps: 10, now,
  });
  return { ok: true, notionalUsd: r.notionalUsd, feeUsd: r.feeUsd };
}

/** Sell `qty` (already capped) of one position. Live cancels the native stop first. */
async function sell(p: Row, qty: number, price: number | null, now: number, reason: import("@/domain/push-message").ExitReason = null): Promise<{ ok: true; notionalUsd: number | null; feeUsd: number | null } | { ok: false; reason: string }> {
  const capped = capSellQty(qty, Number(p.remaining_qty));
  if (!(capped > 0)) return { ok: false, reason: "nothing left to sell" };
  if (p.mode === "paper") {
    if (price === null) return { ok: false, reason: "no price to fill the paper exit at" };
    const params = readPullbackParams(p.params);
    void params;
    const { simulatePaperSell } = await import("@/lib/paper.server");
    const r = await simulatePaperSell({
      userId: p.user_id, tempId: p.temp_id, positionId: p.id, step: p.exit_seq,
      venue: p.venue === "robinhood" ? "robinhood" : "kraken", pair: p.pair, price, volume: capped, slippageBps: 10, now,
    });
    return { ok: true, notionalUsd: r.notionalUsd, feeUsd: r.feeUsd };
  }
  const venue = await exitsFor(p.venue);
  if (p.protective_order_id) {
    const c = await venue.cancelOrder(p.user_id, p.protective_order_id).catch((e) => ({ ok: false as const, configured: true, reason: String(e) }));
    if (!c.ok && !/Unknown order|already/i.test(c.reason)) return { ok: false, reason: `protective stop could not be cancelled first: ${c.reason}` };
    await (await db()).from("positions").update({ protective_order_id: null }).eq("id", p.id);
  }
  const placed = await venue.placeSell(p.user_id, { symbol: p.pair, volume: capped, ordertype: "market", limitPrice: null, clientRef: clientRef(p.id, p.exit_seq) });
  if (!placed.ok) return { ok: false, reason: placed.reason };
  // Record what Kraken reports for the sell; FIFO realised P&L comes from these fills.
  if (p.venue === "kraken") {
    try {
      const { loadKraken } = await import("@/lib/kraken-credentials.server");
      const stored = await loadKraken(p.user_id);
      if (stored?.key) {
        const { captureKrakenFills } = await import("@/lib/kraken-fills.server");
        await captureKrakenFills({ userId: p.user_id, tempId: p.temp_id, txid: placed.value.orderId, key: stored.key, exitReason: reason });
      }
    } catch {
      // Picked up by the next reconcile pass.
    }
  }
  const est = price === null ? null : price * capped;
  return { ok: true, notionalUsd: est, feeUsd: est === null ? null : est * DEFAULT_TAKER_RATE };
}

/** Holders with something for the exits engine to look at. */
export async function holdersWithPositions(): Promise<string[]> {
  const d = await db();
  const { data } = await d.from("positions").select("user_id").in("status", ["pending_entry", "open"]).limit(5000);
  return [...new Set((data ?? []).map((r) => r.user_id))];
}

/** Created at proposal time (live) so the fill can open it with its stop and target. */
export async function createPendingPosition(args: {
  userId: string; tempId: number; proposalId: string; strategyId: string; venue: string; mode: "live" | "paper";
  pair: string; symbol: string; stop: number; target: number | null; breakoutHigh: number | null; params: unknown;
  openNow?: { qty: number; entry: number };
  /** "short" only for PAPER shorts; the database refuses a live short. */
  side?: "long" | "short";
  /** Every indicator and threshold used for this entry, stored to trade_features. */
  features?: import("@/domain/trade-features").EntryFeatures;
  /** The strategy parameters in force, stored with the snapshot. */
  strategyParams?: unknown;
}): Promise<void> {
  if (args.side === "short" && args.mode !== "paper") throw new Error("a short can only be paper");
  const d = await db();
  const { data: inserted, error } = await d.from("positions").insert({
    user_id: args.userId,
    temp_id: args.tempId,
    proposal_id: args.proposalId,
    strategy_id: args.strategyId,
    venue: args.venue,
    mode: args.mode,
    pair: args.pair,
    symbol: args.symbol,
    status: args.openNow ? "open" : "pending_entry",
    opened_qty: args.openNow?.qty ?? 0,
    remaining_qty: args.openNow?.qty ?? 0,
    entry_price: args.openNow?.entry ?? null,
    opened_at: args.openNow ? new Date().toISOString() : null,
    initial_stop: args.stop,
    stop_price: args.stop,
    target_price: args.target,
    last_breakout_high: args.breakoutHigh,
    params: args.params as never,
    side: args.side ?? "long",
  }).select("id").single();
  if (error) throw new Error(error.message);
  if (args.features && inserted) {
    const { recordEntryFeatures } = await import("@/lib/trade-features.server");
    await recordEntryFeatures({
      userId: args.userId, positionId: inserted.id, strategyId: args.strategyId, tempId: args.tempId, venue: args.venue,
      mode: args.mode, pair: args.pair, side: args.side ?? "long", features: args.features, params: args.strategyParams ?? args.params,
    });
  }
}
