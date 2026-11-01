import { strategyDisplayName } from "@/domain/strategy-names";
import type { VenueRules } from "@/domain/venue-rules";

/**
 * Dry run: the holder's Re-entry stake sized through `sizeVenueOrder` on
 * Kraken, Robinhood and Kalshi with live prices. Reads only; no order, no
 * preflight, nothing written.
 */

export interface DryRunRow {
  readonly venue: "kraken" | "robinhood" | "kalshi";
  readonly coin: "BTC" | "ETH" | "SOL";
  readonly symbol: string;
  readonly instrument: string;
  readonly price: number | null;
  readonly ok: boolean;
  readonly qty: number | null;
  readonly limitPrice: number | null;
  readonly costUsd: number | null;
  readonly feeUsd: number | null;
  readonly feeText: string;
  readonly minimums: string;
  readonly rounding: string;
  readonly reason: string | null;
}

export interface DryRun {
  readonly strategyName: string;
  readonly stakeUsd: number;
  readonly stakeSource: string;
  readonly readAt: number;
  readonly rows: readonly DryRunRow[];
}

const COINS = [
  { coin: "BTC", kraken: "XBT/USDC", rh: "BTC-USD", series: "KXBTCD" },
  { coin: "ETH", kraken: "ETH/USDC", rh: "ETH-USD", series: "KXETHD" },
  { coin: "SOL", kraken: "SOL/USDC", rh: "SOL-USD", series: "KXSOLD" },
] as const;

const r4 = (x: number) => Math.round(x * 10_000) / 10_000;

export async function reentryDryRun(userId: string): Promise<DryRun> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { sizeVenueOrder } = await import("@/domain/venue-rules");
  const { venueRulesFor, robinhoodRules, kalshiRules } = await import("@/lib/venue-rules.server");
  const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");

  // The holder's own Re-entry stake: armed first, else their newest Re-entry, else the house preset.
  const { data: rows } = await supabaseAdmin.from("strategies").select("name,params,armed,created_at").eq("user_id", userId).eq("kind", "reentry").order("armed", { ascending: false }).order("created_at", { ascending: false }).limit(1);
  const s = rows?.[0];
  const stakes = ((s?.params as { rules?: { max_stake_usd?: number }[] } | null)?.rules ?? []).map((r) => Number(r.max_stake_usd)).filter((x) => x > 0);
  let stakeUsd: number;
  let stakeSource: string;
  if (stakes.length > 0) {
    stakeUsd = Math.min(...stakes);
    stakeSource = `${s!.armed ? "armed" : "saved"} strategy "${s!.name}"`;
  } else {
    const { presetRules } = await import("@/domain/presets");
    stakeUsd = presetRules("balanced")[0]!.max_stake_usd;
    stakeSource = "house Re-entry preset (you have no Re-entry strategy)";
  }

  // Kraken rows carry the holder's own fee tier when it can be read.
  const [kRules, rRules, xRules] = await Promise.all([venueRulesFor(userId, "kraken"), robinhoodRules(userId), kalshiRules()]);
  const out: DryRunRow[] = [];

  // Kraken: live AssetPairs spec + live ask.
  const { assetPairs, ticker } = await import("@/lib/kraken.server");
  const specs = await assetPairs().catch(() => null);
  for (const c of COINS) {
    const rules = kRules.find((r) => r.symbol === c.kraken);
    const spec = specs?.get(c.kraken);
    if (!rules || !spec) {
      out.push(fail("kraken", c.coin, c.kraken, "Spot", rules?.reason ?? "Kraken AssetPairs could not be read"));
      continue;
    }
    const top = await ticker(spec).catch(() => null);
    const ask = top?.ask ?? null;
    if (ask === null) {
      out.push(fail("kraken", c.coin, c.kraken, "Spot", "Kraken quoted no ask"));
      continue;
    }
    const z = sizeVenueOrder(rules, { stakeUsd, price: ask, side: "buy", spec, feeRateEstimate: DEFAULT_TAKER_RATE });
    out.push(row("kraken", c.coin, c.kraken, "Spot", ask, z, rules, rules.takerFeePct === null ? `${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% per side (agreed estimate; AssetPairs lists no fee)` : `${rules.takerFeePct}% taker (${rules.feeFormula.replace(/^fee = [^(]*\(/, "").replace(/\)$/, "")})`, `size floored to ${rules.sizeStep} (lot ${rules.lotDecimals} decimals); limit rounded up to tick ${rules.priceTick}`));
  }

  // Robinhood: needs the holder's key for trading-pair rules and the ask.
  for (const c of COINS) {
    const rules = rRules.find((r) => r.symbol === c.rh);
    if (!rules || !rules.available) {
      out.push(fail("robinhood", c.coin, c.rh, "Spot", rules?.reason ?? "not available, not connected"));
      continue;
    }
    try {
      const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
      const { bestBidAsk, getTradingPairs } = await import("@/lib/robinhood-api.server");
      const stored = await loadRobinhood(userId);
      const [top] = await bestBidAsk(stored?.key ?? null, [c.rh]);
      const [pair] = await getTradingPairs(stored?.key ?? null, [c.rh]);
      const ask = (top as { ask?: number | null } | undefined)?.ask ?? null;
      if (!pair || ask === null) {
        out.push(fail("robinhood", c.coin, c.rh, "Spot", "Robinhood returned no pair or no ask"));
        continue;
      }
      const z = sizeVenueOrder(rules, { stakeUsd, price: ask, side: "buy", pair });
      out.push(row("robinhood", c.coin, c.rh, "Spot", ask, z, rules, "no separate fee on API v1; about 0.95% is inside the quoted ask (published)", `size floored to ${rules.sizeStep}; limit rounded up to ${rules.priceTick}`));
    } catch (e) {
      out.push(fail("robinhood", c.coin, c.rh, "Spot", `Robinhood could not be read: ${e instanceof Error ? e.message : "no answer"}`));
    }
  }

  // Kalshi has no spot: the same stake into the open daily threshold contract nearest 50c.
  for (const c of COINS) {
    const rules = xRules.find((r) => r.symbol === c.series && r.available);
    if (!rules) {
      out.push(fail("kalshi", c.coin, c.series, "Event contract", "Kalshi series could not be read"));
      continue;
    }
    try {
      const res = await fetch(`https://api.elections.kalshi.com/trade-api/v2/markets?series_ticker=${c.series}&status=open&limit=200`, { headers: { accept: "application/json" } });
      const j = (await res.json()) as { markets?: { ticker: string; yes_ask_dollars?: string; yes_bid_dollars?: string }[] };
      const quoted = (j.markets ?? [])
        .map((m) => ({ ticker: m.ticker, ask: Number(m.yes_ask_dollars), bid: Number(m.yes_bid_dollars) }))
        .filter((m) => m.ask > 0 && m.ask < 1 && m.bid > 0);
      const m = quoted.sort((a, b) => Math.abs(a.ask - 0.5) - Math.abs(b.ask - 0.5))[0];
      if (!m) {
        out.push(fail("kalshi", c.coin, c.series, "Event contract", "no open two-sided market right now"));
        continue;
      }
      const z = sizeVenueOrder(rules, { stakeUsd, price: m.ask, side: "buy" });
      out.push(row("kalshi", c.coin, m.ticker, "Event contract (YES)", m.ask, z, rules, `taker fee round up(${rules.feeMultiplier ?? 1} x 0.07 x C x P x (1 - P))`, `whole contracts; price on a ${rules.priceTick ?? 0.01} tick; fee inside the stake`));
    } catch (e) {
      out.push(fail("kalshi", c.coin, c.series, "Event contract", `Kalshi could not be read: ${e instanceof Error ? e.message : "no answer"}`));
    }
  }

  return { strategyName: s?.name ? strategyDisplayName(s.name) : "Re-entry strategy (house)", stakeUsd, stakeSource, readAt: Date.now(), rows: out };
}

