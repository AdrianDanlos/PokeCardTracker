import {
  cardForPricingFromEntry,
  fetchAndPersistCardPrices,
  type CardForPricing,
  type PersistedCardPrices,
} from "@/lib/api/card-price-fetch";
import { applyDevCardPrices } from "@/lib/api/dev-card-prices";
import { createClient } from "@/lib/supabase/client";
import { selectInChunks } from "@/lib/supabase/query-chunks";
import type { CollectionEntryWithCard } from "@/lib/types";

/** UI placeholder rows before persist — not valid `cards.id` UUIDs. */
export function isOptimisticCardId(cardId: string): boolean {
  return cardId.startsWith("optimistic-");
}

type CollectionProgress = {
  total: number;
  done: number;
  listeners: Set<() => void>;
};

const collectionProgress = new Map<string, CollectionProgress>();
const cardToCollections = new Map<string, Set<string>>();
const inFlight = new Set<string>();
/** Cards priced or attempted in this session, even if UI/query cache is stale. */
const attemptedCardIds = new Set<string>();
const queue: { card: CardForPricing; collectionIds: Set<string>; force: boolean }[] = [];
let pumpRunning = false;

const cardListeners = new Set<
  (cardId: string, prices: PersistedCardPrices, external_id?: string | null) => void
>();

export function subscribeCardPriceUpdates(
  listener: (cardId: string, prices: PersistedCardPrices, external_id?: string | null) => void,
): () => void {
  cardListeners.add(listener);
  return () => cardListeners.delete(listener);
}

export function subscribeCollectionPriceProgress(
  collectionId: string,
  listener: () => void,
): () => void {
  let prog = collectionProgress.get(collectionId);
  if (!prog) {
    prog = { total: 0, done: 0, listeners: new Set() };
    collectionProgress.set(collectionId, prog);
  }
  prog.listeners.add(listener);
  return () => prog.listeners.delete(listener);
}

export function getCollectionPriceProgress(collectionId: string): {
  done: number;
  total: number;
  percent: number;
} | null {
  const prog = collectionProgress.get(collectionId);
  if (!prog || prog.total === 0) return null;
  const percent = Math.min(100, Math.round((prog.done / prog.total) * 100));
  return { done: prog.done, total: prog.total, percent };
}

function notifyCollection(collectionId: string) {
  const prog = collectionProgress.get(collectionId);
  if (!prog) return;
  for (const l of prog.listeners) l();
}

function notifyCard(cardId: string, prices: PersistedCardPrices, external_id?: string | null) {
  for (const l of cardListeners) l(cardId, prices, external_id);
}

function bumpDone(collectionIds: Iterable<string>) {
  for (const cid of collectionIds) {
    const prog = collectionProgress.get(cid);
    if (!prog) continue;
    prog.done = Math.min(prog.total, prog.done + 1);
    notifyCollection(cid);
  }
}

function ensureProgress(collectionId: string, addTotal: number) {
  let prog = collectionProgress.get(collectionId);
  if (!prog) {
    prog = { total: 0, done: 0, listeners: new Set() };
    collectionProgress.set(collectionId, prog);
  }
  prog.total += addTotal;
  notifyCollection(collectionId);
}

/** @returns whether this call newly scheduled work (counts toward collection progress once). */
function enqueueOne(
  card: CardForPricing,
  collectionId: string | undefined,
  force: boolean,
): boolean {
  if (isOptimisticCardId(card.id)) return false;
  if (!force && (card.prices_fetched_at || attemptedCardIds.has(card.id))) {
    return false;
  }
  if (!force && inFlight.has(card.id)) return false;

  const collections = collectionId ? [collectionId] : [];
  const existing = queue.find((q) => q.card.id === card.id);
  if (existing) {
    if (force) existing.force = true;
    if (collectionId) existing.collectionIds.add(collectionId);
    return false;
  }

  const set = new Set(collections);
  const tracked = cardToCollections.get(card.id);
  if (tracked) tracked.forEach((c) => set.add(c));

  queue.push({ card, collectionIds: set, force });
  void pumpQueue();
  return true;
}

