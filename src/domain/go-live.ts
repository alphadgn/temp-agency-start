/**
 * The one "Go live" acceptance. Pure: the server gathers the facts, this
 * decides what the dialog must list and what blocks it. A single blocker
 * means nothing changes.
 */

export type GoLiveVenue = "kraken" | "robinhood";

export interface GoLiveCaps {
  readonly maxStakeUsd: number;
  readonly dailyCapUsd: number;
  /** null = no fixed limit: the account risk budget decides. */
  readonly maxOpenPositions: number | null;
  readonly slippageBps: number;
  readonly symbolCapUsd: number;
  readonly bucketCapUsd: number;
}

export interface SizeFact {
  readonly asset: string;
  /** Venue minimum order in USD; null = unknown. */
  readonly minOrderUsd: number | null;
  /** Largest stake the account risk budget lets through; null = decided per trade (stop set at entry) or equity unknown. */
  readonly fitStakeUsd: number | null;
}

export interface GoLiveFacts {
  readonly venue: GoLiveVenue;
  readonly strategyFound: boolean;
  /** The strategy's own venue column, when it has one. */
  readonly strategyVenue: "kraken" | "robinhood" | "paper" | null;
  readonly hasExits: boolean;
  /** A strategy with a stop needs cancel-and-replace at the venue. */
  readonly hasStops: boolean;
  readonly venueConnected: boolean;
  readonly venueCanTrade: boolean;
  /** null = not checked (no key, or not a Kraken stop strategy). */
  readonly canCancel: boolean | null;
  readonly killSwitch: boolean;
  readonly postedTemps: number;
  readonly linkedWallet: boolean;
  readonly capsComplete: boolean;
  /** Free cash at the venue in USD; null = unknown. */
  readonly freeCashUsd: number | null;
  readonly sizes: readonly SizeFact[];
  /** Set for a strategy that can never trade real money (Short (paper)): the reason, shown as the only blocker. */
  readonly paperOnly?: string | null;
}

const VENUE_NAME: Record<GoLiveVenue, string> = { kraken: "Kraken", robinhood: "Robinhood" };

/** Everything that stops Go live, in plain words. Empty = it may go. */
export function goLiveBlockers(f: GoLiveFacts): string[] {
  const out: string[] = [];
  const name = VENUE_NAME[f.venue];
  if (!f.strategyFound) return ["That strategy is not yours or no longer exists."];
  if (f.paperOnly) return [f.paperOnly];
  if (f.strategyVenue === "paper") out.push("This strategy's venue column says paper. Use Go paper, or change the venue column to kraken or robinhood.");
  else if (f.strategyVenue !== null && f.strategyVenue !== f.venue) {
    out.push(`This strategy's venue column says ${f.strategyVenue}, not ${f.venue}.`);
  }
  if (f.killSwitch) out.push("Live placement is paused for everyone by the operator's kill switch.");
  if (!f.venueConnected) {
    out.push(
      f.venue === "robinhood"
        ? "Robinhood: not connected. Add your Robinhood Crypto API key on Live Trading Settings."
        : "Kraken: not connected. Add your Kraken API key on Live Trading Settings.",
    );
  } else if (!f.venueCanTrade) {
    out.push(`${name}: the stored key cannot create orders. Give it permission to create orders.`);
  }
  if (f.hasStops && f.venue === "kraken" && f.venueConnected && f.canCancel === false) {
    out.push("Kraken: this strategy moves a protective stop, which needs the key's \"Cancel/close orders\" permission. Add it at Kraken and reconnect the key.");
  }
  if (f.postedTemps === 0) out.push("No TEMP is posted to a desk. Post one on My TEMPs first.");
  if (!f.linkedWallet) out.push("No wallet is linked to this account, so TEMP ownership cannot be checked.");
  if (!f.capsComplete) out.push("Every rule needs a per-trade stake and a daily cap before orders can be placed without you.");

  const known = f.sizes.filter((s) => s.minOrderUsd !== null);
  if (f.freeCashUsd !== null && known.length > 0) {
    const cheapest = Math.min(...known.map((s) => s.minOrderUsd!));
    if (f.freeCashUsd < cheapest) {
      out.push(`${name}: free cash $${f.freeCashUsd.toFixed(2)} is below the smallest minimum order ($${cheapest.toFixed(2)}).`);
    }
  }
  const sized = known.filter((s) => s.fitStakeUsd !== null);
  if (sized.length > 0 && sized.every((s) => s.fitStakeUsd! < s.minOrderUsd!)) {
    const detail = sized
      .map((s) => `${s.asset}: $${s.fitStakeUsd!.toFixed(2)} fits, minimum $${s.minOrderUsd!.toFixed(2)}`)
      .join("; ");
    out.push(`The account is too small for this strategy under your risk budget (equity minus your minimum account balance, minus what is already at risk): ${detail}. Add a stop, lower the minimum account balance, or add funds, only if you mean to.`);
  }
  return out;
}