function minimumsOf(rules: VenueRules): string {
  const parts: string[] = [];
  parts.push(rules.orderMin !== null ? `min size ${rules.orderMin}` : "no stated min size");
  if (rules.costMin !== null) parts.push(`min value ${rules.costMin}`);
  if (rules.orderMax !== null) parts.push(`max size ${rules.orderMax}`);
  return parts.join(", ");
}

function row(
  venue: DryRunRow["venue"],
  coin: DryRunRow["coin"],
  symbol: string,
  instrument: string,
  price: number,
  z: import("@/domain/venue-rules").VenueSize,
  rules: VenueRules,
  feeText: string,
  rounding: string,
): DryRunRow {
  return z.ok
    ? { venue, coin, symbol, instrument, price, ok: true, qty: z.qty, limitPrice: z.limitPrice, costUsd: r4(z.costUsd), feeUsd: z.feeUsd === null ? null : r4(z.feeUsd), feeText, minimums: minimumsOf(rules), rounding, reason: null }
    : { venue, coin, symbol, instrument, price, ok: false, qty: null, limitPrice: null, costUsd: null, feeUsd: null, feeText, minimums: minimumsOf(rules), rounding, reason: z.reason };
}

function fail(venue: DryRunRow["venue"], coin: DryRunRow["coin"], symbol: string, instrument: string, reason: string): DryRunRow {
  return { venue, coin, symbol, instrument, price: null, ok: false, qty: null, limitPrice: null, costUsd: null, feeUsd: null, feeText: "n/a", minimums: "n/a", rounding: "n/a", reason };
}
