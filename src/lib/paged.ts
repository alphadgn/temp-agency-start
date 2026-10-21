/**
 * Read every row of a query, page by page. The data API caps a single read
 * at 1,000 rows, so an unpaged "whole history" read silently stops at the
 * oldest 1,000 rows and every fold built on it goes stale. Isomorphic: no
 * server imports. `build(from, to)` must return a fresh, ordered query.
 */
export const PAGE_ROWS = 1000;

export async function fetchAllPages<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  maxRows = 200_000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < maxRows; from += PAGE_ROWS) {
    const { data, error } = await build(from, from + PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_ROWS) break;
  }
  return out;
}
