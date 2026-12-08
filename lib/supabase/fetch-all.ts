const PAGE_SIZE = 1000
const MAX_PAGES = 50

/** Reads every row, 1,000 at a time. `build` MUST `.order(...)` on a unique or near-unique column (id, or created_at + id), or pages can overlap or skip rows. Throws on the first error. */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = []
  // shortcut: 50,000-row ceiling; move the sum into SQL if a report ever needs more
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await build(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1)
    if (error) {
      throw error instanceof Error ? error : new Error((error as { message?: string })?.message ?? String(error))
    }
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < PAGE_SIZE) return rows
  }
  throw new Error(`fetchAll: more than ${MAX_PAGES * PAGE_SIZE} rows, stopped at the ${MAX_PAGES}-page limit`)
}
