import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CoverImageField } from "@/components/ui/CoverImageField";
import { clampCollectionDescription, MAX_COLLECTION_DESCRIPTION_LENGTH } from "@/lib/collection-limits";
import { buildCollectionSetCountDescription } from "@/lib/collection-entry-search";
import { deleteCollectionById } from "@/lib/api/collections";
import { COVER_IMAGE_BG } from "@/lib/images";
import { createClient } from "@/lib/supabase/client";
import type { CollectionEntryWithCard, CollectionProgressSummary } from "@/lib/types";
import { useDismissableBackdrop } from "@/lib/useDismissableBackdrop";
import { useNavigate } from "react-router-dom";
import { getErrorMessage } from "@/lib/error-message";
import { useState } from "react";
import { toast } from "sonner";

export function CollectionSettingsModal({
  collection,
  entries,
  onClose,
  onUpdated,
  onSaved,
  onSaveFailed,
  onDeleted,
}: {
  collection: CollectionProgressSummary;
  entries: CollectionEntryWithCard[];
  onClose: () => void;
  onUpdated: (c: CollectionProgressSummary) => void;
  onSaved?: () => void;
  onSaveFailed?: (previous: CollectionProgressSummary, message: string) => void;
  onDeleted?: () => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description ?? "");
  const [binderStartsEven, setBinderStartsEven] = useState(
    () => collection.binder_starts_even ?? false,
  );
  const [coverUploading, setCoverUploading] = useState(false);
  const [pendingCover, setPendingCover] = useState<File | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  function saveAndClose(e?: { preventDefault?: () => void }) {
    e?.preventDefault?.();
    if (collection.collection_id.startsWith("demo-")) {
      onClose();
      return;
    }
    if (coverUploading) return;

    const trimmedName = name.trim();
    const trimmedDescription = clampCollectionDescription(description.trim()) || null;
    const unchanged =
      trimmedName === collection.name &&
      trimmedDescription === (collection.description ?? null) &&
      binderStartsEven === (collection.binder_starts_even ?? false);

    if (unchanged) {
      onClose();
      return;
    }

    const optimistic: CollectionProgressSummary = {
      ...collection,
      name: trimmedName,
      description: trimmedDescription,
      binder_starts_even: binderStartsEven,
    };
    const previous = collection;
    onUpdated(optimistic);
    onClose();

    const supabase = createClient();
    void supabase
      .from("collections")
      .update({
        name: trimmedName,
        description: trimmedDescription,
        binder_starts_even: binderStartsEven,
      })
      .eq("id", collection.collection_id)
      .select("*")
      .single()
      .then(({ data, error }) => {
        if (error) {
          toast.error(getErrorMessage(error, "Could not save settings"));
          onSaveFailed?.(previous, error.message);
          return;
        }
        if (data) {
          onUpdated({
            ...optimistic,
            name: data.name,
            description: data.description,
            binder_starts_even: data.binder_starts_even ?? false,
          });
        }
        onSaved?.();
      });
  }

  async function uploadCover(file: File | null) {
    if (!file || collection.collection_id.startsWith("demo-")) return;
    setCoverUploading(true);
    setPendingCover(file);
    try {
      const supabase = createClient();
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) {
        toast.error("Sign in to upload a cover image");
        return;
      }
      const path = `${userData.user.id}/${collection.collection_id}-${file.name}`;
      const buf = await file.arrayBuffer();
      const { error: uploadError } = await supabase.storage
        .from("collection-covers")
        .upload(path, buf, { upsert: true });
      if (uploadError) {
        toast.error(getErrorMessage(uploadError, "Cover upload failed"));
        return;
      }
      const { data, error: updateError } = await supabase
        .from("collections")
        .update({ cover_image_path: path })
        .eq("id", collection.collection_id)
        .select("*")
        .single();
      if (updateError) {
        toast.error(getErrorMessage(updateError, "Could not save cover image"));
        return;
      }
      if (data) {
        onUpdated({ ...collection, cover_image_path: data.cover_image_path });
        onSaved?.();
      }
    } finally {
      setCoverUploading(false);
      setPendingCover(null);
    }
  }

  async function deleteCollection() {
    setDeleting(true);
    try {
      await deleteCollectionById(collection.collection_id);
      setShowDeleteConfirm(false);
      onDeleted?.();
      navigate("/");
    } catch (e) {
      toast.error(getErrorMessage(e, "Could not delete collection"));
    } finally {
      setDeleting(false);
    }
  }

  function requestClose() {
    saveAndClose();
  }

  const { onBackdropMouseDown, onBackdropClick, onPanelMouseDown } =
    useDismissableBackdrop(requestClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="presentation"
      onMouseDown={onBackdropMouseDown}
      onClick={onBackdropClick}
    >
      <form
        onSubmit={(e) => saveAndClose(e)}
        onMouseDown={onPanelMouseDown}
        className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl border border-border bg-surface-elevated p-6"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold">Collection settings</h2>
          <button
            type="button"
            className="btn-ghost py-1 text-lg leading-none"
            aria-label="Save and close"
            disabled={coverUploading}
            onClick={() => saveAndClose()}
          >
            ×
          </button>
        </div>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} required />
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted">Description</span>
            <button
              type="button"
              className="cursor-pointer rounded border border-border px-4 py-1.5 text-sm leading-tight text-foreground transition hover:border-accent/50 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={entries.length === 0}
              onClick={() =>
                setDescription(
                  clampCollectionDescription(buildCollectionSetCountDescription(entries)),
                )
              }
            >
              Auto
            </button>
          </div>
          <textarea
            className="input min-h-[120px]"
            placeholder={`Max ${MAX_COLLECTION_DESCRIPTION_LENGTH} characters`}
            value={description}
            maxLength={MAX_COLLECTION_DESCRIPTION_LENGTH}
            onChange={(e) => setDescription(clampCollectionDescription(e.target.value))}
          />
        </div>
        <CoverImageField
          existingCoverPath={collection.cover_image_path}
          previewBackground={COVER_IMAGE_BG}
          file={pendingCover}
          disabled={coverUploading || collection.collection_id.startsWith("demo-")}
          onFileChange={(f) => {
            if (!f) {
              setPendingCover(null);
              return;
            }
            void uploadCover(f);
          }}
        />
        {coverUploading && <p className="text-xs text-muted">Uploading cover…</p>}
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0 rounded border border-border bg-surface accent-accent"
            checked={binderStartsEven}
            onChange={(e) => setBinderStartsEven(e.target.checked)}
            disabled={collection.collection_id.startsWith("demo-")}
          />
          Collection starts on even page
        </label>


        <div className="flex flex-wrap justify-between gap-2">
          <button
            type="button"
            className="btn-ghost text-red-400"
            disabled={collection.collection_id.startsWith("demo-") || deleting || showDeleteConfirm}
            onClick={() => setShowDeleteConfirm(true)}
          >
            Delete collection
          </button>
          <button type="submit" className="btn-primary" disabled={coverUploading}>
            Save
          </button>
        </div>
      </form>

      <ConfirmDialog
        open={showDeleteConfirm}
        title="Delete collection?"
        description={`“${name.trim() || collection.name}” and all cards in this list will be removed. This can’t be undone.`}
        loading={deleting}
        onCancel={() => {
          if (!deleting) setShowDeleteConfirm(false);
        }}
        onConfirm={() => void deleteCollection()}
      />
    </div>
  );
}
