import { canProtectEntryFill } from "@/domain/entry-fill-protection";
import { decideExit, decideRuleExit, decideShortExit, isRuleExitParams, trailingLive, type RuleExitParams, capSellQty, positionExitPlan, ruleExitParamsOf, type PositionState } from "@/domain/exits";
import { readPullbackParams } from "@/domain/pullback";
import type { Candle } from "@/domain/indicators";
import type { VenueExitAdapter } from "@/domain/venue";
import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { decideHedgeExit, isHedgeExitParams, partialFillStep, revalidateFill } from "@/domain/hedge-point";
import { mayAttempt, nextFailure, protectiveStopOutcome, refGroupOf, sizeExitSell } from "@/domain/exit-guard";
import { nativeTrailingPct, positionStopProblem } from "@/domain/stop-required";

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
  exit_failures?: number;
  exit_last_error?: string | null;
  exit_retry_at?: string | null;
  exit_alerted_at?: string | null;
  protection_failures?: number;
  protection_error?: string | null;
  protection_retry_at?: string | null;
  protection_alerted_at?: string | null;
};

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16);
const venueName = (v: string) => (v === "kraken" ? "Kraken" : v === "robinhood" ? "Robinhood" : v);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Kraken refused AddOrder: /, "");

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
    // Every live Kraken partial buy needs protection, not just The Hedge Point.
    if (!canProtectEntryFill({ mode: p.mode, venue: p.venue, state: prop.state, filledQty: qty, hedge: Boolean(hedge) })) continue;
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
 * Live Kraken and Hedge Point entries open on partial fills; as more fills, the
 * position grows and the native stop is replaced to cover all of it at once.
 */
