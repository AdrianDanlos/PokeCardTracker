import { describe, expect, it } from "vitest";
import {
  coerceStoredPrice,
  compareEntriesByDisplayPrice,
  displayPriceAmount,
  formatCardPriceLine,
  sortEntriesByDisplayPrice,
} from "@/lib/api/card-prices";

describe("coerceStoredPrice", () => {
  it("accepts finite numbers", () => {
    expect(coerceStoredPrice(12.5)).toBe(12.5);
  });

  it("parses numeric strings from Postgres JSON", () => {
    expect(coerceStoredPrice("42.01")).toBe(42.01);
  });

  it("returns null for invalid values", () => {
    expect(coerceStoredPrice(null)).toBeNull();
    expect(coerceStoredPrice("")).toBeNull();
    expect(coerceStoredPrice("abc")).toBeNull();
    expect(coerceStoredPrice(NaN)).toBeNull();
  });
});

describe("displayPriceAmount", () => {
  it("prefers Cardmarket EUR over TCGplayer USD", () => {
    expect(
      displayPriceAmount({ cardmarket_eur: 10, tcgplayer_usd: 5 }),
    ).toBe(10);
  });

  it("uses TCG USD when EUR is missing", () => {
    expect(
      displayPriceAmount({ cardmarket_eur: null, tcgplayer_usd: 7.5 }),
    ).toBe(7.5);
  });
});

describe("formatCardPriceLine", () => {
  it("formats Cardmarket EUR", () => {
    expect(formatCardPriceLine({ cardmarketEur: 3.456, tcgplayerUsd: null })).toBe(
      "CM €3.46",
    );
  });

  it("formats TCGplayer USD when EUR absent", () => {
    expect(formatCardPriceLine({ cardmarketEur: null, tcgplayerUsd: 1.2 })).toBe(
      "TCG $1.20",
    );
  });
});

describe("sortEntriesByDisplayPrice", () => {
  const entries = [
    { position: 1, card: { cardmarket_eur: null, tcgplayer_usd: 10 } },
    { position: 2, card: { cardmarket_eur: 5, tcgplayer_usd: null } },
    { position: 3, card: { cardmarket_eur: null, tcgplayer_usd: null } },
    { position: 0, card: { cardmarket_eur: 5, tcgplayer_usd: 20 } },
  ];

  it("returns same array when mode is none", () => {
    expect(sortEntriesByDisplayPrice(entries, "none")).toBe(entries);
  });

  it("sorts ascending with nulls last and position tiebreak", () => {
    const sorted = sortEntriesByDisplayPrice(entries, "asc");
    expect(sorted.map((e) => e.position)).toEqual([0, 2, 1, 3]);
  });

  it("sorts descending", () => {
    const sorted = sortEntriesByDisplayPrice(entries, "desc");
    expect(sorted.map((e) => e.position)).toEqual([1, 0, 2, 3]);
  });
});

describe("compareEntriesByDisplayPrice", () => {
  it("breaks ties by position", () => {
    const a = { position: 5, card: { cardmarket_eur: 1, tcgplayer_usd: null } };
    const b = { position: 2, card: { cardmarket_eur: 1, tcgplayer_usd: null } };
    expect(compareEntriesByDisplayPrice(a, b, "asc")).toBeGreaterThan(0);
  });
});