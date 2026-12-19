import { createClient } from "@/lib/supabase/client";

/** Remove a card row and owned copies when no collection references it. Returns storage path to delete. */
export async function purgeOrphanCard(cardId: string): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("purge_orphan_card", {
    p_card_id: cardId,
  });
  if (error) throw new Error(error.message);

  const imagePath = typeof data === "string" ? data.trim() : null;
  if (!imagePath) return;

  await supabase.storage.from("card-images").remove([imagePath]);
}

export async function removeCollectionCoverStorage(coverPath: string | null) {
  if (!coverPath?.trim()) return;
  const supabase = createClient();
  await supabase.storage.from("collection-covers").remove([coverPath.trim()]);
}