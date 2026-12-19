import { suggestTcgdexCards } from "@/lib/adapters/tcgdex";
import { tcgplayerProductIdFromExternalId } from "@/lib/tcgdex-ja-resolve";
import {
  isDevPriceIsolation,
  readDevCardPrices,
  writeDevCardPrices,
} from "@/lib/api/dev-card-prices";
import { fetchTcgplayerUsdPrices } from "@/lib/api/tcgplayer-prices";
import { createClient } from "@/lib/supabase/client";
import type { CardRecord, CardSourceId } from "@/lib/types";

const TCGDEX_BASE = "https://api.tcgdex.net/v2";

export type CardForPricing = Pick<
  CardRecord,
  | "id"
  | "source_id"
  | "external_id"
  | "tcgdex_id"
  | "name"
  | "language"
  | "cardmarket_eur"
  | "tcgplayer_usd"
  | "prices_fetched_at"
> & {
  setName: string | null;
  setSlug: string | null;
};

export type PersistedCardPrices = {
  cardmarket_eur: number | null;
  tcgplayer_usd: number | null;
  prices_fetched_at: string;
  external_id?: string | null;
};

function tcgdxLang(language: string): "ja" | "en" {
  return language === "en" ? "en" : "ja";
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

async function fetchCardmarketLow(tcgdexId: string, language: string): Promise<number | null> {
  const lang = tcgdxLang(language);
  const res = await fetch(`${TCGDEX_BASE}/${lang}/cards/${encodeURIComponent(tcgdexId)}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { pricing?: { cardmarket?: { low?: unknown } } };
  const low = body.pricing?.cardmarket?.low;
  return typeof low === "number" && Number.isFinite(low) ? low : null;
}

async function resolveTcgdexId(card: CardForPricing): Promise<string | null> {
  if (card.tcgdex_id?.trim()) return card.tcgdex_id.trim();
  if (card.source_id === "tcgdex" && card.external_id?.trim()) return card.external_id.trim();

  const results = await suggestTcgdexCards(card.language, card.name, 30);
  const nName = normalize(card.name);
  const nSet = card.setName ? normalize(card.setName) : null;
  const filtered = results.filter((r) => {
    if (normalize(r.name) !== nName && !normalize(r.name).includes(nName)) return false;
    if (!nSet || !r.setName) return true;
    const ns = normalize(r.setName);
    return ns === nSet || ns.includes(nSet) || nSet.includes(ns);
  });
  if (filtered.length === 1) return filtered[0]!.externalId;
  if (filtered.length === 0 && results.length === 1) return results[0]!.externalId;
  return null;
}

async function resolveTcgplayerProductId(card: CardForPricing): Promise<string | null> {
  const fromExt = tcgplayerProductIdFromExternalId(card.external_id);
  if (fromExt) return fromExt;

  const params = new URLSearchParams({
    name: card.name,
    language: card.language,
  });
  if (card.setName) params.set("setName", card.setName);
  if (card.setSlug) params.set("setSlug", card.setSlug);

  const res = await fetch(`/api/tcgplayer-search?${params.toString()}`, { cache: "no-store" });
  if (!res.ok) return null;
  const body = (await res.json()) as { productId?: string | null };
  return body.productId?.trim() || null;
}

export async function markCardPricesAttempted(
  cardId: string,
  existing?: Pick<CardForPricing, "cardmarket_eur" | "tcgplayer_usd">,
): Promise<PersistedCardPrices> {
  if (cardId.startsWith("optimistic-")) {
    throw new Error("Cannot persist prices for optimistic card id");
  }
  const prices_fetched_at = new Date().toISOString();
  const supabase = createClient();

  const overlay = isDevPriceIsolation() ? readDevCardPrices(cardId) : null;

  let cardmarket_eur =
    existing?.cardmarket_eur ?? overlay?.cardmarket_eur ?? null;
  let tcgplayer_usd =
    existing?.tcgplayer_usd ?? overlay?.tcgplayer_usd ?? null;
  if (!existing && !overlay) {
    const { data } = await supabase
      .from("cards")
      .select("cardmarket_eur, tcgplayer_usd")
      .eq("id", cardId)
      .maybeSingle();
    if (data) {
      cardmarket_eur = (data.cardmarket_eur as number | null) ?? null;
      tcgplayer_usd = (data.tcgplayer_usd as number | null) ?? null;
    }
  }

  const result = { cardmarket_eur, tcgplayer_usd, prices_fetched_at };

  if (isDevPriceIsolation()) {
    writeDevCardPrices(cardId, result);
    return result;
  }

  const { error } = await supabase
    .from("cards")
    .update({ prices_fetched_at })
    .eq("id", cardId);
  if (error) throw new Error(error.message);
  return result;
}

export async function fetchAndPersistCardPrices(
  card: CardForPricing,
  options?: { force?: boolean },
): Promise<PersistedCardPrices | null> {
  if (!options?.force && card.prices_fetched_at) {
    return {
      cardmarket_eur: card.cardmarket_eur,
      tcgplayer_usd: card.tcgplayer_usd,
      prices_fetched_at: card.prices_fetched_at,
    };
  }

  if (card.id.startsWith("optimistic-")) {
    return null;
  }

  try {
  const tcgdexId = await resolveTcgdexId(card);
  const fetchedCm = tcgdexId
    ? await fetchCardmarketLow(tcgdexId, card.language)
    : null;

  let fetchedTcg: number | null = null;
  let external_id: string | null | undefined;

  if (fetchedCm == null) {
    const productId = await resolveTcgplayerProductId(card);
    if (productId) {
      const map = await fetchTcgplayerUsdPrices([productId]);
      fetchedTcg = map.get(productId) ?? null;
      if (!card.external_id && productId) {
        external_id = `tcgplayer-${productId}`;
      }
    }
  }

  const overlay = isDevPriceIsolation() ? readDevCardPrices(card.id) : null;
  const cardmarket_eur =
    fetchedCm ?? overlay?.cardmarket_eur ?? card.cardmarket_eur;
  const tcgplayer_usd =
    fetchedTcg ?? overlay?.tcgplayer_usd ?? card.tcgplayer_usd;

  const prices_fetched_at = new Date().toISOString();
  const result: PersistedCardPrices = {
    cardmarket_eur,
    tcgplayer_usd,
    prices_fetched_at,
    external_id: external_id ?? undefined,
  };

  if (isDevPriceIsolation()) {
    writeDevCardPrices(card.id, result);
    return result;
  }

  const supabase = createClient();

  const patch: Record<string, unknown> = {
    cardmarket_eur,
    tcgplayer_usd,
    prices_fetched_at,
  };
  if (external_id) patch.external_id = external_id;
  if (!card.tcgdex_id && tcgdexId) patch.tcgdex_id = tcgdexId;

  const { error } = await supabase.from("cards").update(patch).eq("id", card.id);
  if (error) {
    await markCardPricesAttempted(card.id, { cardmarket_eur: card.cardmarket_eur, tcgplayer_usd: card.tcgplayer_usd });
    throw new Error(error.message);
  }

  return result;
  } catch {
    return markCardPricesAttempted(card.id, {
      cardmarket_eur: card.cardmarket_eur,
      tcgplayer_usd: card.tcgplayer_usd,
    });
  }
}

export function cardForPricingFromEntry(entry: {
  card: CardRecord & { set?: { name?: string; external_id?: string | null } | null };
}): CardForPricing {
  const c = entry.card;
  return {
    id: c.id,
    source_id: c.source_id as CardSourceId,
    external_id: c.external_id,
    tcgdex_id: c.tcgdex_id,
    name: c.name,
    language: c.language,
    cardmarket_eur: c.cardmarket_eur ?? null,
    tcgplayer_usd: c.tcgplayer_usd ?? null,
    prices_fetched_at: c.prices_fetched_at ?? null,
    setName: c.set?.name?.trim() ?? null,
    setSlug: c.set?.external_id?.trim() ?? null,
  };
}