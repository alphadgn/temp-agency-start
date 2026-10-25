import { z } from "zod";

import {
  horizonFor,
  MAX_PLAUSIBLE_EDGE_POINTS,
  MIN_HOURS_TO_EXPIRY,
  REFUSAL_LABEL,
  SATURATION_CENTS,
  roundLimitUpToTick,
  type DeskBoard,
  type ImplausibleEdge,
  type PriceFeed,
  type PriceableMarket,
  type RefusalCode,
  type UnpriceableMarket,
  type VolHorizon,
} from "@/domain/board";
import { bucketKey } from "@/domain/desk-run";
import { parseQuestion } from "@/domain/question-parse";
import { assess, BASE_EDGE_FLOOR_POINTS, realisedVolatility, type Question } from "@/domain/pricing";

/**
 * The real read path, server-only. Two hosts, both public:
 *  - Coinbase Exchange for spot and hourly closes.
 *  - Polymarket Gamma for the question set, and the CLOB for the live price.
 *
 * Nothing here invents a number. When a host cannot answer, the caller is
 * told which one and why. The desk run and the board read the same code, so
 * two surfaces can never disagree about what the venue said.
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

/**
 * Spot and the close series for one granularity, oldest first. Coinbase
 * returns at most 300 candles, so the granularity chooses the lookback: an
 * hourly read reaches back 12.5 days, a daily read 300 days. Pricing a
 * four-month barrier off 12.5 days of bars is not a small error: sigma
 * dominates barrier probability over long horizons.
 */
async function readFeed(
  symbol: FeedSymbol,
  granularity: 3600 | 21600 | 86400 = 3600,
): Promise<PriceFeed> {
  const horizonBars = { 3600: 24 * 365, 21600: 4 * 365, 86400: 365 } as const;
  try {
    const ticker = (await getJson(`${COINBASE}/products/${symbol}-USD/ticker`)) as {
      price?: string;
    };
    const spot = Number(ticker.price);
    if (!Number.isFinite(spot) || spot <= 0) {
      return { available: false, symbol, reason: "Coinbase returned no usable spot price" };
    }

    const raw = (await getJson(
      `${COINBASE}/products/${symbol}-USD/candles?granularity=${granularity}`,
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
        reason: `only ${closes.length} bars of ${granularity}s data available, too few to measure realised volatility`,
      };
    }

    return {
      available: true,
      symbol,
      spot,
      closes,
      barsPerYear: horizonBars[granularity],
      granularity,
      lookbackDays: Math.round(((closes.length * granularity) / 86400) * 10) / 10,
      at: Date.now(),
    };
  } catch (e) {
    return {
      available: false,
      symbol,
      reason: e instanceof Error ? e.message : "the price feed did not answer",
    };
  }
}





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
  orderMinSize?: number;
  orderPriceMinTickSize?: number;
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
  const perTag = await Promise.all(
    TAGS.map(async (tag) => {
      try {
        return (await getJson(
          `${GAMMA}/events?closed=false&tag_slug=${tag}&order=volume24hr&ascending=false&limit=40`,
        )) as { markets?: GammaMarket[] }[];
      } catch {
        // A tag that does not answer costs that tag's markets, nothing else.
        return [];
      }
    }),
  );
  for (const events of perTag) {
    {
      if (!Array.isArray(events)) continue;
      for (const ev of events) {
        for (const m of ev.markets ?? []) {
          const id = String(m.id ?? m.conditionId ?? "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          out.push(m);
        }
      }
    }
  }
  return out;
}

export interface LiveBook {
  readonly bidCents: number;
  readonly askCents: number;
  /** Shares displayed at the best bid and the best ask. A fill never exceeds them. */
  readonly bidShares: number;
  readonly askShares: number;
  readonly midCents: number;
  readonly spreadCents: number;
  readonly depthUsd: number;
}

export type BookRead =
  | { readonly ok: true; readonly book: LiveBook }
  | { readonly ok: false; readonly code: RefusalCode; readonly reason: string };

interface BookLevel {
  price?: string;
  size?: string;
}

const cents = (p: number) => Math.round(p * 1000) / 10;

/**
 * One read of the book per market. Polymarket's `side` on /price names the
 * side of the BOOK, not your intention: side=buy is the best bid. Buying
 * means crossing to the ask, so the book is read directly and both sides are
 * carried through rather than inferred from a single price call.
 */
