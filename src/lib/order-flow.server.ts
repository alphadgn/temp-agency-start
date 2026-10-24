import {
  MINUTE_MS,
  completedBars,
  fillGaps,
  foldTradesIntoBars,
  p95Notional,
  parseSidedTrades,
  type FlowBar,
} from "@/domain/order-flow";

/**
 * 1-minute trade-flow bars from Kraken public Trades (aggressor side per
 * trade), stored in `flow_bars` and kept with no expiry (bars only, never raw
 * trades). Three lanes per pair: "live" follows now from the minute it
 * started; "backfill" walks forward from 30 days before that and stops at the
 * live lane's first minute; "history" walks forward from the pair's first
 * trade on Kraken (since=0) and stops at the first stored bar, rate-limited
 * to about one Trades call per second. Each lane is
 * leased, and trades fold in by trade id, so a retry or a second worker never
 * counts a trade twice. Run by the per-minute cron. Never throws.
 */

export const FLOW_PAIRS = ["XBT/USDC", "ETH/USDC", "SOL/USDC", "XBT/USD", "ETH/USD", "SOL/USD"] as const;
/** How far back the "backfill" lane starts. Bars are no longer deleted: history keeps everything. */
export const FLOW_RETENTION_DAYS = 30;
/** USDC pairs (the ones the desks trade) walk back to inception first. */
const HISTORY_ORDER = ["XBT/USDC", "ETH/USDC", "SOL/USDC", "XBT/USD", "ETH/USD", "SOL/USD"] as const;
const HISTORY_PAGES_PER_MINUTE = 6;
const HISTORY_DELAY_MS = 1_100;
const LIVE_PAGES = 3;
const LEASE_MS = 50_000;

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}

type Row = {
  pair: string; open_time: string; open: number; high: number; low: number; close: number;
  buy_notional: number; sell_notional: number; buy_volume: number; sell_volume: number; trades: number; last_trade_id: number;
  large_notional: number | null;
};
type Lane = "live" | "backfill" | "history";

const toBar = (r: Row): FlowBar => ({
  t: Date.parse(r.open_time), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close),
  buyNotional: Number(r.buy_notional), sellNotional: Number(r.sell_notional), buyVolume: Number(r.buy_volume), sellVolume: Number(r.sell_volume),
  trades: Number(r.trades), lastTradeId: Number(r.last_trade_id),
  ...(r.large_notional === null || r.large_notional === undefined ? {} : { largeNotional: Number(r.large_notional) }),
});

const toRow = (pair: string, b: FlowBar) => ({
  pair, open_time: new Date(b.t).toISOString(), open: b.o, high: b.h, low: b.l, close: b.c,
  buy_notional: b.buyNotional ?? 0, sell_notional: b.sellNotional ?? 0, buy_volume: b.buyVolume ?? 0, sell_volume: b.sellVolume ?? 0,
  trades: b.trades ?? 0, last_trade_id: b.lastTradeId ?? 0, large_notional: b.largeNotional ?? null,
  source: "kraken_trades", updated_at: new Date().toISOString(),
});

async function claimLane(pair: string, lane: Lane, now: number): Promise<{ cursor: string; startedAt: number; done: boolean } | null> {
  const d = await db();
  const { data: row } = await d.from("flow_cursors").select("cursor,started_at,done,lease_until").eq("pair", pair).eq("lane", lane).maybeSingle();
  const lease = new Date(now + LEASE_MS).toISOString();
  if (!row) {
    // Live starts on a minute boundary; backfill starts 30 days back and stops where live began.
    const liveStart = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    let cursor = String(Math.floor(liveStart / 1000));
    let startedAt = liveStart;
    if (lane === "backfill") {
      const { data: live } = await d.from("flow_cursors").select("started_at").eq("pair", pair).eq("lane", "live").maybeSingle();
      if (!live) return null;
      cursor = String(Math.floor((now - FLOW_RETENTION_DAYS * 86_400_000) / 1000));
      startedAt = Date.parse(live.started_at);
    }
    if (lane === "history") {
      // From the first trade on Kraken up to (not including) the earliest bar already stored.
      const { data: first } = await d.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: true }).limit(1).maybeSingle();
      if (!first) return null;
      cursor = "0";
      startedAt = Date.parse(first.open_time);
    }
    const { error } = await d.from("flow_cursors").insert({ pair, lane, cursor, started_at: new Date(startedAt).toISOString(), lease_until: lease });
    if (error) return null;
    return { cursor, startedAt, done: false };
  }
  if (row.done) return null;
  if (row.lease_until && Date.parse(row.lease_until) > now) return null;
  const q = d.from("flow_cursors").update({ lease_until: lease }).eq("pair", pair).eq("lane", lane);
  const { data: claimed } = await (row.lease_until === null ? q.is("lease_until", null) : q.eq("lease_until", row.lease_until)).select("pair");
  if (!claimed || claimed.length === 0) return null;
  return { cursor: row.cursor, startedAt: Date.parse(row.started_at), done: false };
}

