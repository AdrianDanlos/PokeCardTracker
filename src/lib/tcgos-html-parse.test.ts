import { describe, expect, it } from "vitest";
import { parseTcgOsSetHtml } from "@/lib/tcgos-html-parse";

function cardBlock(productId: string, name: string, numberLine: string): string {
  return `<img src="https://tcgplayer-cdn.tcgplayer.com/product/${productId}_in_1000x1000.jpg" alt="${name}" />` +
    `<span class="font-mono">${numberLine}</span>`;
}

describe("parseTcgOsSetHtml", () => {
  it("extracts cards, set code, and official count", () => {
    const html = [
      "<h1>SV2a: 151 (JP)</h1>",
      cardBlock("111", "Pikachu &amp; Friends", "001/165"),
      cardBlock("222", "Duplicate", "002/165"),
      cardBlock("222", "Duplicate again", "002/165"),
      cardBlock("333", "Promo", "n/a"),
    ].join("");
    const parsed = parseTcgOsSetHtml(html);
    expect(parsed.setCode).toBe("SV2a");
    expect(parsed.officialCount).toBe(165);
    expect(parsed.cards).toEqual([
      { productId: "111", name: "Pikachu & Friends", localId: "001" },
      { productId: "222", name: "Duplicate", localId: "002" },
    ]);
  });
});