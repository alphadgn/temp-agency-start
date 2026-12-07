/**
 * Volume profile over the review lookback. Volume is spread evenly across
 * each bar's high-low range. Bins are ATR/10 wide.
 */
import { atr } from "@/domain/market-confluence";
import type { Bar } from "@/domain/market-conditions";

export interface VolumeProfile {
  readonly poc: number;
  readonly vah: number;
  readonly val: number;
  readonly hvn: readonly number[];
  readonly lvn: readonly number[];
  readonly bins: number;
}

interface Bin {
  readonly price: number;
  volume: number;
}

export function volumeProfile(bars: readonly Bar[], lookback = 120): VolumeProfile | null {
  const window = bars.slice(-lookback).filter((bar) => bar.high >= bar.low && bar.volume >= 0 && bar.close > 0);
  if (window.length < 14) return null;
  const width = atr(window, 14);
  if (width === null || !(width > 0)) return null;
  const step = width / 10;
  const bins = new Map<number, Bin>();
  for (const bar of window) {
    if (!(bar.volume > 0)) continue;
    const low = Math.floor(bar.low / step) * step;
    const high = Math.max(low, Math.ceil(bar.high / step) * step);
    const count = Math.max(1, Math.round((high - low) / step));
    const each = bar.volume / count;
    for (let i = 0; i < count; i++) {
      const price = low + i * step;
      const key = Math.round(price / step);
      const bin = bins.get(key) ?? { price, volume: 0 };
      bin.volume += each;
      bins.set(key, bin);
    }
  }
  const rows = [...bins.values()].filter((bin) => bin.volume > 0).sort((a, b) => a.price - b.price);
  if (!rows.length) return null;
  const poc = rows.reduce((best, bin) => (bin.volume > best.volume ? bin : best));
  const total = rows.reduce((sum, bin) => sum + bin.volume, 0);
  const start = rows.findIndex((bin) => bin.price === poc.price);
  let lo = start;
  let hi = start;
  let covered = poc.volume;
  while (covered < total * 0.7 && (lo > 0 || hi < rows.length - 1)) {
    const left = lo > 0 ? rows[lo - 1]!.volume : -1;
    const right = hi < rows.length - 1 ? rows[hi + 1]!.volume : -1;
    if (right > left) {
      hi += 1;
      covered += rows[hi]!.volume;
    } else {
      lo -= 1;
      covered += rows[lo]!.volume;
    }
  }
  const mean = total / rows.length;
  const near = (price: number) => Math.abs(price - poc.price);
  const hvn = rows
    .filter((bin) => bin.volume >= mean * 1.5 && bin.price !== poc.price)
    .sort((a, b) => near(a.price) - near(b.price))
    .slice(0, 3)
    .map((bin) => bin.price);
  const lvn = rows
    .filter((bin) => bin.volume <= mean * 0.5)
    .sort((a, b) => near(a.price) - near(b.price))
    .slice(0, 3)
    .map((bin) => bin.price);
  return { poc: poc.price, vah: rows[hi]!.price, val: rows[lo]!.price, hvn, lvn, bins: rows.length };
}