export async function clobBook(tokenId: string): Promise<BookRead> {
  let raw: { bids?: BookLevel[]; asks?: BookLevel[]; error?: string };
  try {
    raw = (await getJson(`${CLOB}/book?token_id=${tokenId}`)) as typeof raw;
  } catch (e) {
    return {
      ok: false,
      code: "no_book",
      reason: e instanceof Error ? `the venue returned no book: ${e.message}` : "the venue returned no book",
    };
  }
  if (raw?.error) return { ok: false, code: "no_book", reason: raw.error };

  const level = (rows: BookLevel[] | undefined, pick: "max" | "min") => {
    const parsed = (rows ?? [])
      .map((r) => ({ price: Number(r.price), size: Number(r.size) }))
      .filter((r) => Number.isFinite(r.price) && r.price > 0 && r.price < 1 && Number.isFinite(r.size) && r.size > 0);
    if (parsed.length === 0) return null;
    const best = parsed.reduce((b, r) =>
      pick === "max" ? (r.price > b.price ? r : b) : r.price < b.price ? r : b,
    );
    const depth = parsed.reduce((s, r) => s + r.price * r.size, 0);
    return { price: best.price, size: best.size, depth };
  };

  const bid = level(raw?.bids, "max");
  const ask = level(raw?.asks, "min");
  if (!bid && !ask) return { ok: false, code: "no_book", reason: "the book is empty on both sides" };
  if (!bid || !ask) {
    return {
      ok: false,
      code: "one_sided_book",
      reason: `the book has ${bid ? "no ask side" : "no bid side"}, and one side is not a market`,
    };
  }
  if (ask.price <= bid.price) {
    return { ok: false, code: "no_book", reason: "the book crosses itself, so it cannot be read" };
  }

  const bidCents = cents(bid.price);
  const askCents = cents(ask.price);
  if (bidCents <= 1 || askCents >= 99) {
    return {
      ok: false,
      code: "settled_price",
      reason: `the venue prices this as settled: bid ${bidCents}c, ask ${askCents}c`,
    };
  }

  return {
    ok: true,
    book: {
      bidCents,
      askCents,
      bidShares: bid.size,
      askShares: ask.size,
      midCents: Math.round(((bidCents + askCents) / 2) * 10) / 10,
      spreadCents: Math.round((askCents - bidCents) * 10) / 10,
      depthUsd: Math.round(bid.depth + ask.depth),
    },
  };
}

/** What it costs right now to BUY the named outcome, in cents. */
export async function liveCostCents(
  tokenId: string,
  outcome: "yes" | "no",
): Promise<number | null> {
  const read = await clobBook(tokenId);
  if (!read.ok) return null;
  return outcome === "yes"
    ? read.book.askCents
    : Math.round((100 - read.book.bidCents) * 10) / 10;
}

/**
 * What a held position could actually be SOLD for right now, in cents. A mark
 * taken from the ask values a position at what it would cost to buy again,
 * which is not a price anyone would pay you.
 */
export async function liveSellCents(
  tokenId: string,
  outcome: "yes" | "no",
): Promise<number | null> {
  const read = await clobBook(tokenId);
  if (!read.ok) return null;
  const cents =
    outcome === "yes" ? read.book.bidCents : Math.round((100 - read.book.askCents) * 10) / 10;
  return cents > 0 ? cents : null;
}

