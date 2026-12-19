import { describe, expect, it } from "vitest";
import {
  buildPriceTotalsLine,
  collectionDisplayCurrency,
  collectionNeedsFxConversion,
  formatCollectionPriceAmount,
} from "@/lib/api/collection-price-totals";

const card = (eur: number | null, usd: number | null) => ({
  owned: true,
  card: { cardmarket_eur: eur, tcgplayer_usd: usd },
});

describe("collectionDisplayCurrency", () => {
  it("defaults to usd when empty", () => {
    expect(collectionDisplayCurrency([])).toBe("usd");
  });

  it("uses eur when any Cardmarket price exists", () => {
    expect(
      collectionDisplayCurrency([
        { card: { cardmarket_eur: null, tcgplayer_usd: 1 } },
        { card: { cardmarket_eur: 2, tcgplayer_usd: null } },
      ]),
    ).toBe("eur");
  });
});

describe("collectionNeedsFxConversion", () => {
  it("needs FX when displaying EUR but only USD prices exist", () => {
    expect(
      collectionNeedsFxConversion(
        [{ card: { cardmarket_eur: null, tcgplayer_usd: 10 } }],
        "eur",
      ),
    ).toBe(true);
  });

  it("needs FX when displaying USD but EUR prices exist", () => {
    expect(
      collectionNeedsFxConversion(
        [{ card: { cardmarket_eur: 5, tcgplayer_usd: null } }],
        "usd",
      ),
    ).toBe(true);
  });
});

describe("formatCollectionPriceAmount", () => {
  it("rounds EUR to whole units", () => {
    expect(formatCollectionPriceAmount(12.7, "eur")).toBe("€13");
  });

  it("shows two decimals for USD", () => {
    expect(formatCollectionPriceAmount(12.7, "usd")).toBe("$12.70");
  });
});

describe("buildPriceTotalsLine", () => {
  it("returns null when no priced cards", () => {
    expect(buildPriceTotalsLine([], 0.9)).toBeNull();
  });

  it("returns null when FX needed but rate missing", () => {
    const entries = [
      { owned: true, card: { cardmarket_eur: 10, tcgplayer_usd: null } },
      { owned: false, card: { cardmarket_eur: null, tcgplayer_usd: 5 } },
    ];
    expect(buildPriceTotalsLine(entries, null)).toBeNull();
  });

  it("sums owned vs total in EUR with mixed FX", () => {
    const entries = [
      { owned: true, card: { cardmarket_eur: 10, tcgplayer_usd: null } },
      { owned: false, card: { cardmarket_eur: null, tcgplayer_usd: 10 } },
    ];
    const line = buildPriceTotalsLine(entries, 1);
    expect(line?.currency).toBe("eur");
    expect(line?.text).toMatch(/^Price €\d+ \/ €\d+$/);
    expect(line!.ownedSum).toBeLessThan(line!.totalSum);
  });

  it("shows single price when owned equals total", () => {
    const entries = [card(5, null), card(3, null)];
    const line = buildPriceTotalsLine(entries, null);
    expect(line?.text).toBe("Price €8");
  });
});