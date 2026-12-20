const TCGPLAYER_DETAILS = "https://mp-search-api.tcgplayer.com/v2/product";
const TCGPLAYER_LISTINGS = "https://mp-search-api.tcgplayer.com/v1/product";
const TCGPLAYER_PRICE_HISTORY = "https://infinite-api.tcgplayer.com/price/history";
const MAX_IDS = 50;
const CONCURRENCY = 2;
const REQUEST_GAP_MS = 80;
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

function parseIds(raw) {
  if (!raw?.trim()) return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(",")) {
    const id = part.trim().replace(/\D/g, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_IDS) break;
  }
  return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parsePositiveMarketPrice(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

function latestMarketFromBuckets(buckets) {
  if (!buckets?.length) return null;
  for (const bucket of buckets) {
    const price = parsePositiveMarketPrice(bucket.marketPrice);
    if (price != null) return price;
  }
  return null;
}

function marketForCondition(rows, condition) {
  const matching = rows.filter((r) => r.condition === condition);
  if (matching.length === 0) return null;
  const holo = matching.find((r) => r.variant === "Holofoil");
  const row = holo ?? matching[0];
  return latestMarketFromBuckets(row.buckets);
}

/** Heavily Played market if present, else Moderately Played. */
function pickHpOrMpMarketFromDetailedHistory(body) {
  const rows = body?.result ?? [];
  const hp = marketForCondition(rows, "Heavily Played");
  if (hp != null) return hp;
  return marketForCondition(rows, "Moderately Played");
}

async function hpOrMpMarketUsd(productId) {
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
  const body = await res.json();
  return pickHpOrMpMarketFromDetailedHistory(body);
}

async function cheapestListingTotalUsd(productId) {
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

    const data = await res.json();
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

function finiteUsd(...values) {
  for (const v of values) {
    const p = parsePositiveMarketPrice(v);
    if (p != null) return p;
  }
  return null;
}

async function marketFromDetails(productId) {
  const res = await fetch(`${TCGPLAYER_DETAILS}/${productId}/details`, {
    headers: {
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
    },
  });
  if (!res.ok) return null;
  const body = await res.json();
  return finiteUsd(
    body.marketPrice,
    body.lowestPriceWithShipping,
    body.lowestPrice,
    body.medianPrice,
  );
}

/** HP/MP market from history, else cheapest listing total, else details market. */
async function tcgplayerUsdForProductId(productId) {
  const hpMp = await hpOrMpMarketUsd(productId);
  if (hpMp != null) return hpMp;
  const fromListings = await cheapestListingTotalUsd(productId);
  if (fromListings != null) return fromListings;
  return marketFromDetails(productId);
}

async function tcgplayerUsdPricesForIds(ids) {
  const prices = {};
  let index = 0;
  async function worker() {
    while (index < ids.length) {
      const i = index++;
      const id = ids[i];
      prices[id] = await tcgplayerUsdForProductId(id);
      await sleep(REQUEST_GAP_MS);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, ids.length) }, () => worker()),
  );
  return prices;
}

export default async function handler(req, res) {
  const ids = parseIds(typeof req.query?.ids === "string" ? req.query.ids : "");
  if (ids.length === 0) {
    res.status(400).json({ error: "Missing or invalid ids query (comma-separated product ids)" });
    return;
  }

  try {
    const prices = await tcgplayerUsdPricesForIds(ids);
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).json({ prices });
  } catch {
    res.status(500).json({ error: "TCGplayer price fetch failed" });
  }
}
