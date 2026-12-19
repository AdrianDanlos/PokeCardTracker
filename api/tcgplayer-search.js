const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TCGOS_ORIGIN = "https://www.thetcgos.com";
const CARD_BLOCK_RE =
  /<img src="(https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/(\d+)_in_1000x1000\.jpg)" alt="([^"]*)"[^>]*>[\s\S]*?font-mono[^>]*>([^<]+)/g;

function normalize(s) {
  return s
    .toLowerCase()
    .replace(/\s*-\s*\d+\/\d+.*$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isTcgOsSlug(slug) {
  return !!slug && /^jp-[a-z0-9-]+-pokemon-japan$/i.test(slug);
}

function parseTcgOsPage(html) {
  const cards = [];
  const re = new RegExp(CARD_BLOCK_RE.source, "g");
  let match;
  while ((match = re.exec(html))) {
    cards.push({ productId: match[2], name: match[3] });
  }
  return cards;
}

async function productFromTcgOs(cardName, slug) {
  const res = await fetch(`${TCGOS_ORIGIN}/g/pokemon/sets/${slug}`, {
    headers: { "User-Agent": "PokeCardTracker/1.0 (tcgplayer-search)" },
  });
  if (!res.ok) return null;
  const cards = parseTcgOsPage(await res.text());
  const target = normalize(cardName);
  const exact = cards.filter((c) => normalize(c.name) === target);
  if (exact.length === 1) return exact[0].productId;
  const loose = cards.filter(
    (c) => normalize(c.name).includes(target) || target.includes(normalize(c.name)),
  );
  if (loose.length === 1) return loose[0].productId;
  return null;
}

async function searchTcgplayer(name, setName, language) {
  const line = language === "en" ? "pokemon" : "pokemon-japan";
  const q = setName ? `${name} ${setName}` : name;
  const body = {
    searchRequestBody: {
      filters: { term: { productLineName: line }, query: q.toLowerCase() },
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
  const data = await res.json();
  return (data.results?.[0]?.results ?? [])
    .filter((r) => r.productId != null)
    .map((r) => ({
      productId: String(r.productId),
      name: String(r.productName ?? ""),
      setName: r.setName != null ? String(r.setName) : null,
    }));
}

function pickUnique(hits, cardName, setName) {
  if (!hits.length) return null;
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
  if (scored[0].score < 8) return null;
  if (scored[1] && scored[1].score === scored[0].score) return null;
  return scored[0].h.productId;
}

export default async function handler(req, res) {
  const name = typeof req.query?.name === "string" ? req.query.name.trim() : "";
  const setName = typeof req.query?.setName === "string" ? req.query.setName.trim() : "";
  const setSlug = typeof req.query?.setSlug === "string" ? req.query.setSlug.trim() : "";
  const language = typeof req.query?.language === "string" ? req.query.language.trim() : "jp";
  if (!name) {
    res.status(400).json({ error: "Missing name" });
    return;
  }
  try {
    let productId = null;
    if (setSlug && isTcgOsSlug(setSlug)) {
      productId = await productFromTcgOs(name, setSlug);
    }
    if (!productId) {
      const hits = await searchTcgplayer(name, setName || null, language);
      productId = pickUnique(hits, name, setName || null);
    }
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).json({ productId });
  } catch {
    res.status(500).json({ error: "Search failed" });
  }
}