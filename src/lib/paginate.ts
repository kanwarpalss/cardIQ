export type PageResult<T> = {
  data: T[] | null;
  count: number | null;
  error: { code?: string; message?: string } | null;
};

/**
 * Fetch every row via `fetchPage(from, pageSize)`. If the first page brings the exact row
 * count, the pages it promises are fetched side by side: one at a time, a 3,000-row account
 * paid for four round trips on every load (2026-09-04). After those, or with no count at
 * all, it reads on while the last page is full, so rows added meanwhile aren't missed.
 *
 * Returns the error if any page fails, never a partial set.
 */
export async function fetchAllPaginated<T>(
  fetchPage: (from: number, pageSize: number) => Promise<PageResult<T>>,
  pageSize = 1000
): Promise<{ rows: T[]; error: { code?: string; message?: string } | null }> {
  const first = await fetchPage(0, pageSize);
  const starts: number[] = [];
  for (let from = pageSize; from < (first.count ?? 0); from += pageSize) starts.push(from);
  const pages = [first, ...await Promise.all(starts.map((from) => fetchPage(from, pageSize)))];
  while (pages.at(-1)!.data?.length === pageSize) pages.push(await fetchPage(pages.length * pageSize, pageSize));
  const error = pages.find((p) => p.error)?.error;
  return error ? { rows: [], error } : { rows: pages.flatMap((p) => p.data ?? []), error: null };
}

/** Every row of a query, or a throw. `ask` passes its argument to select() and orders by something unique. */
export async function allRows<T>(ask: (count?: { count: "exact" }) => { range(from: number, to: number): PromiseLike<unknown> }): Promise<T[]> {
  const { rows, error } = await fetchAllPaginated<T>(async (from, size) =>
    await ask(from === 0 ? { count: "exact" } : undefined).range(from, from + size - 1) as PageResult<T>);
  if (error) throw new Error(error.message ?? "couldn't be read");
  return rows;
}
