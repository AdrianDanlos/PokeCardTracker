import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DashboardClient } from "@/components/DashboardClient";
import { useAuth } from "@/lib/auth/AuthProvider";
import {
  listAllUserCollectionPriceEntries,
  listCollections,
} from "@/lib/data/collections";
import type { CollectionProgressSummary } from "@/lib/types";

export function DashboardPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ["collections", user?.id] as const;

  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () => listCollections(user!.id),
    enabled: !!user,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const collectionsPending = isLoading && data === undefined;

  const priceEntriesQuery = useQuery({
    queryKey: ["dashboard-price-entries", user?.id],
    queryFn: () => listAllUserCollectionPriceEntries(user!.id),
    enabled: !!user,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  function onCollectionCreated(col: CollectionProgressSummary) {
    queryClient.setQueryData<CollectionProgressSummary[]>(queryKey, (prev) => {
      if (!prev) return [col];
      if (prev.some((c) => c.collection_id === col.collection_id)) return prev;
      return [...prev, col];
    });
    void refetch();
    void queryClient.invalidateQueries({
      queryKey: ["dashboard-price-entries", user?.id],
    });
  }

  function onCollectionDeleted(collectionId: string) {
    queryClient.setQueryData<CollectionProgressSummary[]>(queryKey, (prev) =>
      prev ? prev.filter((c) => c.collection_id !== collectionId) : prev,
    );
    void refetch();
    void queryClient.invalidateQueries({
      queryKey: ["dashboard-price-entries", user?.id],
    });
  }

  function onCollectionsReordered(cols: CollectionProgressSummary[]) {
    queryClient.setQueryData<CollectionProgressSummary[]>(queryKey, cols);
  }

  return (
    <DashboardClient
      initialCollections={data ?? []}
      priceEntries={priceEntriesQuery.data ?? []}
      priceEntriesLoading={
        priceEntriesQuery.isPending && priceEntriesQuery.data === undefined
      }
      collectionsPending={collectionsPending}
      loadError={error ? (error as Error).message : null}
      onCollectionCreated={onCollectionCreated}
      onCollectionDeleted={onCollectionDeleted}
      onCollectionsReordered={onCollectionsReordered}
    />
  );
}