export function enqueueEntriesForPricing(
  entries: CollectionEntryWithCard[],
  collectionId: string,
  options?: { force?: boolean; progressTotalPreset?: boolean },
) {
  const force = options?.force ?? false;
  const progressTotalPreset = options?.progressTotalPreset ?? false;
  let added = 0;
  for (const entry of entries) {
    if (entry.id.startsWith("optimistic-") || isOptimisticCardId(entry.card.id)) {
      continue;
    }
    const card = cardForPricingFromEntry(entry);
    let tracked = cardToCollections.get(card.id);
    if (!tracked) {
      tracked = new Set();
      cardToCollections.set(card.id, tracked);
    }
    tracked.add(collectionId);

    const needs =
      force || (!card.prices_fetched_at && !attemptedCardIds.has(card.id));
    if (!needs) continue;
    if (enqueueOne(card, collectionId, force)) added += 1;
  }
  if (added > 0 && !progressTotalPreset) ensureProgress(collectionId, added);
}

export function refetchCollectionPrices(
  entries: CollectionEntryWithCard[],
  collectionId: string,
) {
  const persisted = entries.filter(
    (e) => !e.id.startsWith("optimistic-") && !isOptimisticCardId(e.card.id),
  );
  let prog = collectionProgress.get(collectionId);
  if (!prog) {
    prog = { total: 0, done: 0, listeners: new Set() };
    collectionProgress.set(collectionId, prog);
  }
  prog.total = persisted.length;
  prog.done = 0;
  notifyCollection(collectionId);
  enqueueEntriesForPricing(persisted, collectionId, {
    force: true,
    progressTotalPreset: true,
  });
}

export function enqueueCardsById(
  cards: CardForPricing[],
  options?: { collectionId?: string; force?: boolean },
) {
  const force = options?.force ?? false;
  const collectionId = options?.collectionId;
  let added = 0;
  for (const card of cards) {
    if (enqueueOne(card, collectionId, force)) added += 1;
  }
  if (collectionId && added > 0) ensureProgress(collectionId, added);
}

const CARD_PRICING_SELECT =
  "id, source_id, external_id, tcgdex_id, name, language, cardmarket_eur, tcgplayer_usd, prices_fetched_at, set:sets ( name, external_id )";

function rowToCardForPricing(
  row: {
    id: string;
    source_id: string;
    external_id: string | null;
    tcgdex_id: string | null;
    name: string;
    language: string;
    cardmarket_eur: number | null;
    tcgplayer_usd: number | null;
    prices_fetched_at: string | null;
    set: { name?: string; external_id?: string | null } | null;
  },
): CardForPricing {
  return {
    id: row.id,
    source_id: row.source_id as CardForPricing["source_id"],
    external_id: row.external_id,
    tcgdex_id: row.tcgdex_id,
    name: row.name,
    language: row.language,
    cardmarket_eur: row.cardmarket_eur,
    tcgplayer_usd: row.tcgplayer_usd,
    prices_fetched_at: row.prices_fetched_at,
    setName: row.set?.name?.trim() ?? null,
    setSlug: row.set?.external_id?.trim() ?? null,
  };
}

export async function enqueueCardIdsForPricing(
  cardIds: string[],
  collectionId: string,
  options?: { force?: boolean },
) {
  const unique = [...new Set(cardIds.filter((id) => id && !isOptimisticCardId(id)))];
  if (unique.length === 0) return;

  const supabase = createClient();
  let data: unknown[] = [];
  try {
    data = await selectInChunks(unique, (chunk) =>
      supabase.from("cards").select(CARD_PRICING_SELECT).in("id", chunk),
    );
  } catch {
    return;
  }
  if (!data.length) return;

  type PricingRow = Parameters<typeof rowToCardForPricing>[0];
  enqueueCardsById(
    data.map((row) => rowToCardForPricing(applyDevCardPrices(row as PricingRow))),
    {
      collectionId,
      force: options?.force,
    },
  );
}

async function pumpQueue() {
  if (pumpRunning) return;
  pumpRunning = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift()!;
      const { card, collectionIds, force } = job;
      if (isOptimisticCardId(card.id)) {
        bumpDone(collectionIds);
        continue;
      }
      if (!force && (card.prices_fetched_at || attemptedCardIds.has(card.id))) {
        bumpDone(collectionIds);
        continue;
      }
      if (inFlight.has(card.id)) {
        queue.push(job);
        break;
      }

      inFlight.add(card.id);
      try {
        const result = await fetchAndPersistCardPrices(card, { force });
        if (result) {
          attemptedCardIds.add(card.id);
          notifyCard(card.id, result, result.external_id);
        }
      } catch {
        // fetchAndPersist records prices_fetched_at when possible
      } finally {
        inFlight.delete(card.id);
        bumpDone(collectionIds);
      }
    }
  } finally {
    pumpRunning = false;
    if (queue.length > 0) void pumpQueue();
  }
}