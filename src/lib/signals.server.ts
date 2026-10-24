import { activeFilters, type SignalReading, type SignalReadings } from "@/domain/signals";
import type { StrategyRule } from "@/domain/strategy";

/**
 * Reads the live value of each signal filter a rule has switched on, and
 * nothing else: a rule with no filter costs no read. Every reading carries
 * its source time; a feed that cannot be read is "unavailable" (and the
 * filter then blocks the entry). Never throws.
 */
export async function readSignalsFor(
  rule: Pick<StrategyRule, "signal_filters" | "stop_loss_pct" | "take_profit_pct" | "max_hold_hours">,
  pair: string,
  opts: { side?: "long" | "short"; now?: number } = {},
): Promise<SignalReadings> {
  const on = activeFilters(rule.signal_filters ?? null);
  if (on.length === 0) return {};
  const out: Record<string, SignalReading> = {};
  const asset = pair.split("/")[0] ?? pair;
  for (const { spec } of on) {
    try {
      out[spec.id] = await readOne(spec.id, asset, pair, rule, opts);
    } catch (e) {
      out[spec.id] = { value: null, at: null, source: spec.source, note: e instanceof Error ? e.message.slice(0, 80) : "read failed" };
    }
  }
  return out;
}

async function readOne(
  id: string,
  asset: string,
  pair: string,
  rule: Pick<StrategyRule, "stop_loss_pct" | "take_profit_pct" | "max_hold_hours">,
  opts: { side?: "long" | "short"; now?: number },
): Promise<SignalReading> {
  if (id === "analogue_p_tp") {
    const source = "stored hourly candles (kNN analogues)";
    if (!rule.stop_loss_pct || !rule.take_profit_pct) return { value: null, at: null, source, note: "needs a stop-loss and a take-profit" };
    const { analogueSignal } = await import("@/lib/probability.server");
    const a = await analogueSignal(asset, rule.stop_loss_pct, rule.take_profit_pct, Math.round(rule.max_hold_hours ?? 72), opts.side ?? "long", opts.now);
    if (!a || a.pTpFirst === null) return { value: null, at: null, source, note: "not enough stored history" };
    return { value: a.pTpFirst * 100, at: a.asOf, source, n: a.k };
  }
  if (id === "analogue_p_up") {
    const source = "stored hourly candles (kNN analogues)";
    const { analogueSignal } = await import("@/lib/probability.server");
    const a = await analogueSignal(asset, rule.stop_loss_pct || 3, rule.take_profit_pct || 3, Math.round(rule.max_hold_hours ?? 72), opts.side ?? "long", opts.now);
    if (!a || a.pUp === null) return { value: null, at: null, source, note: "not enough stored history" };
    return { value: a.pUp * 100, at: a.asOf, source, n: a.k };
  }
  const { readMarketSignal } = await import("@/lib/market-signals.server");
  return readMarketSignal(id, pair, opts.now ?? Date.now());
}

/** Every signal's live value for a pair, on or off: shown beside each filter on the strategy pages. */
export async function readAllSignals(
  pair: string,
  rule: Pick<StrategyRule, "stop_loss_pct" | "take_profit_pct" | "max_hold_hours">,
  now = Date.now(),
): Promise<SignalReadings> {
  const { SIGNALS } = await import("@/domain/signals");
  const asset = pair.split("/")[0] ?? pair;
  const out: Record<string, SignalReading> = {};
  await Promise.all(
    SIGNALS.map(async (spec) => {
      try {
        out[spec.id] = await readOne(spec.id, asset, pair, rule, { now });
      } catch (e) {
        out[spec.id] = { value: null, at: null, source: spec.source, note: e instanceof Error ? e.message.slice(0, 80) : "read failed" };
      }
    }),
  );
  return out;
}
