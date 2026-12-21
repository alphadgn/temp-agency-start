/**
 * The 20 Kraken USD spot pairs for the London and New York bell scans. `altname` is what
 * Kraken's public REST accepts. The response key often differs (XBTUSD is
 * returned as XXBTZUSD); that map is resolved from AssetPairs on each run.
 * `futuresSymbol` is the Kraken Futures perpetual when one exists.
 */
export interface WatchPair {
  readonly asset: string;
  readonly name: string;
  /** Kraken altname. Same value as `krakenPair`, kept for the existing reader. */
  readonly altname: string;
  readonly krakenPair: string;
  readonly futuresSymbol: string | null;
}

export const WATCHLIST: readonly WatchPair[] = [
  {
    asset: "BTC",
    name: "Bitcoin",
    altname: "XBTUSD",
    krakenPair: "XBTUSD",
    futuresSymbol: "PF_XBTUSD",
  },
  {
    asset: "ETH",
    name: "Ether",
    altname: "ETHUSD",
    krakenPair: "ETHUSD",
    futuresSymbol: "PF_ETHUSD",
  },
  {
    asset: "SOL",
    name: "Solana",
    altname: "SOLUSD",
    krakenPair: "SOLUSD",
    futuresSymbol: "PF_SOLUSD",
  },
  {
    asset: "BNB",
    name: "BNB",
    altname: "BNBUSD",
    krakenPair: "BNBUSD",
    futuresSymbol: "PF_BNBUSD",
  },
  {
    asset: "XRP",
    name: "XRP",
    altname: "XRPUSD",
    krakenPair: "XRPUSD",
    futuresSymbol: "PF_XRPUSD",
  },
  {
    asset: "TRX",
    name: "TRON",
    altname: "TRXUSD",
    krakenPair: "TRXUSD",
    futuresSymbol: "PF_TRXUSD",
  },
  {
    asset: "HYPE",
    name: "Hyperliquid",
    altname: "HYPEUSD",
    krakenPair: "HYPEUSD",
    futuresSymbol: "PF_HYPEUSD",
  },
  {
    asset: "ZEC",
    name: "Zcash",
    altname: "ZECUSD",
    krakenPair: "ZECUSD",
    futuresSymbol: "PF_ZECUSD",
  },
  {
    asset: "XMR",
    name: "Monero",
    altname: "XMRUSD",
    krakenPair: "XMRUSD",
    futuresSymbol: "PF_XMRUSD",
  },
  {
    asset: "DOGE",
    name: "Dogecoin",
    altname: "XDGUSD",
    krakenPair: "XDGUSD",
    futuresSymbol: "PF_DOGEUSD",
  },
  { asset: "WBT", name: "WhiteBIT", altname: "WBTUSD", krakenPair: "WBTUSD", futuresSymbol: null },
  {
    asset: "LINK",
    name: "Chainlink",
    altname: "LINKUSD",
    krakenPair: "LINKUSD",
    futuresSymbol: "PF_LINKUSD",
  },
  {
    asset: "ADA",
    name: "Cardano",
    altname: "ADAUSD",
    krakenPair: "ADAUSD",
    futuresSymbol: "PF_ADAUSD",
  },
  {
    asset: "XLM",
    name: "Stellar",
    altname: "XLMUSD",
    krakenPair: "XLMUSD",
    futuresSymbol: "PF_XLMUSD",
  },
  {
    asset: "BCH",
    name: "Bitcoin Cash",
    altname: "BCHUSD",
    krakenPair: "BCHUSD",
    futuresSymbol: "PF_BCHUSD",
  },
  {
    asset: "NEAR",
    name: "NEAR",
    altname: "NEARUSD",
    krakenPair: "NEARUSD",
    futuresSymbol: "PF_NEARUSD",
  },
  {
    asset: "LTC",
    name: "Litecoin",
    altname: "LTCUSD",
    krakenPair: "LTCUSD",
    futuresSymbol: "PF_LTCUSD",
  },
  { asset: "CC", name: "Canton", altname: "CCUSD", krakenPair: "CCUSD", futuresSymbol: null },
  {
    asset: "AVAX",
    name: "Avalanche",
    altname: "AVAXUSD",
    krakenPair: "AVAXUSD",
    futuresSymbol: "PF_AVAXUSD",
  },
  {
    asset: "UNI",
    name: "Uniswap",
    altname: "UNIUSD",
    krakenPair: "UNIUSD",
    futuresSymbol: "PF_UNIUSD",
  },
];

export const WATCH_BY_ASSET = new Map(WATCHLIST.map((pair) => [pair.asset, pair]));
