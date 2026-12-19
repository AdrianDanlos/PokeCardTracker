import {
  AddCardsModal,
  type CatalogSearchRow,
} from "@/components/AddCardsModal";
import { BinderView } from "@/components/BinderView";
import { CardGrid } from "@/components/CardGrid";
import { CollectionLoadingScreen } from "@/components/CollectionLoadingScreen";
import { EditCardModal } from "@/components/EditCardModal";
import { CollectionSettingsModal } from "@/components/CollectionSettingsModal";
import { ReorderCollectionModal } from "@/components/ReorderCollectionModal";
import { FilterSelect } from "@/components/ui/FilterSelect";
import {
  nextPriceSortMode,
  PriceSortIcon,
  priceSortLabel,
} from "@/components/ui/PriceSortIcon";
import { ProgressBar } from "@/components/ui/ProgressBar";
import {
  removeEntryFromCollection,
  reorderCollectionEntries,
} from "@/lib/api/collection-entries";
import { setCollectionBinderGaps } from "@/lib/api/collections";
import { setCardOwned } from "@/lib/api/owned";
import {
  fetchTcgOsSetPayload,
  persistTcgOsSetToCollection,
  type TcgplayerSetPayload,
} from "@/lib/api/tcgplayer-set";
import { AlertDialog } from "@/components/ui/AlertDialog";
import { getErrorMessage } from "@/lib/error-message";
import { clampCollectionDescription } from "@/lib/collection-limits";
import {
  collectionOwnedPercentDisplay,
  collectionOwnedPercentFill,
} from "@/lib/collection-progress";
import {
  importJsonSetToCollection,
  type JsonSetImportCardCommitted,
  type JsonSetImportCardPreview,
  type JsonSetImportUnresolved,
} from "@/lib/api/cards";
import {
  enqueueEntriesForPricing,
  getCollectionPriceProgress,
  isOptimisticCardId,
  refetchCollectionPrices,
  subscribeCardPriceUpdates,
  subscribeCollectionPriceProgress,
} from "@/lib/api/card-price-jobs";
import {
  buildCollectionPriceTotalsLine,
  collectionDisplayCurrency,
  collectionNeedsFxConversion,
} from "@/lib/api/collection-price-totals";
import {
  cardHasDisplayPrice,
  coerceStoredPrice,
  sortEntriesByDisplayPrice,
  type PriceSortMode,
} from "@/lib/api/card-prices";
import { applyDevCardPrices } from "@/lib/api/dev-card-prices";
import { fetchUsdToEurRate, getCachedUsdToEur } from "@/lib/api/exchange-rate";
import {
  collectionEntrySetFilterKey,
  listCollectionSetFilterOptions,
  listCollectionSetNamesFromEntries,
  matchesCollectionEntrySearch,
} from "@/lib/collection-entry-search";
import type { JsonSetImportGroup } from "@/lib/json-set-import";
import {
  DEFAULT_CARD_LANGUAGE,
  type CollectionEntryWithCard,
  type CollectionProgressSummary,
} from "@/lib/types";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

export type OwnershipChangePatch = {
  cardId: string;
  owned: boolean;
  ownedLanguage: string | null;
};

const PRICE_TOOL_ICON_COL = "3rem";

type FilterMode = "all" | "owned" | "missing";
type CollectionViewMode = "grid" | "binder";

const COLLECTION_VIEW_STORAGE_KEY = "pct-collection-view";

function readStoredViewMode(): CollectionViewMode {
  try {
    const v = localStorage.getItem(COLLECTION_VIEW_STORAGE_KEY);
    if (v === "grid" || v === "binder") return v;
  } catch {
    /* private mode */
  }
  return "grid";
}

function segmentButtonClass(active: boolean) {
  return `cursor-pointer rounded-full px-3 py-1 text-sm capitalize transition disabled:cursor-not-allowed disabled:opacity-50 ${
    active
      ? "bg-accent/15 text-foreground ring-1 ring-accent/40"
      : "text-muted hover:text-foreground"
  }`;
}

function hydrateCollectionEntries(
  entries: CollectionEntryWithCard[],
): CollectionEntryWithCard[] {
  return entries.map((entry) => ({
    ...entry,
    card: applyDevCardPrices(entry.card),
  }));
}

function applyCardPriceUpdate(
  entries: CollectionEntryWithCard[],
  cardId: string,
  prices: {
    cardmarket_eur: number | null;
    tcgplayer_usd: number | null;
    prices_fetched_at: string;
  },
  external_id?: string | null,
): CollectionEntryWithCard[] {
  return entries.map((entry) =>
    entry.card_id === cardId || entry.card.id === cardId
      ? {
          ...entry,
          card: {
            ...entry.card,
            cardmarket_eur: coerceStoredPrice(prices.cardmarket_eur),
            tcgplayer_usd: coerceStoredPrice(prices.tcgplayer_usd),
            prices_fetched_at: prices.prices_fetched_at,
            external_id: external_id ?? entry.card.external_id,
          },
        }
      : entry,
  );
}

