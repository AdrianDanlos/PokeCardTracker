import { describe, expect, it } from "vitest";
import {
  chunkArray,
  fetchAllPages,
  selectInChunks,
  SUPABASE_IN_CHUNK_SIZE,
  SUPABASE_PAGE_SIZE,
} from "@/lib/supabase/query-chunks";

describe("chunkArray", () => {
  it("splits ids into gateway-safe groups", () => {
    const ids = Array.from({ length: SUPABASE_IN_CHUNK_SIZE + 3 }, (_, i) => `id-${i}`);
    const chunks = chunkArray(ids, SUPABASE_IN_CHUNK_SIZE);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(SUPABASE_IN_CHUNK_SIZE);
    expect(chunks[1]).toEqual(["id-80", "id-81", "id-82"]);
  });
});

describe("fetchAllPages", () => {
  it("keeps reading until a short page", async () => {
    const pages = [
      Array.from({ length: SUPABASE_PAGE_SIZE }, (_, i) => i),
      [SUPABASE_PAGE_SIZE, SUPABASE_PAGE_SIZE + 1],
    ];
    const rows = await fetchAllPages<number>(async (from) => {
      const index = from / SUPABASE_PAGE_SIZE;
      return { data: pages[index] ?? [], error: null };
    });
    expect(rows).toHaveLength(SUPABASE_PAGE_SIZE + 2);
    expect(rows.at(-1)).toBe(SUPABASE_PAGE_SIZE + 1);
  });
});

describe("selectInChunks", () => {
  it("queries every chunk and concatenates rows", async () => {
    const ids = Array.from({ length: SUPABASE_IN_CHUNK_SIZE + 1 }, (_, i) => `id-${i}`);
    const seen: number[] = [];
    const rows = await selectInChunks(ids, async (chunk) => {
      seen.push(chunk.length);
      return { data: chunk.map((id) => ({ id })), error: null };
    });
    expect(seen).toEqual([SUPABASE_IN_CHUNK_SIZE, 1]);
    expect(rows).toHaveLength(ids.length);
  });
});
