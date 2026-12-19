import {
  coerceStoredPrice,
  displayPriceFromCard,
} from "@/lib/api/card-prices";
import type { CardRecord, CollectionEntryWithCard } from "@/lib/types";

export type CollectionDisplayCurrency = "eur" | "usd";

type PricedCard = Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">;

type PriceBuckets = { eur: number; usd: number };

export function collectionDisplayCurrency(
  entries: { card: PricedCard }[] | null | undefined,
): CollectionDisplayCurrency {
  if (!entries?.length) return "usd";
  for (const e of entries) {
    if (coerceStoredPrice(e.card.cardmarket_eur) != null) return "eur";
  }
  return "usd";
}

export function collectionNeedsFxConversion(
  entries: { card: PricedCard }[] | null | undefined,
  currency: CollectionDisplayCurrency,
): boolean {
  if (!entries?.length) return false;
  for (const e of entries) {
    const display = displayPriceFromCard(e.card);
    if (!display) continue;
    if (display.cardmarketEur != null && currency === "usd") return true;
    if (display.tcgplayerUsd != null && display.cardmarketEur == null && currency === "eur") {
      return true;
    }
  }
  return false;
}

function addDisplayPriceToBuckets(card: PricedCard, buckets: PriceBuckets): boolean {
  const display = displayPriceFromCard(card);
  if (!display) return false;
  if (display.cardmarketEur != null) {
    buckets.eur += display.cardmarketEur;
    return true;
  }
  if (display.tcgplayerUsd != null) {
    buckets.usd += display.tcgplayerUsd;
    return true;
  }
  return false;
}

function sumLumpBuckets(
  entries: PriceTotalEntry[],
  ownedOnly: boolean,
): PriceBuckets {
  const buckets: PriceBuckets = { eur: 0, usd: 0 };
  for (const e of entries) {
    if (ownedOnly && !e.owned) continue;
    if (!e.card) continue;
    addDisplayPriceToBuckets(e.card, buckets);
  }
  return buckets;
}

function combineBucketsInCurrency(
  buckets: PriceBuckets,
  currency: CollectionDisplayCurrency,
  usdToEur: number,
): number {
  if (currency === "eur") {
    return buckets.eur + buckets.usd * usdToEur;
  }
  return buckets.usd + buckets.eur / usdToEur;
}

export function formatCollectionPriceAmount(
  amount: number,
  currency: CollectionDisplayCurrency,
): string {
  const symbol = currency === "eur" ? "€" : "$";
  if (currency === "eur") {
    return `${symbol}${Math.round(amount)}`;
  }
  return `${symbol}${amount.toFixed(2)}`;
}

export type CollectionPriceTotalsLine = {
  currency: CollectionDisplayCurrency;
  ownedSum: number;
  totalSum: number;
  text: string;
};

export type PriceTotalEntry = {
  owned: boolean;
  card: PricedCard;
};

export function buildPriceTotalsLine(
  entries: PriceTotalEntry[] | null | undefined,
  usdToEur: number | null | undefined,
): CollectionPriceTotalsLine | null {
  const list = entries ?? [];
  if (
    list.length === 0 ||
    !list.some((e) => e.card && displayPriceFromCard(e.card) != null)
  ) {
    return null;
  }

  const currency = collectionDisplayCurrency(list);
  const needsFx = collectionNeedsFxConversion(list, currency);

  if (
    needsFx &&
    (usdToEur === undefined ||
      usdToEur == null ||
      usdToEur <= 0)
  ) {
    return null;
  }

  const ownedBuckets = sumLumpBuckets(list, true);
  const totalBuckets = sumLumpBuckets(list, false);

  let ownedSum: number;
  let totalSum: number;

  if (needsFx) {
    const rate = usdToEur!;
    ownedSum = combineBucketsInCurrency(ownedBuckets, currency, rate);
    totalSum = combineBucketsInCurrency(totalBuckets, currency, rate);
  } else if (currency === "eur") {
    ownedSum = ownedBuckets.eur;
    totalSum = totalBuckets.eur;
  } else {
    ownedSum = ownedBuckets.usd;
    totalSum = totalBuckets.usd;
  }

  const ownedRounded =
    currency === "eur" ? Math.round(ownedSum) : Math.round(ownedSum * 100) / 100;
  const totalRounded =
    currency === "eur" ? Math.round(totalSum) : Math.round(totalSum * 100) / 100;
  const ownedFmt = formatCollectionPriceAmount(ownedSum, currency);
  const totalFmt = formatCollectionPriceAmount(totalSum, currency);
  const text =
    ownedRounded === totalRounded
      ? `Price ${ownedFmt}`
      : `Price ${ownedFmt} / ${totalFmt}`;

  return { currency, ownedSum, totalSum, text };
}

export function buildCollectionPriceTotalsLine(
  entries: CollectionEntryWithCard[],
  usdToEur: number | null | undefined,
): CollectionPriceTotalsLine | null {
  return buildPriceTotalsLine(entries, usdToEur);
}