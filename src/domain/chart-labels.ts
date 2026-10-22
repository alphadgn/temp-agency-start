/**
 * Value labels down the right edge of a chart. Pure: no DOM.
 *
 * Two labels with the same text at (nearly) the same height are one label:
 * drawing both is what made "$0.00" look doubled and blurred. Different
 * labels that would overlap are pushed apart by at least `minGap`, kept
 * inside [top, bottom], and every y is a whole pixel so text renders crisp.
 */

export interface EndLabel {
  readonly id: string;
  readonly text: string;
  readonly y: number;
  /** Higher wins when two identical labels merge. */
  readonly priority?: number;
}

export interface PositionedEndLabel {
  readonly id: string;
  readonly text: string;
  y: number;
  readonly merged: string[];
}

export function layoutEndLabels(
  labels: readonly EndLabel[],
  opts: { readonly minGap: number; readonly top: number; readonly bottom: number },
): PositionedEndLabel[] {
  const lo = Math.ceil(opts.top);
  const hi = Math.max(lo, Math.floor(opts.bottom));
  const ranked = labels
    .filter((l) => Number.isFinite(l.y))
    .map((l, index) => ({ ...l, index }))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.index - b.index);

  const kept: PositionedEndLabel[] = [];
  for (const l of ranked) {
    const dup = kept.find((k) => k.text === l.text && Math.abs(k.y - l.y) <= opts.minGap);
    if (dup) dup.merged.push(l.id);
    else kept.push({ id: l.id, text: l.text, y: l.y, merged: [] });
  }
  if (kept.length === 0) return [];
  kept.sort((a, b) => a.y - b.y);

  // Shrink the gap only when the labels cannot fit at all.
  const room = hi - lo;
  const gap = kept.length > 1 ? Math.min(Math.ceil(opts.minGap), Math.floor(room / (kept.length - 1))) : 0;

  for (let i = 0; i < kept.length; i++) {
    const floor = i === 0 ? lo : kept[i - 1]!.y + gap;
    kept[i]!.y = Math.max(floor, Math.min(hi, Math.round(kept[i]!.y)));
  }
  kept[kept.length - 1]!.y = Math.min(hi, kept[kept.length - 1]!.y);
  for (let i = kept.length - 2; i >= 0; i--) kept[i]!.y = Math.min(kept[i]!.y, kept[i + 1]!.y - gap);
  for (const k of kept) k.y = Math.max(lo, Math.round(k.y));
  return kept;
}