function priceToolbarSegmentClass(active: boolean, textSegment = false) {
  return `flex w-full min-w-0 cursor-pointer items-center justify-center border-0 py-2 text-sm transition first:rounded-l-lg last:rounded-r-lg disabled:cursor-not-allowed disabled:opacity-50 ${
    textSegment ? "px-3" : "px-0"
  } ${
    active
      ? "bg-accent/15 text-foreground ring-1 ring-accent/40"
      : "bg-transparent text-foreground hover:text-foreground"
  }`;
}

export function CollectionViewClient({
  collection: initialCollection,
  initialEntries,
  cardsLoading = false,
  cardsError = null,
  reloadSeq = 0,
  onReload,
  onCollectionDeleted,
  onCollectionUpdated,
  onBinderGapsSaved,
  onOwnershipChanged,
  initialSearch = "",
}: {
  collection: CollectionProgressSummary | null;
  initialEntries: CollectionEntryWithCard[];
  /** True while card entries are still being fetched. Page chrome stays visible. */
  cardsLoading?: boolean;
  cardsError?: string | null;
  /** Bumps after an explicit refetch so we do not overwrite local optimistic UI on background query updates. */
  reloadSeq?: number;
  onReload: () => void | Promise<void>;
  onCollectionDeleted?: () => void;
  onCollectionUpdated?: () => void;
  onBinderGapsSaved?: (gaps: number[]) => void;
  /** Sync React Query caches immediately when ownership is toggled (not after persist). */
  onOwnershipChanged?: (change: OwnershipChangePatch) => void;
  initialSearch?: string;
}) {
  const queryClient = useQueryClient();
  const [collection, setCollection] = useState(initialCollection);
  const [entries, setEntries] = useState(() =>
    hydrateCollectionEntries(initialEntries),
  );
  const [priceProgressTick, setPriceProgressTick] = useState(0);
  const [binderGaps, setBinderGaps] = useState<number[]>(
    () => initialCollection?.binder_gaps ?? [],
  );
  const [seenCardsLoading, setSeenCardsLoading] = useState(cardsLoading);
  if (seenCardsLoading !== cardsLoading) {
    setSeenCardsLoading(cardsLoading);
    if (!cardsLoading && initialCollection) {
      setCollection(initialCollection);
      setBinderGaps(initialCollection.binder_gaps ?? []);
      setEntries(hydrateCollectionEntries(initialEntries));
    }
  }
  if (!collection && initialCollection) {
    setCollection(initialCollection);
    setBinderGaps(initialCollection.binder_gaps ?? []);
  }

  const appliedReloadSeqRef = useRef(0);
  useEffect(() => {
    if (reloadSeq === 0) return;
    if (reloadSeq === appliedReloadSeqRef.current) return;
    appliedReloadSeqRef.current = reloadSeq;
    setCollection(initialCollection);
    setBinderGaps(initialCollection?.binder_gaps ?? []);
    setEntries(hydrateCollectionEntries(initialEntries));
  }, [reloadSeq, initialCollection, initialEntries]);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [setFilterKey, setSetFilterKey] = useState<string | null>(null);
  const [noPriceOnly, setNoPriceOnly] = useState(false);
  const [priceSort, setPriceSort] = useState<PriceSortMode>("none");
  /** null = FX not needed or failed; undefined = loading. */
  const [usdToEurRate, setUsdToEurRate] = useState<number | null | undefined>(
    undefined,
  );
  const [viewMode, setViewMode] =
    useState<CollectionViewMode>(readStoredViewMode);
  const [search, setSearch] = useState(initialSearch);
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  const [editEntry, setEditEntry] = useState<CollectionEntryWithCard | null>(
    null,
  );
  const [jsonImportProgress, setJsonImportProgress] = useState<string | null>(
    null,
  );
  const [jsonImportUnresolved, setJsonImportUnresolved] = useState<{
    imported: number;
    unresolved: JsonSetImportUnresolved[];
  } | null>(null);
  const jsonImportOptimisticKeysRef = useRef<string[]>([]);
  const tcgOsImportOptimisticKeysRef = useRef<string[]>([]);
  const scrollYToRestoreRef = useRef<number | null>(null);
  const orderedEntries = useMemo(
    () => [...entries].sort((a, b) => a.position - b.position),
    [entries],
  );

  const setFilterOptions = useMemo(
    () => listCollectionSetFilterOptions(orderedEntries),
    [orderedEntries],
  );
  const collectionSetNames = useMemo(
    () => listCollectionSetNamesFromEntries(orderedEntries),
    [orderedEntries],
  );
  const unpricedCardIds = useMemo(() => {
    const pricedByCardId = new Map<string, boolean>();
    for (const e of orderedEntries) {
      if (e.id.startsWith("optimistic-") || isOptimisticCardId(e.card.id)) {
        continue;
      }
      const hasPrice =
        (pricedByCardId.get(e.card_id) ?? false) || cardHasDisplayPrice(e.card);
      pricedByCardId.set(e.card_id, hasPrice);
    }
    const ids = new Set<string>();
    for (const [cardId, priced] of pricedByCardId) {
      if (!priced) ids.add(cardId);
    }
    return ids;
  }, [orderedEntries]);
  const hasCardsWithoutPrice = unpricedCardIds.size > 0;
  const binderEntries = useMemo(() => {
    let list = orderedEntries;
    if (setFilterKey) {
      list = list.filter(
        (e) => collectionEntrySetFilterKey(e) === setFilterKey,
      );
    }
    if (noPriceOnly) {
      list = list.filter((e) => unpricedCardIds.has(e.card_id));
    }
    return sortEntriesByDisplayPrice(list, priceSort);
  }, [orderedEntries, setFilterKey, noPriceOnly, unpricedCardIds, priceSort]);

  const baseFiltered = useMemo(() => {
    let list = orderedEntries;
    if (filter === "owned") list = list.filter((e) => e.owned);
    if (filter === "missing") list = list.filter((e) => !e.owned);
    if (setFilterKey) {
      list = list.filter(
        (e) => collectionEntrySetFilterKey(e) === setFilterKey,
      );
    }
    if (noPriceOnly) {
      list = list.filter((e) => unpricedCardIds.has(e.card_id));
    }
    return list;
  }, [orderedEntries, filter, setFilterKey, noPriceOnly, unpricedCardIds]);

  const filtered = useMemo(() => {
    let list = baseFiltered;
    if (search.trim()) {
      list = list.filter((e) => matchesCollectionEntrySearch(e, search));
    }
    return sortEntriesByDisplayPrice(list, priceSort);
  }, [baseFiltered, search, priceSort]);

  const viewFilterActive = !search.trim() && !setFilterKey && !noPriceOnly;
  const sortable =
    viewMode === "grid" &&
    filter === "all" &&
    viewFilterActive &&
    priceSort === "none";

  function setViewModeAndPersist(mode: CollectionViewMode) {
    scrollYToRestoreRef.current = window.scrollY;
    setNoPriceOnly(false);
    if (mode === "binder" && filter !== "all") {
      setFilter("all");
    }
    setViewMode(mode);
    try {
      localStorage.setItem(COLLECTION_VIEW_STORAGE_KEY, mode);
    } catch {
      /* ignore */
    }
  }

  function selectFilter(next: FilterMode) {
    scrollYToRestoreRef.current = window.scrollY;
    setNoPriceOnly(false);
    setFilter(next);
  }

  function selectSetFilter(key: string | null) {
    scrollYToRestoreRef.current = window.scrollY;
    setNoPriceOnly(false);
    setSetFilterKey(key);
  }

  function toggleNoPriceOnly() {
    scrollYToRestoreRef.current = window.scrollY;
    setNoPriceOnly((v) => !v);
  }

  function cyclePriceSort() {
    scrollYToRestoreRef.current = window.scrollY;
    setPriceSort((mode) => nextPriceSortMode(mode));
  }

  useEffect(() => {
    if (!setFilterKey) return;
    if (!setFilterOptions.some((o) => o.key === setFilterKey)) {
      setSetFilterKey(null);
    }
  }, [setFilterKey, setFilterOptions]);

  useLayoutEffect(() => {
    const saved = scrollYToRestoreRef.current;
    if (saved === null) return;
    scrollYToRestoreRef.current = null;
    const applyRestore = () => {
      const maxY = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      window.scrollTo(0, Math.min(saved, maxY));
    };
    applyRestore();
    requestAnimationFrame(applyRestore);
  }, [filter, setFilterKey, noPriceOnly, priceSort, viewMode, filtered.length]);

  useEffect(() => {
    if (!hasCardsWithoutPrice && noPriceOnly) {
      setNoPriceOnly(false);
    }
  }, [hasCardsWithoutPrice, noPriceOnly]);

  function applyCardDisplayUpdate(
    cardId: string,
    card: CollectionEntryWithCard["card"],
  ) {
    setEntries((prev) =>
      prev.map((e) =>
        e.card_id === cardId ? { ...e, card: { ...e.card, ...card } } : e,
      ),
    );
  }

  const binderGapsEditable =
    viewMode === "binder" &&
    filter === "all" &&
    viewFilterActive &&
    priceSort === "none" &&
    !!collection;

  function changeBinderGaps(nextGaps: number[]) {
    if (!collection) return;
    const prevGaps = binderGaps;
    setBinderGaps(nextGaps);
    setCollection((c) => (c ? { ...c, binder_gaps: nextGaps } : c));

    if (collection.collection_id.startsWith("demo-")) return;

    void setCollectionBinderGaps(collection.collection_id, nextGaps)
      .then(() => {
        onBinderGapsSaved?.(nextGaps);
      })
      .catch((err) => {
        setBinderGaps(prevGaps);
        setCollection((c) => (c ? { ...c, binder_gaps: prevGaps } : c));
        toast.error(getErrorMessage(err, "Could not save binder gaps"));
      });
  }

  function reorderEntries(orderedIds: string[]) {
    const byId = new Map(entries.map((e) => [e.id, e]));
    const reordered = orderedIds.map((id, position) => {
      const entry = byId.get(id);
      if (!entry) throw new Error(`Unknown entry ${id}`);
      return { ...entry, position };
    });
    const prev = entries;
    setEntries(reordered);

    if (!collection || collection.collection_id.startsWith("demo-")) return;

    const updates = reordered
      .filter((e) => prev.find((p) => p.id === e.id)?.position !== e.position)
      .map((e) => ({ id: e.id, position: e.position }));

    void reorderCollectionEntries(updates).catch((err) => {
      setEntries(prev);
      void onReload();
      toast.error(getErrorMessage(err, "Could not reorder cards"));
    });
  }

  const headerCollection = collection ?? initialCollection;
  const knownEmptyCollection =
    headerCollection != null && headerCollection.total_entries === 0;
  const showEntriesLoading = cardsLoading && !knownEmptyCollection;
  const hasOptimisticEntries = entries.some((e) =>
    e.id.startsWith("optimistic-"),
  );
  const canReorderWithAi =
    !showEntriesLoading &&
    !!headerCollection &&
    orderedEntries.length > 0 &&
    !hasOptimisticEntries;
  const owned = headerCollection?.owned_entries ?? 0;
  const total = headerCollection?.total_entries ?? 0;
  const pct = collectionOwnedPercentDisplay(owned, total);
  const pctFill = collectionOwnedPercentFill(owned, total);

  const collectionId = headerCollection?.collection_id;

  const collectionPriceLine = useMemo(
    () => buildCollectionPriceTotalsLine(orderedEntries, usdToEurRate),
    [orderedEntries, usdToEurRate],
  );
  const reserveCollectionPriceLine =
    !!headerCollection &&
    ((headerCollection.total_entries ?? 0) > 0 ||
      orderedEntries.length > 0);

  useEffect(() => {
    const currency = collectionDisplayCurrency(orderedEntries);
    if (!collectionNeedsFxConversion(orderedEntries, currency)) {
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
  }, [orderedEntries]);

  useEffect(() => {
    if (!collectionId || entries.length === 0) return;
    if (collectionId.startsWith("demo-")) return;
    const persisted = entries.filter(
      (e) =>
        !e.id.startsWith("optimistic-") && !e.card.id.startsWith("optimistic-"),
    );
    if (persisted.length === 0) return;
    enqueueEntriesForPricing(persisted, collectionId);
  }, [collectionId, entries]);

  useEffect(() => {
    if (!collectionId || collectionId.startsWith("demo-")) return;
    const bump = () => setPriceProgressTick((n) => n + 1);
    const unsubProg = subscribeCollectionPriceProgress(collectionId, bump);
    const unsubCard = subscribeCardPriceUpdates((cardId, prices, external_id) => {
      setEntries((prev) =>
        applyCardPriceUpdate(prev, cardId, prices, external_id),
      );
      queryClient.setQueriesData<CollectionEntryWithCard[]>(
        { queryKey: ["collection-entries", collectionId] },
        (old) =>
          old
            ? applyCardPriceUpdate(old, cardId, prices, external_id)
            : old,
      );
    });
    return () => {
      unsubProg();
      unsubCard();
    };
  }, [collectionId, queryClient]);

  const priceProgress =
    collectionId && !collectionId.startsWith("demo-")
      ? getCollectionPriceProgress(collectionId)
      : null;
  void priceProgressTick;
  const pricesLoading =
    !!priceProgress && priceProgress.done < priceProgress.total;

  function handleRefetchPrices() {
    if (!collectionId || collectionId.startsWith("demo-")) return;
    refetchCollectionPrices(entries, collectionId);
  }

  function applyOwnedToEntries(
    cardId: string,
    owned: boolean,
    language: string | null,
  ) {
    setEntries((prev) => {
      const next = prev.map((e) =>
        e.card_id === cardId ? { ...e, owned, owned_language: language } : e,
      );
      const ownedCount = next.filter((e) => e.owned).length;
      setCollection((c) => {
        if (!c) return c;
        return {
          ...c,
          owned_entries: ownedCount,
          owned_percent: c.total_entries
            ? (100 * ownedCount) / c.total_entries
            : 0,
        };
      });
      return next;
    });
  }

  function applyRemoveEntry(entryId: string) {
    setEntries((prev) => {
      const next = prev.filter((e) => e.id !== entryId);
      const ownedCount = next.filter((e) => e.owned).length;
      const totalCount = next.length;
      setCollection((c) => {
        if (!c) return c;
        return {
          ...c,
          total_entries: totalCount,
          owned_entries: ownedCount,
          owned_percent: totalCount ? (100 * ownedCount) / totalCount : 0,
        };
      });
      return next;
    });
  }

  function applyOptimisticCatalogAdd(row: CatalogSearchRow) {
    if (!collection) return;
    const collectionId = collection.collection_id;
    setEntries((prev) => {
      if (prev.some((e) => e.card.external_id === row.externalId)) return prev;
      const position = prev.length
        ? Math.max(...prev.map((e) => e.position)) + 1
        : 0;
      const tempKey = `optimistic-${row.externalId}`;
      const entry: CollectionEntryWithCard = {
        id: tempKey,
        collection_id: collectionId,
        card_id: tempKey,
        position,
        owned: false,
        owned_language: null,
        card: {
          id: tempKey,
          source_id: "tcgdex",
          external_id: row.externalId,
          tcgdex_id: row.externalId,
          cardmarket_eur: null,
          tcgplayer_usd: null,
          prices_fetched_at: null,
          set_id: null,
          name: row.name,
          language: "en",
          image_path: null,
          image_url: row.imageUrl,
          attrs: {},
          set: row.setName
            ? {
                id: `${tempKey}-set`,
                source_id: "tcgdex",
                external_id: null,
                name: row.setName,
                series: null,
                language: "en",
                release_date: null,
                image_path: null,
              }
            : null,
        },
      };
      const next = [...prev, entry];
      setCollection((c) => {
        if (!c) return c;
        return {
          ...c,
          total_entries: next.length,
          owned_percent: c.total_entries
            ? (100 * c.owned_entries) / next.length
            : 0,
        };
      });
      return next;
    });
  }

  function revertOptimisticCatalogAdd(externalId: string) {
    const tempKey = `optimistic-${externalId}`;
    applyRemoveEntry(tempKey);
  }

  function applyOptimisticJsonImportPreview(preview: JsonSetImportCardPreview) {
    if (!collection) return;
    const collectionId = collection.collection_id;
    setEntries((prev) => {
      if (prev.some((e) => e.id === preview.tempKey)) return prev;
      const position = prev.length
        ? Math.max(...prev.map((e) => e.position)) + 1
        : 0;
      const entry: CollectionEntryWithCard = {
        id: preview.tempKey,
        collection_id: collectionId,
        card_id: preview.tempKey,
        position,
        owned: false,
        owned_language: null,
        card: {
          id: preview.tempKey,
          source_id: "manual",
          external_id: null,
          tcgdex_id: null,
          cardmarket_eur: null,
          tcgplayer_usd: null,
          prices_fetched_at: null,
          set_id: null,
          name: preview.name,
          language: DEFAULT_CARD_LANGUAGE,
          image_path: null,
          image_url: preview.imageUrl,
          attrs: {},
          set: {
            id: `${preview.tempKey}-set`,
            source_id: "manual",
            external_id: null,
            name: preview.setLabel,
            series: null,
            language: DEFAULT_CARD_LANGUAGE,
            release_date: null,
            image_path: null,
          },
        },
      };
      const next = [...prev, entry];
      setCollection((c) => {
        if (!c) return c;
        return {
          ...c,
          total_entries: next.length,
          owned_percent: c.total_entries
            ? (100 * c.owned_entries) / next.length
            : 0,
        };
      });
      return next;
    });
  }

  function revertOptimisticJsonImport(tempKey: string) {
    applyRemoveEntry(tempKey);
  }

  function tcgOsOptimisticEntryId(productId: string) {
    return `optimistic-tcgos-${productId}`;
  }

  function applyOptimisticTcgOsSet(payload: TcgplayerSetPayload) {
    if (!collection) return;
    const collectionId = collection.collection_id;
    setEntries((prev) => {
      const existingExt = new Set(
        prev.map((e) => e.card.external_id).filter((id): id is string => !!id),
      );
      const cardsToAdd = payload.cards.filter(
        (c) => !existingExt.has(`tcgplayer-${c.productId}`),
      );
      if (cardsToAdd.length === 0) return prev;

      let position = prev.length
        ? Math.max(...prev.map((e) => e.position)) + 1
        : 0;
      const setRecord = {
        id: `optimistic-tcgos-set-${payload.slug}`,
        source_id: "manual" as const,
        external_id: payload.slug,
        name: payload.setName,
        series: null,
        language: "jp",
        release_date: null,
        image_path: null,
      };

      const added: CollectionEntryWithCard[] = cardsToAdd.map((card) => {
        const tempKey = tcgOsOptimisticEntryId(card.productId);
        tcgOsImportOptimisticKeysRef.current.push(tempKey);
        const entry: CollectionEntryWithCard = {
          id: tempKey,
          collection_id: collectionId,
          card_id: tempKey,
          position: position++,
          owned: false,
          owned_language: null,
          card: {
            id: tempKey,
            source_id: "manual",
            external_id: `tcgplayer-${card.productId}`,
            tcgdex_id: null,
            cardmarket_eur: null,
            tcgplayer_usd: null,
            prices_fetched_at: null,
            set_id: null,
            name: card.name,
            language: "jp",
            image_path: null,
            image_url: card.imageUrl,
            attrs: {},
            set: setRecord,
          },
        };
        return entry;
      });

      const next = [...prev, ...added];
      setCollection((c) => {
        if (!c) return c;
        const ownedCount = next.filter((e) => e.owned).length;
        return {
          ...c,
          total_entries: next.length,
          owned_entries: ownedCount,
          owned_percent: next.length ? (100 * ownedCount) / next.length : 0,
        };
      });
      return next;
    });
  }

  function revertOptimisticTcgOsImport() {
    for (const tempKey of tcgOsImportOptimisticKeysRef.current) {
      applyRemoveEntry(tempKey);
    }
    tcgOsImportOptimisticKeysRef.current = [];
  }

  function commitOptimisticJsonImport(committed: JsonSetImportCardCommitted) {
    setEntries((prev) =>
      prev.map((e) => {
        if (e.id !== committed.tempKey) return e;
        return {
          ...e,
          id: committed.entryId,
          card_id: committed.cardId,
          card: {
            ...e.card,
            id: committed.cardId,
            image_path: e.card.image_url
              ? e.card.image_path
              : (committed.imagePath ?? e.card.image_path),
          },
        };
      }),
    );
  }

  function commitOptimisticCatalogAdd(
    externalId: string,
    ids: { cardId: string; entryId?: string; imagePath?: string | null },
  ) {
    const tempKey = `optimistic-${externalId}`;
    setEntries((prev) =>
      prev.map((e) => {
        if (e.id !== tempKey && e.card.external_id !== externalId) return e;
        if (e.card.external_id !== externalId) return e;
        return {
          ...e,
          id: ids.entryId ?? e.id,
          card_id: ids.cardId,
          card: {
            ...e.card,
            id: ids.cardId,
            // Keep showing TCGdex URL locally to avoid img src swap when cache finishes (~few seconds).
            image_path: e.card.image_url
              ? e.card.image_path
              : (ids.imagePath ?? e.card.image_path),
          },
        };
      }),
    );
  }

  async function runJsonImport(groups: JsonSetImportGroup[]) {
    if (!collection || collection.collection_id.startsWith("demo-")) return;
    jsonImportOptimisticKeysRef.current = [];
    setJsonImportUnresolved(null);
    setJsonImportProgress("Importing cards…");
    try {
      const result = await importJsonSetToCollection(
        groups,
        collection.collection_id,
        {
          onProgress: (done, total) => {
            setJsonImportProgress(`Importing cards & photos… ${done}/${total}`);
          },
          onCardResolved: (preview) => {
            jsonImportOptimisticKeysRef.current.push(preview.tempKey);
            applyOptimisticJsonImportPreview(preview);
          },
          onCardCommitted: (committed) => {
            commitOptimisticJsonImport(committed);
          },
        },
      );
      await onReload();
      if (result.unresolved.length > 0) {
        setJsonImportUnresolved(result);
      }
    } catch (e) {
      for (const tempKey of jsonImportOptimisticKeysRef.current) {
        revertOptimisticJsonImport(tempKey);
      }
      jsonImportOptimisticKeysRef.current = [];
      toast.error(getErrorMessage(e, "Import failed"));
      void onReload();
    } finally {
      setJsonImportProgress(null);
    }
  }

  function removeEntry(entry: CollectionEntryWithCard) {
    applyRemoveEntry(entry.id);

    if (!collection || collection.collection_id.startsWith("demo-")) return;

    void removeEntryFromCollection(entry.id).catch((err) => {
      onReload();
      toast.error(getErrorMessage(err, "Could not remove card"));
    });
  }

  function toggleOwned(entry: CollectionEntryWithCard) {
    const nextOwned = !entry.owned;
    const language = entry.owned_language ?? entry.card.language;
    const prevOwned = entry.owned;
    const prevLanguage = entry.owned_language;

    applyOwnedToEntries(entry.card_id, nextOwned, nextOwned ? language : null);
    onOwnershipChanged?.({
      cardId: entry.card_id,
      owned: nextOwned,
      ownedLanguage: nextOwned ? language : null,
    });

    if (!collection || collection.collection_id.startsWith("demo-")) return;

    void setCardOwned(entry.card_id, nextOwned, language).catch((err) => {
      applyOwnedToEntries(entry.card_id, prevOwned, prevLanguage);
      onOwnershipChanged?.({
        cardId: entry.card_id,
        owned: prevOwned,
        ownedLanguage: prevLanguage,
      });
      toast.error(getErrorMessage(err, "Could not update owned status"));
    });
  }

  async function runTcgplayerImport(setName: string) {
    if (!collection) return;
    tcgOsImportOptimisticKeysRef.current = [];
    setJsonImportProgress(`Fetching ${setName} from TCGPlayer…`);
    try {
      const payload = await fetchTcgOsSetPayload(setName);
      applyOptimisticTcgOsSet(payload);
      setJsonImportProgress(`Saving ${payload.setName}…`);
      const result = await persistTcgOsSetToCollection(
        collection.collection_id,
        payload,
      );
      setJsonImportProgress(
        result.added > 0
          ? `Added ${result.added} cards from ${result.setName}.`
          : `All ${result.total} cards from ${result.setName} were already in this collection.`,
      );
      tcgOsImportOptimisticKeysRef.current = [];
      void onReload();
    } catch (e) {
      revertOptimisticTcgOsImport();
      toast.error(getErrorMessage(e, "TCGPlayer import failed"));
    } finally {
      window.setTimeout(() => setJsonImportProgress(null), 2500);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <Link to="/" className="hover:text-accent">
          ← Collections
        </Link>
      </div>

      <header className="space-y-3">
        {headerCollection ? (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h1 className="text-3xl font-bold">{headerCollection.name}</h1>
              <p className="text-sm text-muted">
                {owned} / {total} owned · {pct}%
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
              <div className="min-w-0 flex-1 space-y-1">
                <p className="whitespace-pre-line text-muted">
                  {headerCollection.description
                    ? clampCollectionDescription(
                        headerCollection.description.trim(),
                      )
                    : "\u00A0"}
                </p>
                {reserveCollectionPriceLine ? (
                  <p
                    className={`mt-2 text-sm tabular-nums ${
                      collectionPriceLine ? "text-muted" : "text-transparent"
                    }`}
                    aria-hidden={collectionPriceLine ? undefined : true}
                  >
                    {collectionPriceLine?.text ??
                      "Price €0 / €0"}
                  </p>
                ) : null}
              </div>
              <div className="w-full shrink-0 sm:max-w-md">
                <ProgressBar percent={pctFill} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div className="h-9 w-56 max-w-full animate-pulse rounded bg-surface-elevated" />
              <div className="h-4 w-36 animate-pulse rounded bg-surface-elevated" />
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-6">
              <div className="h-5 min-w-0 flex-1 animate-pulse rounded bg-surface-elevated" />
              <div className="h-1.5 w-full shrink-0 animate-pulse rounded-full bg-surface-elevated sm:max-w-md" />
            </div>
          </>
        )}
      </header>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full border border-border p-0.5"
            role="group"
            aria-label="Collection view"
          >
            {(["grid", "binder"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={showEntriesLoading}
                className={segmentButtonClass(viewMode === mode)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setViewModeAndPersist(mode)}
              >
                {mode}
              </button>
            ))}
          </div>
          <div
            className="inline-flex rounded-full border border-border p-0.5"
            role="group"
            aria-label="Ownership filter"
          >
            {(["all", "owned", "missing"] as const).map((f) => (
              <button
                key={f}
                type="button"
                disabled={
                  showEntriesLoading ||
                  (viewMode === "binder" && f !== "all")
                }
                className={segmentButtonClass(filter === f)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <FilterSelect
            ariaLabel="Set filter"
            allLabel="All sets"
            value={setFilterKey}
            disabled={showEntriesLoading || setFilterOptions.length === 0}
            options={setFilterOptions.map((opt) => ({
              value: opt.key,
              label: opt.label,
            }))}
            onChange={selectSetFilter}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-grid rounded-lg border border-border [&>button+button]:border-l [&>button+button]:border-border"
            style={{
              gridTemplateColumns: hasCardsWithoutPrice
                ? `auto ${PRICE_TOOL_ICON_COL} ${PRICE_TOOL_ICON_COL}`
                : `${PRICE_TOOL_ICON_COL} ${PRICE_TOOL_ICON_COL}`,
            }}
            role="group"
            aria-label="Price tools"
          >
            {hasCardsWithoutPrice ? (
              <button
                type="button"
                className={`${priceToolbarSegmentClass(noPriceOnly, true)} normal-case`}
                disabled={showEntriesLoading}
                aria-pressed={noPriceOnly}
                aria-label="Show only cards without a price"
                title="Show only cards without a price"
                onClick={toggleNoPriceOnly}
              >
                No price
              </button>
            ) : null}
            <button
              type="button"
              className={priceToolbarSegmentClass(priceSort !== "none")}
              disabled={showEntriesLoading}
              aria-label={priceSortLabel(priceSort)}
              title={priceSortLabel(priceSort)}
              onClick={cyclePriceSort}
            >
              <PriceSortIcon mode={priceSort} className="h-5 w-5 shrink-0" />
            </button>
            <button
              type="button"
              className={priceToolbarSegmentClass(false)}
              disabled={
                showEntriesLoading ||
                pricesLoading ||
                !collectionId ||
                collectionId.startsWith("demo-")
              }
              aria-label={
                pricesLoading && priceProgress
                  ? `Loading prices ${priceProgress.percent}%`
                  : "Refetch card prices"
              }
              title={
                pricesLoading && priceProgress
                  ? `Loading prices ${priceProgress.percent}%`
                  : "Refetch prices for all cards in this collection"
              }
              onClick={handleRefetchPrices}
            >
              {pricesLoading && priceProgress ? (
                <span className="text-sm tabular-nums">
                  {priceProgress.percent}%
                </span>
              ) : (
                <RefreshCw
                  className="h-4 w-4 shrink-0"
                  strokeWidth={2}
                  aria-hidden
                />
              )}
            </button>
          </div>
          <button
            type="button"
            className="btn-ghost disabled:cursor-not-allowed disabled:opacity-50"
            disabled={showEntriesLoading || !headerCollection}
            onClick={() => setShowSettings(true)}
          >
            Settings
          </button>
          <button
            type="button"
            className="btn-ghost disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!canReorderWithAi}
            onClick={() => setShowOrder(true)}
          >
            Order
          </button>
          <button
            type="button"
            className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
            disabled={showEntriesLoading || !headerCollection}
            onClick={() => setShowAdd(true)}
          >
            Add cards
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[12rem] max-w-md flex-1">
          <input
            className="input w-full disabled:cursor-not-allowed disabled:opacity-50"
            placeholder="Search name or set"
            value={search}
            disabled={showEntriesLoading}
            onChange={(e) => {
              setNoPriceOnly(false);
              setSearch(e.target.value);
            }}
            onKeyDown={(e) => e.key === "Enter" && onReload()}
          />
        </div>
        {(search.trim() || setFilterKey || noPriceOnly) && !showEntriesLoading ? (
          <p className="text-sm text-muted tabular-nums">
            {filtered.length} {filtered.length === 1 ? "result" : "results"}
          </p>
        ) : null}
      </div>

      <div className="min-h-[calc(100dvh-14rem)]">
        {showEntriesLoading ? (
          <CollectionLoadingScreen />
        ) : cardsError ? (
          <p className="py-10 text-center text-red-400">{cardsError}</p>
        ) : collection ? (
          viewMode === "binder" ? (
            <BinderView
              key={`binder-${collection.collection_id}-${setFilterKey ?? ""}-${noPriceOnly ? "noprice" : ""}-${priceSort}-${collection.binder_starts_even ? "even" : "odd"}`}
              entries={binderEntries}
              highlightQuery={search}
              gaps={binderGapsEditable ? binderGaps : []}
              onGapsChange={
                binderGapsEditable ? changeBinderGaps : undefined
              }
              onToggleOwned={toggleOwned}
              startsEven={collection.binder_starts_even ?? false}
              preserveEntryOrder={priceSort !== "none"}
            />
          ) : (
            <CardGrid
              entries={filtered}
              onToggleOwned={toggleOwned}
              onRemoveEntry={removeEntry}
              onEditEntry={
                collection.collection_id.startsWith("demo-")
                  ? undefined
                  : setEditEntry
              }
              sortable={sortable}
              onReorder={sortable ? reorderEntries : undefined}
            />
          )
        ) : null}
      </div>

      {editEntry && (
        <EditCardModal
          entry={editEntry}
          collectionSetNames={collectionSetNames}
          onClose={() => setEditEntry(null)}
          onSaved={(card) => {
            applyCardDisplayUpdate(editEntry.card_id, card);
            setEditEntry(null);
          }}
          onImageUploadFailed={(message) => toast.error(message)}
        />
      )}
      {jsonImportProgress && (
        <div
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-border bg-surface-elevated px-4 py-2 text-sm text-muted shadow-lg"
          role="status"
          aria-live="polite"
        >
          {jsonImportProgress}
        </div>
      )}
      {showAdd && collection && (
        <AddCardsModal
          collectionId={collection.collection_id}
          collectionSetNames={collectionSetNames}
          onClose={() => setShowAdd(false)}
          onAdded={onReload}
          onJsonImportStart={(groups) => void runJsonImport(groups)}
          onTcgplayerImportStart={(setName) => void runTcgplayerImport(setName)}
          onOptimisticCardAdd={applyOptimisticCatalogAdd}
          onOptimisticCardAddRevert={revertOptimisticCatalogAdd}
          onCardAddCommitted={commitOptimisticCatalogAdd}
        />
      )}
      {showOrder && collection && (
        <ReorderCollectionModal
          collectionName={collection.name}
          entries={orderedEntries}
          onClose={() => setShowOrder(false)}
          onApply={reorderEntries}
        />
      )}
      {showSettings && collection && (
        <CollectionSettingsModal
          collection={collection}
          entries={orderedEntries}
          onClose={() => setShowSettings(false)}
          onUpdated={setCollection}
          onSaved={() => onCollectionUpdated?.()}
          onSaveFailed={(previous) => {
            setCollection(previous);
          }}
          onDeleted={onCollectionDeleted}
        />
      )}
      <AlertDialog
        open={jsonImportUnresolved != null}
        title="Import finished with warnings"
        description={
          jsonImportUnresolved
            ? `Imported ${jsonImportUnresolved.imported} cards. ${jsonImportUnresolved.unresolved.length} without a matching English image:\n${jsonImportUnresolved.unresolved
                .map((u) => `• ${u.name} (${u.set}) — ${u.reason}`)
                .join("\n")}`
            : ""
        }
        onClose={() => setJsonImportUnresolved(null)}
      />
    </div>
  );
}
