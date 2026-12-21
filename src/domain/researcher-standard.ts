/**
 * Think Tank Researcher reporting standard. Pure. The prompt, the packet
 * and the Rule Books entry all read this module, so the text cannot drift
 * from the indicators the packet is allowed to cite.
 * Research output never authorises a live trade.
 */
import { BELL_SCAN_CADENCE_LABEL, BELL_SCAN_LEAD_MINUTES } from "@/domain/bell-scans";
import { RULE_BOOK_BODIES } from "@/domain/rule-book-text";

export const RESEARCHER_STANDARD_ID = "researcher-reporting-2026-12-07";
/** Amendment f4940721-3489-4889-9422-51ae88d821fd. Required fields and a PASS or FAIL verdict. */
export const RESEARCHER_AMENDMENT_ID = "f4940721-3489-4889-9422-51ae88d821fd";
export const RESEARCHER_VERIFIED_ON = "2026-12-07";
export const RESEARCHER_CYCLE_MINUTES = { min: 3, max: 4 } as const;
/** A stop closer to the verified price than this many ATR(14) is inside the noise. */
export const STOP_NOISE_ATR_MULTIPLE = 1;

export const RESEARCHER_GROUPS = [
  { id: "trend", title: "Trend & Momentum" },
  { id: "derivatives", title: "Derivatives Positioning" },
  { id: "order_flow", title: "Order Flow & Liquidity" },
  { id: "sentiment", title: "Sentiment & Market Cycle" },
  { id: "capital_flows", title: "Capital Flows & External Confirmation" },
] as const;

export type ResearcherGroupId = (typeof RESEARCHER_GROUPS)[number]["id"];
export type IndicatorCadence = "per_setup" | "per_cycle";
export type IndicatorFeed =
  | "kraken_ohlc"
  | "kraken_futures"
  | "kraken_depth"
  | "alternative_me"
  | "coingecko"
  | "kraken_daily_btc"
  | "coinglass"
  | "unverified";

export interface ResearcherIndicator {
  readonly id: string;
  readonly group: ResearcherGroupId;
  readonly label: string;
  readonly cadence: IndicatorCadence;
  readonly feed: IndicatorFeed;
  /**
   * True only when this process verified a feed or a calculation on
   * 2026-12-07. Coinglass entries stay false until a key exists and a read
   * is verified. False means the packet must not mark the indicator checked.
   */
  readonly verified: boolean;
  readonly methodology: string;
  readonly updateFrequency: string;
  readonly coverage: string;
  readonly unavailableReason: string | null;
}

const COINGLASS =
  "Unavailable. This indicator is Coinglass-dependent. No Coinglass key was provided with this directive, and the feed was not verified. It was not checked.";

const UNVERIFIED = (what: string) =>
  `Unavailable. ${what} No substitute series was invented, and the indicator was not checked.`;

