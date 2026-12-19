import { describe, expect, it } from "vitest";
import { buildOrderExport, validateOrderJson } from "@/lib/collection-order-json";
import type { CollectionEntryWithCard } from "@/lib/types";

function makeEntry(
  id: string,
  name: string,
  setName?: string,
): CollectionEntryWithCard {
  return {
    id,
    collection_id: "col",
    card_id: id,
    position: 0,
    owned: false,
    owned_language: null,
    card: {
      id,
      name,
      set: setName ? { name: setName } : null,
    } as CollectionEntryWithCard["card"],
  };
}

describe("validateOrderJson", () => {
  const entries = [
    makeEntry("a", "Alpha", "Set A"),
    makeEntry("b", "Beta", ""),
  ];

  it("round-trips export and validate", () => {
    const text = buildOrderExport(entries);
    const result = validateOrderJson(text, entries);
    expect(result).toEqual({ ok: true, orderedIds: ["a", "b"] });
  });

  it("rejects invalid JSON and wrong shape", () => {
    expect(validateOrderJson("{}", entries)).toEqual({
      ok: false,
      errors: ["JSON must be an array of card objects"],
    });
  });

  it("rejects wrong count, duplicates, unknown ids, mismatches", () => {
    const bad = JSON.stringify([
      { id: "a", name: "Alpha", set: "Set A" },
      { id: "a", name: "Alpha", set: "Set A" },
      { id: "z", name: "Z", set: "" },
      { id: "b", name: "Wrong", set: "" },
    ]);
    const result = validateOrderJson(bad, entries);
    expect(result.ok).toBe(false);
    if (result.ok === false) {
      expect(result.errors.some((e) => e.includes("Expected 2"))).toBe(true);
      expect(result.errors.some((e) => e.includes("Duplicate"))).toBe(true);
      expect(result.errors.some((e) => e.includes("unknown id"))).toBe(true);
      expect(result.errors.some((e) => e.includes("name mismatch"))).toBe(true);
    }
  });

  it("caps errors at 10 with overflow message", () => {
    const many: { id: string; name: string; set: string }[] = [];
    for (let i = 0; i < 15; i++) {
      many.push({ id: `x${i}`, name: "N", set: "" });
    }
    const result = validateOrderJson(JSON.stringify(many), entries);
    expect(result.ok).toBe(false);
    if (result.ok === false) {
      expect(result.errors.length).toBe(11);
      expect(result.errors[10]).toMatch(/and \d+ more issue/);
    }
  });
});