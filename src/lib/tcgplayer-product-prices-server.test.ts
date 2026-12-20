import { describe, expect, it } from "vitest";
import {
  parsePositiveMarketPrice,
  parseTcgplayerProductIdsParam,
  pickHpOrMpMarketFromDetailedHistory,
} from "@/lib/tcgplayer-product-prices-server";

describe("parseTcgplayerProductIdsParam", () => {
  it("returns empty for blank input", () => {
    expect(parseTcgplayerProductIdsParam(null)).toEqual([]);
    expect(parseTcgplayerProductIdsParam("  ")).toEqual([]);
  });

  it("trims, strips non-digits, and dedupes", () => {
    expect(parseTcgplayerProductIdsParam(" abc12 , 12 , 34xyz ")).toEqual([
      "12",
      "34",
    ]);
  });

  it("caps at 50 ids", () => {
    const raw = Array.from({ length: 60 }, (_, i) => String(i + 1)).join(",");
    expect(parseTcgplayerProductIdsParam(raw)).toHaveLength(50);
  });
});

describe("parsePositiveMarketPrice", () => {
  it("parses string market prices", () => {
    expect(parsePositiveMarketPrice("115.99")).toBe(115.99);
  });

  it("rejects zero and invalid", () => {
    expect(parsePositiveMarketPrice(0)).toBeNull();
    expect(parsePositiveMarketPrice("")).toBeNull();
  });
});

describe("pickHpOrMpMarketFromDetailedHistory", () => {
  it("returns Moderately Played market when present", () => {
    const body = {
      result: [
        {
          condition: "Heavily Played",
          variant: "Holofoil",
          buckets: [{ marketPrice: "115.99", bucketStartDate: "2026-12-19" }],
        },
        {
          condition: "Moderately Played",
          variant: "Holofoil",
          buckets: [{ marketPrice: 134.01 }],
        },
      ],
    };
    expect(pickHpOrMpMarketFromDetailedHistory(body)).toBe(134.01);
  });

  it("falls back to Heavily Played when MP missing", () => {
    const body = {
      result: [
        {
          condition: "Heavily Played",
          variant: "Holofoil",
          buckets: [{ marketPrice: "129.55" }],
        },
        {
          condition: "Moderately Played",
          variant: "Holofoil",
          buckets: [{ marketPrice: "0" }],
        },
      ],
    };
    expect(pickHpOrMpMarketFromDetailedHistory(body)).toBe(129.55);
  });

  it("returns null when neither HP nor MP has a usable price", () => {
    expect(
      pickHpOrMpMarketFromDetailedHistory({
        result: [
          {
            condition: "Near Mint",
            variant: "Holofoil",
            buckets: [{ marketPrice: 217.57 }],
          },
        ],
      }),
    ).toBeNull();
  });

  it("prefers Holofoil SKU for a condition", () => {
    const body = {
      result: [
        {
          condition: "Heavily Played",
          variant: "Normal",
          buckets: [{ marketPrice: 50 }],
        },
        {
          condition: "Heavily Played",
          variant: "Holofoil",
          buckets: [{ marketPrice: 99.5 }],
        },
      ],
    };
    expect(pickHpOrMpMarketFromDetailedHistory(body)).toBe(99.5);
  });
});