async function foldPage(pair: string, trades: ReturnType<typeof parseSidedTrades>, largeMin: number | null): Promise<number> {
  if (trades.length === 0) return 0;
  const d = await db();
  const minutes = [...new Set(trades.map((t) => new Date(Math.floor(t.timeMs / MINUTE_MS) * MINUTE_MS).toISOString()))];
  const stored = new Map<number, FlowBar>();
  for (let i = 0; i < minutes.length; i += 200) {
    const { data } = await d.from("flow_bars").select("*").eq("pair", pair).in("open_time", minutes.slice(i, i + 200));
    for (const r of (data ?? []) as unknown as Row[]) stored.set(Date.parse(r.open_time), toBar(r));
  }
  const changed = foldTradesIntoBars(stored, trades, largeMin);
  if (changed.length === 0) return 0;
  for (let i = 0; i < changed.length; i += 500) {
    const { error } = await d.from("flow_bars").upsert(changed.slice(i, i + 500).map((b) => toRow(pair, b)), { onConflict: "pair,open_time" });
    if (error) throw new Error(error.message);
  }
  return changed.length;
}

async function runLane(pair: string, lane: Lane, pages: number, now: number): Promise<{ bars: number; pages: number; note?: string }> {
  const claim = await claimLane(pair, lane, now);
  if (!claim) return { bars: 0, pages: 0 };
  const { assetPairs, publicTrades } = await import("@/lib/kraken.server");
  const spec = (await assetPairs()).get(pair);
  const d = await db();
  if (!spec) {
    await d.from("flow_cursors").update({ lease_until: null }).eq("pair", pair).eq("lane", lane);
    return { bars: 0, pages: 0, note: `${pair}: not listed on Kraken` };
  }
  let cursor = claim.cursor;
  let bars = 0;
  let done = false;
  let read = 0;
  // updated_at advances only when the lane caught up with no error: it then proves every minute before it is complete.
  let caughtUp = false;
  try {
    for (let i = 0; i < pages; i++) {
      // Kraken asks for 1-2 s between bulk Trades calls.
      if (lane === "history" && i > 0) await new Promise((r) => setTimeout(r, HISTORY_DELAY_MS));
      const page = await publicTrades(spec, cursor);
      read += 1;
      const all = parseSidedTrades(page.trades);
      if (lane === "history" && cursor === "0" && all[0]) {
        await d.from("flow_cursors").update({ inception_at: new Date(all[0].timeMs).toISOString() }).eq("pair", pair).eq("lane", lane);
      }
      let trades = all;
      if (lane !== "live") {
        trades = all.filter((t) => t.timeMs < claim.startedAt);
        if (trades.length < all.length || all.length === 0) done = true;
      }
      bars += await foldPage(pair, trades, p95Notional(all));
      const moved = page.last !== cursor;
      cursor = page.last;
      if (!moved || all.length < 1000) { caughtUp = true; break; }
      if (done) break;
    }
  } finally {
    await d
      .from("flow_cursors")
      .update({ cursor, done, lease_until: null, ...(caughtUp ? { updated_at: new Date(now).toISOString() } : {}) })
      .eq("pair", pair)
      .eq("lane", lane);
  }
  return { bars, pages: read };
}

