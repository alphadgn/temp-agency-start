type SummaryTrade = { id: string; tempId: number; openedAt: string | null; exitAt: string | null; status?: string };
/** Display only: prefer an open trade, then most recent completed trade. */
export function latestTradePerAgent<T extends SummaryTrade>(rows: readonly T[]): T[] {
  const newest = (r: T) => Date.parse(r.exitAt ?? r.openedAt ?? "") || 0;
  const isOpen = (r: T) => r.status ? r.status === "open" : r.exitAt === null;
  const selected = new Map<number, T>();
  for (const row of rows) {
    const old = selected.get(row.tempId);
    if (!old || (isOpen(row) && !isOpen(old)) || (isOpen(row) === isOpen(old) && (newest(row) > newest(old) || (newest(row) === newest(old) && row.id > old.id)))) selected.set(row.tempId, row);
  }
  return [...selected.values()].sort((a, b) => a.tempId - b.tempId);
}