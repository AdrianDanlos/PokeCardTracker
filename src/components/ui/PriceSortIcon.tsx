import type { PriceSortMode } from "@/lib/api/card-prices";
import { Banknote, BanknoteArrowDown, BanknoteArrowUp } from "lucide-react";

export function priceSortLabel(mode: PriceSortMode): string {
  switch (mode) {
    case "none":
      return "Sort by price";
    case "asc":
      return "Price: low to high";
    case "desc":
      return "Price: high to low";
  }
}

const iconClass = "h-5 w-5 shrink-0";

export function PriceSortIcon({
  mode,
  className = iconClass,
}: {
  mode: PriceSortMode;
  className?: string;
}) {
  switch (mode) {
    case "asc":
      return <BanknoteArrowUp className={className} strokeWidth={2} aria-hidden />;
    case "desc":
      return <BanknoteArrowDown className={className} strokeWidth={2} aria-hidden />;
    default:
      return <Banknote className={className} strokeWidth={2} aria-hidden />;
  }
}

export function nextPriceSortMode(mode: PriceSortMode): PriceSortMode {
  if (mode === "none") return "desc";
  if (mode === "desc") return "asc";
  return "none";
}