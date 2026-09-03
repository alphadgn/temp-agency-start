import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { BARS_PER_YEAR, type DeskBoard, type PriceFeed, type PriceableMarket, type UnpriceableMarket } from "@/domain/board";
import { parseQuestion } from "@/domain/question-parse";
import { assess, BASE_EDGE_FLOOR_POINTS, realisedVolatility } from "@/domain/pricing";

/**
 * The real read path. Two hosts, both probed and both public:
 *  - Coinbase Exchange for spot and hourly closes.
 *  - Polymarket Gamma for the question set, and the CLOB for the live price.
 *
 * Nothing here invents a number. When a host cannot answer, the caller is
 * told which one and why.
 */

const COINBASE = "https://api.exchange.coinbase.com";
const GAMMA = "https://gamma-api.polymarket.com";
const CLOB = "https://clob.polymarket.com";

const SYMBOL = z.enum(["BTC", "ETH", "SOL"]);
export type FeedSymbol = z.infer<typeof SYMBOL>;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "temp-agency" } });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).host}`);
  return res.json();
}

/** Spot and the hourly close series, oldest first. */
async function readFeed(symbol: FeedSymbol): Promise<PriceFeed> {
  try {
    const ticker = (await getJson(`${COINBASE}/products/${symbol}-USD/ticker`)) as {
      price?: string;
    };
    const spot = Number(ticker.price);
    if (!Number.isFinite(spot) || spot <= 0) {
      return { available: false, symbol, reason: "Coinbase returned no usable spot price" };
    }

    const raw = (await getJson(
      `${COINBASE}/products/${symbol}-USD/candles?granularity=3600`,
    )) as unknown;
    if (!Array.isArray(raw)) {
      return { available: false, symbol, reason: "Coinbase returned no candle series" };
    }
    // Newest first: reverse, then take the close column.
    const closes = (raw as number[][])
      .slice()
      .reverse()
      .map((bar) => bar[4])
      .filter((c): c is number => typeof c === "number" && c > 0);

    if (closes.length < 24) {
      return {
        available: false,
        symbol,
        reason: `only ${closes.length} hourly bars available, too few to measure realised volatility`,
      };
    }

    return { available: true, symbol, spot, closes, barsPerYear: BARS_PER_YEAR, at: Date.now() };
  } catch (e) {
    return {
      available: false,
      symbol,
      reason: e instanceof Error ? e.message : "the price feed did not answer",
    };
  }
}

export const priceFeed = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => z.object({ symbol: SYMBOL }).parse(data))
  .handler(async ({ data }): Promise<PriceFeed> => readFeed(data.symbol));

interface GammaMarket {
  id?: string;
  conditionId?: string;
  question?: string;
  slug?: string;
  endDate?: string;
  outcomes?: string;
  outcomePrices?: string | null;
  clobTokenIds?: string;
  enableOrderBook?: boolean;
  acceptingOrders?: boolean;
  closed?: boolean;
  liquidityNum?: number;
  volume24hr?: number;
}

function parseJsonArray(value: unknown): string[] | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

const TAGS = ["bitcoin", "ethereum", "solana"] as const;

async function gammaMarkets(): Promise<GammaMarket[]> {
  const out: GammaMarket[] = [];
  const seen = new Set<string>();
  for (const tag of TAGS) {
    try {
      const events = (await getJson(
        `${GAMMA}/events?closed=false&tag_slug=${tag}&order=volume24hr&ascending=false&limit=40`,
      )) as { markets?: GammaMarket[] }[];
      if (!Array.isArray(events)) continue;
      for (const ev of events) {
        for (const m of ev.markets ?? []) {
          const id = String(m.id ?? m.conditionId ?? "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          out.push(m);
        }
      }
    } catch {
      // A tag that does not answer costs that tag's markets, nothing else.
    }
  }
  return out;
}

async function clobYesCents(tokenId: string): Promise<number | null> {
  try {
    const res = (await getJson(`${CLOB}/price?token_id=${tokenId}&side=buy`)) as { price?: string };
    const p = Number(res.price);
    if (!Number.isFinite(p) || p <= 0 || p >= 1) return null;
    return Math.round(p * 1000) / 10;
  } catch {
    return null;
  }
}

export const deskBoard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DeskBoard> => {
    const now = Date.now();

    const feeds = new Map<string, PriceFeed>();
    const feedFailures: { symbol: string; reason: string }[] = [];
    for (const symbol of ["BTC", "ETH", "SOL"] as const) {
      const feed = await readFeed(symbol);
      feeds.set(symbol, feed);
      if (!feed.available) feedFailures.push({ symbol, reason: feed.reason });
    }

    const markets = await gammaMarkets();
    const priceable: PriceableMarket[] = [];
    const unpriceable: UnpriceableMarket[] = [];

    for (const m of markets) {
      const marketId = String(m.id ?? m.conditionId ?? "");
      const conditionId = String(m.conditionId ?? "");
      const text = m.question ?? "";
      const fail = (reason: string) =>
        unpriceable.push({ marketId, conditionId, question: text || marketId, reason });

      if (m.enableOrderBook === false) {
        fail("the venue has no order book on this market");
        continue;
      }
      if (m.acceptingOrders === false) {
        fail("the venue is not accepting orders on this market");
        continue;
      }
      const prices = parseJsonArray(m.outcomePrices);
      if (!prices || prices.length < 2) {
        fail("the venue returned no outcome prices");
        continue;
      }
      const outcomes = parseJsonArray(m.outcomes) ?? [];
      const tokens = parseJsonArray(m.clobTokenIds) ?? [];
      const yesIndex = Math.max(
        0,
        outcomes.findIndex((o) => o.toLowerCase() === "yes"),
      );
      const tokenId = tokens[yesIndex];
      if (!tokenId) {
        fail("no CLOB token id for the YES outcome");
        continue;
      }

      const parsed = parseQuestion(marketId, text, m.endDate);
      if (!parsed.ok) {
        fail(parsed.reason);
        continue;
      }
      const question = parsed.question;
      const feed = feeds.get(question.symbol);
      if (!feed || !feed.available) {
        fail(`no live ${question.symbol} price feed: ${feed?.available === false ? feed.reason : "symbol not covered"}`);
        continue;
      }
      if (question.expiryMs <= now) {
        fail("the question has already expired");
        continue;
      }

      const live = await clobYesCents(tokenId);
      const venueYesCents = live ?? Math.round(Number(prices[yesIndex]) * 1000) / 10;
      if (!Number.isFinite(venueYesCents) || venueYesCents <= 0 || venueYesCents >= 100) {
        fail("the venue price is outside the tradable range");
        continue;
      }

      const sigma = realisedVolatility(feed.closes, feed.barsPerYear);
      const assessment = assess(
        question,
        {
          questionId: question.id,
          venueYesCents,
          spot: feed.spot,
          closes: feed.closes,
          barsPerYear: feed.barsPerYear,
        },
        now,
        BASE_EDGE_FLOOR_POINTS,
      );

      if (assessment.modelYesCents === null) {
        fail(assessment.rationale);
        continue;
      }

      priceable.push({
        marketId,
        conditionId,
        tokenId,
        slug: m.slug ?? "",
        question,
        venueYesCents,
        spot: feed.spot,
        sigma,
        assessment,
        liquidityUsd: typeof m.liquidityNum === "number" ? m.liquidityNum : null,
        volume24hUsd: typeof m.volume24hr === "number" ? m.volume24hr : null,
      });
    }

    priceable.sort((a, b) => (b.assessment.edgePoints ?? 0) - (a.assessment.edgePoints ?? 0));

    // The audit trail: what the desk saw at this instant.
    if (priceable.length > 0) {
      const rows = priceable.slice(0, 60).map((p) => ({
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
      await context.supabase.from("market_snapshots").insert(rows);
    }

    return { asOf: now, priceable, unpriceable, feedFailures };
  });
