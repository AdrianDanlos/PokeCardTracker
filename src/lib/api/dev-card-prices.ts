import type { PersistedCardPrices } from "@/lib/api/card-price-fetch";
import { coerceStoredPrice } from "@/lib/api/card-prices";
import type { CardRecord } from "@/lib/types";

const STORAGE_KEY = "pct-dev-card-prices";

export type DevCardPriceOverlay = PersistedCardPrices;

type PriceMap = Record<string, DevCardPriceOverlay>;

export function isDevPriceIsolation(): boolean {
  return import.meta.env.DEV;
}

function readMap(): PriceMap {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as PriceMap;
  } catch {
    return {};
  }
}

function writeMap(map: PriceMap): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // quota / private mode
  }
}

function normalizeOverlay(raw: DevCardPriceOverlay): DevCardPriceOverlay | null {
  if (typeof raw.prices_fetched_at !== "string" || !raw.prices_fetched_at) return null;
  return {
    cardmarket_eur:
      raw.cardmarket_eur === null
        ? null
        : coerceStoredPrice(raw.cardmarket_eur),
    tcgplayer_usd:
      raw.tcgplayer_usd === null
        ? null
        : coerceStoredPrice(raw.tcgplayer_usd),
    prices_fetched_at: raw.prices_fetched_at,
  };
}

export function readDevCardPrices(cardId: string): DevCardPriceOverlay | null {
  if (!isDevPriceIsolation()) return null;
  const entry = readMap()[cardId];
  if (!entry) return null;
  return normalizeOverlay(entry);
}

export function writeDevCardPrices(cardId: string, prices: DevCardPriceOverlay): void {
  if (!isDevPriceIsolation()) return;
  const next = normalizeOverlay(prices);
  if (!next) return;
  const map = readMap();
  map[cardId] = next;
  writeMap(map);
}

export type CardWithStoredPrices = Pick<
  CardRecord,
  "id" | "cardmarket_eur" | "tcgplayer_usd" | "prices_fetched_at"
>;

export function applyDevCardPrices<T extends CardWithStoredPrices>(card: T): T {
  if (!isDevPriceIsolation()) return card;
  const overlay = readDevCardPrices(card.id);
  if (!overlay) return card;
  return {
    ...card,
    cardmarket_eur: overlay.cardmarket_eur,
    tcgplayer_usd: overlay.tcgplayer_usd,
    prices_fetched_at: overlay.prices_fetched_at,
  };
}