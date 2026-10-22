import { PULLBACK_NAME, PULLBACK_THEME } from "@/domain/pullback";
import { VenueSurface } from "@/components/VenueSurface";
import { NewPullbackSettings } from "@/components/StrategySettings";

/** The Perfect Pullback strategy: its own group in the picker, with every setting editable. */
export function PullbackStrategyCard() {
  return (
    <VenueSurface venue="kraken" className="panel mt-6 p-4">
      <p className="stencil text-ink-muted">Strategy group: Perfect Pullback</p>
      <h2 className="text-xl">{PULLBACK_NAME}</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">{PULLBACK_THEME}</p>
      <ul className="mt-2 list-disc pl-5 text-sm">
        <li>Range: reward to the next resistance (the sources you tick below) must be at least the reward:risk, fees included.</li>
        <li>Uptrend: above VWAP, fast EMA above slow EMA, higher lows and higher highs.</li>
        <li>Confirmation: a candle wicks under the fast EMA and closes back above it, volume dries up on the pullback and returns.</li>
        <li>Stop under the trigger wick; raised to each breakout candle's low; never lowered. Trims into strength; sells all on a topping tail, the target, the stop or the maximum hold.</li>
      </ul>
      <p className="mt-2 font-mono text-[11px] text-ink-muted">
        The video states the 9 and 20 EMAs, VWAP, swing structure, resistance and volume. Timeframe, reward:risk, buffer, trim, tail, target and hold are our defaults, not from the video. Robinhood is not configured yet for this strategy.
      </p>
      <NewPullbackSettings />
    </VenueSurface>
  );
}
