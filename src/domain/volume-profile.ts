/**
 * Volume profile over a review lookback. Candle volume is spread evenly
 * from low to high and binned at about ATR/10. Not a tick tape.
 */

export interface ProfileBar {
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

export interface VolumeProfile {
  readonly poc: number | null;
  readonly vah: number | null;
  readonly val: number | null;
  readonly hvn: readonly number[];
  readonly lvn: readonly number[];
  readonly binCount: number;
}

interface Bin {
  readonly price: number;
  volume: number;
}

function atr14(bars: readonly ProfileBar[]): number | null {
  if (bars.length < 15) return null;
  let sum = 0;
  let n = 0;
  for (let i = bars.length - 14; i < bars.length; i++) {
    const bar = bars[i]!;
    const prev = bars[i - 1]!.close;
    sum += Math.max(bar.high - bar.low, Math.abs(bar.high - prev), Math.abs(bar.low - prev));
    n += 1;
  }
  return n > 0 ? sum / n : null;
}

/** POC, 70% value area, and up to three high- and low-volume nodes. */
export function volumeProfile(bars: readonly ProfileBar[]): VolumeProfile {
  const empty: VolumeProfile = { poc: null, vah: null, val: null, hvn: [], lvn: [], binCount: 0 };
  const usable = bars.filter((bar) => bar.high >= bar.low && bar.low > 0 && bar.volume > 0);
  if (usable.length < 10) return empty;
  const low = Math.min(...usable.map((bar) => bar.low));
  const high = Math.max(...usable.map((bar) => bar.high));
  if (!(high > low)) return empty;
  const width = Math.max((atr14(usable) ?? (high - low) / 20) / 10, (high - low) / 200);
  const bins: Bin[] = [];
  for (let price = low; price <= high + width * 0.5; price += width) bins.push({ price: price + width / 2, volume: 0 });
  if (bins.length < 3) return empty;
  for (const bar of usable) {
    const first = Math.max(0, Math.floor((bar.low - low) / width));
    const last = Math.min(bins.length - 1, Math.floor((bar.high - low) / width));
    const span = last - first + 1;
    if (span <= 0) continue;
    const each = bar.volume / span;
    for (let i = first; i <= last; i++) bins[i]!.volume += each;
  }
  const total = bins.reduce((sum, bin) => sum + bin.volume, 0);
  if (!(total > 0)) return empty;
  let pocIndex = 0;
  for (let i = 1; i < bins.length; i++) if (bins[i]!.volume > bins[pocIndex]!.volume) pocIndex = i;
  let lo = pocIndex;
  let hi = pocIndex;
  let covered = bins[pocIndex]!.volume;
  while (covered < total * 0.7 && (lo > 0 || hi < bins.length - 1)) {
    const left = lo > 0 ? bins[lo - 1]!.volume : -1;
    const right = hi < bins.length - 1 ? bins[hi + 1]!.volume : -1;
    if (right > left) {
      hi += 1;
      covered += bins[hi]!.volume;
    } else {
      lo -= 1;
      covered += bins[lo]!.volume;
    }
  }
  const mean = total / bins.length;
  const hvn = peaks(bins, (volume) => volume >= mean * 1.5, pocIndex).slice(0, 3);
  const lvn = peaks(bins, (volume) => volume > 0 && volume <= mean * 0.5, pocIndex, true).slice(0, 3);
  return {
    poc: round(bins[pocIndex]!.price),
    vah: round(bins[hi]!.price),
    val: round(bins[lo]!.price),
    hvn: hvn.map(round),
    lvn: lvn.map(round),
    binCount: bins.length,
  };
}

function peaks(bins: readonly Bin[], accept: (volume: number) => boolean, pocIndex: number, trough = false): number[] {
  const found: { price: number; volume: number }[] = [];
  for (let i = 1; i < bins.length - 1; i++) {
    if (i === pocIndex) continue;
    const volume = bins[i]!.volume;
    if (!accept(volume)) continue;
    const local = trough ? volume <= bins[i - 1]!.volume && volume <= bins[i + 1]!.volume : volume >= bins[i - 1]!.volume && volume >= bins[i + 1]!.volume;
    if (local) found.push({ price: bins[i]!.price, volume });
  }
  found.sort((a, b) => (trough ? a.volume - b.volume : b.volume - a.volume));
  return found.map((row) => row.price);
}

function round(price: number): number {
  return price >= 100 ? Math.round(price * 100) / 100 : Math.round(price * 10000) / 10000;
}
