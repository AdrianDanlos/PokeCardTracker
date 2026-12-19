import { describe, expect, it } from "vitest";
import {
  flattenJsonSetImport,
  normalizeCardName,
  parseJsonSetImport,
} from "@/lib/json-set-import";

describe("normalizeCardName", () => {
  it("normalizes apostrophes and whitespace", () => {
    expect(normalizeCardName("  Farfetch\u2019d  ")).toBe("farfetch'd");
  });
});

describe("parseJsonSetImport", () => {
  it("parses a single group object", () => {
    const groups = parseJsonSetImport(
      JSON.stringify({ set: "SV2a", cards: ["Pikachu", { name: "Raichu", jaId: "x" }] }),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].set).toBe("SV2a");
    expect(groups[0].cards[1].jaId).toBe("x");
  });

  it("parses an array of groups", () => {
    const groups = parseJsonSetImport(
      JSON.stringify([{ set: "A", cards: ["One"] }, { set: "B", cards: ["Two"] }]),
    );
    expect(groups).toHaveLength(2);
  });

  it("rejects invalid JSON and empty cards", () => {
    expect(() => parseJsonSetImport("not json")).toThrow("Invalid JSON");
    expect(() =>
      parseJsonSetImport(JSON.stringify({ set: "X", cards: [] })),
    ).toThrow("cannot be empty");
    expect(() =>
      parseJsonSetImport(JSON.stringify({ set: "X", cards: [{ name: "A", id: "" }] })),
    ).toThrow("id");
  });

  it("allows id: null", () => {
    const [g] = parseJsonSetImport(
      JSON.stringify({ set: "S", cards: [{ name: "No image", id: null }] }),
    );
    expect(g.cards[0].id).toBeNull();
  });
});

describe("flattenJsonSetImport", () => {
  it("includes id and jaId only when present on card", () => {
    const rows = flattenJsonSetImport([
      {
        set: "S",
        cards: [{ name: "A" }, { name: "B", id: "en-1" }, { name: "C", jaId: "ja-1" }],
      },
    ]);
    expect(rows[0]).toEqual({ setLabel: "S", enSets: [], name: "A" });
    expect(rows[1].id).toBe("en-1");
    expect(rows[2].jaId).toBe("ja-1");
    expect("id" in rows[2]).toBe(false);
  });
});