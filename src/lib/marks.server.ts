import type { FillPayload } from "@/domain/fills";
import type { MarkSeries, Marks } from "@/domain/performance";
import { krakenPairForRobinhood } from "@/domain/robinhood";

/**
 * Historical and current marks for open lots, from Kraken's public market
 * data (no key). Historical: OHLC candle closes at the end of each candle.
 * Current: Ticker mid ((bid + ask) / 2). Robinhood symbols are marked at the
 * Kraken price for the same asset and labelled so. No price, no mark.
 */

const INTERVALS = [1, 5, 15, 30, 60, 240, 1440, 10080];
const cache = new Map<string, { at: number; value: MarkSeries | null }>();
const TTL_MS = 10_000;

function intervalFor(spanMs: number): number {
  const mins = spanMs / 60_000;
  return INTERVALS.find((i) => i * 720 >= mins) ?? 10080;
}

async function seriesFor(pair: string, startMs: number, endMs: number, source: string): Promise<MarkSeries | null> {
  const interval = intervalFor(endMs - startMs);
  const k = `${pair}|${interval}|${source}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const { publicGet } = await import("@/lib/kraken.server");
  const points: { atMs: number; price: number }[] = [];
  try {
    const raw = await publicGet<Record<string, unknown>>("OHLC", {
      pair,
      interval: String(interval),
      since: String(Math.floor(startMs / 1000) - interval * 60),
    });
    const bars = Object.entries(raw).find(([n]) => n !== "last")?.[1];
    for (const bar of (Array.isArray(bars) ? bars : []) as unknown[][]) {
      const t = Number(bar[0]) * 1000 + interval * 60_000;
      const close = Number(bar[4]);
      if (Number.isFinite(t) && close > 0 && t <= Date.now()) points.push({ atMs: t, price: close });
    }
  } catch {
    // no history: lots stay unpriced until a price exists
  }
  try {
    const t = await publicGet<Record<string, { a: string[]; b: string[] }>>("Ticker", { pair });
    const e = Object.values(t)[0];
    const bid = Number(e?.b?.[0]);
    const ask = Number(e?.a?.[0]);
    if (bid > 0 && ask > 0) points.push({ atMs: Date.now(), price: (bid + ask) / 2 });
  } catch {
    // keep the last candle close
  }
  const value = points.length ? { source, points } : null;
  cache.set(k, { at: Date.now(), value });
  return value;
}

/** Marks for every venue:symbol that appears in these fills. */
export async function marksFor(fills: readonly FillPayload[], startMs: number, endMs: number): Promise<Marks> {
  const keys = new Set(fills.map((f) => `${f.venue}:${f.symbol}`));
  const out = new Map<string, MarkSeries>();
  await Promise.all(
    [...keys].map(async (key) => {
      const [venue, ...rest] = key.split(":");
      const symbol = rest.join(":");
      const pair = venue === "robinhood" ? krakenPairForRobinhood(symbol) : venue === "kraken" ? symbol : null;
      if (!pair) return;
      const source = venue === "robinhood" ? "marked at Kraken price" : "Kraken";
      // History from the earliest fill on this key, so carried-in lots are valued too.
      const first = Math.min(...fills.filter((f) => `${f.venue}:${f.symbol}` === key).map((f) => Date.parse(f.filledAt)));
      const s = await seriesFor(pair, Math.min(startMs, first), endMs, source);
      if (s) out.set(key, s);
    }),
  );
  return out;
}
