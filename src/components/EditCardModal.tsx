import { ManualCardFormFields } from "@/components/ManualCardFormFields";
import { updateCardDisplay, uploadCardDisplayImage } from "@/lib/api/cards";
import { cardImageSrc } from "@/lib/images";
import { getErrorMessage } from "@/lib/error-message";
import { useDismissableBackdrop } from "@/lib/useDismissableBackdrop";
import { toast } from "sonner";
import type { CollectionEntryWithCard } from "@/lib/types";
import { useMemo, useRef, useState, type FormEvent } from "react";

type EditPriceCurrency = "eur" | "usd";

function storedEur(card: CollectionEntryWithCard["card"]): number | null {
  const v = card.cardmarket_eur;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function storedUsd(card: CollectionEntryWithCard["card"]): number | null {
  const v = card.tcgplayer_usd;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function initialPriceState(card: CollectionEntryWithCard["card"]) {
  const eur = storedEur(card);
  const usd = storedUsd(card);
  if (eur != null) {
    return { currency: "eur" as EditPriceCurrency, amount: String(eur) };
  }
  if (usd != null) {
    return { currency: "usd" as EditPriceCurrency, amount: String(usd) };
  }
  return { currency: "eur" as EditPriceCurrency, amount: "" };
}

function parsePricePatch(
  currency: EditPriceCurrency,
  amountInput: string,
): { cardmarket_eur?: number | null; tcgplayer_usd?: number | null } {
  const trimmed = amountInput.trim();
  if (!trimmed) {
    return currency === "eur"
      ? { cardmarket_eur: null }
      : { tcgplayer_usd: null };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Enter a valid price greater than 0, or leave empty to clear");
  }
  if (currency === "eur") {
    return { cardmarket_eur: value, tcgplayer_usd: null };
  }
  return { cardmarket_eur: null, tcgplayer_usd: value };
}

export function EditCardModal({
  entry,
  collectionSetNames = [],
  onClose,
  onSaved,
  onImageUploadFailed,
}: {
  entry: CollectionEntryWithCard;
  collectionSetNames?: string[];
  onClose: () => void;
  onSaved: (updated: CollectionEntryWithCard["card"]) => void;
  onImageUploadFailed?: (message: string) => void;
}) {
  const [cardName, setCardName] = useState(entry.card.name);
  const [setLabel, setSetLabel] = useState(entry.card.set?.name?.trim() ?? "");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const initialPrice = useMemo(() => initialPriceState(entry.card), [entry.card]);
  const [priceCurrency, setPriceCurrency] = useState<EditPriceCurrency>(
    initialPrice.currency,
  );
  const [priceAmount, setPriceAmount] = useState(initialPrice.amount);
  const canPickPriceCurrency =
    storedEur(entry.card) == null && storedUsd(entry.card) == null;
  const [saving, setSaving] = useState(false);
  const imageBeforeEditRef = useRef({
    image_path: entry.card.image_path,
    image_url: entry.card.image_url,
  });

  const initialPreviewUrl = useMemo(
    () => cardImageSrc(entry.card.image_path, entry.card.image_url),
    [entry.card.image_path, entry.card.image_url],
  );

  const imagePreviewUrl = initialPreviewUrl ?? null;

  async function save(e?: FormEvent) {
    e?.preventDefault?.();
    setSaving(true);
    const pendingFile = imageFile;
    try {
      const pricePatch = parsePricePatch(priceCurrency, priceAmount);
      const card = await updateCardDisplay({
        cardId: entry.card_id,
        language: entry.card.language,
        name: cardName,
        setName: setLabel,
        clearImage: false,
        ...pricePatch,
      });

      const saved: CollectionEntryWithCard["card"] = {
        id: card.id,
        source_id: card.source_id,
        external_id: card.external_id,
        tcgdex_id: card.tcgdex_id,
        cardmarket_eur: card.cardmarket_eur,
        tcgplayer_usd: card.tcgplayer_usd,
        prices_fetched_at: card.prices_fetched_at,
        set_id: card.set_id,
        name: card.name,
        language: card.language,
        image_path: card.image_path,
        image_url: card.image_url,
        attrs: card.attrs ?? {},
        set: card.set,
      };

      let optimisticBlobUrl: string | null = null;
      if (pendingFile) {
        optimisticBlobUrl = URL.createObjectURL(pendingFile);
        saved.image_path = null;
        saved.image_url = optimisticBlobUrl;
      }

      onSaved(saved);
      onClose();

      if (pendingFile) {
        void uploadCardDisplayImage(entry.card_id, pendingFile)
          .then((imagePath) => {
            if (optimisticBlobUrl) URL.revokeObjectURL(optimisticBlobUrl);
            onSaved({
              ...saved,
              image_path: imagePath,
              image_url: null,
            });
          })
          .catch((err) => {
            if (optimisticBlobUrl) URL.revokeObjectURL(optimisticBlobUrl);
            onSaved({
              ...saved,
              image_path: imageBeforeEditRef.current.image_path,
              image_url: imageBeforeEditRef.current.image_url,
            });
            onImageUploadFailed?.(getErrorMessage(err, "Photo upload failed"));
          });
      }
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not save"));
    } finally {
      setSaving(false);
    }
  }

  const { onBackdropMouseDown, onBackdropClick, onPanelMouseDown } = useDismissableBackdrop(onClose);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onMouseDown={onBackdropMouseDown}
      onClick={onBackdropClick}
    >
      <form
        onSubmit={(e) => void save(e)}
        onMouseDown={onPanelMouseDown}
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border bg-surface-elevated p-6"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">Edit card</h2>
          <button type="button" className="btn-ghost py-1" onClick={onClose} disabled={saving}>
            Close
          </button>
        </div>
        <div className="space-y-3">
          <ManualCardFormFields
            name={cardName}
            setName={setLabel}
            onNameChange={setCardName}
            onSetNameChange={setSetLabel}
            collectionSetNames={collectionSetNames}
            imageFile={imageFile}
            onImageFileChange={setImageFile}
            imagePreviewUrl={imagePreviewUrl}
            disabled={saving}
            nameAutoFocus
          />
          <div className="flex items-center gap-x-3">
            <span className="shrink-0 text-sm text-muted">Price</span>
            {canPickPriceCurrency ? (
              <div
                className="inline-flex shrink-0 rounded-full border border-border p-0.5"
                role="group"
                aria-label="Price currency"
              >
                {(["eur", "usd"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    disabled={saving}
                    className={`cursor-pointer rounded-full px-3 py-1 text-sm transition disabled:opacity-50 ${
                      priceCurrency === c
                        ? "bg-accent/15 text-foreground ring-1 ring-accent/40"
                        : "text-muted hover:text-foreground"
                    }`}
                    onClick={() => setPriceCurrency(c)}
                  >
                    {c === "eur" ? "Cardmarket" : "TCG"}
                  </button>
                ))}
              </div>
            ) : (
              <p className="shrink-0 text-sm text-muted">
                {priceCurrency === "eur" ? "Cardmarket" : "TCGplayer"}
              </p>
            )}
            <div className="flex min-w-0 flex-1 overflow-hidden rounded-lg border border-border bg-surface focus-within:border-accent">
              <span className="flex w-9 shrink-0 items-center justify-center border-r border-border text-sm text-muted">
                {priceCurrency === "eur" ? "€" : "$"}
              </span>
              <input
                className="min-w-0 flex-1 bg-transparent py-1.5 pl-3 pr-3 text-sm text-foreground tabular-nums focus:outline-none disabled:opacity-50"
                type="text"
                inputMode="decimal"
                value={priceAmount}
                disabled={saving}
                onChange={(ev) => setPriceAmount(ev.target.value)}
              />
            </div>
          </div>
        </div>
        <button type="submit" className="btn-primary w-full" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </form>
    </div>
  );
}
