import type { QueryClient } from "@tanstack/react-query";
import type { CollectionEntryWithCard, CollectionProgressSummary } from "@/lib/types";

export function patchOwnershipInQueryCache(
  queryClient: QueryClient,
  params: {
    userId: string | undefined;
    collectionId: string;
    cardId: string;
    owned: boolean;
    ownedLanguage: string | null;
  },
) {
  const { userId, collectionId, cardId, owned, ownedLanguage } = params;

  queryClient.setQueryData<CollectionEntryWithCard[]>(
    ["collection-entries", collectionId, userId],
    (old) =>
      old?.map((e) =>
        e.card_id === cardId
          ? { ...e, owned, owned_language: owned ? ownedLanguage : null }
          : e,
      ) ?? old,
  );

  const entries = queryClient.getQueryData<CollectionEntryWithCard[]>([
    "collection-entries",
    collectionId,
    userId,
  ]);
  const ownedCount = entries?.filter((e) => e.owned).length;

  const patchSummary = (summary: CollectionProgressSummary): CollectionProgressSummary => {
    const count =
      ownedCount ??
      Math.max(
        0,
        summary.owned_entries + (owned ? 1 : -1),
      );
    return {
      ...summary,
      owned_entries: count,
      owned_percent: summary.total_entries
        ? (100 * count) / summary.total_entries
        : 0,
    };
  };

  queryClient.setQueryData<CollectionProgressSummary>(
    ["collection-summary", collectionId, userId],
    (old) => (old ? patchSummary(old) : old),
  );

  queryClient.setQueryData<CollectionProgressSummary[]>(
    ["collections", userId],
    (old) =>
      old?.map((c) =>
        c.collection_id === collectionId ? patchSummary(c) : c,
      ) ?? old,
  );
}