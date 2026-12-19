import { isTcgOsJapaneseSetSlug } from "./tcgdex-ja-resolve.js";
import { parseTcgOsSetHtml } from "./tcgos-html-parse.js";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TCGOS_ORIGIN = "https://www.thetcgos.com";

const tcgOsPageCache = new Map<string, ReturnType<typeof parseTcgOsSetHtml>>();

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s*-\s*\d+\/\d+.*$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function productLineForLanguage(language: string): string {
  return language === "en" ? "pokemon" : "pokemon-japan";
}

type SearchHit = { productId: string; name: string; setName: string | null };

async function tcgOsParsedSet(slug: string) {
  let parsed = tcgOsPageCache.get(slug);
  if (parsed) return parsed;
  const res = await fetch(`${TCGOS_ORIGIN}/g/pokemon/sets/${slug}`, {
    headers: { "User-Agent": "PokeCardTracker/1.0 (tcgplayer-search)" },
  });
  if (!res.ok) return null;
  parsed = parseTcgOsSetHtml(await res.text());
  tcgOsPageCache.set(slug, parsed);
  return parsed;
}

function matchFromTcgOsPage(
  cardName: string,
  parsed: NonNullable<Awaited<ReturnType<typeof tcgOsParsedSet>>>,
) {
  const target = normalize(cardName);
  const hits = parsed.cards.filter((c) => normalize(c.name) === target);
  if (hits.length === 1) return hits[0]!.productId;
  const loose = parsed.cards.filter((c) => normalize(c.name).includes(target) || target.includes(normalize(c.name)));
  if (loose.length === 1) return loose[0]!.productId;
  return null;
}

async function searchTcgplayerApi(
  name: string,
  setName: string | null,
  language: string,
): Promise<SearchHit[]> {
  const line = productLineForLanguage(language);
  const q = setName?.trim() ? `${name.trim()} ${setName.trim()}` : name.trim();
  const body = {
    searchRequestBody: {
      filters: {
        term: { productLineName: line },
        query: q.toLowerCase(),
      },
      from: 0,
      size: 24,
      sort: { field: "relevance", order: "desc" },
      context: { shippingCountry: "US", cart: {} },
    },
  };
  const url = `https://mp-search-api.tcgplayer.com/v1/search/request?productLineName=${encodeURIComponent(line)}&q=${encodeURIComponent(q)}&view=grid`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": BROWSER_UA,
      Origin: "https://www.tcgplayer.com",
      Referer: `https://www.tcgplayer.com/search/${line}/product?q=${encodeURIComponent(q)}&view=grid`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: { results?: { productId?: number; productName?: string; setName?: string }[] }[];
  };
  const rows = data.results?.[0]?.results ?? [];
  return rows
    .filter((r) => r.productId != null)
    .map((r) => ({
      productId: String(r.productId),
      name: String(r.productName ?? ""),
      setName: r.setName != null ? String(r.setName) : null,
    }));
}

function pickUniqueHit(hits: SearchHit[], cardName: string, setName: string | null): string | null {
  if (hits.length === 0) return null;
  const nName = normalize(cardName);
  const nSet = setName ? normalize(setName) : null;

  const scored = hits.map((h) => {
    let score = 0;
    const hn = normalize(h.name);
    if (hn === nName) score += 10;
    else if (hn.includes(nName) || nName.includes(hn)) score += 5;
    if (nSet && h.setName) {
      const hs = normalize(h.setName);
      if (hs === nSet) score += 10;
      else if (hs.includes(nSet) || nSet.includes(hs)) score += 4;
    }
    return { h, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0]!;
  const second = scored[1];
  if (best.score < 8) return null;
  if (second && second.score === best.score) return null;
  return best.h.productId;
}

export async function resolveTcgplayerProductId(params: {
  cardName: string;
  setName: string | null;
  setSlug: string | null;
  language: string;
}): Promise<string | null> {
  const { cardName, setName, setSlug, language } = params;

  if (setSlug && isTcgOsJapaneseSetSlug(setSlug)) {
    const parsed = await tcgOsParsedSet(setSlug);
    if (parsed) {
      const fromPage = matchFromTcgOsPage(cardName, parsed);
      if (fromPage) return fromPage;
    }
  }

  const hits = await searchTcgplayerApi(cardName, setName, language);
  return pickUniqueHit(hits, cardName, setName);
}