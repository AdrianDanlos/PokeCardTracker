import { coerceStoredPrice } from "@/lib/api/card-prices";
import { applyDevCardPrices } from "@/lib/api/dev-card-prices";
import { matchesCollectionEntrySearch } from "@/lib/collection-entry-search";
import { createClient } from "@/lib/supabase/client";
import type { CollectionEntryWithCard, CollectionProgressSummary } from "@/lib/types";

export async function listCollections(userId: string | undefined) {
  if (!userId) return [] as CollectionProgressSummary[];
  const supabase = createClient();
  const { data, error } = await supabase
    .from("collection_progress_summary")
    .select("*")
    .eq("user_id", userId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as CollectionProgressSummary[];
}

export async function getCollectionEntries(collectionId: string, userId: string, search?: string) {
  const supabase = createClient();

  let query = supabase
    .from("collection_entries")
    .select(
      `
        id, collection_id, card_id, position,
        card:cards (
          id, source_id, external_id, tcgdex_id, cardmarket_eur, tcgplayer_usd, prices_fetched_at,
          set_id, name, language,
          image_path, image_url, attrs,
          set:sets ( id, source_id, external_id, name, series, language, release_date, image_path )
        )
      `,
    )
    .eq("collection_id", collectionId)
    .order("position", { ascending: true });

  const { data: entries, error } = await query;
  if (error) throw error;
  if (!entries?.length) return [] as CollectionEntryWithCard[];

  const cardIds = entries.map((e) => e.card_id);
  const { data: owned } = await supabase
    .from("owned_copies")
    .select("card_id, language")
    .eq("user_id", userId)
    .in("card_id", cardIds);

  const ownedByCard = new Map<string, { language: string | null }>();
  for (const row of owned ?? []) {
    ownedByCard.set(row.card_id, { language: row.language as string | null });
  }

  const mapped = entries.map((entry) => {
    const ownedRow = ownedByCard.get(entry.card_id);
    const row = entry as unknown as Omit<CollectionEntryWithCard, "owned" | "owned_language"> & {
      card: CollectionEntryWithCard["card"];
    };
    const card = applyDevCardPrices({
      ...row.card,
      cardmarket_eur: coerceStoredPrice(row.card.cardmarket_eur),
      tcgplayer_usd: coerceStoredPrice(row.card.tcgplayer_usd),
    });
    return {
      ...row,
      card,
      owned: ownedRow != null,
      owned_language: ownedRow?.language ?? null,
    } satisfies CollectionEntryWithCard;
  });

  const q = search?.trim();
  if (!q) return mapped;
  return mapped.filter((entry) => matchesCollectionEntrySearch(entry, q));
}

/** All collection rows for home-page value totals (every list entry counts once). */
export async function listAllUserCollectionPriceEntries(userId: string) {
  const supabase = createClient();
  const { data: collections, error: colError } = await supabase
    .from("collections")
    .select("id")
    .eq("user_id", userId);
  if (colError) throw colError;
  const collectionIds = (collections ?? []).map((c) => c.id as string);
  if (collectionIds.length === 0) {
    return [] as { owned: boolean; card: { cardmarket_eur: number | null; tcgplayer_usd: number | null } }[];
  }

  const { data: entries, error: entError } = await supabase
    .from("collection_entries")
    .select(
      `
        card_id,
        card:cards ( cardmarket_eur, tcgplayer_usd )
      `,
    )
    .in("collection_id", collectionIds);
  if (entError) throw entError;
  if (!entries?.length) {
    return [] as { owned: boolean; card: { cardmarket_eur: number | null; tcgplayer_usd: number | null } }[];
  }

  const cardIds = [...new Set(entries.map((e) => e.card_id as string))];
  const { data: ownedRows, error: ownedError } = await supabase
    .from("owned_copies")
    .select("card_id")
    .eq("user_id", userId)
    .in("card_id", cardIds);
  if (ownedError) throw ownedError;

  const ownedCardIds = new Set((ownedRows ?? []).map((r) => r.card_id as string));

  return entries.map((entry) => {
    const row = entry as {
      card_id: string;
      card:
        | { id?: string; cardmarket_eur: unknown; tcgplayer_usd: unknown }
        | { id?: string; cardmarket_eur: unknown; tcgplayer_usd: unknown }[];
    };
    const cardNested = row.card;
    const cardRow = Array.isArray(cardNested) ? (cardNested[0] ?? null) : cardNested;
    const cardId = row.card_id;
    const card = applyDevCardPrices({
      id: cardId,
      cardmarket_eur: coerceStoredPrice(cardRow?.cardmarket_eur),
      tcgplayer_usd: coerceStoredPrice(cardRow?.tcgplayer_usd),
      prices_fetched_at: null,
    });
    return {
      owned: ownedCardIds.has(row.card_id),
      card: {
        cardmarket_eur: card.cardmarket_eur,
        tcgplayer_usd: card.tcgplayer_usd,
      },
    };
  });
}

export async function getCollectionSummary(collectionId: string, userId: string) {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("collection_progress_summary")
    .select("*")
    .eq("collection_id", collectionId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as CollectionProgressSummary | null;
}