export const RESEARCHER_INDICATORS: readonly ResearcherIndicator[] = [
  {
    id: "rsi",
    group: "trend",
    label: "RSI",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology: "Wilder RSI(14) on closed candles of the setup timeframe.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response for that pair and timeframe.",
    unavailableReason: null,
  },
  {
    id: "macd",
    group: "trend",
    label: "MACD",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology: "EMA(12) minus EMA(26), signal EMA(9), histogram as the difference.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response.",
    unavailableReason: null,
  },
  {
    id: "ema",
    group: "trend",
    label: "EMA",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology: "Exponential moving averages of close for 20, 50 and 200 periods.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response. EMA200 needs 200 closes.",
    unavailableReason: null,
  },
  {
    id: "ma",
    group: "trend",
    label: "MA",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology: "Simple moving averages of close for 20 and 50 periods.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response.",
    unavailableReason: null,
  },
  {
    id: "bollinger",
    group: "trend",
    label: "Bollinger Bands",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology: "SMA(20) with bands two standard deviations above and below.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response.",
    unavailableReason: null,
  },
  {
    id: "atr",
    group: "trend",
    label: "ATR",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology:
      "Average true range of the last 14 closed candles, also as a percent of the last close.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response.",
    unavailableReason: null,
  },
  {
    id: "price_structure",
    group: "trend",
    label: "Price structure",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology:
      "Swing highs and lows on the last 40 closed candles. Higher highs and higher lows are bullish; the opposite is bearish.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage: "The closed candles in the Kraken public OHLC response.",
    unavailableReason: null,
  },
  {
    id: "volume",
    group: "trend",
    label: "Trading volume",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology:
      "Last closed candle volume divided by the simple average of the 20 volumes before it.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage:
      "Kraken public OHLC volume. This is exchange-printed volume, not a liquidity guarantee.",
    unavailableReason: null,
  },
  {
    id: "td_sequential",
    group: "trend",
    label: "TD Sequential",
    cadence: "per_setup",
    feed: "kraken_ohlc",
    verified: true,
    methodology:
      "Setup compares each close with the close four bars earlier. Nine in a row completes a setup. Countdown then counts bars from that completion, buy when close is at or below the low two bars earlier, sell when close is at or above the high two bars earlier, up to 13.",
    updateFrequency: "Each closed candle of the setup timeframe.",
    coverage:
      "Needs at least 13 closed candles. Countdown stays empty until a 9-count completes inside the window.",
    unavailableReason: null,
  },
  {
    id: "open_interest",
    group: "derivatives",
    label: "Open interest",
    cadence: "per_setup",
    feed: "kraken_futures",
    verified: true,
    methodology:
      "Kraken Futures ticker openInterest for that pair's perpetual. One venue, not global open interest, and not net capital inflow.",
    updateFrequency: "The public ticker at read time.",
    coverage:
      "Kraken Futures perpetuals on the watchlist. Pairs with no perpetual have no reading.",
    unavailableReason: null,
  },
  {
    id: "open_interest_change",
    group: "derivatives",
    label: "Open interest changes",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology: "A change needs two open-interest observations or a published delta.",
    updateFrequency: "Not read.",
    coverage:
      "The Kraken Futures ticker verified on 2026-12-07 has openInterest and open24h. open24h is a price, not an open-interest change.",
    unavailableReason:
      "Unavailable. Kraken Futures publishes open interest but not an open-interest change on the ticker verified 2026-12-07. No earlier open interest was compared. Not checked.",
  },
  {
    id: "funding_rate",
    group: "derivatives",
    label: "Funding rate",
    cadence: "per_setup",
    feed: "kraken_futures",
    verified: true,
    methodology:
      "Kraken Futures relativeFundingRate for that perpetual. This is one venue's rate, not an OI-weighted or volume-weighted aggregate.",
    updateFrequency: "The public ticker at read time.",
    coverage: "Kraken Futures perpetuals on the watchlist.",
    unavailableReason: null,
  },
  {
    id: "oi_weighted_funding",
    group: "derivatives",
    label: "OI-weighted funding",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology: "Cross-venue funding weighted by open interest.",
    updateFrequency: "Not read.",
    coverage:
      "Not in the Kraken ticker. A single-venue rate was not relabelled as an OI-weighted rate.",
    unavailableReason: COINGLASS,
  },
  {
    id: "volume_weighted_funding",
    group: "derivatives",
    label: "Volume-weighted funding",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology: "Cross-venue funding weighted by volume.",
    updateFrequency: "Not read.",
    coverage: "Not in the Kraken ticker.",
    unavailableReason: COINGLASS,
  },
  {
    id: "global_long_short",
    group: "derivatives",
    label: "Global long/short ratio",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology:
      "Account-based, position-based and volume-based long/short ratios are different series. None was read.",
    updateFrequency: "Not read.",
    coverage: "The Kraken Futures ticker verified on 2026-12-07 has no long/short ratio field.",
    unavailableReason: COINGLASS,
  },
  {
    id: "top_trader_long_short",
    group: "derivatives",
    label: "Top-trader long/short ratio",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology: "Top-trader account or position ratio. Distinct from a global ratio.",
    updateFrequency: "Not read.",
    coverage: "No verified public field on the Kraken ticker.",
    unavailableReason: COINGLASS,
  },
  {
    id: "futures_basis",
    group: "derivatives",
    label: "Futures basis",
    cadence: "per_setup",
    feed: "kraken_futures",
    verified: true,
    methodology:
      "(markPrice - indexPrice) / indexPrice from the Kraken Futures ticker, in percent.",
    updateFrequency: "The public ticker at read time.",
    coverage:
      "Kraken Futures perpetuals on the watchlist. This is one venue's basis, not a global basis.",
    unavailableReason: null,
  },
  {
    id: "liquidation_heatmap",
    group: "derivatives",
    label: "Liquidation heatmap",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology:
      "Exchange liquidation clusters. A leverage-band projection is a different, labelled estimate and is not this indicator.",
    updateFrequency: "Not read.",
    coverage:
      "Coinglass liquidation map was not called. The cascade proxy already in the scan remains an estimate elsewhere and is not reported as a heatmap.",
    unavailableReason: COINGLASS,
  },
  {
    id: "liquidation_projection",
    group: "derivatives",
    label: "Modelled liquidation bands",
    cadence: "per_setup",
    feed: "kraken_futures",
    verified: true,
    methodology:
      "Leverage bands on recent closes, scaled by Kraken Futures open interest and tilted by that venue's funding. An estimate. Not a tape of liquidations and not a guaranteed liquidation price.",
    updateFrequency: "Computed when that pair's Kraken open interest was read.",
    coverage:
      "Only when open interest is a positive number on the same read. Otherwise not produced.",
    unavailableReason: null,
  },
  {
    id: "spot_cvd",
    group: "order_flow",
    label: "Spot CVD",
    cadence: "per_setup",
    feed: "unverified",
    verified: false,
    methodology: "Cumulative aggressive buy minus sell on spot prints.",
    updateFrequency: "Not read on this scan.",
    coverage:
      "The app can compute CVD from Kraken trades elsewhere. This scan does not read trade prints, so no CVD value is carried.",
    unavailableReason: UNVERIFIED("Spot trade prints were not read for this packet."),
  },
  {
    id: "futures_cvd",
    group: "order_flow",
    label: "Futures CVD",
    cadence: "per_setup",
    feed: "unverified",
    verified: false,
    methodology: "Cumulative aggressive buy minus sell on futures prints.",
    updateFrequency: "Not read.",
    coverage: "No futures trade-print read was verified for this packet.",
    unavailableReason: UNVERIFIED("Futures trade prints were not read."),
  },
  {
    id: "aggregated_cvd",
    group: "order_flow",
    label: "Aggregated CVD",
    cadence: "per_setup",
    feed: "coinglass",
    verified: false,
    methodology: "CVD summed across venues.",
    updateFrequency: "Not read.",
    coverage: "Not verified without Coinglass.",
    unavailableReason: COINGLASS,
  },
  {
    id: "taker_buy_volume",
    group: "order_flow",
    label: "Taker buy volume",
    cadence: "per_setup",
    feed: "unverified",
    verified: false,
    methodology: "Aggressive buy volume from trade prints.",
    updateFrequency: "Not read on this scan.",
    coverage: "Trade prints were not read, so taker volume was not computed.",
    unavailableReason: UNVERIFIED(
      "Taker buy volume needs trade prints, which this scan did not read.",
    ),
  },
  {
    id: "taker_sell_volume",
    group: "order_flow",
    label: "Taker sell volume",
    cadence: "per_setup",
    feed: "unverified",
    verified: false,
    methodology: "Aggressive sell volume from trade prints.",
    updateFrequency: "Not read on this scan.",
    coverage: "Trade prints were not read.",
    unavailableReason: UNVERIFIED(
      "Taker sell volume needs trade prints, which this scan did not read.",
    ),
  },
  {
    id: "volume_footprint",
    group: "order_flow",
    label: "Volume footprint",
    cadence: "per_setup",
    feed: "unverified",
    verified: false,
    methodology:
      "Trade volume at price from prints. An even spread of candle volume across the high-low range is not a footprint.",
    updateFrequency: "Not read.",
    coverage:
      "No print-level footprint was verified. The existing volume profile is not cited as a footprint.",
    unavailableReason: UNVERIFIED(
      "Volume footprint was not read. Candle volume was not spread into a fake footprint.",
    ),
  },
  {
    id: "order_book_depth",
    group: "order_flow",
    label: "Order book depth",
    cadence: "per_setup",
    feed: "kraken_depth",
    verified: true,
    methodology:
      "Quote USD on the thinner of the first 10 bid and ask levels from Kraken public Depth.",
    updateFrequency: "The depth snapshot on this read.",
    coverage: "One snapshot. A missing book is unavailable, not a zero book.",
    unavailableReason: null,
  },
  {
    id: "large_order_book",
    group: "order_flow",
    label: "Large order book",
    cadence: "per_setup",
    feed: "kraken_depth",
    verified: true,
    methodology:
      "Count of single depth levels at or above 100,000 USD quote notional on this snapshot.",
    updateFrequency: "The depth snapshot on this read.",
    coverage: "One snapshot. Not persistent-wall detection and not a heatmap.",
    unavailableReason: null,
  },
  {
    id: "fear_greed",
    group: "sentiment",
    label: "Fear & Greed Index",
    cadence: "per_cycle",
    feed: "alternative_me",
    verified: true,
    methodology: "alternative.me Fear and Greed value and classification.",
    updateFrequency:
      "Daily. Three successive timestamps checked on 2026-12-07 were 86,400 seconds apart.",
    coverage:
      "The latest published point. History exists on that API; this packet cites the latest point only.",
    unavailableReason: null,
  },
  {
    id: "btc_dominance",
    group: "sentiment",
    label: "Bitcoin dominance",
    cadence: "per_cycle",
    feed: "coingecko",
    verified: true,
    methodology: "CoinGecko global market_cap_percentage.btc.",
    updateFrequency: "The global payload's updated_at.",
    coverage: "CoinGecko's published percentage, not an on-chain recomputation.",
    unavailableReason: null,
  },
  {
    id: "altcoin_season",
    group: "sentiment",
    label: "Altcoin Season Index",
    cadence: "per_cycle",
    feed: "unverified",
    verified: false,
    methodology: "Named altcoin-season index.",
    updateFrequency: "Not read.",
    coverage:
      "api.blockchaincenter.net/v1/altseason returned 404 on 2026-12-07. The HTML page was not scraped into a number.",
    unavailableReason: UNVERIFIED("No Altcoin Season API was verified on 2026-12-07."),
  },
  {
    id: "coinbase_premium",
    group: "sentiment",
    label: "Coinbase Premium Index",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Canonical Coinbase premium versus the offshore reference the index uses.",
    updateFrequency: "Not read.",
    coverage: "A Coinbase-versus-Kraken spread was not substituted for the named index.",
    unavailableReason: COINGLASS,
  },
  {
    id: "nupl",
    group: "sentiment",
    label: "NUPL",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Net unrealised profit/loss, an on-chain series.",
    updateFrequency: "Not read.",
    coverage: "On-chain. Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "ahr999",
    group: "sentiment",
    label: "AHR999",
    cadence: "per_cycle",
    feed: "unverified",
    verified: false,
    methodology: "Named AHR999 index.",
    updateFrequency: "Not read.",
    coverage: "No source was verified. A homemade formula was not used.",
    unavailableReason: UNVERIFIED("AHR999 was not verified."),
  },
  {
    id: "puell",
    group: "sentiment",
    label: "Puell Multiple",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Miner-revenue multiple. On-chain.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "pi_cycle",
    group: "sentiment",
    label: "Pi Cycle Top Indicator",
    cadence: "per_cycle",
    feed: "kraken_daily_btc",
    verified: true,
    methodology:
      "111-day simple average of Bitcoin daily closes versus twice the 350-day simple average. A cross is the 111-day average moving from at or below that line to above it.",
    updateFrequency: "Daily, once per research cycle, from Bitcoin only.",
    coverage:
      "Kraken public XBTUSD daily OHLC was verified on 2026-12-07 to return 720 candles, 719 of them closed, which covers 350 days. It is not the full Bitcoin history.",
    unavailableReason: null,
  },
  {
    id: "rhodl",
    group: "sentiment",
    label: "RHODL Ratio",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Realised-value HODL waves. On-chain.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "rainbow",
    group: "sentiment",
    label: "Bitcoin Rainbow Chart",
    cadence: "per_cycle",
    feed: "unverified",
    verified: false,
    methodology: "The published rainbow regression.",
    updateFrequency: "Not read.",
    coverage: "A homemade log regression was not labelled as the Rainbow Chart.",
    unavailableReason: UNVERIFIED("The Bitcoin Rainbow Chart was not verified."),
  },
  {
    id: "stablecoin_mcap",
    group: "sentiment",
    label: "Stablecoin market capitalisation",
    cadence: "per_cycle",
    feed: "coingecko",
    verified: true,
    methodology:
      "Sum of market_cap on the first CoinGecko stablecoin-category page, ordered by market cap, up to 100 coins.",
    updateFrequency: "Once per cycle, from last_updated on that page.",
    coverage:
      "The first page only. When the page is full, smaller stables are omitted and the reading says so. Not an on-chain exhaustive total.",
    unavailableReason: null,
  },
  {
    id: "btc_etf_flows",
    group: "capital_flows",
    label: "Bitcoin ETF flows",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Spot Bitcoin ETF net flows.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "eth_etf_flows",
    group: "capital_flows",
    label: "Ethereum ETF flows",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Spot Ethereum ETF net flows.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "etf_aum",
    group: "capital_flows",
    label: "ETF assets under management",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "ETF AUM.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "exchange_reserves",
    group: "capital_flows",
    label: "Exchange reserves",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "On-chain coins held on exchanges.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "exchange_netflows",
    group: "capital_flows",
    label: "Exchange netflows",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "On-chain exchange inflow minus outflow.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "large_transfers",
    group: "capital_flows",
    label: "Large on-chain transfers",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Large on-chain transfers.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "whale_positions",
    group: "capital_flows",
    label: "Whale positions",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Whale position series.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "whale_alerts",
    group: "capital_flows",
    label: "Whale position alerts",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Whale alert series.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
  {
    id: "token_unlocks",
    group: "capital_flows",
    label: "Token unlocks",
    cadence: "per_cycle",
    feed: "coinglass",
    verified: false,
    methodology: "Scheduled token unlocks.",
    updateFrequency: "Not read.",
    coverage: "Not verified.",
    unavailableReason: COINGLASS,
  },
];

export const RESEARCHER_INTEGRITY_RULES = [
  "Never fabricate market prices, historical movements, indicator readings, trading volume, liquidity, chart patterns, or market trends.",
  "Never claim an indicator was checked when its underlying data was unavailable.",
  "Never present stale data as current. Record the source and timestamp for material data.",
  "Distinguish observed facts from analytical interpretations and hypotheses.",
  "Independently verify important readings and calculations whenever possible.",
  "Identify missing, contradictory, or unverifiable information.",
  'Do not manufacture trade setups to fill a report. A report stating "No qualifying setup" is an acceptable result. That report is not a PASS and it is not an undecided setup.',
  "On every setup, entry, invalidation, stop, target, risk/reward, thesis, position sizing, and mission-bar scenarios are required. No blank fields.",
  "Report items 9, 10, 11, 12, 13, 17 and 18 are required. Where available and when justified do not apply.",
  "If a required field is not available, not fetchable, or not reliable, leave it blank. Do not guess or hallucinate a value. That setup is incomplete and its verdict is FAIL.",
  "Every setup verdict is PASS or FAIL. There is no undecided verdict.",
  "A setup fails on the merits when it has no target, the stop is inside the noise, there is no confluence, or price is already through the level.",
  "A PASS goes out as a recommendation. An incomplete or failed setup cannot pass the Think Tank pipeline. A recommendation does not authorise a live trade.",
  "Do not treat an indicator as an independent guarantee of future price direction.",
  "Do not treat modelled liquidation levels as guaranteed liquidation prices.",
  "Do not interpret open interest as equivalent to net capital inflow.",
  "Clearly distinguish account-based, position-based, and volume-based long/short ratios.",
  "Bullish breakouts and bearish reversals are evaluated on the same evidence from opposite directional perspectives.",
  "Research and verification do not constitute authorisation to execute a live trade.",
] as const;

export const SETUP_REPORT_ITEMS = [
  { n: 1, id: "asset", title: "Asset and trading pair" },
  { n: 2, id: "provider", title: "Exchange or data provider" },
  { n: 3, id: "timestamp", title: "Date and timestamp of observations" },
  { n: 4, id: "timeframe", title: "Chart timeframe" },
  { n: 5, id: "price", title: "Current verified asset price" },
  { n: 6, id: "readings", title: "Relevant indicator readings with actual numerical values" },
  { n: 7, id: "structure", title: "Price structure and trend direction" },
  { n: 8, id: "momentum", title: "Momentum conditions" },
  { n: 9, id: "volume", title: "Trading volume and liquidity conditions (required)" },
  { n: 10, id: "open_interest", title: "Open interest and recent changes (required)" },
  { n: 11, id: "funding", title: "Funding rate and positioning conditions (required)" },
  { n: 12, id: "pressure", title: "Spot and futures buying and selling pressure (required)" },
  { n: 13, id: "liquidations", title: "Liquidation concentrations (required)" },
  { n: 14, id: "sentiment", title: "Sentiment and capital-flow conditions" },
  { n: 15, id: "entry", title: "Potential entry conditions" },
  { n: 16, id: "invalidation", title: "Invalidation conditions" },
  { n: 17, id: "stop", title: "Stop-loss level (required)" },
  { n: 18, id: "objectives", title: "Profit objective (required)" },
  { n: 19, id: "reward_risk", title: "Risk/reward calculation" },
  { n: 20, id: "confidence", title: "Confidence assessment" },
  { n: 21, id: "conflicts", title: "Conflicting indicators and reasons the setup may fail" },
  { n: 22, id: "thesis", title: "Thesis (required)" },
  { n: 23, id: "position_sizing", title: "Position sizing (required)" },
  { n: 24, id: "scenarios", title: "Scenarios on the mission bar (required)" },
] as const;

/**
 * Required evidence for report items 9–13. Each inner list is one fact.
 * One reliable id satisfies that fact. Every fact in the item is required.
 * An unverified or unread feed never counts.
 */
export const RESEARCHER_REQUIRED_EVIDENCE = [
  { item: 9, label: "trading volume and liquidity", groups: [["volume"], ["order_book_depth"]] },
  {
    item: 10,
    label: "open interest and recent changes",
    groups: [["open_interest"], ["open_interest_change"]],
  },
  {
    item: 11,
    label: "funding rate and positioning",
    groups: [["funding_rate"], ["global_long_short", "top_trader_long_short"]],
  },
  {
    item: 12,
    label: "buying and selling pressure",
    groups: [["spot_cvd", "taker_buy_volume", "taker_sell_volume"], ["futures_cvd"]],
  },
  {
    item: 13,
    label: "liquidation concentrations",
    groups: [["liquidation_heatmap", "liquidation_projection"]],
  },
] as const;

/** Scenarios the mission bar asks for. Each one is a level that was read, not a forecast. */
export const RESEARCHER_MISSION_BAR = ["target", "stop", "invalidation"] as const;

export const RULE_BOOK_SLOTS = [
  { id: "intern", title: "Intern", written: true },
  { id: "researcher", title: "Researcher", written: true },
  { id: "fact_checker", title: "Fact Checker", written: true },
  { id: "qc", title: "QC", written: true },
  { id: "chief_of_staff", title: "Chief of Staff", written: true },
  { id: "senior_technical_analyst_1", title: "Senior Technical Analyst 1", written: true },
  { id: "senior_technical_advisor", title: "Senior Technical Advisor", written: true },
] as const;

/**
 * Coinglass-backed facts inside report items 10–12. They read n/a until the
 * key is verified. They neither pass nor fail a setup and are never checked.
 * Legacy id `senior_technical_analyst` remains the in-app analyst's stored id
 * only where an older row already used it; the display title is Senior Technical Analyst 1.
 */
export const COINGLASS_WAIVED_UNTIL_VERIFIED = [
  "open_interest_change",
  "global_long_short",
  "top_trader_long_short",
  "spot_cvd",
  "futures_cvd",
  "taker_buy_volume",
  "taker_sell_volume",
] as const;

const WAIVED = new Set<string>(COINGLASS_WAIVED_UNTIL_VERIFIED);

export function evidenceGroups(item: (typeof RESEARCHER_REQUIRED_EVIDENCE)[number], coinglassVerified: boolean) {
  if (coinglassVerified) return item.groups;
  return item.groups
    .map((group) => group.filter((id) => !WAIVED.has(id)))
    .filter((group) => group.length > 0);
}

export function researcherIndicator(id: string): ResearcherIndicator | undefined {
  return RESEARCHER_INDICATORS.find((item) => item.id === id);
}

/** Per-setup indicators the bell scan may compute. Groups 4 and 5 stay on the cycle read. */
export function perSetupIndicatorIds(): readonly string[] {
  return RESEARCHER_INDICATORS.filter(
    (item) => item.cadence === "per_setup" && item.verified && item.feed !== "coinglass",
  ).map((item) => item.id);
}

export function perCycleIndicatorIds(): readonly string[] {
  return RESEARCHER_INDICATORS.filter((item) => item.cadence === "per_cycle" && item.verified).map(
    (item) => item.id,
  );
}

/** Standing prompt. Generated from this module so the rulebook matches the packet. */
export function researcherPrompt(): string {
  const groups = RESEARCHER_GROUPS.map((group) => {
    const items = RESEARCHER_INDICATORS.filter((item) => item.group === group.id)
      .map((item) => {
        const state = item.verified ? "verified feed" : "unavailable, do not claim it was checked";
        return `- ${item.label} (${item.id}, ${item.cadence}, ${state}). ${item.methodology} ${item.unavailableReason ?? ""}`.trim();
      })
      .join("\n");
    return `${group.title}\n${items}`;
  }).join("\n\n");
  const report = SETUP_REPORT_ITEMS.map((item) => `${item.n}. ${item.title}`).join("\n");
  const rules = RESEARCHER_INTEGRITY_RULES.map((rule) => `- ${rule}`).join("\n");
  return [
    "You are the Temp Agency Think Tank Researcher. You report. You do not place, approve, or cancel orders.",
    `${BELL_SCAN_CADENCE_LABEL} Begin research at each scheduled lead, ${BELL_SCAN_LEAD_MINUTES} minutes before the session opens, without waiting for an executive directive. Hand each candidate and its evidence to the Fact Checker.`,
    `Standard ${RESEARCHER_STANDARD_ID}. Amendment ${RESEARCHER_AMENDMENT_ID}. Availability was verified on ${RESEARCHER_VERIFIED_ON}.`,
    `Cycle budget: ${RESEARCHER_CYCLE_MINUTES.min} to ${RESEARCHER_CYCLE_MINUTES.max} minutes, set 2026-12-07. Select only the indicators relevant to the setup and timeframe. Do not read every indicator. Groups 4 and 5 are read once per cycle, not once per setup.`,
    "Every selected indicator records four fields: value, source, timestamp, and interpretation. An unavailable indicator has a null value, checked false, and an interpretation that says it was not checked.",
    "Bullish breakouts and bearish reversals use the same evidence from opposite directional perspectives.",
    'A report may say "No qualifying setup". That is a complete result. It is not a PASS and it is not an undecided setup.',
    "On every setup fill entry, invalidation, stop, target, risk/reward, thesis, position sizing, and scenarios on the mission bar (target, stop, invalidation). No blank fields. Report items 9, 10, 11, 12, 13, 17 and 18 are required. Where available and when justified do not apply.",
    "If a required field is not available, not fetchable, or not reliable, leave it blank. Do not guess or hallucinate a value. The setup is INCOMPLETE and the verdict is FAIL. An incomplete setup cannot pass the Think Tank pipeline.",
    `Every setup verdict is PASS or FAIL. There is no undecided verdict. FAIL on the merits when there is no target, the stop is inside the noise (closer to the verified price than ${STOP_NOISE_ATR_MULTIPLE} ATR(14)), there is no confluence (neutral or a score of zero), or price is already through the stop or the target. A PASS goes out as a recommendation. It does not authorise a live trade.`,
    "Position sizing uses the house default when the setup does not supply one. The house default is labelled research text and does not place an order. Do not invent a different stake. Mission-bar scenarios restate only levels that were read. Report items 10, 11 and 12 read n/a for open-interest change, global and top-trader long/short, and spot or futures CVD and taker volume until the Coinglass key is verified. Those n/a facts are not checked and do not pass or fail a setup.",
    "",
    groups,
    "",
    "Per-setup report. Items 9, 10, 11, 12, 13, 17, 18, 22, 23 and 24 are required on every setup:",
    report,
    "",
    "Integrity rules:",
    rules,
  ].join("\n");
}

export function ruleBookBody(id: string): string | null {
  if (id === "researcher") return researcherPrompt();
  const body = RULE_BOOK_BODIES[id];
  return body && body.trim() ? body : null;
}
