import { describe, expect, it } from "vitest";
import {
  buildCollectionSetCountDescription,
  COLLECTION_SET_FILTER_NONE,
  listCollectionSetFilterOptions,
  matchesCollectionEntrySearch,
} from "@/lib/collection-entry-search";
import type { CollectionEntryWithCard } from "@/lib/types";

function entry(
  partial: Pick<CollectionEntryWithCard, "id"> & {
    name: string;
    setName?: string;
    externalId?: string;
  },
): CollectionEntryWithCard {
  return {
    id: partial.id,
    collection_id: "c1",
    card_id: partial.id,
    position: 0,
    owned: false,
    owned_language: null,
    card: {
      id: partial.id,
      name: partial.name,
      external_id: partial.externalId ?? null,
      set: partial.setName ? { name: partial.setName } : null,
    } as CollectionEntryWithCard["card"],
  };
}

describe("matchesCollectionEntrySearch", () => {
  const e = entry({
    id: "1",
    name: "Charizard ex",
    setName: "151",
    externalId: "tcgplayer-999",
  });

  it("matches all when query is empty", () => {
    expect(matchesCollectionEntrySearch(e, "")).toBe(true);
    expect(matchesCollectionEntrySearch(e, "   ")).toBe(true);
  });

  it("requires all tokens (AND) across name, set, external id", () => {
    expect(matchesCollectionEntrySearch(e, "charizard 151")).toBe(true);
    expect(matchesCollectionEntrySearch(e, "charizard gym")).toBe(false);
    expect(matchesCollectionEntrySearch(e, "999")).toBe(true);
  });
});

describe("listCollectionSetFilterOptions", () => {
  it("groups by normalized set name and puts No set last", () => {
    const entries = [
      entry({ id: "1", name: "A", setName: " 151 " }),
      entry({ id: "2", name: "B", setName: "151" }),
      entry({ id: "3", name: "C" }),
    ];
    const options = listCollectionSetFilterOptions(entries);
    expect(options.map((o) => o.label)).toEqual(["151", "No set"]);
    expect(options[1].key).toBe(COLLECTION_SET_FILTER_NONE);
  });
});

describe("buildCollectionSetCountDescription", () => {
  it("sorts by count desc then label", () => {
    const entries = [
      entry({ id: "1", name: "A", setName: "Beta" }),
      entry({ id: "2", name: "B", setName: "Alpha" }),
      entry({ id: "3", name: "C", setName: "Alpha" }),
    ];
    expect(buildCollectionSetCountDescription(entries)).toBe(
      "Alpha • 2\nBeta • 1",
    );
  });
});