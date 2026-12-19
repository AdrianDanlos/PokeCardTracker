import { useEffect, useMemo, useState } from "react";
import { CollectionGrid } from "@/components/CollectionGrid";
import { CollectionLoadingScreen } from "@/components/CollectionLoadingScreen";
import { NewCollectionModal } from "@/components/NewCollectionModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  buildPriceTotalsLine,
  collectionDisplayCurrency,
  collectionNeedsFxConversion,
  type PriceTotalEntry,
} from "@/lib/api/collection-price-totals";
import {
  deleteCollectionById,
  reorderCollections,
} from "@/lib/api/collections";
import { fetchUsdToEurRate, getCachedUsdToEur } from "@/lib/api/exchange-rate";
import { useAuth } from "@/lib/auth/AuthProvider";
import { seedGuestSampleDataForCurrentUser } from "@/lib/dev/seedGuestSampleData";
import type { CollectionProgressSummary } from "@/lib/types";
import { getErrorMessage } from "@/lib/error-message";
import { Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";

const HOME_PRICES_VISIBLE_KEY = "pct-home-prices-visible";

function readHomePricesVisible(): boolean {
  try {
    return localStorage.getItem(HOME_PRICES_VISIBLE_KEY) === "1";
  } catch {
    return false;
  }
}

function persistHomePricesVisible(visible: boolean) {
  try {
    localStorage.setItem(HOME_PRICES_VISIBLE_KEY, visible ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function DashboardClient({
  initialCollections,
  priceEntries = [],
  priceEntriesLoading = false,
  collectionsPending = false,
  loadError = null,
  onCollectionCreated,
  onCollectionDeleted,
  onCollectionsReordered,
}: {
  initialCollections: CollectionProgressSummary[];
  priceEntries?: PriceTotalEntry[];
  priceEntriesLoading?: boolean;
  collectionsPending?: boolean;
  loadError?: string | null;
  onCollectionCreated: (col: CollectionProgressSummary) => void;
  onCollectionDeleted: (collectionId: string) => void;
  onCollectionsReordered?: (collections: CollectionProgressSummary[]) => void;
}) {
  const [collections, setCollections] = useState(initialCollections);

  useEffect(() => {
    setCollections(initialCollections);
  }, [initialCollections]);
  const { isDevGuest } = useAuth();
  const [search, setSearch] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CollectionProgressSummary | null>(null);
  const [seedingGuest, setSeedingGuest] = useState(false);
  const [pricesVisible, setPricesVisible] = useState(readHomePricesVisible);
  const [usdToEurRate, setUsdToEurRate] = useState<number | null | undefined>(
    undefined,
  );

  function togglePricesVisible() {
    setPricesVisible((v) => {
      const next = !v;
      persistHomePricesVisible(next);
      return next;
    });
  }

  useEffect(() => {
    if (!pricesVisible) return;
    const currency = collectionDisplayCurrency(priceEntries);
    if (!collectionNeedsFxConversion(priceEntries, currency)) {
      setUsdToEurRate(null);
      return;
    }
    const cached = getCachedUsdToEur();
    if (cached != null) {
      setUsdToEurRate(cached);
      return;
    }
    let cancelled = false;
    setUsdToEurRate(undefined);
    const loadRate = () => {
      void fetchUsdToEurRate().then((rate) => {
        if (!cancelled) setUsdToEurRate(rate);
      });
    };
    loadRate();
    const retryTimer = window.setInterval(() => {
      if (cancelled || getCachedUsdToEur() != null) return;
      loadRate();
    }, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(retryTimer);
    };
  }, [pricesVisible, priceEntries]);

  const homePriceLine = useMemo(() => {
    if (!pricesVisible) return null;
    if (priceEntriesLoading) return null;
    return buildPriceTotalsLine(priceEntries, usdToEurRate);
  }, [pricesVisible, priceEntries, priceEntriesLoading, usdToEurRate]);

  const reserveHomePriceLine = collections.length > 0;

  async function loadGuestSampleData() {
    setSeedingGuest(true);
    try {
      const seeded = await seedGuestSampleDataForCurrentUser();
      setCollections(seeded);
      for (const col of seeded) onCollectionCreated(col);
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not load sample data"));
    } finally {
      setSeedingGuest(false);
    }
  }

  async function confirmDeleteCollection() {
    const collection = deleteTarget;
    if (!collection || collection.collection_id.startsWith("demo-")) return;
    setDeletingId(collection.collection_id);
    try {
      await deleteCollectionById(collection.collection_id);
      setCollections((prev) => prev.filter((c) => c.collection_id !== collection.collection_id));
      onCollectionDeleted(collection.collection_id);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not delete collection"));
    } finally {
      setDeletingId(null);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return collections;
    return collections.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false),
    );
  }, [collections, search]);

  const canReorderCollections = !search.trim() && collections.length > 1;

  function reorderCollectionsByIds(orderedIds: string[]) {
    const prev = collections;
    const byId = new Map(collections.map((c) => [c.collection_id, c]));
    const reordered = orderedIds.map((id, sort_order) => ({
      ...byId.get(id)!,
      sort_order,
    }));
    setCollections(reordered);
    onCollectionsReordered?.(reordered);

    const updates = reordered
      .map((c, sort_order) => ({
        id: c.collection_id,
        sort_order,
        prev: prev.find((p) => p.collection_id === c.collection_id)?.sort_order,
      }))
      .filter((u) => u.prev !== u.sort_order && !u.id.startsWith("demo-"))
      .map(({ id, sort_order }) => ({ id, sort_order }));

    void reorderCollections(updates).catch((err) => {
      setCollections(prev);
      onCollectionsReordered?.(prev);
      toast.error(getErrorMessage(err, "Could not reorder collections"));
    });
  }

  if (collectionsPending && !loadError) {
    return (
      <div className="flex min-h-[calc(100dvh-4rem)] w-full items-center justify-center">
        <CollectionLoadingScreen
          message="Loading collections…"
          className="min-h-0 py-4"
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold tracking-tight">My collections</h1>
          {reserveHomePriceLine ? (
            <p
              className={`mt-2 text-sm tabular-nums ${
                pricesVisible && homePriceLine ? "text-muted" : "text-transparent"
              }`}
              aria-hidden={!pricesVisible || !homePriceLine}
            >
              {pricesVisible && homePriceLine
                ? homePriceLine.text
                : "Price €0 / €0"}
            </p>
          ) : null}
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <button
            type="button"
            className="btn-ghost inline-flex h-[42px] w-[42px] shrink-0 items-center justify-center p-0"
            aria-label={pricesVisible ? "Hide collection values" : "Show collection values"}
            title={pricesVisible ? "Hide collection values" : "Show collection values"}
            onClick={togglePricesVisible}
          >
            {pricesVisible ? (
              <Eye className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
            ) : (
              <EyeOff className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
            )}
          </button>
          <input
            className="input sm:w-56"
            placeholder="Search collections"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button type="button" className="btn-primary whitespace-nowrap" onClick={() => setShowNew(true)}>
            New collection
          </button>
        </div>
      </header>

      {loadError ? (
        <p className="py-10 text-center text-red-400">{loadError}</p>
      ) : (
        <>
          <CollectionGrid
            collections={filtered}
            sortable={canReorderCollections}
            onReorder={canReorderCollections ? reorderCollectionsByIds : undefined}
            onDelete={setDeleteTarget}
            deletingId={deletingId}
          />

          {!collectionsPending && filtered.length === 0 && (
            <div className="space-y-3 text-center">
              <p className="text-muted">No collections yet. Create one to get started.</p>
              {isDevGuest && (
                <div className="space-y-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={seedingGuest}
                    onClick={() => void loadGuestSampleData()}
                  >
                    {seedingGuest ? "Loading sample data…" : "Load sample data"}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={deleteTarget != null}
        title="Delete collection?"
        description={
          deleteTarget
            ? `“${deleteTarget.name}” and all cards in this list will be removed. This can’t be undone.`
            : ""
        }
        loading={deleteTarget != null && deletingId === deleteTarget.collection_id}
        onCancel={() => {
          if (!deletingId) setDeleteTarget(null);
        }}
        onConfirm={() => void confirmDeleteCollection()}
      />

      {showNew && (
        <NewCollectionModal
          onClose={() => setShowNew(false)}
          onCreated={(col) => {
            onCollectionCreated(col);
            setShowNew(false);
          }}
        />
      )}
    </div>
  );
}