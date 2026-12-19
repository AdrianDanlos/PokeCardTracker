import { describe, expect, it } from "vitest";
import {
  isTcgOsJapaneseSetSlug,
  localIdsMatch,
  parseTcgOsNumberLine,
  tcgplayerProductIdFromExternalId,
} from "@/lib/tcgdex-ja-resolve";

describe("parseTcgOsNumberLine", () => {
  it("parses local/official", () => {
    expect(parseTcgOsNumberLine("201/165")).toEqual({
      localId: "201",
      officialCount: 165,
    });
  });

  it("strips HTML comments and handles n/a", () => {
    expect(parseTcgOsNumberLine("<!--x-->201/165")).toEqual({
      localId: "201",
      officialCount: 165,
    });
    expect(parseTcgOsNumberLine("n/a")).toEqual({
      localId: null,
      officialCount: null,
    });
  });
});

describe("localIdsMatch", () => {
  it("equates numeric ids with leading zeros", () => {
    expect(localIdsMatch("001", "1")).toBe(true);
  });

  it("compares non-numeric case-insensitively", () => {
    expect(localIdsMatch("SV-P", "sv-p")).toBe(true);
  });
});

describe("isTcgOsJapaneseSetSlug", () => {
  it("accepts valid jp slugs", () => {
    expect(isTcgOsJapaneseSetSlug("jp-sv2a-151-pokemon-japan")).toBe(true);
  });

  it("rejects invalid slugs", () => {
    expect(isTcgOsJapaneseSetSlug("english-set")).toBe(false);
    expect(isTcgOsJapaneseSetSlug(null)).toBe(false);
  });
});

describe("tcgplayerProductIdFromExternalId", () => {
  it("parses tcgplayer- prefix", () => {
    expect(tcgplayerProductIdFromExternalId("tcgplayer-12345")).toBe("12345");
  });

  it("returns null for other ids", () => {
    expect(tcgplayerProductIdFromExternalId("tcgdex-abc")).toBeNull();
    expect(tcgplayerProductIdFromExternalId(null)).toBeNull();
  });
});