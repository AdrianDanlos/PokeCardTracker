/** Parse TCG OS set page HTML for tcgplayer product ids and collector numbers. */

const CARD_BLOCK_RE =
  /<img src="(https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/(\d+)_in_1000x1000\.jpg)" alt="([^"]*)"[^>]*>[\s\S]*?font-mono[^>]*>([^<]+)/g;

export type TcgOsParsedCard = {
  productId: string;
  name: string;
  localId: string | null;
};

export type TcgOsParsedSet = {
  setCode: string | null;
  officialCount: number | null;
  cards: TcgOsParsedCard[];
};

function decodeHtml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseSetCodeFromTitle(title: string): string | null {
  const trimmed = title.trim();
  const m = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9.+]*)\s*:/);
  return m ? m[1] : null;
}

function parseNumberLine(raw: string): { localId: string | null; officialCount: number | null } {
  const text = raw.replace(/<!--[\s\S]*?-->/g, "").trim();
  if (!text || /^n\/a/i.test(text)) {
    return { localId: null, officialCount: null };
  }
  const parts = text.split("/").map((p) => p.trim());
  if (parts.length < 2) return { localId: null, officialCount: null };
  const localId = parts[0] || null;
  const officialCount = parseInt(parts[1], 10);
  return {
    localId,
    officialCount: Number.isFinite(officialCount) ? officialCount : null,
  };
}

function parseSetTitle(html: string): string | null {
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (!h1) return null;
  return decodeHtml(h1[1]).replace(/\s*\(JP\)\s*$/i, "").trim();
}

export function parseTcgOsSetHtml(html: string): TcgOsParsedSet {
  const seen = new Set<string>();
  const cards: TcgOsParsedCard[] = [];
  let officialCount: number | null = null;

  const re = new RegExp(CARD_BLOCK_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const productId = match[2];
    if (seen.has(productId)) continue;
    seen.add(productId);
    const numberLine = match[4];
    const stripped = numberLine.replace(/<!--[\s\S]*?-->/g, "").trim();
    if (/^n\/a/i.test(stripped)) continue;

    const { localId, officialCount: fromLine } = parseNumberLine(numberLine);
    if (fromLine != null && officialCount == null) officialCount = fromLine;

    cards.push({
      productId,
      name: decodeHtml(match[3]),
      localId,
    });
  }

  const title = parseSetTitle(html);
  return {
    setCode: title ? parseSetCodeFromTitle(title) : null,
    officialCount,
    cards,
  };
}