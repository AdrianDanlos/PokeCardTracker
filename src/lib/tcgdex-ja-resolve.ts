const TCGDEX_BASE = "https://api.tcgdex.net/v2/ja";

export type TcgOsCardForResolve = {
  productId: string;
  localId: string | null;
};

export type TcgOsSetResolveContext = {
  setCode: string | null;
  officialCount: number | null;
  slug: string;
};

type JaSetListEntry = {
  id: string;
  name: string;
  cardCount?: { official?: number; total?: number };
};

type JaSetCardBrief = {
  id: string;
  localId: string;
  name?: string;
};

/** The TCG OS slug body (without jp- / -pokemon-japan) → TCGdex Japanese set id. */
const SLUG_BODY_TO_TCGDEX_SET: Record<string, string> = {
  "bw1-white-collection": "BW1b",
  "bw1-black-collection": "BW1a",
  "bw3-hail-blizzard": "BW3b",
  "bw3-psycho-drive": "BW3a",
  "bw5-dragon-blade": "BW5b",
  "bw5-dragon-blast": "BW5a",
  "bw6-cold-flare": "BW6b",
  "bw6-freeze-bolt": "BW6a",
  "bw8-spiral-force": "BW8b",
  "bw8-thunder-knuckle": "BW8a",
  "base-expansion-pack": "PMCG1",
  "leaders-stadium": "PMCG5",
  "gym-challenge": "PMCG6",
};

let jaSetListCache: JaSetListEntry[] | null = null;
const jaSetCardsCache = new Map<string, JaSetCardBrief[]>();

export function parseSetCodeFromTitle(title: string): string | null {
  const trimmed = title.trim();
  const m = trimmed.match(/^([A-Za-z0-9][A-Za-z0-9.+]*)\s*:/);
  return m ? m[1] : null;
}

