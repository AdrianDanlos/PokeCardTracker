/** Keep GET `in.(...)` filters under typical gateway URL limits. */
export const SUPABASE_IN_CHUNK_SIZE = 80;

/** Matches PostgREST `max_rows` in this project. */
export const SUPABASE_PAGE_SIZE = 1000;

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0) throw new Error("chunk size must be positive");
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

type QueryError = { message: string };

export async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: QueryError | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += SUPABASE_PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + SUPABASE_PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < SUPABASE_PAGE_SIZE) break;
  }
  return rows;
}

export async function selectInChunks<T>(
  ids: readonly string[],
  fetchChunk: (
    chunk: string[],
  ) => PromiseLike<{ data: T[] | null; error: QueryError | null }>,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const rows: T[] = [];
  for (const chunk of chunkArray(ids, SUPABASE_IN_CHUNK_SIZE)) {
    const { data, error } = await fetchChunk(chunk);
    if (error) throw error;
    rows.push(...(data ?? []));
  }
  return rows;
}
