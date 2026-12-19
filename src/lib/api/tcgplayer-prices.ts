const CHUNK_SIZE = 25;
const RETRY_CHUNK_SIZE = 8;

async function fetchPriceChunk(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (ids.length === 0) return out;
  try {
    const res = await fetch(
      `/api/tcgplayer-product-prices?ids=${encodeURIComponent(ids.join(","))}`,
      { cache: "no-store" },
    );
    if (!res.ok) return out;
    const body = (await res.json()) as { prices?: Record<string, number | null> };
    for (const [id, price] of Object.entries(body.prices ?? {})) {
      if (typeof price === "number" && Number.isFinite(price)) {
        out.set(id, price);
      }
    }
  } catch {
    // retry path may run
  }
  return out;
}

export async function fetchTcgplayerUsdPrices(
  productIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const unique = [...new Set(productIds.map((id) => id.replace(/\D/g, "")).filter(Boolean))];
  if (unique.length === 0) return out;

  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    const chunk = unique.slice(i, i + CHUNK_SIZE);
    const got = await fetchPriceChunk(chunk);
    for (const [id, price] of got) out.set(id, price);
  }

  const missing = unique.filter((id) => !out.has(id));
  for (let i = 0; i < missing.length; i += RETRY_CHUNK_SIZE) {
    const chunk = missing.slice(i, i + RETRY_CHUNK_SIZE);
    const got = await fetchPriceChunk(chunk);
    for (const [id, price] of got) out.set(id, price);
  }

  return out;
}