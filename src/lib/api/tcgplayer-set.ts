import { upsertSetFromSearch } from "@/lib/adapters/cache";
import { enqueueCardIdsForPricing } from "@/lib/api/card-price-jobs";
import { createClient } from "@/lib/supabase/client";
import { selectInChunks } from "@/lib/supabase/query-chunks";
import {
  enrichTcgOsSetPayload,
  parseLocalIdFromTcgOsCardName,
  resolveTcgdexIdsForTcgOsCards,
} from "@/lib/tcgdex-ja-resolve";
import type { TcgOsParsedSet } from "@/lib/tcgos-html-parse";

export type TcgplayerSetCard = {
  productId: string;
  name: string;
  imageUrl: string;
  localId: string | null;
};

export type TcgplayerSetPayload = {
  setName: string;
  slug: string;
  setCode: string | null;
  officialCount: number | null;
  cards: TcgplayerSetCard[];
};

export type JapaneseSetCatalogEntry = {
  slug: string;
  name: string;
};

/** English display names for Japanese sets (from The TCG OS). */
export async function fetchJapaneseSetCatalog(): Promise<JapaneseSetCatalogEntry[]> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke("tcgos-jp-sets", { body: {} });
  const payload = data as { sets?: JapaneseSetCatalogEntry[]; error?: string } | null;
  if (payload?.error) throw new Error(payload.error);
  if (error) throw new Error(error.message);
  if (!payload?.sets?.length) throw new Error("Could not load Japanese set list");
  return payload.sets;
}

export function suggestJapaneseSets(
  catalog: JapaneseSetCatalogEntry[],
  q: string,
  limit = 25,
): JapaneseSetCatalogEntry[] {
  const trimmed = q.trim().toLowerCase();
  if (!trimmed) return catalog.slice(0, limit);

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return catalog
    .map((entry) => {
      const hay = entry.name.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        const idx = hay.indexOf(token);
        if (idx === -1) return null;
        score += token.length * 10 - idx;
      }
      if (hay.startsWith(trimmed)) score += 50;
      return { entry, score };
    })
    .filter((row): row is { entry: JapaneseSetCatalogEntry; score: number } => row != null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.entry);
}

function externalId(productId: string) {
  return `tcgplayer-${productId}`;
}

/** Only trust collector numbers from the edge/HTML parser — not names like `Foo - 12/128` (often wrong vs TCGdex). */
function edgeProvidesCollectorNumbers(cards: { localId: string | null }[]): boolean {
  const withLocalId = cards.filter((c) => c.localId).length;
  return withLocalId >= cards.length * 0.5;
}

async function fetchTcgOsHtmlParsed(slug: string): Promise<TcgOsParsedSet | null> {
  try {
    const res = await fetch(`/api/tcgos-set-parse?slug=${encodeURIComponent(slug)}`);
    if (!res.ok) return null;
    return (await res.json()) as TcgOsParsedSet;
  } catch {
    return null;
  }
}

async function augmentWithHtmlCollectorNumbers(
  payload: TcgplayerSetPayload,
): Promise<TcgplayerSetPayload> {
  if (edgeProvidesCollectorNumbers(payload.cards)) return payload;

  const parsed = await fetchTcgOsHtmlParsed(payload.slug);
  if (!parsed?.cards.length) return payload;

  const localByProduct = new Map(parsed.cards.map((c) => [c.productId, c.localId]));
  return enrichTcgOsSetPayload({
    setName: payload.setName,
    slug: payload.slug,
    setCode: payload.setCode ?? parsed.setCode,
    officialCount: payload.officialCount ?? parsed.officialCount,
    cards: payload.cards.map((card) => ({
      productId: card.productId,
      name: card.name,
      imageUrl: card.imageUrl,
      localId:
        card.localId ??
        localByProduct.get(card.productId) ??
        parseLocalIdFromTcgOsCardName(card.name),
    })),
  });
}

/** Load set card list from The TCG OS (edge + optional HTML collector numbers). */
export async function fetchTcgOsSetPayload(setName: string): Promise<TcgplayerSetPayload> {
  const supabase = createClient();
  const { data, error } = await supabase.functions.invoke("tcgos-set", {
    body: { setName },
  });
  const payload = data as (TcgplayerSetPayload & { error?: string }) | null;
  if (payload?.error) throw new Error(payload.error);
  if (error) {
    const ctx = (error as { context?: Response }).context;
    if (ctx) {
      try {
        const body = (await ctx.json()) as { error?: string };
        if (body?.error) throw new Error(body.error);
      } catch (e) {
        if (e instanceof Error && e.message !== error.message) throw e;
      }
    }
    throw new Error(error.message);
  }
  if (!payload?.cards?.length) throw new Error("No cards returned for this set");
  const enriched = enrichTcgOsSetPayload({
    setCode: payload.setCode ?? null,
    officialCount: payload.officialCount ?? null,
    setName: payload.setName,
    slug: payload.slug,
    cards: payload.cards.map((card) => ({
      productId: card.productId,
      name: card.name,
      imageUrl: card.imageUrl,
      localId: card.localId ?? null,
    })),
  });
  const withNumbers = await augmentWithHtmlCollectorNumbers(enriched);
  return {
    setName: payload.setName,
    slug: payload.slug,
    setCode: withNumbers.setCode,
    officialCount: withNumbers.officialCount,
    cards: payload.cards.map((card, i) => ({
      productId: card.productId,
      name: card.name,
      imageUrl: card.imageUrl,
      localId: withNumbers.cards[i]?.localId ?? null,
    })),
  };
}