export async function buildBoard(now: number): Promise<DeskBoard> {
  const markets = await gammaMarkets();
  const priceable: PriceableMarket[] = [];
  const unpriceable: UnpriceableMarket[] = [];
  const implausible: ImplausibleEdge[] = [];
  const feedFailures: { symbol: string; reason: string }[] = [];

  interface PreCandidate {
    readonly marketId: string;
    readonly conditionId: string;
    readonly tokenId: string;
    readonly slug: string;
    readonly question: Question;
    readonly horizon: VolHorizon;
    readonly liquidityUsd: number | null;
    readonly volume24hUsd: number | null;
    readonly orderMinSizeShares: number | null;
    readonly tickCents: number | null;
  }
  const pre: PreCandidate[] = [];

  for (const m of markets) {
    const marketId = String(m.id ?? m.conditionId ?? "");
    const conditionId = String(m.conditionId ?? "");
    const text = m.question ?? "";
    const fail = (code: RefusalCode, reason: string) =>
      unpriceable.push({ marketId, conditionId, question: text || marketId, code, reason });

    // Decided or expired markets are history: they leave the board and the
    // refusal list entirely instead of being listed as "expired".
    const endMs = m.endDate ? Date.parse(m.endDate) : Number.NaN;
    if (m.closed === true || (Number.isFinite(endMs) && endMs <= now)) continue;

    if (m.enableOrderBook === false) {
      fail("no_book", "the venue has no order book on this market");
      continue;
    }
    if (m.acceptingOrders === false) {
      fail("no_book", "the venue is not accepting orders on this market");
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
      fail("no_book", "no CLOB token id for the YES outcome");
      continue;
    }

    const parsed = parseQuestion(marketId, text, m.endDate);
    if (!parsed.ok) {
      fail("unpriceable_question", parsed.reason);
      continue;
    }
    const question = parsed.question;
    if (question.expiryMs <= now) continue; // expired by its own wording ("in October" after October): history, not shown
    const hours = (question.expiryMs - now) / 3_600_000;
    if (hours < MIN_HOURS_TO_EXPIRY) {
      fail(
        "near_expiry",
        `${hours.toFixed(1)}h to settlement: the model reads hourly bars and cannot say anything about the next few minutes`,
      );
      continue;
    }

    const tick =
      typeof m.orderPriceMinTickSize === "number" && m.orderPriceMinTickSize > 0
        ? Math.round(m.orderPriceMinTickSize * 10000) / 100
        : null;

    pre.push({
      marketId,
      conditionId,
      tokenId,
      slug: m.slug ?? "",
      question,
      // The volatility horizon follows the question's horizon, not the other
      // way round: 300 candles at the chosen granularity is the lookback.
      horizon: horizonFor(hours / 24),
      liquidityUsd: typeof m.liquidityNum === "number" ? m.liquidityNum : null,
      volume24hUsd: typeof m.volume24hr === "number" ? m.volume24hr : null,
      orderMinSizeShares: typeof m.orderMinSize === "number" ? m.orderMinSize : null,
      tickCents: tick,
    });
  }

  // One read per (symbol, granularity), once for this build. Never per market.
  const wanted = new Map<string, { symbol: FeedSymbol; granularity: 3600 | 21600 | 86400 }>();
  for (const c of pre) {
    const symbol = c.question.symbol as FeedSymbol;
    wanted.set(`${symbol}:${c.horizon.granularity}`, { symbol, granularity: c.horizon.granularity });
  }
  const feeds = new Map<string, PriceFeed>();
  await Promise.all(
    [...wanted.entries()].map(async ([key, req]) => {
      const feed = await readFeed(req.symbol, req.granularity);
      feeds.set(key, feed);
      if (!feed.available) {
        feedFailures.push({
          symbol: `${req.symbol} @ ${req.granularity}s`,
          reason: feed.reason,
        });
      }
    }),
  );

  interface Candidate extends PreCandidate {
    readonly feed: Extract<PriceFeed, { available: true }>;
  }
  const candidates: Candidate[] = [];
  for (const c of pre) {
    const fail = (code: RefusalCode, reason: string) =>
      unpriceable.push({
        marketId: c.marketId,
        conditionId: c.conditionId,
        question: c.question.text,
        code,
        reason,
      });
    const feed = feeds.get(`${c.question.symbol}:${c.horizon.granularity}`);
    if (!feed || !feed.available) {
      fail(
        "no_feed",
        `no live ${c.question.symbol} price feed at ${c.horizon.granularity}s bars: ${feed && !feed.available ? feed.reason : "symbol not covered"}`,
      );
      continue;
    }
    // Refuse rather than stretch: a sigma measured over a window shorter than
    // the question's own horizon is not supported by the data.
    const daysToExpiry = (c.question.expiryMs - now) / 86_400_000;
    if (feed.lookbackDays < daysToExpiry) {
      fail(
        "lookback_too_short",
        `the question runs ${daysToExpiry.toFixed(1)} days and the longest lookback available is ${feed.lookbackDays.toFixed(1)} days of ${c.horizon.granularity}s bars: the volatility estimate would not be supported by the data`,
      );
      continue;
    }
    candidates.push({ ...c, feed });
  }


  // The live book or nothing. A stale Gamma figure is not a price this desk
  // is allowed to act on, and a single /price call reads the wrong side.
  const books = await Promise.all(candidates.map((c) => clobBook(c.tokenId)));

  candidates.forEach((c, i) => {
    const { marketId, conditionId, tokenId, question, feed } = c;
    const fail = (code: RefusalCode, reason: string) =>
      unpriceable.push({ marketId, conditionId, question: question.text, code, reason });

    const read = books[i]!;
    if (!read.ok) {
      fail(read.code, read.reason);
      return;
    }
    const book = read.book;

    const sigma = realisedVolatility(feed.closes, feed.barsPerYear);
    const assessment = assess(
      question,
      {
        questionId: question.id,
        venueYesCents: book.midCents,
        spot: feed.spot,
        closes: feed.closes,
        barsPerYear: feed.barsPerYear,
      },
      now,
      BASE_EDGE_FLOOR_POINTS,
    );

    if (assessment.modelYesCents === null || assessment.edgePoints === null) {
      fail("unpriceable_question", assessment.rationale);
      return;
    }

    const model = assessment.modelYesCents;
    if (model <= SATURATION_CENTS || model >= 100 - SATURATION_CENTS) {
      fail(
        "model_saturated",
        `the model reads ${model.toFixed(1)}c, within ${SATURATION_CENTS}c of certainty: a certainty is not a trade`,
      );
      return;
    }

    const hoursToExpiry = (question.expiryMs - now) / 3_600_000;
    if (Math.abs(assessment.edgePoints) > MAX_PLAUSIBLE_EDGE_POINTS) {
      implausible.push({
        marketId,
        question: question.text,
        modelYesCents: model,
        midCents: book.midCents,
        bidCents: book.bidCents,
        askCents: book.askCents,
        edgePoints: assessment.edgePoints,
        hoursToExpiry,
      });
      fail(
        "implausible_edge",
        `model ${model.toFixed(1)}c against a ${book.midCents.toFixed(1)}c mid is ${assessment.edgePoints.toFixed(1)}pt: a genuine mispricing that size does not survive on a liquid market, so this is read as a data fault`,
      );
      return;
    }

    // What it costs to buy the assessed outcome, after crossing the spread.
    const rawCost =
      assessment.outcome === "yes"
        ? book.askCents
        : Math.round((100 - book.bidCents) * 10) / 10;
    const costCents = roundLimitUpToTick(rawCost, c.tickCents);
    const modelForOutcome =
      assessment.outcome === "yes" ? model : Math.round((100 - model) * 10) / 10;
    const crossEdgePoints = Math.round((modelForOutcome - costCents) * 10) / 10;

    if (book.spreadCents >= Math.abs(assessment.edgePoints)) {
      fail(
        "spread_exceeds_edge",
        `the book is ${book.spreadCents.toFixed(1)}c wide against a ${Math.abs(assessment.edgePoints).toFixed(1)}pt edge, so the spread eats the whole trade`,
      );
      return;
    }

    const crossingNote = `model ${modelForOutcome.toFixed(1)}c against a ${(assessment.outcome === "yes" ? book.midCents : Math.round((100 - book.midCents) * 10) / 10).toFixed(1)}c mid; the ask is ${costCents.toFixed(1)}c, so the edge after crossing the spread is ${crossEdgePoints.toFixed(1)}pt`;

    priceable.push({
      marketId,
      conditionId,
      tokenId,
      slug: c.slug,
      question,
      venueYesCents: book.midCents,
      book,
      tickCents: c.tickCents,
      costCents,
      crossEdgePoints,
      spot: feed.spot,
      sigma,
      horizon: c.horizon,
      bucket: bucketKey(question.symbol, question.expiryMs),
      assessment: { ...assessment, rationale: `${assessment.rationale}; ${crossingNote}` },
      liquidityUsd: c.liquidityUsd,
      volume24hUsd: c.volume24hUsd,
      orderMinSizeShares: c.orderMinSizeShares,
    });
  });

  priceable.sort((a, b) => b.crossEdgePoints - a.crossEdgePoints);

  const counts = new Map<RefusalCode, number>();
  for (const u of unpriceable) counts.set(u.code, (counts.get(u.code) ?? 0) + 1);
  const refusalCounts = [...counts.entries()]
    .map(([code, count]) => ({ code, label: REFUSAL_LABEL[code], count }))
    .sort((a, b) => b.count - a.count);

  return { asOf: now, priceable, unpriceable, refusalCounts, implausible, feedFailures };
}

export { readFeed };

/**
 * One market, read by condition id. Used to settle a position: only a closed
 * market with a clean 1/0 outcome is a settlement, and that judgement is the
 * caller's.
 */
export async function gammaMarketByCondition(conditionId: string): Promise<{
  closed: boolean | null;
  outcomes: string[] | null;
  outcomePrices: string[] | null;
  orderMinSize: number | null;
  tickCents: number | null;
} | null> {
  try {
    const raw = (await getJson(
      `${GAMMA}/markets?condition_ids=${encodeURIComponent(conditionId)}`,
    )) as GammaMarket[];
    const m = Array.isArray(raw) ? raw[0] : null;
    if (!m) return null;
    const tick =
      typeof m.orderPriceMinTickSize === "number" && m.orderPriceMinTickSize > 0
        ? Math.round(m.orderPriceMinTickSize * 1000) / 10
        : null;
    return {
      closed: typeof m.closed === "boolean" ? m.closed : null,
      outcomes: parseJsonArray(m.outcomes),
      outcomePrices: parseJsonArray(m.outcomePrices),
      orderMinSize: typeof m.orderMinSize === "number" ? m.orderMinSize : null,
      tickCents: tick,
    };
  } catch {
    return null;
  }
}