/** One per-minute sync: every pair's live lane, then a small backfill budget round-robin. */
export async function syncFlowBars(now = Date.now(), backfillPages = 2): Promise<{ bars: number; pages: number; notes: string[] }> {
  let bars = 0;
  let pages = 0;
  const notes: string[] = [];
  for (const pair of FLOW_PAIRS) {
    try {
      const r = await runLane(pair, "live", LIVE_PAGES, now);
      bars += r.bars;
      pages += r.pages;
      if (r.note) notes.push(r.note);
    } catch (e) {
      notes.push(`${pair} live: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  const d = await db();
  const { data: lanes } = await d.from("flow_cursors").select("pair,lane,done,cursor").eq("lane", "backfill");
  const pending = FLOW_PAIRS.filter((p) => !(lanes ?? []).some((l) => l.pair === p && l.done));
  pending.sort((a, b) => {
    // The lane furthest behind goes first; a pair with no backfill lane yet starts now.
    const ca = Number((lanes ?? []).find((l) => l.pair === a)?.cursor ?? 0);
    const cb = Number((lanes ?? []).find((l) => l.pair === b)?.cursor ?? 0);
    return ca - cb;
  });
  let budget = backfillPages;
  for (const pair of pending) {
    if (budget <= 0) break;
    try {
      const r = await runLane(pair, "backfill", 1, now);
      bars += r.bars;
      pages += r.pages;
      budget -= Math.max(1, r.pages);
    } catch (e) {
      notes.push(`${pair} backfill: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  // History to inception: one lane at a time, USDC pairs first, about one call a second.
  const { data: hist } = await d.from("flow_cursors").select("pair,done").eq("lane", "history");
  const next = HISTORY_ORDER.find((p) => !(hist ?? []).some((h) => h.pair === p && h.done));
  if (next) {
    try {
      const r = await runLane(next, "history", HISTORY_PAGES_PER_MINUTE, now);
      bars += r.bars;
      pages += r.pages;
    } catch (e) {
      notes.push(`${next} history: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  // No retention delete: 1-minute flow bars are kept for good (bars only, a few hundred bytes each).
  return { bars, pages, notes };
}

/** Where the live lane has read up to: a bar is complete only once trades past its end were read. */
export async function liveCursorMs(pair: string): Promise<number | null> {
  const d = await db();
  const { data } = await d.from("flow_cursors").select("cursor,updated_at").eq("pair", pair).eq("lane", "live").maybeSingle();
  if (!data) return null;
  // Kraken's `last` is a nanosecond timestamp; a seconds value only until the first page.
  const n = Number(data.cursor);
  if (!Number.isFinite(n)) return null;
  const ms = n > 1e15 ? n / 1e6 : n * 1000;
  // A quiet minute moves no trade: the time the lane last caught up also proves the minute has passed.
  return Math.max(ms, Date.parse(data.updated_at));
}

/** Stored bars for [fromMs, toMs), oldest first, gap-filled and completed up to the live cursor. */
export async function readFlowBars(pair: string, fromMs: number, toMs: number): Promise<FlowBar[]> {
  const d = await db();
  const out: FlowBar[] = [];
  for (let page = 0; page < 60; page++) {
    const { data, error } = await d
      .from("flow_bars")
      .select("*")
      .eq("pair", pair)
      .gte("open_time", new Date(fromMs).toISOString())
      .lt("open_time", new Date(toMs).toISOString())
      .order("open_time", { ascending: true })
      .range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as unknown as Row[];
    out.push(...rows.map(toBar));
    if (rows.length < 1000) break;
  }
  const cursor = await liveCursorMs(pair);
  const done = cursor === null ? out : completedBars(out, cursor);
  // Extend with flat bars up to the last completed minute: quiet minutes had no trades.
  const filled = fillGaps(done);
  if (cursor !== null && filled.length > 0) {
    const lastComplete = Math.floor(cursor / MINUTE_MS) * MINUTE_MS - MINUTE_MS;
    const last = filled.at(-1)!;
    for (let t = last.t + MINUTE_MS; t <= Math.min(lastComplete, toMs - MINUTE_MS); t += MINUTE_MS) {
      filled.push({ t, o: last.c, h: last.c, l: last.c, c: last.c, buyNotional: 0, sellNotional: 0, buyVolume: 0, sellVolume: 0, trades: 0 });
    }
  }
  return filled;
}

export interface FlowCoverage {
  readonly pair: string;
  readonly bars: number;
  readonly since: string | null;
  readonly latest: string | null;
  readonly backfillDone: boolean;
  /** The pair's first trade on Kraken, once the history lane has read it. */
  readonly inception: string | null;
  /** 0-100: how much of [inception, first live-era bar) the history lane has read. Null before it starts. */
  readonly historyPct: number | null;
  readonly historyDone: boolean;
}

export async function flowCoverage(): Promise<FlowCoverage[]> {
  const d = await db();
  const out: FlowCoverage[] = [];
  const { data: lanes } = await d.from("flow_cursors").select("pair,lane,done,cursor,started_at,inception_at");
  for (const pair of FLOW_PAIRS) {
    const [{ count }, first, last] = await Promise.all([
      d.from("flow_bars").select("pair", { count: "exact", head: true }).eq("pair", pair),
      d.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: true }).limit(1).maybeSingle(),
      d.from("flow_bars").select("open_time").eq("pair", pair).order("open_time", { ascending: false }).limit(1).maybeSingle(),
    ]);
    out.push({
      pair, bars: count ?? 0, since: first.data?.open_time ?? null, latest: last.data?.open_time ?? null,
      backfillDone: (lanes ?? []).some((l) => l.pair === pair && l.lane === "backfill" && l.done),
      ...historyProgress((lanes ?? []).find((l) => l.pair === pair && l.lane === "history")),
    });
  }
  return out;
}

/** Progress of the history lane by time covered. */
export function historyProgress(
  lane: { done: boolean; cursor: string; started_at: string; inception_at: string | null } | undefined,
): { inception: string | null; historyPct: number | null; historyDone: boolean } {
  if (!lane) return { inception: null, historyPct: null, historyDone: false };
  if (lane.done) return { inception: lane.inception_at, historyPct: 100, historyDone: true };
  if (!lane.inception_at) return { inception: null, historyPct: 0, historyDone: false };
  const n = Number(lane.cursor);
  const cursorMs = n > 1e15 ? n / 1e6 : n * 1000;
  const start = Date.parse(lane.inception_at);
  const stop = Date.parse(lane.started_at);
  const pct = stop > start ? Math.max(0, Math.min(99.9, ((cursorMs - start) / (stop - start)) * 100)) : 0;
  return { inception: lane.inception_at, historyPct: Math.round(pct * 10) / 10, historyDone: false };
}
