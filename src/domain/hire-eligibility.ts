/** Active postings, not historical hired events, decide availability. */
export function availableHireIds(ids: readonly number[], employed: ReadonlyMap<number, unknown>): number[] {
  return [...new Set(ids)].filter((id) => !employed.has(id));
}