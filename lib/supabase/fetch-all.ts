const PAGE_SIZE = 1000
const MAX_PAGES = 50

/** Reads every row, asking 1,000 at a time until a page comes back empty (so one request more than the data needs). `build` MUST `.order(...)` on a unique or near-unique column (id, or created_at + id), or pages can overlap or skip rows. Throws on the first error. */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = []
  // shortcut: 50 requests (50,000 rows, fewer if the server caps a page); move the sum into SQL if a report ever needs more
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await build(rows.length, rows.length + PAGE_SIZE - 1)
    if (error) {
      throw error instanceof Error ? error : new Error((error as { message?: string })?.message ?? String(error))
    }
    // only an empty page ends it: a short page may be the server's own cap (PostgREST max-rows)
    if (!data || data.length === 0) return rows
    rows.push(...data)
  }
  throw new Error(`fetchAll: stopped at the ${MAX_PAGES}-page limit with ${rows.length} rows read and more to come`)
}
