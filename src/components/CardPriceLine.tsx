import { displayPriceFromCard, formatCardPriceLine } from "@/lib/api/card-prices";
import type { CardRecord } from "@/lib/types";

export function CardPriceLine({
  card,
  className = "",
}: {
  card: Pick<CardRecord, "cardmarket_eur" | "tcgplayer_usd">;
  className?: string;
}) {
  const prices = displayPriceFromCard(card);
  if (!prices) return null;
  const text = formatCardPriceLine(prices);
  if (!text) return null;
  return (
    <p className={`tabular-nums text-muted ${className}`.trim()}>{text}</p>
  );
}