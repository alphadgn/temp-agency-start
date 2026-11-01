import { signalChecks, type SignalReadings } from "./signals";
import { spotFloorFor } from "./desk";
import { bucketCapUsd, effectiveDailyCapUsd, symbolCapUsd } from "./desk-run";
import { takeProfitShortfall } from "./fees";
import { riskBudgetCheck, worstCaseUsd } from "./risk-budget";
import { ruleHasStop, ruleStopText } from "./stop-required";
import { entryLogicOf, maxSpreadBpsOf, rsiBuyBelowOf, slippageBps, spotEntryOf, type SpotEntry, type StrategyRule } from "./strategy";

/**
 * The one spot rule evaluator. Kraken and Robinhood both call it on every
 * desk run, and confirmCore calls it again at decision time, so a field is
 * either enforced on every spot path or on none. Pure: no I/O.
 *
 * Fields that do not apply to buy-only spot are reported as "n/a" with the
 * reason, never silently skipped: direction, outcome and min/max days describe
 * prediction-market questions, and spot has no question, no outcome leg and
 * no expiry.
 */

export interface RuleCheck {
  readonly field: string;
  /** null = does not apply to this venue (the reason is in `text`). */
  readonly pass: boolean | null;
  readonly text: string;
}

export interface GoverningRule {
  readonly index: number;
  readonly rule: StrategyRule;
}

/** Strategy assets are BTC/ETH/SOL; Kraken spells bitcoin XBT. */
export function assetOf(symbol: string): string {
  const s = symbol.trim().toUpperCase().replace(/[/-].*$/, "");
  if (s === "XBT" || s === "XXBT") return "BTC";
  if (s === "XETH") return "ETH";
  return s;
}

/** Rule order: the first rule naming this asset governs it on spot. */
export function governingSpotRule(rules: readonly StrategyRule[], asset: string): GoverningRule | null {
  const a = assetOf(asset);
  const index = rules.findIndex((r) => assetOf(r.asset) === a);
  return index < 0 ? null : { index, rule: rules[index]! };
}

