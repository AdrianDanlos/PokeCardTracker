/** Server-side TCGplayer USD: MP/HP market, else cheapest listing, else product details market. */

const TCGPLAYER_DETAILS = "https://mp-search-api.tcgplayer.com/v2/product";
const TCGPLAYER_LISTINGS = "https://mp-search-api.tcgplayer.com/v1/product";
const TCGPLAYER_PRICE_HISTORY = "https://infinite-api.tcgplayer.com/price/history";
const MAX_IDS_PER_REQUEST = 50;
/** TCGplayer blocks custom User-Agent strings on listings (403). */
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const FETCH_CONCURRENCY = 2;
const REQUEST_GAP_MS = 80;

export function parseTcgplayerProductIdsParam(raw: string | null): string[] {
  if (!raw?.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim().replace(/\D/g, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_IDS_PER_REQUEST) break;
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type TcgplayerDetailedHistoryRow = {
  condition?: string;
  variant?: string;
  buckets?: { marketPrice?: unknown; bucketStartDate?: string }[];
};

export function parsePositiveMarketPrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function latestMarketFromBuckets(
  buckets: { marketPrice?: unknown }[] | undefined,
): number | null {
  if (!buckets?.length) return null;
  for (const bucket of buckets) {
    const price = parsePositiveMarketPrice(bucket.marketPrice);
    if (price != null) return price;
  }
  return null;
}

function marketForCondition(
  rows: TcgplayerDetailedHistoryRow[],
  condition: string,
): number | null {
  const matching = rows.filter((r) => r.condition === condition);
  if (matching.length === 0) return null;
  const holo = matching.find((r) => r.variant === "Holofoil");
  const row = holo ?? matching[0]!;
  return latestMarketFromBuckets(row.buckets);
}

/** Moderately Played market if present, else Heavily Played; from detailed price history JSON. */
export function pickHpOrMpMarketFromDetailedHistory(body: {
  result?: TcgplayerDetailedHistoryRow[];
}): number | null {
  const rows = body.result ?? [];
  const mp = marketForCondition(rows, "Moderately Played");
  if (mp != null) return mp;
  return marketForCondition(rows, "Heavily Played");
}

async function hpOrMpMarketUsd(productId: string): Promise<number | null> {
  const res = await fetch(
    `${TCGPLAYER_PRICE_HISTORY}/${productId}/detailed?range=month`,
    {
      headers: {
        Accept: "application/json",
        "User-Agent": BROWSER_UA,
      },
    },
  );
  if (!res.ok) return null;
  const body = (await res.json()) as { result?: TcgplayerDetailedHistoryRow[] };
  return pickHpOrMpMarketFromDetailedHistory(body);
}

async function cheapestListingTotalUsd(productId: string): Promise<number | null> {
  const numericId = Number(productId);
  if (!Number.isFinite(numericId)) return null;

  const body = JSON.stringify({
    listingSearch: {
      filters: {
        term: { productId: numericId },
        range: { max: "1" },
        conditions: [],
        languages: [],
        variants: [],
      },
      context: { shippingCountry: "US", cart: {} },
    },
    from: 0,
    size: 1,
    sort: { field: "price+shipping", order: "asc" },
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${TCGPLAYER_LISTINGS}/${productId}/listings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": BROWSER_UA,
        Origin: "https://www.tcgplayer.com",
        Referer: `https://www.tcgplayer.com/product/${productId}`,
      },
      body,
    });
    if (res.status === 403 && attempt === 0) {
      await sleep(250);
      continue;
    }
    if (!res.ok) return null;

    const data = (await res.json()) as {
      results?: { results?: { price?: number; shippingPrice?: number }[] }[];
    };
    const row = data.results?.[0]?.results?.[0];
    if (!row) return null;

    const price = row.price;
    if (typeof price !== "number" || !Number.isFinite(price)) return null;
    const shipping =
      typeof row.shippingPrice === "number" && Number.isFinite(row.shippingPrice)
        ? row.shippingPrice
        : 0;
    return price + shipping;
  }
  return null;
}

function finiteUsd(...values: unknown[]): number | null {
  for (const v of values) {
    const p = parsePositiveMarketPrice(v);
    if (p != null) return p;
  }
  return null;
}

async function marketPriceFromDetails(productId: string): Promise<number | null> {
  const res = await fetch(`${TCGPLAYER_DETAILS}/${productId}/details`, {
    headers: {
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
    },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as {
    marketPrice?: unknown;
    lowestPriceWithShipping?: unknown;
    lowestPrice?: unknown;
    medianPrice?: unknown;
  };
  return finiteUsd(
    body.marketPrice,
    body.lowestPriceWithShipping,
    body.lowestPrice,
    body.medianPrice,
  );
}

/** MP/HP market from history, else cheapest listing total, else details market. */
export async function tcgplayerUsdForProductId(productId: string): Promise<number | null> {
  const hpMp = await hpOrMpMarketUsd(productId);
  if (hpMp != null) return hpMp;
  const fromListings = await cheapestListingTotalUsd(productId);
  if (fromListings != null) return fromListings;
  return marketPriceFromDetails(productId);
}

export async function tcgplayerUsdPricesForProductIds(
  productIds: string[],
): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  if (productIds.length === 0) return out;

  let index = 0;
  async function worker(): Promise<void> {
    while (index < productIds.length) {
      const i = index++;
      const id = productIds[i]!;
      out[id] = await tcgplayerUsdForProductId(id);
      await sleep(REQUEST_GAP_MS);
    }
  }

  const runners = Array.from(
    { length: Math.min(FETCH_CONCURRENCY, productIds.length) },
    () => worker(),
  );
  await Promise.all(runners);
  return out;
}