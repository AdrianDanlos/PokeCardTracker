/**
 * Backfill cards.tcgdex_id for catalog rows and TCG OS imports.
 *
 * Usage: npm run backfill:tcgdex-ids
 *
 * Requires:
 * - Migration `supabase/migrations/20260319100000_add_cards_tcgdex_id.sql` applied on the project
 * - .env.local: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseSetCodeFromTitle,
  parseTcgOsNumberLine,
  resolveTcgdexIdsForTcgOsCards,
} from "../src/lib/tcgdex-ja-resolve";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env.local");
const TCGOS_ORIGIN = "https://www.thetcgos.com";
const CARD_BLOCK_RE =
  /<img src="(https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/(\d+)_in_1000x1000\.jpg)" alt="([^"]*)"[^>]*>[\s\S]*?font-mono[^>]*>([^<]+)/g;

function loadEnv(): Record<string, string> {
  if (!existsSync(envPath)) {
    console.error("Missing .env.local");
    process.exit(1);
  }
  const out: Record<string, string> = {};
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i === -1) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseTcgOsPage(html: string, setTitle: string) {
  const cards: { productId: string; localId: string | null }[] = [];
  let officialCount: number | null = null;
  const re = new RegExp(CARD_BLOCK_RE.source, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const stripped = match[4].replace(/<!--[\s\S]*?-->/g, "").trim();
    if (/^n\/a/i.test(stripped)) continue;
    const { localId, officialCount: fromLine } = parseTcgOsNumberLine(match[4]);
    if (fromLine != null && officialCount == null) officialCount = fromLine;
    cards.push({ productId: match[2], localId });
  }
  const setCode = parseSetCodeFromTitle(setTitle);
  return { cards, setCode, officialCount };
}

async function fetchSetHtml(slug: string): Promise<string | null> {
  const res = await fetch(`${TCGOS_ORIGIN}/g/pokemon/sets/${slug}`, {
    headers: { "User-Agent": "PokeCardTracker/1.0 (backfill)" },
  });
  if (!res.ok) return null;
  return res.text();
}

function parseH1(html: string): string | null {
  const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (!h1) return null;
  return decodeHtml(h1[1]).replace(/\s*\(JP\)\s*$/i, "").trim();
}

async function main() {
  const env = loadEnv();
  const url = env.VITE_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Need VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
    process.exit(1);
  }

  const supabase = createClient(url, key);

  const { data: tcgdexCards, error: tcgdexErr } = await supabase
    .from("cards")
    .select("id, external_id")
    .eq("source_id", "tcgdex")
    .is("tcgdex_id", null);
  if (tcgdexErr) throw tcgdexErr;

  let catalogFilled = 0;
  for (const row of tcgdexCards ?? []) {
    const ext = row.external_id as string | null;
    if (!ext) continue;
    const { error } = await supabase
      .from("cards")
      .update({ tcgdex_id: ext })
      .eq("id", row.id);
    if (error) throw error;
    catalogFilled += 1;
  }

  const slugRe = /^jp-[a-z0-9-]+-pokemon-japan$/i;
  const { data: sets, error: setsErr } = await supabase
    .from("sets")
    .select("id, external_id, name")
    .eq("language", "jp");
  if (setsErr) throw setsErr;

  const tcgOsSets = (sets ?? []).filter((s) => slugRe.test(String(s.external_id ?? "")));

  let setsResolved = 0;
  let setsSkipped = 0;
  let cardsFilled = 0;
  let cardsNoLocalId = 0;
  let cardsUnresolved = 0;

  for (const set of tcgOsSets) {
    const slug = String(set.external_id);
    const html = await fetchSetHtml(slug);
    if (!html) {
      setsSkipped += 1;
      console.warn(`Skip set (no page): ${slug}`);
      continue;
    }

    const title = parseH1(html) ?? String(set.name);
    const { cards, setCode, officialCount } = parseTcgOsPage(html, title);
    const tcgdxMap = await resolveTcgdexIdsForTcgOsCards(
      { setCode, officialCount, slug },
      cards.map((c) => ({ productId: c.productId, localId: c.localId })),
    );

    if (tcgdxMap.size === 0) {
      setsSkipped += 1;
      console.warn(`Skip set (no TCGdex match): ${slug} (${title})`);
      continue;
    }
    setsResolved += 1;

    for (const card of cards) {
      if (!card.localId) {
        cardsNoLocalId += 1;
        continue;
      }
      const tcgdexId = tcgdxMap.get(card.productId);
      if (!tcgdexId) {
        cardsUnresolved += 1;
        continue;
      }
      const ext = `tcgplayer-${card.productId}`;
      const { data: updated, error } = await supabase
        .from("cards")
        .update({ tcgdex_id: tcgdexId })
        .eq("source_id", "manual")
        .eq("external_id", ext)
        .select("id");
      if (error) throw error;
      cardsFilled += (updated ?? []).length;
    }
  }

  console.log("Backfill complete");
  console.log(`  Catalog rows filled: ${catalogFilled}`);
  console.log(`  TCG OS sets resolved: ${setsResolved}`);
  console.log(`  TCG OS sets skipped (ambiguous / no catalog): ${setsSkipped}`);
  console.log(`  Manual cards updated: ${cardsFilled}`);
  console.log(`  Import rows without collector number: ${cardsNoLocalId}`);
  console.log(`  Cards with number but no TCGdex id: ${cardsUnresolved}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});