export interface SpotFacts {
  readonly asset: string;
  /** (fair - cost) / cost, in percent. */
  readonly edgePoints: number;
  /** TEMP calibration, prediction-market points; scales the spot floor upward only. */
  readonly calibratedPmPoints: number;
  readonly costUsd: number;
  /** Base units the order buys. */
  readonly volume: number;
  /** (ask - bid) / mid in bp; null = no two-sided book. */
  readonly spreadBps: number | null;
  readonly volume24hUsd: number | null;
  /** Displayed book depth, both sides, USD. */
  readonly depthUsd: number | null;
  readonly openPositions: number;
  readonly spentTodayCents: number;
  readonly symbolExposureCents: number;
  readonly bucketExposureCents: number;
  /** RSI of the rule's candles; null or absent = not read, so it cannot open a buy. */
  readonly rsi?: number | null;
  /** Free cash at the venue, USD, after what this run already committed. null/absent = not read (paper): no clamp. */
  readonly availableUsd?: number | null;
  /** Readings for the rule's optional signal filters (only those switched on are read). */
  readonly signals?: SignalReadings;
  /** The clock for "as of" text on signal readings. */
  readonly nowMs?: number;
  /**
   * The stop this entry will carry when the strategy works it out itself
   * (Perfect Pullback, The Hedge Point, or the position row at decision time).
   * Absent = the rule's stop-loss % or trailing %. Null or 0 = no stop: refused.
   */
  readonly stopPrice?: number | null;
  /** Live only: the account facts for the risk budget. Absent = paper (n/a). */
  readonly risk?: undefined | {
    readonly equityUsd: number | null;
    readonly freeCashUsd: number | null;
    /** Worst cases of everything open or resting, plus what this run already took. */
    readonly openWorstUsd: number;
    /** Protective stop price of this buy; null = no stop (whole cost at risk). */
    readonly stopPrice: number | null;
    readonly feeRate: number;
  };
  /**
   * Present only for a live proposal made from a Playbook match: the entry is
   * the Playbook setup's own (it passed the full gate), so the armed rule's
   * mean/RSI entry check is replaced by "the entry is Active". Every cap,
   * the stop and the risk budget are checked exactly as on any other entry.
   */
  readonly playbookEntry?: { readonly name: string; readonly status: string } | null;
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const mark = (ok: boolean) => (ok ? "✓" : "✗");

export interface SpotEvaluation {
  readonly checks: readonly RuleCheck[];
  readonly pass: boolean;
  readonly firstFail: RuleCheck | null;
  readonly floorPoints: number;
  /** Which side the entry was taken on and how far from the mean, in percent (negative = on the wrong side). */
  readonly entry: SpotEntrySignal;
  /** What opened the entry: the mean gap at the floor, or RSI oversold when the gap was short of it. */
  readonly trigger: "mean" | "rsi";
  readonly rsi: number | null;
  /** The RSI buy level that applied; null = RSI buys off for this rule. */
  readonly rsiBuyBelow: number | null;
}

export interface SpotEntrySignal {
  readonly kind: "dip" | "breakout";
  /** Distance from the mean in percent, in the entry's own direction. */
  readonly points: number;
}

/**
 * The entry signal for a spot buy. `edgePoints` is (mean - cost) / cost:
 * positive below the mean (a dip), negative above it (a breakout). "both"
 * takes whichever side the price is on, so a rising market offers entries as
 * well as a falling one. Every entry is still a buy.
 */
export function spotEntrySignal(mode: SpotEntry, edgePoints: number): SpotEntrySignal {
  const dip = Number.isFinite(edgePoints) ? edgePoints : -Infinity;
  const breakout = Number.isFinite(edgePoints) ? -edgePoints : -Infinity;
  if (mode === "dip") return { kind: "dip", points: dip };
  if (mode === "breakout") return { kind: "breakout", points: breakout };
  return dip >= breakout ? { kind: "dip", points: dip } : { kind: "breakout", points: breakout };
}

/**
 * RSI oversold is an extra way in, not a filter: the entry passes when the
 * mean gap reaches the floor OR RSI is at or below the rule's buy level.
 * Oversold is a dip signal, so a breakouts-only rule never takes it.
 */
export function rsiEntryOk(rule: StrategyRule, rsi: number | null | undefined): { level: number | null; ok: boolean } {
  const level = spotEntryOf(rule) === "breakout" ? null : rsiBuyBelowOf(rule);
  return { level, ok: level !== null && rsi !== null && rsi !== undefined && Number.isFinite(rsi) && rsi <= level };
}

export function evaluateSpotRule(rule: StrategyRule, f: SpotFacts): SpotEvaluation {
  const checks: RuleCheck[] = [];
  const add = (field: string, pass: boolean | null, text: string) => checks.push({ field, pass, text });

  const assetOk = assetOf(rule.asset) === assetOf(f.asset);
  add("asset", assetOk, `asset ${assetOf(f.asset)} ${assetOk ? "=" : "≠"} ${rule.asset} ${mark(assetOk)}`);
  add("direction", null, `direction ${rule.direction} n/a (spot is buy-only, no above/below question)`);
  add("outcome", null, `outcome ${rule.outcome} n/a (spot has no yes/no leg)`);
  add("min_days/max_days", null, `days ${rule.min_days}-${rule.max_days} n/a (spot has no expiry)`);

  const floor = spotFloorFor(rule, f.calibratedPmPoints);
  const entry = spotEntrySignal(spotEntryOf(rule), f.edgePoints);
  const meanOk = entry.points >= floor.points;
  const rsiNow = f.rsi ?? null;
  const rsiCheck = rsiEntryOk(rule, rsiNow);
  // "and" needs both signals; with RSI buys off (or n/a) the mean gap alone decides.
  const logic = entryLogicOf(rule);
  const edgeOk = logic === "and" && rsiCheck.level !== null ? meanOk && rsiCheck.ok : meanOk || rsiCheck.ok;
  const rsiText =
    rsiCheck.level === null
      ? spotEntryOf(rule) === "breakout"
        ? "RSI buy n/a (breakouts only)"
        : "RSI buy off"
      : rsiNow === null
        ? `RSI unknown vs ${rsiCheck.level} oversold ✗`
        : `RSI ${rsiNow.toFixed(1)} ${rsiCheck.ok ? "≤" : ">"} ${rsiCheck.level} oversold ${mark(rsiCheck.ok)}`;
  if (f.playbookEntry) {
    // A Playbook match supplies the entry: the setup's own gate-passed
    // conditions. Only an Active entry counts. Every cap below still applies.
    const ok = f.playbookEntry.status === "active";
    add(
      "spot_edge_floor_points",
      ok,
      ok
        ? `entry: Playbook match "${f.playbookEntry.name}" (Active) ✓; the armed rule's caps, stop and risk budget apply below`
        : `entry: Playbook entry "${f.playbookEntry.name}" is ${f.playbookEntry.status}, not Active ✗`,
    );
  } else add(
    "spot_edge_floor_points",
    edgeOk,
    `${entry.kind === "dip" ? "dip" : "breakout"} ${entry.points.toFixed(2)}% ${entry.kind === "dip" ? "below" : "above"} the mean (entry ${spotEntryOf(rule)}) ${meanOk ? "≥" : "<"} ${floor.points}% floor ${mark(meanOk)} ${logic === "and" && rsiCheck.level !== null ? "and" : "or"} ${rsiText}`,
  );

  const costCents = f.costUsd * 100;
  const stakeOk = costCents <= Math.round(rule.max_stake_usd * 100);
  add("max_stake_usd", stakeOk, `stake ${usd(f.costUsd)} ${stakeOk ? "≤" : ">"} ${usd(rule.max_stake_usd)} ${mark(stakeOk)}`);

  const sharesOk = f.volume <= rule.max_shares;
  add("max_shares", sharesOk, `size ${f.volume} ${sharesOk ? "≤" : ">"} ${rule.max_shares} units ${mark(sharesOk)}`);

  const dayAfter = f.spentTodayCents + costCents;
  const day = effectiveDailyCapUsd(rule.daily_cap_usd, f.availableUsd ?? null, f.spentTodayCents / 100);
  const dayOk = dayAfter <= Math.round(day.usd * 100);
  add(
    "daily_cap_usd",
    dayOk,
    `daily ${usd(f.spentTodayCents / 100)}+${usd(f.costUsd)}/${usd(day.usd)}${day.limitedByBalance ? ` (effective, limited by balance; cap ${usd(rule.daily_cap_usd)})` : ""} ${mark(dayOk)}`,
  );

  // Every trade has a stop, paper and live.
  const ownStop = f.stopPrice;
  const stopOk = ownStop !== undefined ? ownStop !== null && Number.isFinite(ownStop) && ownStop > 0 : ruleHasStop(rule);
  add(
    "stop_loss",
    stopOk,
    ownStop !== undefined
      ? stopOk ? `stop at ${ownStop} ✓` : "stop: none on this entry ✗ (every trade needs a stop)"
      : stopOk ? `stop: ${ruleStopText(rule)} of the trade amount ✓` : `stop: ${ruleStopText(rule)} ✗ (every trade needs both a stop-loss and a trailing stop)`,
  );

  const openOk = rule.max_open_positions === null || f.openPositions < rule.max_open_positions;
  add("max_open_positions", openOk, rule.max_open_positions === null ? `open ${f.openPositions}, no fixed limit (risk budget decides) ✓` : `open ${f.openPositions}/${rule.max_open_positions} ${mark(openOk)}`);

  if (f.risk) {
    const worst = worstCaseUsd({ qty: f.volume, entry: f.volume > 0 ? f.costUsd / f.volume : 0, stop: f.risk.stopPrice, feeRate: f.risk.feeRate });
    const rb = riskBudgetCheck(
      { equityUsd: f.risk.equityUsd, freeCashUsd: f.risk.freeCashUsd, floorSettingUsd: rule.min_account_balance_usd ?? null, openWorstUsd: f.risk.openWorstUsd },
      { costUsd: f.costUsd, worstUsd: worst },
    );
    add("risk_budget", rb.ok, rb.text);
  } else {
    add("risk_budget", null, "risk budget: n/a (paper has no account balance)");
  }

  const tol = maxSpreadBpsOf(rule);
  const spreadOk = f.spreadBps !== null && f.spreadBps <= tol;
  add(
    "slippage_bps",
    spreadOk,
    f.spreadBps === null ? `spread unknown vs ${tol}bp ✗` : `spread ${f.spreadBps.toFixed(1)}bp ${spreadOk ? "≤" : ">"} ${tol}bp ${mark(spreadOk)}`,
  );

  const tpShort = takeProfitShortfall(rule.take_profit_pct, slippageBps(rule));
  add("take_profit_pct", tpShort === null, tpShort === null ? (rule.take_profit_pct === null ? "take-profit: none set ✓" : `take-profit ${rule.take_profit_pct}% clears fees and slippage ✓`) : `${tpShort} ✗`);

  if (rule.min_volume24h_usd > 0) {
    const ok = f.volume24hUsd !== null && f.volume24hUsd >= rule.min_volume24h_usd;
    add("min_volume24h_usd", ok, f.volume24hUsd === null ? `24h volume unknown vs ${usd(rule.min_volume24h_usd)} ✗` : `24h volume ${usd(Math.round(f.volume24hUsd))} ${ok ? "≥" : "<"} ${usd(rule.min_volume24h_usd)} ${mark(ok)}`);
  } else add("min_volume24h_usd", true, "24h volume: no floor set ✓");

  if (rule.min_liquidity_usd > 0) {
    const ok = f.depthUsd !== null && f.depthUsd >= rule.min_liquidity_usd;
    add("min_liquidity_usd", ok, f.depthUsd === null ? `book depth unknown vs ${usd(rule.min_liquidity_usd)} ✗` : `book depth ${usd(Math.round(f.depthUsd))} ${ok ? "≥" : "<"} ${usd(rule.min_liquidity_usd)} ${mark(ok)}`);
  } else add("min_liquidity_usd", true, "liquidity: no floor set ✓");

  const symAfter = f.symbolExposureCents + costCents;
  const symOk = symAfter <= Math.round(symbolCapUsd(rule) * 100);
  add("max_symbol_exposure_usd", symOk, `${assetOf(f.asset)} exposure ${usd(symAfter / 100)}/${usd(symbolCapUsd(rule))} ${mark(symOk)}`);
  const bucketAfter = f.bucketExposureCents + costCents;
  const bucketOk = bucketAfter <= Math.round(bucketCapUsd(rule) * 100);
  add("max_bucket_exposure_usd", bucketOk, `pair exposure ${usd(bucketAfter / 100)}/${usd(bucketCapUsd(rule))} ${mark(bucketOk)}`);

  // Optional signal filters: none unless the holder switched one on.
  checks.push(...signalChecks(rule.signal_filters ?? null, f.signals, f.nowMs));

  const firstFail = checks.find((c) => c.pass === false) ?? null;
  return {
    checks,
    pass: firstFail === null,
    firstFail,
    floorPoints: floor.points,
    entry,
    trigger: meanOk || !rsiCheck.ok ? "mean" : "rsi",
    rsi: rsiNow,
    rsiBuyBelow: rsiCheck.level,
  };
}

/** One sentence for the record and the approval email: why this buy was taken. */
export function entryRationaleOf(ev: SpotEvaluation): string {
  if (ev.trigger === "rsi" && ev.rsi !== null && ev.rsiBuyBelow !== null) {
    return `entered on RSI ${ev.rsi.toFixed(1)}, at or below ${ev.rsiBuyBelow} (oversold); the mean gap was ${ev.entry.points.toFixed(2)}%, short of the ${ev.floorPoints}% floor`;
  }
  return `entered on a ${ev.entry.kind} of ${ev.entry.points.toFixed(2)}% ${ev.entry.kind === "dip" ? "below" : "above"} the mean`;
}

/** One line for the record: "edge 0.80% < 1.5% floor ✗, stake $29 ≤ $50 ✓, …". */
export function formatChecklist(ruleIndex: number, checks: readonly RuleCheck[]): string {
  return `rule ${ruleIndex + 1}: ${checks.map((c) => c.text).join(", ")}`;
}

/** Shared, mutable run budget: Kraken and Robinhood draw on the same caps in one run. */
export interface SpotBudget {
  openPositions: number;
  spentTodayCents: number;
  readonly symbolExposure: Map<string, number>;
  readonly bucketExposure: Map<string, number>;
}

export function commitToBudget(b: SpotBudget, asset: string, bucket: string, cents: number): void {
  b.openPositions += 1;
  b.spentTodayCents += Math.round(cents);
  const a = assetOf(asset);
  b.symbolExposure.set(a, (b.symbolExposure.get(a) ?? 0) + cents);
  b.bucketExposure.set(bucket, (b.bucketExposure.get(bucket) ?? 0) + cents);
}

/**
 * A stake the venue would refuse as too small. Never skipped silently: the
 * desk writes this line to the rule checks and the strategy card shows it.
 * null = the stake clears the minimum, or the minimum is unknown.
 */
export function venueMinimumShortfall(args: {
  readonly venueName: string;
  readonly pair: string;
  readonly stakeUsd: number;
  readonly minOrderUsd: number | null;
}): string | null {
  if (args.minOrderUsd === null || !Number.isFinite(args.minOrderUsd) || !(args.minOrderUsd > 0)) return null;
  const needed = Math.ceil(args.minOrderUsd * 100) / 100;
  if (args.stakeUsd >= needed) return null;
  return `stake below ${args.venueName} minimum for ${args.pair}: $${needed.toFixed(2)} needed`;
}

/** Parse "stake below <Venue> minimum for <PAIR>: $X needed" refusal lines (newest first) into one entry per pair. */
export function minimumRefusals(details: readonly string[]): { venue: string; pair: string; neededUsd: number }[] {
  const out = new Map<string, { venue: string; pair: string; neededUsd: number }>();
  for (const d of details) {
    const m = /^stake below (\S+) minimum for ([A-Z0-9]+\/[A-Z0-9]+): \$([0-9]+(?:\.[0-9]+)?) needed/.exec(d);
    if (!m) continue;
    const key = `${m[1]}:${m[2]}`;
    if (!out.has(key)) out.set(key, { venue: m[1]!, pair: m[2]!, neededUsd: Number(m[3]) });
  }
  return [...out.values()];
}

/**
 * The My Desk banner when a stake cannot open trades at a venue:
 * "Stake $4 is below Kraken's minimum ($5.12 to $5.61) for BTC/ETH/SOL; no Kraken trades can open."
 * `rows` pairs each refused pair with the stake its governing rule uses now;
 * a pair whose minimum the stake already meets is not counted. `wantedPairs`
 * is every coin the armed strategy trades at that venue (BTC, ETH, SOL). null when none is blocked.
 */
export function minimumBannerText(
  rows: readonly { readonly pair: string; readonly neededUsd: number; readonly stakeUsd: number }[],
  wantedCoins: readonly string[],
  venue = "Kraken",
): string | null {
  const blocked = rows.filter((r) => r.stakeUsd > 0 && r.neededUsd > r.stakeUsd);
  if (blocked.length === 0) return null;
  const coin = (pair: string) => pair.split("/")[0]!.replace(/^XBT$/, "BTC");
  const coins = [...new Set(blocked.map((r) => coin(r.pair)))];
  const money = (n: number) => `$${Number.isInteger(n) ? n.toString() : n.toFixed(2)}`;
  const most = Math.max(...blocked.map((r) => r.neededUsd));
  const least = Math.min(...blocked.map((r) => r.neededUsd));
  const range = least === most ? money(most) : `${money(least)} to ${money(most)}`;
  const stakes = [...new Set(blocked.map((r) => r.stakeUsd))];
  const stake = stakes.length === 1 ? `Stake ${money(stakes[0]!)} is` : `Stakes ${stakes.map(money).join("/")} are`;
  const norm = (c: string) => c.toUpperCase().replace(/^XBT$/, "BTC");
  const all = wantedCoins.length > 0 && wantedCoins.every((c) => coins.includes(norm(c)));
  return `${stake} below ${venue}'s minimum (${range}) for ${coins.join("/")}; no ${venue} trades can open${all ? "" : ` for ${coins.join("/")}`}.`;
}

/** Spread in bp of mid; null when the book is not two-sided. */
export function spreadBpsOf(bid: number | null, ask: number | null): number | null {
  if (bid === null || ask === null || !(bid > 0) || !(ask > bid)) return null;
  return ((ask - bid) / ((ask + bid) / 2)) * 10_000;
}
