/**
 * Researcher packet. Each indicator carries value, source, timestamp and
 * interpretation. An unread feed stays unchecked. This module does not
 * place, approve or cancel an order.
 */
import { ema, rsi, sma } from "@/domain/indicators";
import {
  nearestLiquidationClusters,
  projectLiquidationClusters,
} from "@/domain/liquidation-clusters";
import { atr, confluence, structureOf } from "@/domain/market-confluence";
import type { Bar } from "@/domain/market-conditions";
import { marketOverlays } from "@/domain/market-overlays";
import {
  largeBookLevels,
  piCycle,
  tdSequential,
  LARGE_BOOK_LEVEL_USD,
} from "@/domain/researcher-indicators";
import type { DominanceRead, FearGreedRead, StablecoinCapRead } from "@/domain/researcher-public";
import {
  RESEARCHER_INDICATORS,
  RESEARCHER_REQUIRED_EVIDENCE,
  RESEARCHER_STANDARD_ID,
  STOP_NOISE_ATR_MULTIPLE,
  SETUP_REPORT_ITEMS,
  notApplicableIndicatorIds,
  researcherIndicator,
  type IndicatorCadence,
  type ResearcherGroupId,
} from "@/domain/researcher-standard";
import type { FuturesSnapshot } from "@/domain/scan-checklist";
import { macd } from "@/domain/scan-indicators";

export interface IndicatorField {
  readonly id: string;
  readonly group: ResearcherGroupId;
  readonly label: string;
  readonly value: number | string | null;
  readonly source: string;
  readonly observedAt: string | null;
  readonly interpretation: string;
  readonly availability: "available" | "unavailable" | "not_applicable";
  readonly checked: boolean;
  readonly kind: "observation" | "estimate";
  readonly cadence: IndicatorCadence;
}