async function topUpPartialFills(userId: string): Promise<string[]> {
  const d = await db();
  const notes: string[] = [];
  const { data: open } = await d.from("positions").select("*").eq("user_id", userId).eq("status", "open").eq("mode", "live");
  for (const p of (open ?? []) as unknown as Row[]) {
    if (!p.proposal_id || (p.venue !== "kraken" && !isHedgeExitParams(p.params))) continue;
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

/**
 * Cancel the old native stop (if any) and place a new one for `qty` at `stop`,
 * sized to what the venue really holds (rounded down to the lot). A failure
 * marks the position UNPROTECTED, alerts the holder once per streak, and is
 * retried with back-off; the per-minute check still enforces the stop.
 */
async function replaceProtectiveStop(p: Row, stop: number, qty: number, now = Date.now()): Promise<void> {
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
    // Every trade needs a stop: a position without one is UNPROTECTED and alerted.
    await protectionFailure(p, "this position has no stop price, so no native stop can be placed", now);
    return;
  }
  const trailingPct = venueTrailingPct(p);
  const afterR = isRuleExitParams(p.params) && p.params.trail_start_after_r === true && trailingPct !== null;
  let volume = capSellQty(qty, p.remaining_qty);
  if (venue.sellable) {
    const s = await venue.sellable(p.user_id, p.pair).catch(() => null);
    if (s?.ok) {
      const sized = sizeExitSell({ remainingQty: volume, availableBase: s.value.free, lotDecimals: s.value.lotDecimals, orderMin: s.value.orderMin, costMin: s.value.costMin, price: stop, base: s.value.base, venueName: venueName(p.venue) });
      if (!sized.ok) {
        await protectionFailure(p, `native stop not placed: ${sized.detail}`, now);
        return;
      }
      volume = sized.volume;
    }
  }
  const placed = await venue
    .placeStop(p.user_id, { symbol: p.pair, volume, stopPrice: stop, trailingPct, clientRef: clientRef(p.id, 900 + (p.exit_seq % 100)) })
    .catch((e) => ({ ok: false as const, configured: true, reason: errText(e) }));
  if (!placed.ok && afterR) {
    // The +1R trailing stop failed: alert, and keep the stationary stop natively.
    const fallback = await venue
      .placeStop(p.user_id, { symbol: p.pair, volume, stopPrice: stop, trailingPct: null, clientRef: clientRef(p.id, 950 + (p.exit_seq % 50)) })
      .catch((e) => ({ ok: false as const, configured: true, reason: errText(e) }));
    const { alertHolder } = await import("@/lib/exit-alerts.server");
    await alertHolder({ userId: p.user_id, positionId: p.id, tempId: p.temp_id, pair: p.pair, venue: p.venue, kind: "protection", error: `the native trailing stop at +1R was not placed (${placed.reason}); the stop at ${stop} is kept`, failures: 1 }).catch(() => undefined);
    if (!fallback.ok) {
      await protectionFailure(p, `native trailing stop at +1R not placed (${placed.reason}) and the stop at ${stop} could not be re-placed (${fallback.reason})`, now);
      return;
    }
    await note(p.id, `native trailing stop at +1R NOT placed (${placed.reason}); holder alerted; stop at ${stop} kept at ${venueName(p.venue)}; the trailing stop is retried on the next raise`, {
      protective_order_id: fallback.value.orderId, protective_qty: volume, protective_price: stop,
      protection_failures: 0, protection_error: `trailing stop at +1R not placed: ${placed.reason}`.slice(0, 300), protection_retry_at: null,
    });
    return;
  }
  if (!placed.ok) {
    await protectionFailure(p, `native stop not placed: ${placed.reason}`, now);
    return;
  }
  const what = afterR ? `native trailing stop ${trailingPct}% below the high, placed at +1R (founder-approved exception)` : trailingPct !== null ? `native trailing stop ${trailingPct}% below the high (starts near ${stop})` : `protective stop at ${stop}`;
  // Confirm the order is really resting at the venue (Kraken: QueryOrders).
  const check = venue.orderOutcome ? await venue.orderOutcome(p.user_id, placed.value.orderId).catch((e) => ({ ok: false as const, configured: true, reason: errText(e) })) : null;
  const outcome = check?.ok ? protectiveStopOutcome(check.value) : "unknown";
  if (outcome === "cancelled" || outcome === "partly_filled_then_closed") {
    await protectionFailure(p, `${what} was placed but ${venueName(p.venue)} shows it as ${check?.ok ? check.value?.status : "closed"}`, now);
    return;
  }
  const confirmed = outcome === "open" || outcome === "filled";
  await note(p.id, `${what} for ${volume} placed at ${venueName(p.venue)}; ${confirmed ? `confirmed by order query (${check?.ok ? check.value?.status : ""})` : `confirmation pending: the order query ${check && !check.ok ? `failed (${check.reason})` : "did not answer"}; checked again each minute`}`, {
    protective_order_id: placed.value.orderId, protective_qty: volume, protective_price: stop,
    protection_failures: 0, protection_error: null, protection_retry_at: null, protection_alerted_at: null,
  });
}

/** The trailing offset to place natively now: null until a "+1R" trailing stop has gone live. */
function venueTrailingPct(p: Pick<Row, "params" | "entry_price" | "last_breakout_high">): number | null {
  const params = isRuleExitParams(p.params) ? p.params : null;
  if (params?.trail_start_after_r === true) {
    // The +1R exception: placed once live, whatever its distance vs the stationary stop (the app keeps enforcing that stop).
    const entry = Number(p.entry_price ?? 0);
    const high = Math.max(entry, Number(p.last_breakout_high ?? 0));
    if (!trailingLive(params, entry, high)) return null;
    const pct = params.trail_mode === "atr" ? params.trail_pct_placed ?? null : params.trailing_stop_pct;
    return pct !== null && pct > 0 ? Math.round(pct * 100) / 100 : null;
  }
  return nativeTrailingPct(params);
}

/**
 * ×ATR(14) trailing: converted to a % of the close on the strategy's signal
 * timeframe, recomputed at the moment the trailing stop goes live. Null when
 * ATR cannot be read (the stationary stop stays in force).
 */
async function atrTrailPct(pair: string, minutes: number, mult: number, now: number): Promise<number | null> {
  const closed = (await candlesFor(pair, minutes)).filter((c) => c.t + minutes * 60_000 <= now);
  if (closed.length < 16) return null;
  const { indicators } = await import("@/domain/entry-features");
  const ind = indicators(closed, minutes * 60_000);
  const atr = ind.atr[closed.length - 1]!;
  const close = closed.at(-1)!.c;
  if (!Number.isFinite(atr) || !(close > 0)) return null;
  return Math.round(((mult * atr) / close) * 100 * 100) / 100;
}

/**
 * ATR-mode trailing: once the trade reaches the point where trailing goes live,
 * fix the % from ATR now and store it on the position, so the native order and
 * the app-side trail use the same distance.
 */
async function resolveAtrTrail(p: Row, params: RuleExitParams, highNow: number, now: number): Promise<{ row: Row; params: RuleExitParams }> {
  if (params.trail_mode !== "atr") return { row: p, params };
  if (params.trail_pct_placed != null) return { row: p, params: { ...params, trailing_stop_pct: params.trail_pct_placed } };
  const entry = Number(p.entry_price ?? 0);
  if (!trailingLive(params, entry, highNow)) return { row: p, params: { ...params, trailing_stop_pct: null } };
  const pct = await atrTrailPct(p.pair, params.rsi_interval_minutes ?? 60, params.trail_atr_mult ?? 3, now);
  if (pct === null) return { row: p, params: { ...params, trailing_stop_pct: null } };
  const next: RuleExitParams = { ...params, trail_pct_placed: pct };
  const d = await db();
  await d.from("positions").update({ params: next as never }).eq("id", p.id);
  await note(p.id, `trailing stop went live at +1R: ${params.trail_atr_mult ?? 3}x ATR(14) on ${params.rsi_interval_minutes ?? 60}-minute candles = ${pct}% of the close`);
  return { row: { ...p, params: next }, params: { ...next, trailing_stop_pct: pct } };
}

/** A failed native stop: UNPROTECTED, alert once per streak, retry with back-off. */
async function protectionFailure(p: Row, reason: string, now: number): Promise<void> {
  const step = nextFailure({ failures: p.protection_failures ?? 0, alertedAtMs: ms(p.protection_alerted_at) }, now);
  // A missing stop is alerted on the first failure, not the third.
  const alertNow = p.protection_alerted_at == null;
  let alertNote = "";
  if (alertNow) {
    const { alertHolder } = await import("@/lib/exit-alerts.server");
    const a = await alertHolder({ userId: p.user_id, positionId: p.id, tempId: p.temp_id, pair: p.pair, venue: p.venue, kind: "protection", error: reason, failures: step.failures });
    alertNote = `; holder alerted (${a.pushSent} push, ${a.emailNote})`;
  }
  await note(p.id, `UNPROTECTED: ${reason}; the per-minute check still enforces the stop; next try ${hhmm(step.retryAtMs)} UTC${alertNote}`, {
    protective_order_id: null,
    protection_failures: step.failures,
    protection_error: reason.slice(0, 300),
    protection_retry_at: new Date(step.retryAtMs).toISOString(),
    ...(alertNow ? { protection_alerted_at: new Date(now).toISOString() } : {}),
  });
}

/** One failed exit attempt: back off, and raise an alert by push, email and system event at the third in a row. */
async function exitFailure(p: Row, reason: string, now: number): Promise<string> {
  const step = nextFailure({ failures: p.exit_failures ?? 0, alertedAtMs: ms(p.exit_alerted_at) }, now);
  let alertNote = "";
  if (step.alert) {
    const { alertHolder } = await import("@/lib/exit-alerts.server");
    const a = await alertHolder({ userId: p.user_id, positionId: p.id, tempId: p.temp_id, pair: p.pair, venue: p.venue, kind: "exit", error: reason, failures: step.failures });
    alertNote = `; holder alerted (${a.pushSent} push, ${a.emailNote})`;
  }
  const text = `exit failed (${step.failures} in a row): ${reason}; next try ${hhmm(step.retryAtMs)} UTC${alertNote}`;
  await note(p.id, text, {
    exit_failures: step.failures,
    exit_last_error: reason.slice(0, 300),
    exit_retry_at: new Date(step.retryAtMs).toISOString(),
    ...(step.alert ? { exit_alerted_at: new Date(now).toISOString() } : {}),
  });
  return text;
}

const EXIT_OK = { exit_failures: 0, exit_last_error: null, exit_retry_at: null, exit_alerted_at: null } as const;

/** Realised USD (FIFO, both fees) and amounts of recorded sell fills, by trade id. */
async function soldFromFills(userId: string, tradeIds: readonly string[]): Promise<{ size: number; notionalUsd: number; feeUsd: number; realisedUsd: number | null; lastAt: string | null; avgPrice: number | null }> {
  const out = { size: 0, notionalUsd: 0, feeUsd: 0, realisedUsd: null as number | null, lastAt: null as string | null, avgPrice: null as number | null };
  if (tradeIds.length === 0) return out;
  const d = await db();
  const { data } = await d.from("employment_events").select("payload,at").eq("user_id", userId).eq("type", "fill").in("payload->>tradeId", [...tradeIds]);
  for (const r of data ?? []) {
    const f = (r.payload ?? {}) as { side?: string; size?: number; notionalUsd?: number; feeUsd?: number; realisedUsd?: number };
    if (f.side !== "sell") continue;
    out.size += Number(f.size) || 0;
    out.notionalUsd += Number(f.notionalUsd) || 0;
    out.feeUsd += Number(f.feeUsd) || 0;
    if (typeof f.realisedUsd === "number") out.realisedUsd = (out.realisedUsd ?? 0) + f.realisedUsd;
    if (!out.lastAt || r.at > out.lastAt) out.lastAt = r.at;
  }
  out.avgPrice = out.size > 0 ? out.notionalUsd / out.size : null;
  return out;
}

/**
 * Sells the venue executed for this position that the record has not applied
 * yet: a native stop that fired, or a market sell whose answer was lost. Each
 * is recorded as fills (idempotent on trade id) and the position's remaining
 * quantity follows the venue. Returns true when the position is now closed.
 */
export async function applyVenueSells(p: Row, now = Date.now()): Promise<{ applied: boolean; closed: boolean; detail: string }> {
  const none = { applied: false, closed: false, detail: "" };
  if (p.mode !== "live" || !p.opened_at) return none;
  const venue = await exitsFor(p.venue);
  if (!venue.appSellsSince || !venue.captureExitFills) return none;
  const r = await venue.appSellsSince(p.user_id, p.pair, Date.parse(p.opened_at), refGroupOf(clientRef(p.id, 0)));
  if (!r.ok || r.value.length === 0) return none;
  const soldAtVenue = r.value.reduce((s, o) => s + o.volumeExecuted, 0);
  const recordedSold = Number(p.opened_qty) - Number(p.remaining_qty);
  if (!(soldAtVenue > recordedSold + 1e-12)) return none;
  const tradeIds: string[] = [];
  let reason: import("@/domain/push-message").ExitReason = null;
  for (const o of r.value) {
    const isStop = o.orderId === p.protective_order_id || /stop/i.test(o.ordertype);
    if (isStop) reason = "stop-loss";
    const c = await venue.captureExitFills(p.user_id, p.temp_id, o.orderId, isStop ? "stop-loss" : null);
    if (c.ok) tradeIds.push(...c.value.tradeIds);
  }
  const fills = await soldFromFills(p.user_id, tradeIds);
  const remaining = Math.max(0, Number(p.opened_qty) - soldAtVenue);
  const dust = remaining < 1e-9;
  const closeReason = reason === "stop-loss" ? "stop" : "sold at venue";
  const d = await db();
  await d.from("positions").update({
    remaining_qty: dust ? 0 : remaining,
    status: dust ? "closed" : "open",
    closed_at: dust ? (fills.lastAt ?? new Date(now).toISOString()) : null,
    close_reason: dust ? closeReason : null,
    realised_usd: fills.realisedUsd ?? Number(p.realised_usd),
    protective_order_id: null,
    ...EXIT_OK,
  } as never).eq("id", p.id);
  const detail = `${venueName(p.venue)} had already sold ${soldAtVenue} ${p.pair.split("/")[0]}${fills.avgPrice ? ` at ${Number(fills.avgPrice.toPrecision(10))}` : ""}${reason === "stop-loss" ? " (its native stop fired)" : ""}; recorded${fills.realisedUsd === null ? "" : `, realised ${fills.realisedUsd.toFixed(4)} USD`}${dust ? "; position closed" : ""}`;
  await note(p.id, detail);
  if (fills.realisedUsd !== null && dust) {
    try {
      const { recordExitFeatures } = await import("@/lib/trade-features.server");
      const cost = Number(p.opened_qty) * Number(p.entry_price ?? 0);
      await recordExitFeatures({
        userId: p.user_id, positionId: p.id, strategyId: p.strategy_id, tempId: p.temp_id, venue: p.venue, mode: p.mode, pair: p.pair,
        side: "long", seq: p.exit_seq + 1,
        features: { price: fills.avgPrice, reason: closeReason, qty: soldAtVenue, remaining_qty: 0, entry: Number(p.entry_price ?? 0), stop: Number(p.stop_price), target: p.target_price === null ? null : Number(p.target_price), detail },
        outcome: {
          pnl_usd: Math.round(fills.realisedUsd * 100) / 100,
          pnl_pct: cost > 0 ? Math.round((fills.realisedUsd / cost) * 10_000) / 100 : null,
          hold_hours: Math.round(((Date.parse(fills.lastAt ?? new Date(now).toISOString()) - Date.parse(p.opened_at)) / 3_600_000) * 100) / 100,
          exit_reason: closeReason,
          closed: true,
        },
      });
    } catch {
      /* features are a record, not a gate */
    }
  }
  return { applied: true, closed: dust, detail };
}

/**
 * Every minute, before deciding anything for a live position: has its native
 * stop fired (or been cancelled)? Did the venue sell anything we did not
 * record? Is it missing its stop? Returns the fresh row, or null when closed.
 */
async function syncLiveWithVenue(p: Row, now: number): Promise<{ row: Row | null; note: string | null }> {
  const venue = await exitsFor(p.venue);
  if (p.protective_order_id && venue.orderOutcome) {
    const o = await venue.orderOutcome(p.user_id, p.protective_order_id).catch(() => null);
    const outcome = o?.ok ? protectiveStopOutcome(o.value) : "unknown";
    if (outcome === "filled" || outcome === "partly_filled_then_closed") {
      const a = await applyVenueSells(p, now);
      if (a.closed) return { row: null, note: `${p.pair}: ${a.detail}` };
      const fresh = await reload(p.id);
      if (!fresh) return { row: null, note: null };
      if (fresh.status !== "open") return { row: null, note: a.detail ? `${p.pair}: ${a.detail}` : null };
      return { row: { ...fresh, protective_order_id: null }, note: a.detail ? `${p.pair}: ${a.detail}` : null };
    }
    if (outcome === "cancelled") {
      await d_update(p.id, { protective_order_id: null });
      p = { ...p, protective_order_id: null };
    }
  }
  if (!p.protective_order_id && Number(p.stop_price) > 0 && p.side !== "short" && mayAttempt(ms(p.protection_retry_at), now)) {
    // Before re-placing: the coins may already be gone (a stop that fired, a sell whose answer was lost).
    const a = await applyVenueSells(p, now);
    if (a.closed) return { row: null, note: `${p.pair}: ${a.detail}` };
    const fresh = a.applied ? await reload(p.id) : p;
    if (!fresh || fresh.status !== "open") return { row: null, note: a.detail || null };
    await replaceProtectiveStop(fresh, Number(fresh.stop_price), Number(fresh.remaining_qty), now);
    return { row: (await reload(p.id)) ?? fresh, note: a.detail ? `${p.pair}: ${a.detail}` : null };
  }
  return { row: p, note: null };
}

async function reload(id: string): Promise<Row | null> {
  const d = await db();
  const { data } = await d.from("positions").select("*").eq("id", id).maybeSingle();
  return (data as unknown as Row) ?? null;
}

async function d_update(id: string, fields: Record<string, unknown>) {
  const d = await db();
  await d.from("positions").update(fields as never).eq("id", id);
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
  for (const fetched of (open ?? []) as unknown as Row[]) {
    evaluated += 1;
    let p = fetched;
    try {
      if (p.mode === "live" && p.side !== "short") {
        const synced = await syncLiveWithVenue(p, now);
        if (synced.note) notes.push(synced.note);
        if (!synced.row) continue;
        p = synced.row;
      }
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
      // ATR-mode trailing (+1R): fix the trailing % when it goes live; the row carries it to the native order.
      const resolveRule = async () => {
        const r = await resolveAtrTrail(p, ruleExits!, Math.max(state.lastBreakoutHigh ?? 0, closed.at(-1)?.h ?? 0), now);
        p = r.row;
        return r;
      };
      // A user strategy's own exit columns, the Pullback exits, or the mirrored
      // paper-short exits: one engine either way.
      const action = hedgePlan
        // The Hedge Point: only the plan stored at entry, never the options feed.
        ? decideHedgeExit({ plan: hedgePlan, position: state, candles: closed, now, orderMin })
        : isShort
        ? decideShortExit({ position: state, candles: closed, params: ruleExits ?? ruleExitParamsOf({ stop_loss_pct: null, take_profit_pct: null, trailing_stop_pct: null, max_hold_hours: null }, null), now, feeRate: DEFAULT_TAKER_RATE })
        : ruleExits
          ? decideRuleExit({ position: state, candles: closed, params: (await resolveRule()).params, now, rsi: (exitRsi = await hourlyRsi(p.pair, ruleExits, now)), feeRate: DEFAULT_TAKER_RATE })
          : decideExit({ position: state, candles: closed, params, orderMin, now, feeRate: DEFAULT_TAKER_RATE });
      if (action.kind === "hold") {
        await note(p.id, action.detail);
        continue;
      }
      // A live exit that keeps failing is spaced out, not retried every minute.
      if (p.mode === "live" && action.kind !== "raise_stop" && !mayAttempt(ms(p.exit_retry_at), now)) {
        await note(p.id, `${action.detail}; waiting until ${hhmm(ms(p.exit_retry_at)!)} UTC to retry the exit (${p.exit_failures ?? 0} failed in a row: ${p.exit_last_error ?? "unknown error"})`);
        continue;
      }
      // Claim this step: a second cron run racing on the same position loses here.
      const step = p.exit_seq + 1;
      const { data: claimed } = await d.from("positions").update({ exit_seq: step }).eq("id", p.id).eq("exit_seq", p.exit_seq).select("id");
      if (!claimed || claimed.length === 0) continue;
      const row = { ...p, exit_seq: step };

      if (action.kind === "raise_stop") {
        await d.from("positions").update({ stop_price: action.newStop, last_breakout_high: action.newBreakoutHigh }).eq("id", p.id);
        // A native trailing stop moves up at the venue by itself; a plain stop is replaced at the new level.
        // Trailing live at the venue: it moves up by itself. A "+1R" trailing stop
        // is not live until the high gets there, so its first raise places it natively.
        const venueTrails = venueTrailingPct(p) !== null && !!p.protective_order_id;
        if (p.mode === "live" && action.newStop !== state.stop && !venueTrails) await replaceProtectiveStop({ ...row, last_breakout_high: action.newBreakoutHigh }, action.newStop, state.remainingQty);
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
        if ("handled" in sold && sold.handled) {
          notes.push(`${p.pair}: ${sold.reason}`);
          continue;
        }
        const text = p.mode === "live" ? await exitFailure(row, sold.reason, now) : (await note(p.id, `exit not placed: ${sold.reason}`), `exit not placed: ${sold.reason}`);
        notes.push(`${p.pair}: ${text}`);
        continue;
      }
      exits += 1;
      const remaining = Math.max(0, state.remainingQty - qty);
      const realised = "realisedUsd" in sold && typeof sold.realisedUsd === "number"
        ? sold.realisedUsd
        : sold.notionalUsd === null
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
          .update({ remaining_qty: remaining, trims_done: p.trims_done + 1, stop_price: action.newStop, last_breakout_high: action.newBreakoutHigh, realised_usd: Number(p.realised_usd) + realised, ...EXIT_OK })
          .eq("id", p.id);
        if (p.mode === "live") await replaceProtectiveStop({ ...row, remaining_qty: remaining }, action.newStop, remaining);
        await note(p.id, action.detail);
      } else {
        await d
          .from("positions")
          .update({ remaining_qty: remaining, status: remaining > 0 ? "open" : "closed", closed_at: remaining > 0 ? null : new Date(now).toISOString(), close_reason: action.reason, realised_usd: Number(p.realised_usd) + realised, ...EXIT_OK })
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
type SellResult =
  | { ok: true; notionalUsd: number | null; feeUsd: number | null; realisedUsd?: number | null }
  | { ok: false; reason: string; handled?: boolean };

async function sell(p: Row, qty: number, price: number | null, now: number, reason: import("@/domain/push-message").ExitReason = null): Promise<SellResult> {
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
    // The native stop may already have sold: then there is nothing to sell, only to record.
    if (venue.orderOutcome) {
      const o = await venue.orderOutcome(p.user_id, p.protective_order_id).catch(() => null);
      const outcome = o?.ok ? protectiveStopOutcome(o.value) : "unknown";
      if (outcome === "filled" || outcome === "partly_filled_then_closed") {
        const applied = await applyVenueSells(p, now);
        return { ok: false, handled: true, reason: applied.detail || "the native stop already sold this position" };
      }
    }
    const c = await venue.cancelOrder(p.user_id, p.protective_order_id).catch((e) => ({ ok: false as const, configured: true, reason: errText(e) }));
    if (!c.ok && !/Unknown order|already/i.test(c.reason)) return { ok: false, reason: `protective stop could not be cancelled first: ${c.reason}` };
    await (await db()).from("positions").update({ protective_order_id: null }).eq("id", p.id);
  }
  // Size to what the venue really holds, rounded DOWN to the lot, and check its minimums.
  let volume = capped;
  if (venue.sellable) {
    const s = await venue.sellable(p.user_id, p.pair).catch(() => null);
    if (s?.ok) {
      if (s.value.free !== null && s.value.free + 1e-12 < capped) {
        // Less there than recorded: did the venue already sell some? Record it before anything else.
        const applied = await applyVenueSells(p, now);
        if (applied.applied) return { ok: false, handled: true, reason: applied.detail };
      }
      const sized = sizeExitSell({ remainingQty: capped, availableBase: s.value.free, lotDecimals: s.value.lotDecimals, orderMin: s.value.orderMin, costMin: s.value.costMin, price, base: s.value.base, venueName: venueName(p.venue) });
      if (!sized.ok) return { ok: false, reason: sized.detail };
      volume = sized.volume;
    }
  }
  let placed: Awaited<ReturnType<typeof venue.placeSell>>;
  try {
    placed = await venue.placeSell(p.user_id, { symbol: p.pair, volume, ordertype: "market", limitPrice: null, clientRef: clientRef(p.id, p.exit_seq) });
  } catch (e) {
    placed = { ok: false, configured: true, reason: `${venueName(p.venue)} refused the sell: ${errText(e)}` };
  }
  if (!placed.ok) {
    if (/Insufficient funds/i.test(placed.reason)) {
      const applied = await applyVenueSells(p, now);
      if (applied.applied) return { ok: false, handled: true, reason: applied.detail };
    }
    return { ok: false, reason: placed.reason };
  }
  // Record what the venue reports for the sell; FIFO realised P&L comes from these fills.
  if (venue.captureExitFills) {
    try {
      const c = await venue.captureExitFills(p.user_id, p.temp_id, placed.value.orderId, reason);
      if (c.ok && c.value.tradeIds.length > 0) {
        const f = await soldFromFills(p.user_id, c.value.tradeIds);
        if (f.size > 0) return { ok: true, notionalUsd: f.notionalUsd, feeUsd: f.feeUsd, realisedUsd: f.realisedUsd };
      }
    } catch {
      // Picked up by the next reconcile pass.
    }
  }
  const est = price === null ? null : price * volume;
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
  // Every position, paper or live, on every venue, is opened with a stop (app-managed for paper).
  const noStop = positionStopProblem(args.stop);
  if (noStop) throw new Error(noStop);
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
