import { purgeOrphanCard, removeCollectionCoverStorage } from "@/lib/api/card-purge";
import { createClient } from "@/lib/supabase/client";

export async function deleteCollectionById(collectionId: string) {
  const supabase = createClient();

  const { data: collectionRow, error: collectionReadErr } = await supabase
    .from("collections")
    .select("cover_image_path")
    .eq("id", collectionId)
    .maybeSingle();
  if (collectionReadErr) throw new Error(collectionReadErr.message);

  const { data: entryRows, error: entriesReadErr } = await supabase
    .from("collection_entries")
    .select("card_id")
    .eq("collection_id", collectionId);
  if (entriesReadErr) throw new Error(entriesReadErr.message);

  const cardIds = [...new Set((entryRows ?? []).map((row) => row.card_id as string))];

  const { error } = await supabase.from("collections").delete().eq("id", collectionId);
  if (error) throw new Error(error.message);

  await removeCollectionCoverStorage(
    (collectionRow?.cover_image_path as string | null) ?? null,
  );

  await Promise.all(cardIds.map((cardId) => purgeOrphanCard(cardId)));
}

export async function reorderCollections(
  updates: { id: string; sort_order: number }[],
) {
  if (updates.length === 0) return;
  const supabase = createClient();
  const results = await Promise.all(
    updates.map(({ id, sort_order }) =>
      supabase.from("collections").update({ sort_order }).eq("id", id),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
}

export async function setCollectionBinderGaps(
  collectionId: string,
  gaps: number[],
) {
  const supabase = createClient();
  const sorted = [...gaps].sort((a, b) => a - b);
  const { error } = await supabase
    .from("collections")
    .update({ binder_gaps: sorted })
    .eq("id", collectionId);
  if (error) throw new Error(error.message);
}
