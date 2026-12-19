import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDevCardPrices,
  isDevPriceIsolation,
  readDevCardPrices,
  writeDevCardPrices,
} from "@/lib/api/dev-card-prices";

function createLocalStorageMock() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe("dev-card-prices", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createLocalStorageMock());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is enabled in the Vitest runner (import.meta.env.DEV)", () => {
    expect(isDevPriceIsolation()).toBe(true);
  });

  it("round-trips overlay by card id", () => {
    const cardId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const prices = {
      cardmarket_eur: 12.5,
      tcgplayer_usd: null,
      prices_fetched_at: "2026-01-01T00:00:00.000Z",
    };
    writeDevCardPrices(cardId, prices);
    expect(readDevCardPrices(cardId)).toEqual(prices);
  });

  it("applyDevCardPrices replaces DB values when overlay exists", () => {
    const cardId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    writeDevCardPrices(cardId, {
      cardmarket_eur: null,
      tcgplayer_usd: 9.99,
      prices_fetched_at: "2026-01-02T00:00:00.000Z",
    });
    const merged = applyDevCardPrices({
      id: cardId,
      cardmarket_eur: 100,
      tcgplayer_usd: 50,
      prices_fetched_at: null,
    });
    expect(merged.cardmarket_eur).toBeNull();
    expect(merged.tcgplayer_usd).toBe(9.99);
    expect(merged.prices_fetched_at).toBe("2026-01-02T00:00:00.000Z");
  });

  it("applyDevCardPrices leaves card unchanged when no overlay", () => {
    const card = {
      id: "aaaaaaaa-bbbb-cccc-dddd-fffffffffffb",
      cardmarket_eur: 3,
      tcgplayer_usd: null,
      prices_fetched_at: null,
    };
    expect(applyDevCardPrices(card)).toBe(card);
  });
});