/** TCG OS display names often include ` - 001/165` before pattern suffixes. */
export function parseLocalIdFromTcgOsCardName(name: string): string | null {
  const m =
    name.match(/\s-\s(\d+)\/\d+(?:\s|\(|$)/) ?? name.match(/\s(\d+)\/\d+(?:\s|\(|$)/);
  return m ? m[1] : null;
}

export function parseOfficialCountFromTcgOsCardName(name: string): number | null {
  const m = name.match(/\s-\s\d+\/(\d+)/) ?? name.match(/\s\d+\/(\d+)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

/** Parse mono line such as `201/165` or `201/165/520` (HTML comments stripped). */
export function parseTcgOsNumberLine(raw: string): {
  localId: string | null;
  officialCount: number | null;
} {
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

export function localIdsMatch(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (!ta || !tb) return false;
  if (/^\d+$/.test(ta) && /^\d+$/.test(tb)) {
    return parseInt(ta, 10) === parseInt(tb, 10);
  }
  return ta.toLowerCase() === tb.toLowerCase();
}

async function fetchTcgdexJson<T>(path: string): Promise<T | null> {
  const res = await fetch(`${TCGDEX_BASE}${path}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  return res.json() as Promise<T>;
}

async function getJaSetList(): Promise<JaSetListEntry[]> {
  if (!jaSetListCache) {
    const raw = await fetchTcgdexJson<JaSetListEntry[]>("/sets");
    jaSetListCache = raw ?? [];
  }
  return jaSetListCache;
}

function slugBody(slug: string): string {
  return slug.replace(/^jp-/, "").replace(/-pokemon-japan$/, "");
}

function findSetIdByCode(setCode: string, list: JaSetListEntry[]): string | null {
  const q = setCode.trim();
  if (!q) return null;
  const exact = list.find((s) => s.id === q);
  if (exact) return exact.id;
  const ci = list.find((s) => s.id.toLowerCase() === q.toLowerCase());
  return ci?.id ?? null;
}

export async function loadJaSetCardBriefs(setId: string): Promise<JaSetCardBrief[]> {
  const cached = jaSetCardsCache.get(setId);
  if (cached) return cached;

  const set = await fetchTcgdexJson<{ cards?: JaSetCardBrief[] }>(
    `/sets/${encodeURIComponent(setId)}`,
  );
  const cards = (set?.cards ?? []).filter((c) => c.id && c.localId);
  jaSetCardsCache.set(setId, cards);
  return cards;
}

async function scoreSetLocalIdOverlap(
  setId: string,
  importCards: TcgOsCardForResolve[],
): Promise<number> {
  const catalog = await loadJaSetCardBriefs(setId);
  if (catalog.length === 0) return 0;
  let score = 0;
  for (const row of importCards) {
    if (!row.localId) continue;
    if (catalog.some((c) => localIdsMatch(c.localId, row.localId!))) score += 1;
  }
  return score;
}

async function pickJaSetId(ctx: TcgOsSetResolveContext, cards: TcgOsCardForResolve[]): Promise<string | null> {
  const body = slugBody(ctx.slug);
  const hinted = SLUG_BODY_TO_TCGDEX_SET[body];
  if (hinted) {
    const hintedCards = await loadJaSetCardBriefs(hinted);
    if (hintedCards.length > 0) return hinted;
  }

  const list = await getJaSetList();

  if (ctx.setCode) {
    const byCode = findSetIdByCode(ctx.setCode, list);
    if (byCode) {
      const catalog = await loadJaSetCardBriefs(byCode);
      if (catalog.length > 0) return byCode;
    }
  }

  let candidates = list;
  if (ctx.officialCount != null) {
    candidates = list.filter((s) => s.cardCount?.official === ctx.officialCount);
  }
  if (candidates.length === 0) return null;

  if (candidates.length === 1) {
    const only = candidates[0].id;
    if ((await loadJaSetCardBriefs(only)).length > 0) return only;
    return null;
  }

  const scored: { id: string; score: number }[] = [];
  for (const c of candidates) {
    const score = await scoreSetLocalIdOverlap(c.id, cards);
    if (score > 0) scored.push({ id: c.id, score });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  if (best.score < 3) return null;
  if (second && best.score - second.score < 2) return null;
  return best.id;
}

function tcgdexIdForLocalId(catalog: JaSetCardBrief[], localId: string): string | null {
  const hit = catalog.find((c) => localIdsMatch(c.localId, localId));
  return hit?.id ?? null;
}

/** Resolve TCGdex card ids keyed by TCGplayer product id. */
export async function resolveTcgdexIdsForTcgOsCards(
  ctx: TcgOsSetResolveContext,
  cards: TcgOsCardForResolve[],
): Promise<Map<string, string>> {
  const setId = await pickJaSetId(ctx, cards);
  const out = new Map<string, string>();
  if (!setId) return out;

  const catalog = await loadJaSetCardBriefs(setId);
  if (catalog.length === 0) return out;

  for (const row of cards) {
    if (!row.localId) continue;
    const tcgdexId = tcgdexIdForLocalId(catalog, row.localId);
    if (tcgdexId) out.set(row.productId, tcgdexId);
  }
  return out;
}

/** Verify a Japanese TCGdex card id exists. */
export async function verifyJaTcgdexCardId(cardId: string): Promise<boolean> {
  const trimmed = cardId.trim();
  if (!trimmed) return false;
  const res = await fetch(`${TCGDEX_BASE}/cards/${encodeURIComponent(trimmed)}`, {
    headers: { Accept: "application/json" },
  });
  return res.ok;
}

export function isTcgOsJapaneseSetSlug(slug: string | null | undefined): boolean {
  return !!slug && /^jp-[a-z0-9-]+-pokemon-japan$/i.test(slug);
}

export function tcgplayerProductIdFromExternalId(externalId: string | null): string | null {
  if (!externalId) return null;
  const m = externalId.match(/^tcgplayer-(\d+)$/i);
  return m ? m[1] : null;
}

/** Fill set metadata / localId when the tcgos-set edge function is not yet redeployed. */
export function enrichTcgOsSetPayload<
  T extends {
    setName: string;
    slug: string;
    setCode: string | null;
    officialCount: number | null;
    cards: { productId: string; name: string; localId: string | null }[];
  },
>(payload: T): T {
  let setCode = payload.setCode ?? parseSetCodeFromTitle(payload.setName);
  let officialCount = payload.officialCount;
  const cards = payload.cards.map((card) => {
    const localId = card.localId ?? parseLocalIdFromTcgOsCardName(card.name);
    if (officialCount == null) {
      const fromName = parseOfficialCountFromTcgOsCardName(card.name);
      if (fromName != null) officialCount = fromName;
    }
    return { ...card, localId };
  });
  return { ...payload, setCode, officialCount, cards };
}

/** Resolve tcgdx ids for TCG OS imports that were saved before tcgdx resolution ran. */
export async function lazyResolveTcgdexIdsForStoredImportCards(
  rows: {
    cardId: string;
    cardName: string;
    setSlug: string;
    setTitle: string;
    productId: string;
  }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const buckets = new Map<
    string,
    { ctx: TcgOsSetResolveContext; cards: TcgOsCardForResolve[]; cardIdByProduct: Map<string, string> }
  >();

  for (const row of rows) {
    if (!isTcgOsJapaneseSetSlug(row.setSlug)) continue;
    const localId = parseLocalIdFromTcgOsCardName(row.cardName);
    if (!localId) continue;

    let bucket = buckets.get(row.setSlug);
    if (!bucket) {
      bucket = {
        ctx: {
          setCode: parseSetCodeFromTitle(row.setTitle),
          officialCount: null,
          slug: row.setSlug,
        },
        cards: [],
        cardIdByProduct: new Map(),
      };
      buckets.set(row.setSlug, bucket);
    }
    if (bucket.ctx.officialCount == null) {
      const oc = parseOfficialCountFromTcgOsCardName(row.cardName);
      if (oc != null) bucket.ctx.officialCount = oc;
    }
    bucket.cards.push({ productId: row.productId, localId });
    bucket.cardIdByProduct.set(row.productId, row.cardId);
  }

  for (const bucket of buckets.values()) {
    const resolved = await resolveTcgdexIdsForTcgOsCards(bucket.ctx, bucket.cards);
    for (const [productId, tcgdexId] of resolved) {
      const cardId = bucket.cardIdByProduct.get(productId);
      if (cardId) out.set(cardId, tcgdexId);
    }
  }

  return out;
}