/** Match stored tcgplayer rows to JA tcgdx ids by re-fetching the TCG OS set list (collector numbers live on those names). */
export async function resolveStoredTcgOsCardTcgdexIds(
  setName: string,
  rows: { cardId: string; productId: string }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (rows.length === 0) return out;

  let payload: TcgplayerSetPayload;
  try {
    payload = await fetchTcgOsSetPayload(setName);
  } catch {
    return out;
  }

  const localByProduct = new Map<string, string | null>();
  for (const card of payload.cards) {
    localByProduct.set(
      card.productId,
      card.localId ?? parseLocalIdFromTcgOsCardName(card.name),
    );
  }

  const toResolve: { productId: string; localId: string }[] = [];
  const cardIdByProduct = new Map<string, string>();
  for (const row of rows) {
    const localId = localByProduct.get(row.productId);
    if (!localId) continue;
    toResolve.push({ productId: row.productId, localId });
    cardIdByProduct.set(row.productId, row.cardId);
  }

  const resolved = await resolveTcgdexIdsForTcgOsCards(
    {
      setCode: payload.setCode,
      officialCount: payload.officialCount,
      slug: payload.slug,
    },
    toResolve,
  );

  for (const [productId, tcgdexId] of resolved) {
    const cardId = cardIdByProduct.get(productId);
    if (cardId) out.set(cardId, tcgdexId);
  }
  return out;
}

function scheduleTcgdexIdBackfill(payload: TcgplayerSetPayload) {
  void (async () => {
    const tcgdexByProduct = await resolveTcgdexIdsForTcgOsCards(
      {
        setCode: payload.setCode,
        officialCount: payload.officialCount,
        slug: payload.slug,
      },
      payload.cards.map((card) => ({
        productId: card.productId,
        localId: card.localId,
      })),
    );
    if (tcgdexByProduct.size === 0) return;

    const supabase = createClient();
    await Promise.all(
      [...tcgdexByProduct.entries()].map(([productId, tcgdexId]) =>
        supabase
          .from("cards")
          .update({ tcgdex_id: tcgdexId })
          .eq("source_id", "manual")
          .eq("external_id", externalId(productId)),
      ),
    );
  })();
}

/** Save a fetched TCG OS set into a collection (no Cardmarket/TCGdex wait on the critical path). */
export async function persistTcgOsSetToCollection(
  collectionId: string,
  payload: TcgplayerSetPayload,
) {
  const supabase = createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) throw new Error("Unauthorized");

  const setId = await upsertSetFromSearch(
    supabase,
    "manual",
    payload.slug,
    payload.setName,
    "jp",
  );

  const { error: cardErr } = await supabase.from("cards").upsert(
    payload.cards.map((card) => ({
      source_id: "manual",
      external_id: externalId(card.productId),
      tcgdex_id: null,
      set_id: setId,
      name: card.name,
      language: "jp",
      image_url: card.imageUrl,
      created_by: userData.user.id,
    })),
    { onConflict: "source_id,external_id" },
  );
  if (cardErr) throw new Error(cardErr.message);

  const externalIds = payload.cards.map((card) => externalId(card.productId));
  let cards: { id: string; external_id: string }[] = [];
  try {
    cards = await selectInChunks(externalIds, (chunk) =>
      supabase
        .from("cards")
        .select("id, external_id")
        .eq("source_id", "manual")
        .in("external_id", chunk),
    );
  } catch (readErr) {
    throw new Error(readErr instanceof Error ? readErr.message : "Could not load saved cards");
  }

  const idByExternal = new Map(
    (cards ?? []).map((card) => [card.external_id as string, card.id as string]),
  );
  const orderedIds = payload.cards
    .map((card) => idByExternal.get(externalId(card.productId)))
    .filter((id): id is string => Boolean(id));
  if (orderedIds.length !== payload.cards.length) {
    throw new Error("Could not save every card from this set");
  }

  let existing: { card_id: string }[] = [];
  try {
    existing = await selectInChunks(orderedIds, (chunk) =>
      supabase
        .from("collection_entries")
        .select("card_id")
        .eq("collection_id", collectionId)
        .in("card_id", chunk),
    );
  } catch (existingErr) {
    throw new Error(
      existingErr instanceof Error ? existingErr.message : "Could not load collection cards",
    );
  }

  const already = new Set((existing ?? []).map((row) => row.card_id as string));
  const missing = orderedIds.filter((id) => !already.has(id));

  if (missing.length > 0) {
    const { data: maxPos, error: posErr } = await supabase
      .from("collection_entries")
      .select("position")
      .eq("collection_id", collectionId)
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (posErr) throw new Error(posErr.message);

    let position = (maxPos?.position ?? -1) + 1;
    const { error: entryErr } = await supabase.from("collection_entries").insert(
      missing.map((cardId) => ({
        collection_id: collectionId,
        card_id: cardId,
        position: position++,
      })),
    );
    if (entryErr) throw new Error(entryErr.message);
  }

  if (missing.length > 0) {
    void enqueueCardIdsForPricing(missing, collectionId);
  }

  scheduleTcgdexIdBackfill(payload);

  return {
    added: missing.length,
    setName: payload.setName,
    total: payload.cards.length,
  };
}

/** Fetch a Japanese set from The TCG OS and add its cards to a collection. */
export async function importTcgplayerSet(collectionId: string, setName: string) {
  const payload = await fetchTcgOsSetPayload(setName);
  return persistTcgOsSetToCollection(collectionId, payload);
}