/** The acknowledgments the dialog lists, in order. */
export function goLiveAcknowledgments(f: Pick<GoLiveFacts, "venue" | "hasExits">, caps: GoLiveCaps): string[] {
  const name = VENUE_NAME[f.venue];
  const list = [
    `Live funds: your TEMPs trade your real money at ${name}. Losses are real, up to the full cost of each buy.`,
    "Automatic (autonomous authority): orders are placed as soon as they clear every check, with no person present and no approval click.",
  ];
  if (f.hasExits) list.push("Automatic exits: stop-loss, trim and take-profit sells are placed automatically, only to close positions the app opened.");
  list.push(
    f.venue === "kraken"
      ? "Kraken terms: orders are placed under your own Kraken account and its terms, with your stored API key. There is no withdrawal or transfer path."
      : "Robinhood terms: orders are placed under your own Robinhood Crypto account and its terms, with your stored API key. There is no withdrawal or transfer path.",
  );
  list.push(
    `Caps that apply: $${caps.maxStakeUsd} a trade, $${caps.dailyCapUsd} a day, ${caps.maxOpenPositions === null ? "no fixed open-position limit (the risk budget decides)" : `${caps.maxOpenPositions} open positions`}, ${caps.slippageBps}bp slippage, $${caps.symbolCapUsd} per coin, $${caps.bucketCapUsd} per pair.`,
  );
  return list;
}

/**
 * The largest stake the drawdown ceiling lets through for a rule. No stop:
 * the whole cost is at risk. With a stop at stopPct below entry: the stop
 * distance plus fees on both sides. The ceiling is read, never changed.
 */
export function fitStakeUsd(args: {
  readonly ceilingBps: number;
  readonly usedBps: number;
  readonly bookUsd: number;
  readonly stopPct: number | null;
  readonly feeRate: number;
}): number {
  const leftUsd = (Math.max(0, args.ceilingBps - args.usedBps) / 10_000) * args.bookUsd;
  const lossPerDollar = args.stopPct === null ? 1 : Math.min(1, args.stopPct / 100 + 2 * args.feeRate);
  return Math.floor((leftUsd / lossPerDollar) * 100) / 100;
}

export interface GoLiveReadiness {
  readonly strategyId: string;
  readonly strategyName: string;
  readonly venue: GoLiveVenue;
  readonly hasExits: boolean;
  readonly caps: GoLiveCaps | null;
  readonly acknowledgments: readonly string[];
  readonly blockers: readonly string[];
  readonly sizes: readonly SizeFact[];
}

/* ------------------------------------------------------------ Kalshi Perps */

export interface PerpsGoLiveFacts {
  readonly connected: boolean;
  /** Kalshi's own answer from /margin/enabled; null = not read. */
  readonly perpsEnabled: boolean | null;
  readonly killSwitch: boolean;
  readonly postedTemps: number;
  readonly linkedWallet: boolean;
  readonly leverage: number;
  /** Whether each position can sit in its own isolated margin at Kalshi without the app moving funds. */
  readonly isolationAvailable: boolean;
}

export const PERPS_ISOLATION_BLOCKER =
  "Isolated margin per position: Kalshi's order endpoint has no isolated-margin switch, so each position would need its own Kalshi subaccount and a transfer into it. This app never moves funds, so live Kalshi Perps orders are not placed. Decide whether to allow transfers between your own Kalshi subaccounts, or to accept cross margin, and this can be built.";

export function perpsGoLiveBlockers(f: PerpsGoLiveFacts): string[] {
  const out: string[] = [];
  if (!f.connected) out.push("Kalshi: not connected. Add your Kalshi API key ID and private key on Live Trading Settings.");
  else if (f.perpsEnabled === false) out.push("Kalshi says perps trading is not enabled for this account. Kalshi is rolling perps out member by member.");
  else if (f.perpsEnabled === null) out.push("Kalshi did not say whether perps trading is enabled for this account, so nothing is placed on a guess.");
  if (f.leverage > 3 || f.leverage < 1) out.push("Leverage must be between 1x and 3x.");
  if (f.killSwitch) out.push("Live placement is paused for everyone by the operator's kill switch.");
  if (f.postedTemps === 0) out.push("No TEMP is posted to a desk. Post one on My TEMPs first.");
  if (!f.linkedWallet) out.push("No wallet is linked to this account, so TEMP ownership cannot be checked.");
  if (!f.isolationAvailable) out.push(PERPS_ISOLATION_BLOCKER);
  return out;
}

/** The extra acknowledgments for Kalshi Perps, in order. Every one must be listed in the Go live dialog. */
export function perpsAcknowledgments(p: { readonly leverage: number; readonly marginUsd: number; readonly maxFundingPct: number }): string[] {
  return [
    `Leverage: positions are opened at ${p.leverage}x ($${p.marginUsd} margin controls $${(p.marginUsd * p.leverage).toFixed(2)} of exposure). The app never goes above 3x.`,
    "Losses can exceed the margin posted: if the price gaps through the stop, the loss is filled at the next price, which can be worse than the stop.",
    "Liquidation: Kalshi closes a position when its margin runs out. Entries whose liquidation price is within 2x the stop distance are refused, and the risk budget counts the worse of the stop and liquidation.",
    `Funding: perps pay or receive funding while open. Entries are skipped when expected funding over the planned hold is above ${p.maxFundingPct}%.`,
    "A stop-loss is placed at Kalshi on every entry. Short positions are allowed here, and only here.",
    "Kalshi terms: orders are placed under your own Kalshi account and its terms, with your stored API key. There is no withdrawal or transfer path.",
  ];
}
