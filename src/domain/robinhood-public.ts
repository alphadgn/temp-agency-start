/**
 * Pure parsing of Robinhood's public stock market data (quotes and
 * historicals, no key). A value the payload does not carry stays missing;
 * nothing here fills a gap or reads an account.
 */
import type { Bar } from "@/domain/market-conditions";

export interface StampedBar extends Bar {
  /** Start of the bar, epoch ms. */
  readonly beginsAt: number;
}

export interface EquityQuote {
  readonly bid: number | null;
  readonly ask: number | null;
  /** The older of the bid and ask venue times. */
  readonly quotedAt: string | null;
  readonly halted: boolean;
}

const HOUR = 60 * 60_000;

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

function results(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== "object") return [];
  const list = (payload as Record<string, unknown>)["results"];
  return Array.isArray(list) ? list.filter((row): row is Record<string, unknown> => !!row && typeof row === "object") : [];
}

/** Bars per symbol. Interpolated rows (no trades, filled by the feed) and unreadable rows are dropped. */
export function parseEquityHistoricals(payload: unknown): Map<string, StampedBar[]> {
  const out = new Map<string, StampedBar[]>();
  for (const row of results(payload)) {
    const symbol = typeof row["symbol"] === "string" ? row["symbol"].toUpperCase() : null;
    const list = row["historicals"];
    if (!symbol || !Array.isArray(list)) continue;
    const bars: StampedBar[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const bar = item as Record<string, unknown>;
      if (bar["interpolated"] === true) continue;
      const beginsAt = typeof bar["begins_at"] === "string" ? Date.parse(bar["begins_at"]) : NaN;
      const high = num(bar["high_price"]);
      const low = num(bar["low_price"]);
      const close = num(bar["close_price"]);
      const volume = num(bar["volume"]);
      if (!Number.isFinite(beginsAt) || high === null || low === null || close === null || volume === null) continue;
      if (!(high > 0) || !(low > 0) || !(close > 0) || high < low) continue;
      bars.push({ beginsAt, high, low, close, volume });
    }
    bars.sort((a, b) => a.beginsAt - b.beginsAt);
    out.set(symbol, bars);
  }
  return out;
}

export function parseEquityQuotes(payload: unknown): Map<string, EquityQuote> {
  const out = new Map<string, EquityQuote>();
  for (const row of results(payload)) {
    const symbol = typeof row["symbol"] === "string" ? row["symbol"].toUpperCase() : null;
    if (!symbol) continue;
    const bid = num(row["bid_price"]);
    const ask = num(row["ask_price"]);
    const times = [row["venue_bid_time"], row["venue_ask_time"]]
      .map((value) => (typeof value === "string" ? Date.parse(value) : NaN));
    const usable = bid !== null && ask !== null && bid > 0 && ask >= bid;
    out.set(symbol, {
      bid: usable ? bid : null,
      ask: usable ? ask : null,
      quotedAt: times.every((t) => Number.isFinite(t)) ? new Date(Math.min(...times)).toISOString() : null,
      halted: row["trading_halted"] === true,
    });
  }
  return out;
}

/** Hour bars whose hour has ended. The forming bar is never read. */
export function closedHourBars(bars: readonly StampedBar[], now: number): StampedBar[] {
  return bars.filter((bar) => bar.beginsAt + HOUR <= now);
}

/** A daily bar counts as closed from 21:00 UTC on its date, the latest regular close of the year. */
export function closedDayBars(bars: readonly StampedBar[], now: number): StampedBar[] {
  return bars.filter((bar) => bar.beginsAt + 21 * HOUR <= now);
}

/**
 * Stocks trade about 6.5 hours a day, so there is no round-the-clock 4h bar.
 * Each session's closed hour bars are grouped four at a time in order. The
 * last group of a day may hold fewer than four hours; it counts as closed
 * once a later session exists or two hours have passed with no new bar.
 */
export function sessionBars4h(
  hourBars: readonly StampedBar[],
  now: number,
): { bars: Bar[]; closedAt: string | null } {
  const closed = closedHourBars(hourBars, now);
  const byDay = new Map<string, StampedBar[]>();
  for (const bar of closed) {
    const day = new Date(bar.beginsAt).toISOString().slice(0, 10);
    const list = byDay.get(day) ?? [];
    list.push(bar);
    byDay.set(day, list);
  }
  const days = [...byDay.keys()].sort();
  const lastDay = days.at(-1);
  const bars: Bar[] = [];
  let closedAt: number | null = null;
  for (const day of days) {
    const list = byDay.get(day) ?? [];
    for (let i = 0; i < list.length; i += 4) {
      const group = list.slice(i, i + 4);
      const end = (group.at(-1)?.beginsAt ?? 0) + HOUR;
      const done = group.length === 4 || day !== lastDay || now - end >= 2 * HOUR;
      if (!done) continue;
      bars.push({
        high: Math.max(...group.map((bar) => bar.high)),
        low: Math.min(...group.map((bar) => bar.low)),
        close: group.at(-1)?.close ?? 0,
        volume: group.reduce((sum, bar) => sum + bar.volume, 0),
      });
      closedAt = end;
    }
  }
  return { bars, closedAt: closedAt === null ? null : new Date(closedAt).toISOString() };
}

export function lastBarEnd(bars: readonly StampedBar[], lengthMs: number): string | null {
  const last = bars.at(-1);
  return last ? new Date(last.beginsAt + lengthMs).toISOString() : null;
}
