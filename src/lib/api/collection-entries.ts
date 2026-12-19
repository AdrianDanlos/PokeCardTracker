import { purgeOrphanCard } from "@/lib/api/card-purge";
import { createClient } from "@/lib/supabase/client";

export async function removeEntryFromCollection(entryId: string) {
  const supabase = createClient();

  const { data: entry, error: readErr } = await supabase
    .from("collection_entries")
    .select("card_id")
    .eq("id", entryId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);

  const { error } = await supabase.from("collection_entries").delete().eq("id", entryId);
  if (error) throw new Error(error.message);

  const cardId = entry?.card_id as string | undefined;
  if (cardId) await purgeOrphanCard(cardId);
}

export async function reorderCollectionEntries(updates: { id: string; position: number }[]) {
  if (updates.length === 0) return;
  const supabase = createClient();
  const results = await Promise.all(
    updates.map(({ id, position }) =>
      supabase.from("collection_entries").update({ position }).eq("id", id),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}