export interface SetupReportItem {
  readonly n: number;
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface ResearcherCycleInput {
  readonly fearGreed: FearGreedRead | null;
  readonly btcDominance: DominanceRead | null;
  readonly stablecoins: StablecoinCapRead | null;
  readonly btcDailyCloses: readonly number[] | null;
}

export interface ResearcherPacketInput {
  readonly asset: string;
  readonly pair: string;
  readonly timeframe: "4h";
  readonly observedAt: string;
  readonly price: number | null;
  readonly lean: "long" | "short" | "no_trade";
  readonly confidence: "low" | "medium" | "high" | null;
  readonly bars: readonly Bar[];
  readonly dailyCloses: readonly number[];
  readonly book: {
    bids: { price: number; qty: number }[];
    asks: { price: number; qty: number }[];
  } | null;
  readonly bookQuoteUsd: number | null;
  readonly futures: FuturesSnapshot | "na" | "unavailable";
  readonly entryIdea: string | null;
  readonly invalidation: number | null;
  readonly target: number | null;
  readonly makerRatio: number | null;
  readonly takerRatio: number | null;
  readonly setup: boolean;
  readonly reason: string;
  /** Observed stop. When omitted, the scan invalidation is the stop. */
  readonly stop?: number | null;
  /** Observed thesis. When omitted, a non-empty scan reason is the thesis. */
  readonly thesis?: string | null;
  /** Supplied size only. The scan path supplies the house-default stake. */
  readonly positionSizing?: string | null;
  /** When false, Coinglass-dependent items 10–12 stay n/a. */
  readonly coinglassVerified?: boolean;
  /** Supplied scenarios. When omitted, the mission bar restates levels that were read. */
  readonly scenarios?: string | null;
  readonly cycle: ResearcherCycleInput | null;
}

export interface ResearcherVerdictInput {
  readonly candidate: boolean;
  readonly lean: "long" | "short" | "no_trade";
  readonly price: number | null;
  readonly atr: number | null;
  readonly confluenceScore: number;
  readonly confluenceDirection: "bullish" | "bearish" | "neutral";
  readonly entry: string | null;
  readonly invalidation: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly rewardRisk: string | null;
  readonly thesis: string | null;
  readonly positionSizing: string | null;
  readonly scenarios: string | null;
  /** Indicator ids with a checked value from a verified feed. */
  readonly reliable: ReadonlySet<string>;
  /** Ids that are n/a and must not pass or fail the setup. */
  readonly notApplicable?: ReadonlySet<string>;
}

export interface ResearcherVerdict {
  readonly verdict: "pass" | "fail" | null;
  readonly incomplete: boolean;
  readonly failReasons: readonly string[];
  readonly disposition: "recommendation" | "fail" | "no_setup";
}

export interface ResearcherPacket {
  readonly standardId: typeof RESEARCHER_STANDARD_ID;
  /** True when the scan marked a long or short setup, including one that then fails. */
  readonly qualifyingSetup: boolean;
  readonly verdict: ResearcherVerdict["verdict"];
  readonly incomplete: boolean;
  readonly failReasons: readonly string[];
  readonly disposition: ResearcherVerdict["disposition"];
  readonly fields: readonly IndicatorField[];
  readonly report: readonly SetupReportItem[];
}

const OHLC_SOURCE =
  "Kraken public OHLC, closed candles. The timestamp is when this response was read. The stored bar does not carry the exchange candle open time.";
const FUTURES_SOURCE = "Kraken Futures public ticker";
const DEPTH_SOURCE = "Kraken public Depth, one snapshot, thinner side of the first 10 levels";

export function readingIntegrityProblem(field: IndicatorField): string | null {
  if (!field.label.trim() || !field.source.trim() || !field.interpretation.trim()) {
    return "value, source, timestamp and interpretation are required fields; source and interpretation were empty";
  }
  const spec = researcherIndicator(field.id);
  if (spec?.feed === "coinglass" && field.checked) return "Coinglass indicator was marked checked";
  if (spec && !spec.verified && field.checked) return "unverified indicator was marked checked";
  if (field.availability === "not_applicable") {
    if (field.value !== null || field.checked) return "n/a indicator carried a value or was marked checked";
  } else if (field.availability === "unavailable") {
    if (field.value !== null || field.checked)
      return "unavailable indicator carried a value or was marked checked";
  } else if (field.value === null || !field.checked || !field.observedAt) {
    return "available indicator needs a value, a timestamp and checked true";
  }
  if (field.kind === "estimate" && !/estimate/i.test(field.interpretation)) {
    return "estimate was not labelled as an estimate";
  }
  if (
    /guaranteed liquidation/i.test(field.interpretation) &&
    !/not a guaranteed/i.test(field.interpretation)
  ) {
    return "liquidation wording claimed a guarantee";
  }
  return null;
}

export function buildResearcherPacket(input: ResearcherPacketInput): ResearcherPacket {
  const at = input.observedAt;
  const fields = [...setupFields(input, at), ...cycleFields(input, at), ...uncheckedFields(at, input.coinglassVerified ?? false)];
  for (const field of fields) {
    const problem = readingIntegrityProblem(field);
    if (problem) throw new Error(`${field.id}: ${problem}`);
  }
  const ids = fields.map((field) => field.id);
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate indicator in packet");
  const qualifyingSetup = input.setup && (input.lean === "long" || input.lean === "short");
  const trade = tradeFill(input, qualifyingSetup);
  const read = confluence(input.bars);
  const verdict = decideResearcherVerdict({
    candidate: qualifyingSetup,
    lean: input.lean,
    price: finiteNumber(input.price),
    atr: atr(input.bars, 14),
    confluenceScore: read.score,
    confluenceDirection: read.direction,
    ...trade,
    reliable: reliableIds(fields),
    notApplicable: notApplicableIndicatorIds(input.coinglassVerified ?? false),
  });
  const report = buildReport(input, fields, qualifyingSetup, trade, verdict);
  if (
    report.length !== SETUP_REPORT_ITEMS.length ||
    report.some((item, index) => item.n !== index + 1)
  ) {
    throw new Error("Setup report must list every ordered item");
  }
  return {
    standardId: RESEARCHER_STANDARD_ID,
    qualifyingSetup,
    verdict: verdict.verdict,
    incomplete: verdict.incomplete,
    failReasons: verdict.failReasons,
    disposition: verdict.disposition,
    fields,
    report,
  };
}

/** PASS only when every required field is a real reading. Anything missing is FAIL. */
export function decideResearcherVerdict(input: ResearcherVerdictInput): ResearcherVerdict {
  if (!input.candidate) {
    return { verdict: null, incomplete: false, failReasons: [], disposition: "no_setup" };
  }
  const incomplete: string[] = [];
  const merits: string[] = [];
  if (!input.entry) incomplete.push("entry was not available");
  if (input.invalidation === null) incomplete.push("invalidation was not available");
  if (input.stop === null) incomplete.push("stop was not available");
  if (input.target === null) {
    incomplete.push("target was not available");
    merits.push("no target");
  }
  if (!input.rewardRisk) incomplete.push("risk/reward was not available");
  if (!input.thesis) incomplete.push("thesis was not available");
  if (!input.positionSizing) incomplete.push("position sizing was not available");
  if (!input.scenarios) incomplete.push("scenarios were not available");
  if (input.price === null) incomplete.push("verified price was not available");
  const na = input.notApplicable ?? notApplicableIndicatorIds(false);
  for (const item of RESEARCHER_REQUIRED_EVIDENCE) {
    const groups = item.groups.filter((group) => !group.every((id) => na.has(id)));
    if (groups.length === 0) continue;
    const filled = groups.every((group) => group.some((id) => input.reliable.has(id)));
    if (!filled) incomplete.push(`${item.label} was not available`);
  }
  if (input.stop !== null && input.price !== null) {
    const wrongSide =
      (input.lean === "long" && input.price <= input.stop) ||
      (input.lean === "short" && input.price >= input.stop);
    if (wrongSide) merits.push("price already through the level");
    else if (input.atr === null) {
      incomplete.push("ATR was not available, so the stop was not compared with the noise");
    } else if (Math.abs(input.price - input.stop) < input.atr * STOP_NOISE_ATR_MULTIPLE) {
      merits.push("stop inside the noise");
    }
  }
  if (input.target !== null && input.price !== null) {
    const throughTarget =
      (input.lean === "long" && input.price >= input.target) ||
      (input.lean === "short" && input.price <= input.target);
    if (throughTarget) merits.push("price already through the level");
  }
  if (input.confluenceScore === 0 || input.confluenceDirection === "neutral") {
    merits.push("no confluence");
  }
  const failReasons = [...new Set([...incomplete, ...merits])];
  if (failReasons.length === 0) {
    return { verdict: "pass", incomplete: false, failReasons: [], disposition: "recommendation" };
  }
  return {
    verdict: "fail",
    incomplete: incomplete.length > 0,
    failReasons,
    disposition: "fail",
  };
}

/** A failed setup leaves the pass path. A pass keeps the checklist. A non-setup is unchanged. */
export function applyResearcherGate<
  T extends { setup: boolean; lean: "long" | "short" | "no_trade"; reason: string },
>(checklist: T, packet: Pick<ResearcherPacket, "verdict" | "failReasons">): T {
  if (packet.verdict !== "fail") return checklist;
  const reason = packet.failReasons.length
    ? `FAIL: ${packet.failReasons.join(" ")}`
    : "FAIL: the setup did not pass.";
  return { ...checklist, setup: false, lean: "no_trade", reason };
}

function setupFields(input: ResearcherPacketInput, at: string): IndicatorField[] {
  const closes = input.bars.map((bar) => bar.close);
  const haveBars = closes.length > 0 && closes.every((close) => close > 0);
  return [
    rsiField(closes, haveBars, at),
    macdField(closes, haveBars, at),
    emaField(closes, haveBars, at),
    maField(closes, haveBars, at),
    bollingerField(input.bars, at),
    atrField(input.bars, input.price, at),
    structureField(input.bars, at),
    volumeField(input.bars, haveBars, at),
    tdField(input.bars, at),
    ...futuresFields(input, closes, at),
    depthField(input, at),
    largeBookField(input, at),
  ];
}

function cycleFields(input: ResearcherPacketInput, at: string): IndicatorField[] {
  const cycle = input.cycle;
  const btcCloses = cycle?.btcDailyCloses ?? (input.asset === "BTC" ? input.dailyCloses : null);
  return [
    fearGreedField(cycle?.fearGreed ?? null, at),
    dominanceField(cycle?.btcDominance ?? null, at),
    piField(btcCloses, at),
    stableField(cycle?.stablecoins ?? null, at),
  ];
}

function uncheckedFields(at: string, coinglassVerified: boolean): IndicatorField[] {
  const na = notApplicableIndicatorIds(coinglassVerified);
  return RESEARCHER_INDICATORS.filter((item) => !item.verified).map((item) => {
    if (na.has(item.id)) {
      return notApplicable(
        item.id,
        at,
        "n/a. Not applicable until the Coinglass key is verified. Not checked.",
      );
    }
    return unavailable(
      item.id,
      at,
      item.unavailableReason ?? "Unavailable. Not checked.",
      item.feed === "coinglass" ? "Coinglass" : "not read",
    );
  });
}

function rsiField(closes: readonly number[], haveBars: boolean, at: string): IndicatorField {
  const value = haveBars ? rsi(closes, 14) : null;
  if (value === null)
    return unavailable(
      "rsi",
      at,
      "RSI was not checked. Closed candles were missing or too short.",
      OHLC_SOURCE,
    );
  const rounded = num(value);
  return observation(
    "rsi",
    at,
    rounded,
    OHLC_SOURCE,
    perspectives(
      `RSI(14) is ${rounded}.`,
      rounded < 70
        ? "momentum is not overbought on this scale."
        : "this print is at or above 70, so a breakout is already stretched.",
      rounded > 30
        ? "momentum is not oversold on this scale."
        : "this print is at or below 30, so a decline is already stretched.",
    ),
  );
}

function macdField(closes: readonly number[], haveBars: boolean, at: string): IndicatorField {
  const reading = haveBars ? macd(closes) : null;
  if (!reading)
    return unavailable(
      "macd",
      at,
      "MACD was not checked. Closed candles were missing or too short.",
      OHLC_SOURCE,
    );
  const histogram = num(reading.histogram);
  return observation(
    "macd",
    at,
    histogram,
    OHLC_SOURCE,
    perspectives(
      `MACD histogram is ${histogram}. MACD line ${num(reading.macd)}, signal ${num(reading.signal)}.`,
      histogram > 0 ? "the histogram is above zero." : "the histogram is not above zero.",
      histogram < 0 ? "the histogram is below zero." : "the histogram is not below zero.",
    ),
  );
}

function emaField(closes: readonly number[], haveBars: boolean, at: string): IndicatorField {
  const e20 = haveBars ? ema(closes, 20) : null;
  if (e20 === null)
    return unavailable(
      "ema",
      at,
      "EMA was not checked. There were not enough closed candles for EMA20.",
      OHLC_SOURCE,
    );
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const price = closes.at(-1)!;
  const stack = `EMA20 ${num(e20)}, EMA50 ${e50 === null ? "not enough closes" : num(e50)}, EMA200 ${e200 === null ? "not enough closes" : num(e200)}.`;
  const above = price > e20;
  return observation(
    "ema",
    at,
    num(e20),
    OHLC_SOURCE,
    perspectives(
      stack,
      above ? "the last close is above EMA20." : "the last close is not above EMA20.",
      above
        ? "the same close is extended above EMA20 and can fail back through it."
        : "the last close is below EMA20.",
    ),
  );
}

function maField(closes: readonly number[], haveBars: boolean, at: string): IndicatorField {
  const m20 = haveBars ? sma(closes, 20) : null;
  if (m20 === null)
    return unavailable(
      "ma",
      at,
      "MA was not checked. There were not enough closed candles for SMA20.",
      OHLC_SOURCE,
    );
  const m50 = sma(closes, 50);
  return observation(
    "ma",
    at,
    num(m20),
    OHLC_SOURCE,
    `SMA20 is ${num(m20)}. SMA50 is ${m50 === null ? "not enough closes" : num(m50)}. These are simple averages, separate from the EMAs.`,
  );
}

function bollingerField(bars: readonly Bar[], at: string): IndicatorField {
  const bands = bars.length ? marketOverlays(bars).bollinger : null;
  if (!bands || bands.z === null)
    return unavailable(
      "bollinger",
      at,
      "Bollinger Bands were not checked. There were not enough closed candles.",
      OHLC_SOURCE,
    );
  return observation(
    "bollinger",
    at,
    num(bands.z),
    OHLC_SOURCE,
    `Bollinger z is ${num(bands.z)}. Middle ${num(bands.middle)}, upper ${num(bands.upper)}, lower ${num(bands.lower)}. Price is ${bands.position} the bands.`,
  );
}

function atrField(bars: readonly Bar[], price: number | null, at: string): IndicatorField {
  const value = atr(bars, 14);
  if (value === null || !(value > 0))
    return unavailable(
      "atr",
      at,
      "ATR was not checked. There were not enough closed candles.",
      OHLC_SOURCE,
    );
  const pct = price && price > 0 ? num((value / price) * 100) : null;
  return observation(
    "atr",
    at,
    num(value),
    OHLC_SOURCE,
    `ATR(14) is ${num(value)}${pct === null ? "." : `, ${pct}% of the last verified price.`} This is a scored range reading, not a stop.`,
  );
}

function structureField(bars: readonly Bar[], at: string): IndicatorField {
  if (bars.length < 20)
    return unavailable(
      "price_structure",
      at,
      "Price structure was not checked. Fewer than 20 closed candles were read.",
      OHLC_SOURCE,
    );
  const structure = structureOf(bars);
  return observation(
    "price_structure",
    at,
    structure,
    OHLC_SOURCE,
    perspectives(
      `Swing structure on the last 40 closed candles is ${structure}.`,
      structure === "bullish"
        ? "higher highs and higher lows support a breakout case."
        : "this structure does not show higher highs and higher lows.",
      structure === "bearish"
        ? "lower highs and lower lows support a reversal case."
        : "this structure does not show lower highs and lower lows.",
    ),
  );
}

function volumeField(bars: readonly Bar[], haveBars: boolean, at: string): IndicatorField {
  const vols = bars.map((bar) => bar.volume);
  const avg = haveBars ? sma(vols.slice(0, -1), 20) : null;
  const last = vols.at(-1);
  if (avg === null || !(avg > 0) || last === undefined) {
    return unavailable(
      "volume",
      at,
      "Trading volume was not checked. Volume history was missing.",
      OHLC_SOURCE,
    );
  }
  const ratio = num(last / avg);
  return observation(
    "volume",
    at,
    ratio,
    OHLC_SOURCE,
    `Last closed volume is ${ratio} times the prior 20-candle average. This is Kraken-printed volume, not a claim about hidden liquidity.`,
  );
}

function tdField(bars: readonly Bar[], at: string): IndicatorField {
  const td = tdSequential(bars);
  if (!td)
    return unavailable(
      "td_sequential",
      at,
      "TD Sequential was not checked. Fewer than 13 closed candles were read.",
      OHLC_SOURCE,
    );
  const signed = td.sellSetup > 0 ? td.sellSetup : td.buySetup > 0 ? -td.buySetup : 0;
  const side = td.sellSetup > 0 ? "sell" : td.buySetup > 0 ? "buy" : "none";
  const countdown =
    td.countdown === null
      ? "Countdown has not started."
      : `${td.countdownSide} countdown ${td.countdown} of 13.`;
  return observation(
    "td_sequential",
    at,
    signed,
    OHLC_SOURCE,
    `Current setup streak is ${side} ${Math.abs(signed)}. ${countdown} A count is not a guarantee of direction.`,
  );
}

function futuresFields(
  input: ResearcherPacketInput,
  closes: readonly number[],
  at: string,
): IndicatorField[] {
  if (input.futures === "na") {
    const reason = "Kraken lists no perpetual for this asset. Not checked.";
    return ["open_interest", "funding_rate", "futures_basis", "liquidation_projection"].map((id) =>
      unavailable(id, at, reason, FUTURES_SOURCE),
    );
  }
  if (input.futures === "unavailable") {
    const reason = "Kraken Futures ticker was not read. Not checked.";
    return ["open_interest", "funding_rate", "futures_basis", "liquidation_projection"].map((id) =>
      unavailable(id, at, reason, FUTURES_SOURCE),
    );
  }
  const quote = input.futures;
  const oi =
    quote.openInterest !== null && quote.openInterest > 0
      ? observation(
          "open_interest",
          at,
          num(quote.openInterest),
          FUTURES_SOURCE,
          `Open interest is ${num(quote.openInterest)} as Kraken Futures published it. This is one venue. It is not global open interest and it is not net capital inflow.`,
        )
      : unavailable(
          "open_interest",
          at,
          "The Kraken Futures ticker was read and open interest was empty. Not checked.",
          FUTURES_SOURCE,
        );
  const funding =
    quote.fundingRate !== null && Number.isFinite(quote.fundingRate)
      ? observation(
          "funding_rate",
          at,
          num(quote.fundingRate),
          FUTURES_SOURCE,
          perspectives(
            `Kraken relative funding is ${num(quote.fundingRate)}. This is one venue's rate, not an OI-weighted or volume-weighted aggregate.`,
            quote.fundingRate < 0
              ? "shorts are paying longs on this venue."
              : "this rate does not show shorts paying longs.",
            quote.fundingRate > 0
              ? "longs are paying shorts on this venue."
              : "this rate does not show longs paying shorts.",
          ),
        )
      : unavailable(
          "funding_rate",
          at,
          "The Kraken Futures ticker was read and funding was empty. Not checked.",
          FUTURES_SOURCE,
        );
  const basis =
    quote.basisPct !== null && Number.isFinite(quote.basisPct)
      ? observation(
          "futures_basis",
          at,
          num(quote.basisPct),
          FUTURES_SOURCE,
          perspectives(
            `Basis is ${num(quote.basisPct)} percent, mark versus index on Kraken Futures.`,
            quote.basisPct > 0
              ? "the perpetual is at a premium to the index."
              : "the perpetual is not at a premium to the index.",
            quote.basisPct < 0
              ? "the perpetual is at a discount to the index."
              : "the perpetual is not at a discount to the index.",
          ),
        )
      : unavailable(
          "futures_basis",
          at,
          "The Kraken Futures ticker was read and basis could not be computed. Not checked.",
          FUTURES_SOURCE,
        );
  return [oi, funding, basis, projectionField(input, closes, quote, at)];
}

function projectionField(
  input: ResearcherPacketInput,
  closes: readonly number[],
  quote: FuturesSnapshot,
  at: string,
): IndicatorField {
  if (quote.openInterest === null || !(quote.openInterest > 0) || closes.length < 2) {
    return unavailable(
      "liquidation_projection",
      at,
      "Modelled liquidation bands were not produced because open interest or price history was missing. Not checked.",
      FUTURES_SOURCE,
    );
  }
  const projected = projectLiquidationClusters({
    prices: closes,
    openInterest: quote.openInterest,
    fundingRate: quote.fundingRate,
  });
  const price = input.price ?? closes.at(-1) ?? null;
  const read = nearestLiquidationClusters(price, projected);
  const above = read?.above ? num(read.above.price) : null;
  const below = read?.below ? num(read.below.price) : null;
  const value = below ?? above;
  if (value === null) {
    return unavailable(
      "liquidation_projection",
      at,
      "Modelled liquidation bands were not produced. Not checked.",
      FUTURES_SOURCE,
    );
  }
  return estimate(
    "liquidation_projection",
    at,
    value,
    FUTURES_SOURCE,
    `Estimate only. Nearest modelled band below ${below ?? "none"}, above ${above ?? "none"}. Scaled by Kraken open interest. Not a liquidation heatmap and not a guaranteed liquidation price.`,
  );
}

function depthField(input: ResearcherPacketInput, at: string): IndicatorField {
  if (input.bookQuoteUsd === null || !Number.isFinite(input.bookQuoteUsd)) {
    return unavailable(
      "order_book_depth",
      at,
      "Order book depth was not read. Not checked.",
      DEPTH_SOURCE,
    );
  }
  return observation(
    "order_book_depth",
    at,
    num(input.bookQuoteUsd),
    DEPTH_SOURCE,
    `Thinner side of the first 10 levels is ${num(input.bookQuoteUsd)} USD. One snapshot, not a full-book guarantee.`,
  );
}

function largeBookField(input: ResearcherPacketInput, at: string): IndicatorField {
  if (!input.book)
    return unavailable(
      "large_order_book",
      at,
      "The order book was not read, so large levels were not checked.",
      DEPTH_SOURCE,
    );
  const levels = largeBookLevels(input.book);
  const top = levels[0];
  return observation(
    "large_order_book",
    at,
    levels.length,
    DEPTH_SOURCE,
    `${levels.length} level(s) at or above ${LARGE_BOOK_LEVEL_USD} USD quote on this snapshot.${top ? ` Largest is a ${top.side} at ${num(top.price)} for ${num(top.quoteUsd)} USD.` : " Zero is an observation from a book that was read."} Not a heatmap.`,
  );
}

function fearGreedField(read: FearGreedRead | null, at: string): IndicatorField {
  if (!read)
    return unavailable(
      "fear_greed",
      at,
      "Fear & Greed was not read this cycle. Not checked.",
      "alternative.me Fear and Greed",
    );
  return observation(
    "fear_greed",
    isoFromUnix(read.publishedAt),
    read.value,
    "alternative.me Fear and Greed",
    perspectives(
      `Index ${read.value}, ${read.classification}. Published by alternative.me. Daily series.`,
      read.value <= 45
        ? "a low index is sometimes read as washed-out conditions."
        : "this print is not in the fear zone.",
      read.value >= 55
        ? "a high index is stretched optimism, not a sell order."
        : "this print is not a buy signal.",
    ),
  );
}

function dominanceField(read: DominanceRead | null, at: string): IndicatorField {
  if (!read)
    return unavailable(
      "btc_dominance",
      at,
      "Bitcoin dominance was not read this cycle. Not checked.",
      "CoinGecko global",
    );
  const stamp = read.publishedAt ? isoFromUnix(read.publishedAt) : at;
  return observation(
    "btc_dominance",
    stamp,
    num(read.btcPct),
    "CoinGecko global market_cap_percentage.btc",
    `Bitcoin dominance is ${num(read.btcPct)} percent as CoinGecko published it.`,
  );
}

function piField(closes: readonly number[] | null, at: string): IndicatorField {
  const cycle = closes ? piCycle(closes) : null;
  if (!cycle) {
    return unavailable(
      "pi_cycle",
      at,
      "Pi Cycle was not checked. Fewer than 350 Bitcoin daily closes were available, or the daily series was not read.",
      "Kraken public XBTUSD daily OHLC",
    );
  }
  return observation(
    "pi_cycle",
    at,
    num(cycle.distancePct),
    "Kraken public XBTUSD daily OHLC, 111-day SMA versus 2 times the 350-day SMA",
    `111-day average ${num(cycle.sma111)}, twice the 350-day average ${num(cycle.sma350Twice)}, distance ${num(cycle.distancePct)} percent of the last close. The 111-day average is ${cycle.above ? "above" : "not above"} that line${cycle.crossedAbove ? " and crossed above it on this close" : ""}. Coverage is the Kraken daily window verified on 2026-12-07 (about 720 candles), not full Bitcoin history. Read once per cycle.`,
  );
}

function stableField(read: StablecoinCapRead | null, at: string): IndicatorField {
  if (!read)
    return unavailable(
      "stablecoin_mcap",
      at,
      "Stablecoin market capitalisation was not read this cycle. Not checked.",
      "CoinGecko stablecoin category",
    );
  const stamp = read.publishedAt ?? at;
  return observation(
    "stablecoin_mcap",
    stamp,
    num(read.usd),
    "CoinGecko stablecoin category, first page by market cap",
    `Sum of ${read.coins} coins is ${num(read.usd)} USD. ${read.truncated ? "The page was full, so smaller stables are omitted." : "The page was not full."} Not an on-chain exhaustive total. Read once per cycle.`,
  );
}

interface TradeFill {
  readonly entry: string | null;
  readonly invalidation: number | null;
  readonly stop: number | null;
  readonly target: number | null;
  readonly rewardRisk: string | null;
  readonly thesis: string | null;
  readonly positionSizing: string | null;
  readonly scenarios: string | null;
}

function finiteNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function filledText(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  return text.length > 0 ? text : null;
}

function reliableIds(fields: readonly IndicatorField[]): Set<string> {
  const ids = new Set<string>();
  for (const field of fields) {
    const spec = researcherIndicator(field.id);
    if (!spec?.verified || spec.feed === "coinglass") continue;
    if (!field.checked || field.availability !== "available" || field.value === null) continue;
    if (!field.observedAt || !field.source.trim() || !field.interpretation.trim()) continue;
    ids.add(field.id);
  }
  return ids;
}

function tradeFill(input: ResearcherPacketInput, candidate: boolean): TradeFill {
  const invalidation = finiteNumber(input.invalidation);
  const stop = input.stop === undefined ? invalidation : finiteNumber(input.stop);
  const target = finiteNumber(input.target);
  const rewardParts = [
    finiteNumber(input.makerRatio) !== null
      ? `maker ${num(finiteNumber(input.makerRatio)!)}`
      : null,
    finiteNumber(input.takerRatio) !== null
      ? `taker ${num(finiteNumber(input.takerRatio)!)}`
      : null,
  ].filter((part): part is string => part !== null);
  const thesis = filledText(input.thesis) ?? (candidate ? thesisFromReason(input.reason) : null);
  return {
    entry: filledText(input.entryIdea),
    invalidation,
    stop,
    target,
    rewardRisk: rewardParts.length
      ? `Reward:risk after the scan's fee assumptions: ${rewardParts.join(", ")}.`
      : null,
    thesis,
    positionSizing: filledText(input.positionSizing),
    scenarios: filledText(input.scenarios) ?? missionScenarios(target, stop, invalidation),
  };
}

function thesisFromReason(reason: string): string | null {
  const text = reason.trim();
  if (!text || /^no qualifying setup/i.test(text) || /^no trade\b/i.test(text)) return null;
  return text;
}

/** Restates levels that were read. A missing level leaves the mission bar blank. */
function missionScenarios(
  target: number | null,
  stop: number | null,
  invalidation: number | null,
): string | null {
  if (target === null || stop === null || invalidation === null) return null;
  return `Mission bar. Target scenario: ${num(target)}. Stop scenario: ${num(stop)}. Invalidation scenario: ${num(invalidation)}. These are the setup's own levels, not a forecast.`;
}

function buildReport(
  input: ResearcherPacketInput,
  fields: readonly IndicatorField[],
  qualifyingSetup: boolean,
  trade: TradeFill,
  verdict: ResearcherVerdict,
): SetupReportItem[] {
  const byId = new Map(fields.map((field) => [field.id, field]));
  const checked = fields.filter((field) => field.checked);
  const cite = (id: string) => {
    const field = byId.get(id);
    if (!field) return "Not checked.";
    if (!field.checked || field.value === null) return field.interpretation;
    return `${field.label} ${field.value}. Source: ${field.source}. Timestamp: ${field.observedAt}. ${field.interpretation}`;
  };
  const providers =
    [...new Set(checked.map((field) => field.source))].join("; ") || "No feed was checked.";
  const readingLines = checked
    .filter((field) => field.cadence === "per_setup")
    .map((field) => `${field.label} = ${field.value} (${field.source}, ${field.observedAt})`)
    .join("; ");
  const noSetup = "No qualifying setup";
  const reliable = reliableIds(fields);
  const na = notApplicableIndicatorIds(input.coinglassVerified ?? false);
  const requiredLine = (itemNo: number, cited: string) => {
    const spec = RESEARCHER_REQUIRED_EVIDENCE.find((item) => item.item === itemNo);
    if (!qualifyingSetup || !spec) return cited;
    const groups = spec.groups.filter((group) => !group.every((id) => na.has(id)));
    if (groups.length === 0) return `${cited} n/a. Not checked.`;
    const missing = groups.some((group) => !group.some((id) => reliable.has(id)));
    return missing ? `${cited} ${spec.label} was not available. Left blank.` : cited;
  };
  const levelLine = (value: number | null, label: string) => {
    if (!qualifyingSetup) return `${noSetup}. ${label} left blank.`;
    return value === null ? `${label} was not available. Left blank.` : `${label} ${num(value)}.`;
  };
  const textLine = (value: string | null, label: string) => {
    if (!qualifyingSetup) return `${noSetup}. ${label} left blank.`;
    return value ?? `${label} was not available. Left blank.`;
  };
  const verdictLine = !qualifyingSetup
    ? `${noSetup}. ${input.reason || "Confidence is not a trade endorsement."}`
    : verdict.verdict === "pass"
      ? `PASS. Recommendation. Scan confidence ${input.confidence ?? "unspecified"}. Supported only by indicators marked checked. ${input.reason}`
      : `FAIL. ${verdict.failReasons.join(" ")}. Scan confidence ${input.confidence ?? "unspecified"}. ${input.reason}`;
  return [
    item(1, `${input.asset} ${input.pair}`.trim()),
    item(2, providers),
    item(3, input.observedAt),
    item(4, input.timeframe),
    item(
      5,
      input.price === null
        ? "Price was not verified on this read."
        : `${num(input.price)} from the scan's verified price on this read.`,
    ),
    item(
      6,
      readingLines ||
        "No per-setup indicator returned a value. Unchecked indicators are not readings.",
    ),
    item(7, cite("price_structure")),
    item(8, `${cite("rsi")} ${cite("macd")}`),
    item(9, requiredLine(9, `${cite("volume")} ${cite("order_book_depth")}`)),
    item(10, requiredLine(10, `${cite("open_interest")} ${cite("open_interest_change")}`)),
    item(
      11,
      requiredLine(
        11,
        `${cite("funding_rate")} ${cite("futures_basis")} ${cite("global_long_short")} ${cite("top_trader_long_short")} Account-based, position-based and volume-based ratios were not read.`,
      ),
    ),
    item(
      12,
      requiredLine(
        12,
        `${cite("spot_cvd")} ${cite("futures_cvd")} ${cite("taker_buy_volume")} ${cite("taker_sell_volume")}`,
      ),
    ),
    item(13, requiredLine(13, `${cite("liquidation_heatmap")} ${cite("liquidation_projection")}`)),
    item(
      14,
      `${cite("fear_greed")} ${cite("btc_dominance")} ${cite("pi_cycle")} ${cite("stablecoin_mcap")} ${cite("btc_etf_flows")} ${cite("exchange_netflows")}`,
    ),
    item(15, textLine(trade.entry, "Entry")),
    item(16, levelLine(trade.invalidation, "Invalidation")),
    item(17, levelLine(trade.stop, "Stop")),
    item(18, levelLine(trade.target, "Target")),
    item(19, textLine(trade.rewardRisk, "Risk/reward")),
    item(20, verdictLine),
    item(21, conflicts(input, byId)),
    item(22, textLine(trade.thesis, "Thesis")),
    item(23, textLine(trade.positionSizing, "Position sizing")),
    item(24, textLine(trade.scenarios, "Scenarios")),
  ];
}

function conflicts(
  input: ResearcherPacketInput,
  byId: ReadonlyMap<string, IndicatorField>,
): string {
  const notes: string[] = [];
  const structure = byId.get("price_structure");
  const rsiField = byId.get("rsi");
  const funding = byId.get("funding_rate");
  const volume = byId.get("volume");
  if (structure?.checked && rsiField?.checked && typeof rsiField.value === "number") {
    if (structure.value === "bullish" && rsiField.value >= 70)
      notes.push("Structure is bullish and RSI is at or above 70.");
    if (structure.value === "bearish" && rsiField.value <= 30)
      notes.push("Structure is bearish and RSI is at or below 30.");
  }
  if (funding?.checked && typeof funding.value === "number") {
    if (input.lean === "long" && funding.value > 0)
      notes.push("The lean is long while this venue's funding is positive.");
    if (input.lean === "short" && funding.value < 0)
      notes.push("The lean is short while this venue's funding is negative.");
  }
  if (volume?.checked && typeof volume.value === "number" && volume.value < 1 && input.setup) {
    notes.push("The scan's setup coincides with volume below its prior 20-candle average.");
  }
  const unread = [
    "open_interest_change",
    "liquidation_heatmap",
    "spot_cvd",
    "volume_footprint",
    "btc_etf_flows",
  ].filter((id) => byId.get(id)?.checked !== true);
  if (unread.length)
    notes.push(`Not evidence of agreement: ${unread.join(", ")} were not checked.`);
  if (!notes.length)
    return "No conflict was found among the indicators that were checked. Unchecked indicators are not agreement.";
  return notes.join(" ");
}

function item(n: number, text: string): SetupReportItem {
  const spec = SETUP_REPORT_ITEMS[n - 1]!;
  return { n, id: spec.id, title: spec.title, text };
}

function observation(
  id: string,
  observedAt: string,
  value: number | string,
  source: string,
  interpretation: string,
): IndicatorField {
  return make(id, observedAt, value, source, interpretation, "available", true, "observation");
}

function estimate(
  id: string,
  observedAt: string,
  value: number | string,
  source: string,
  interpretation: string,
): IndicatorField {
  return make(id, observedAt, value, source, interpretation, "available", true, "estimate");
}

function unavailable(
  id: string,
  observedAt: string,
  interpretation: string,
  source: string,
): IndicatorField {
  return make(id, observedAt, null, source, interpretation, "unavailable", false, "observation");
}

function notApplicable(id: string, observedAt: string, interpretation: string): IndicatorField {
  return make(id, observedAt, null, "n/a", interpretation, "not_applicable", false, "observation");
}

function make(
  id: string,
  observedAt: string,
  value: number | string | null,
  source: string,
  interpretation: string,
  availability: "available" | "unavailable" | "not_applicable",
  checked: boolean,
  kind: "observation" | "estimate",
): IndicatorField {
  const spec = researcherIndicator(id);
  if (!spec) throw new Error(`Unknown indicator ${id}`);
  return {
    id,
    group: spec.group,
    label: spec.label,
    value,
    source,
    observedAt,
    interpretation,
    availability,
    checked,
    kind,
    cadence: spec.cadence,
  };
}

function perspectives(fact: string, bullish: string, bearish: string): string {
  return `${fact} Bullish perspective: ${bullish} Bearish perspective: ${bearish} Both use this same value.`;
}

function num(value: number): number {
  if (!Number.isFinite(value)) return value;
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 2 : abs >= 1 ? 4 : 8;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function isoFromUnix(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}
