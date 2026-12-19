import type { CardRecord } from "@/lib/types";

export type CardDisplayPrice = {
  cardmarketEur: number | null;
  tcgplayerUsd: number | null;
};

/** Supabase/Postgres `numeric` may arrive as string in JSON. */
export function coerceStoredPrice(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function displayPriceFromCard(
  card: Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">,
): CardDisplayPrice | null {
  const cardmarketEur = coerceStoredPrice(card.cardmarket_eur);
  const tcgplayerUsd = coerceStoredPrice(card.tcgplayer_usd);
  if (cardmarketEur == null && tcgplayerUsd == null) return null;
  return { cardmarketEur, tcgplayerUsd };
}

export function cardHasDisplayPrice(
  card: Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">,
): boolean {
  return displayPriceFromCard(card) != null;
}

/** CM EUR if shown, otherwise TCG USD — same value used for sorting. */
export function displayPriceAmount(
  card: Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">,
): number | null {
  const display = displayPriceFromCard(card);
  if (!display) return null;
  return display.cardmarketEur ?? display.tcgplayerUsd ?? null;
}

export type PriceSortMode = "none" | "asc" | "desc";

type PriceSortableEntry = {
  position: number;
  card: Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">;
};

export function compareEntriesByDisplayPrice(
  a: PriceSortableEntry,
  b: PriceSortableEntry,
  mode: Exclude<PriceSortMode, "none">,
): number {
  const pa = displayPriceAmount(a.card);
  const pb = displayPriceAmount(b.card);
  if (pa == null && pb == null) return a.position - b.position;
  if (pa == null) return 1;
  if (pb == null) return -1;
  const diff = mode === "asc" ? pa - pb : pb - pa;
  return diff !== 0 ? diff : a.position - b.position;
}

export function sortEntriesByDisplayPrice<T extends PriceSortableEntry>(
  entries: T[],
  mode: PriceSortMode,
): T[] {
  if (mode === "none") return entries;
  return [...entries].sort((a, b) => compareEntriesByDisplayPrice(a, b, mode));
}

/** One line: Cardmarket if present, otherwise TCGplayer. */
export function formatCardPriceLine(price: CardDisplayPrice): string | null {
  if (price.cardmarketEur != null) {
    return `CM €${price.cardmarketEur.toFixed(2)}`;
  }
  if (price.tcgplayerUsd != null) {
    return `TCG $${price.tcgplayerUsd.toFixed(2)}`;
  }
  return null;
}