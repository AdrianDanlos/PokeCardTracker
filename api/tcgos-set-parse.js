const TCGOS_ORIGIN = "https://www.thetcgos.com";
const CARD_BLOCK_RE =
  /<img src="(https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/(\d+)_in_1000x1000\.jpg)" alt="([^"]*)"[^>]*>[\s\S]*?font-mono[^>]*>([^<]+)/g;

function decodeHtml(value) {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseNumberLine(raw) {
  const text = raw.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!text || /^n\/a/i.test(text)) return { localId: null, officialCount: null };
  const parts = text.split("/").map((p) => p.trim());
  if (parts.length < 2) return { localId: null, officialCount: null };
  const officialCount = parseInt(parts[1], 10);
  return {
    localId: parts[0] || null,
    officialCount: Number.isFinite(officialCount) ? officialCount : null,
  };
}

function parseTcgOsSetHtml(html) {
  const seen = new Set();
  const cards = [];
  let officialCount = null;
  const re = new RegExp(CARD_BLOCK_RE.source, "g");
  let match;
  while ((match = re.exec(html))) {
    const productId = match[2];
    if (seen.has(productId)) continue;
    seen.add(productId);
    const stripped = match[4].replace(/<!--[\s\S]*?-->/g, "").trim();
    if (/^n\/a/i.test(stripped)) continue;
    const { localId, officialCount: fromLine } = parseNumberLine(match[4]);
    if (fromLine != null && officialCount == null) officialCount = fromLine;
    cards.push({ productId, name: decodeHtml(match[3]), localId });
  }
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  const title = h1 ? decodeHtml(h1[1]).replace(/\s*\(JP\)\s*$/i, "").trim() : null;
  const setCode = title?.match(/^([A-Za-z0-9][A-Za-z0-9.+]*)\s*:/)?.[1] ?? null;
  return { setCode, officialCount, cards };
}

export default async function handler(req, res) {
  const slug = typeof req.query?.slug === "string" ? req.query.slug.trim() : "";
  if (!slug || !/^jp-[a-z0-9-]+-pokemon-japan$/i.test(slug)) {
    res.status(400).json({ error: "Invalid or missing slug query parameter" });
    return;
  }

  try {
    const pageRes = await fetch(`${TCGOS_ORIGIN}/g/pokemon/sets/${slug}`, {
      headers: { "User-Agent": "PokeCardTracker/1.0 (tcgos-set-parse)" },
    });
    if (!pageRes.ok) {
      res.status(502).json({ error: "Could not load TCG OS set page" });
      return;
    }
    const parsed = parseTcgOsSetHtml(await pageRes.text());
    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=600");
    res.status(200).json(parsed);
  } catch {
    res.status(500).json({ error: "Parse failed" });
  }
}