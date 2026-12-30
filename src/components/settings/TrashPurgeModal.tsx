'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatRelativeTime } from '@/components/desk/pin-utils';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { restoreLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';

interface TrashEntry {
  entity: 'pins' | 'documents' | 'notes' | 'tasks';
  kindLabel: string;
  id: string;
  title: string;
  deletedAt: number;
}

export function TrashPurgeModal() {
  const { toast } = useToast();
  const [reviewOpen, setReviewOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  usePauseLenis(reviewOpen || confirmOpen);

  useEffect(() => {
    if (!reviewOpen && !confirmOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (confirmOpen) {
          setConfirmOpen(false);
        } else {
          setReviewOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reviewOpen, confirmOpen]);

  const deletedPins = useLiveQuery(
    () => db.pins.filter((item) => item.deletedAt !== null).toArray(),
    [],
    [],
  );
  const deletedDocs = useLiveQuery(
    () => db.documents.filter((item) => item.deletedAt !== null).toArray(),
    [],
    [],
  );
  const deletedNotes = useLiveQuery(
    () => db.notes.filter((item) => item.deletedAt !== null).toArray(),
    [],
    [],
  );
  const deletedTasks = useLiveQuery(
    () => db.tasks.filter((item) => item.deletedAt !== null).toArray(),
    [],
    [],
  );

  const trashItems = useMemo<TrashEntry[]>(() => {
    const rows: TrashEntry[] = [
      ...deletedPins.map((row) => ({
        entity: 'pins' as const,
        kindLabel: 'Pin',
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt ?? 0,
      })),
      ...deletedDocs.map((row) => ({
        entity: 'documents' as const,
        kindLabel: 'Book',
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt ?? 0,
      })),
      ...deletedNotes.map((row) => ({
        entity: 'notes' as const,
        kindLabel: 'Note',
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt ?? 0,
      })),
      ...deletedTasks.map((row) => ({
        entity: 'tasks' as const,
        kindLabel: 'Task',
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt ?? 0,
      })),
    ];
    return rows.sort((a, b) => b.deletedAt - a.deletedAt);
  }, [deletedPins, deletedDocs, deletedNotes, deletedTasks]);

  async function handleRestore(entry: TrashEntry) {
    await restoreLocal(entry.entity, entry.id);
    toast({
      message: `Restored "${entry.title}".`,
      durationMs: 3000,
    });
  }

  async function handlePurgeAll() {
    const count = trashItems.length;
    await db.transaction(
      'rw',
      [db.pins, db.documents, db.documentChapters, db.notes, db.tasks],
      async () => {
        if (deletedPins.length > 0) {
          await db.pins.bulkDelete(deletedPins.map((item) => item.id));
        }
        if (deletedDocs.length > 0) {
          const docIds = deletedDocs.map((item) => item.id);
          await db.documentChapters.where('documentId').anyOf(docIds).delete();
          await db.documents.bulkDelete(docIds);
        }
        if (deletedNotes.length > 0) {
          await db.notes.bulkDelete(deletedNotes.map((item) => item.id));
        }
        if (deletedTasks.length > 0) {
          await db.tasks.bulkDelete(deletedTasks.map((item) => item.id));
        }
      },
    );

    setConfirmOpen(false);
    setReviewOpen(false);
    toast({
      message: `Deleted ${count} ${count === 1 ? 'item' : 'items'} permanently.`,
      durationMs: 3500,
    });
  }

  return (
    <div id="trash" className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5">
      <div className="min-w-0 space-y-0.5">
        <span className="font-pixel block text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          TRASH
        </span>
        <p className="tnum font-mono text-[12px] text-[var(--ink-secondary)]">
          {trashItems.length === 0
            ? 'Trash is empty'
            : `${trashItems.length} ${trashItems.length === 1 ? 'item' : 'items'} in trash`}
        </p>
      </div>

      <div className="flex items-center gap-1.5">
        {trashItems.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setReviewOpen(true)}
              className="h-7 cursor-pointer rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
            >
              Review
            </button>
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-transparent px-2.5 text-[12px] font-medium text-[var(--state-danger)] transition-colors duration-150 hover:border-[rgba(232,131,131,0.35)] hover:bg-[var(--state-danger-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
            >
              <Trash2 size={12.5} strokeWidth={1.75} aria-hidden="true" />
              <span>Empty trash</span>
            </button>
          </>
        ) : null}
      </div>

      {reviewOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-trash-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(0,0,0,0.72)] p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setReviewOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[460px] space-y-3 rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-5 shadow-[0_20px_48px_rgba(0,0,0,0.78)] backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="review-trash-title"
                className="tnum text-[15px] font-semibold text-[var(--ink-primary)]"
              >
                Recently deleted ({trashItems.length})
              </h3>
              <button
                type="button"
                aria-label="Close trash review"
                onClick={() => setReviewOpen(false)}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
              >
                <X size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {trashItems.length === 0 ? (
              <p className="py-4 text-[13px] text-[var(--ink-muted)]">
                Trash is empty.
              </p>
            ) : (
              <TooltipGroup>
                <GlideHighlightList
                  data-lenis-prevent
                  glideRadius="5px"
                  className="max-h-[280px] overflow-y-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1"
                >
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {trashItems.map((entry) => (
                      <li
                        key={`${entry.entity}:${entry.id}`}
                        data-glide-item
                        className="relative z-[1] flex items-center justify-between gap-3 rounded-[5px] px-2.5 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-[var(--ink-primary)]">
                            {entry.title}
                          </p>
                          <p className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                            {entry.kindLabel} · {formatRelativeTime(entry.deletedAt)}
                          </p>
                        </div>

                        <AppTooltip content="Restore item">
                          <button
                            type="button"
                            aria-label={`Restore ${entry.title}`}
                            onClick={() => void handleRestore(entry)}
                            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.96]"
                          >
                            <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        </AppTooltip>
                      </li>
                    ))}
                  </ul>
                </GlideHighlightList>
              </TooltipGroup>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              {trashItems.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setConfirmOpen(true)}
                  className="h-8 cursor-pointer rounded-[7px] border border-[rgba(232,131,131,0.35)] bg-[var(--state-danger-bg)] px-3 text-[12.5px] font-medium text-[var(--state-danger)] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                >
                  Empty trash
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setReviewOpen(false)}
                className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-trash-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(0,0,0,0.72)] p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setConfirmOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] space-y-4 rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-6 shadow-[0_20px_48px_rgba(0,0,0,0.78)] backdrop-blur-xl">
            <div className="space-y-2">
              <h3
                id="purge-trash-title"
                className="tnum text-[16px] font-semibold text-[var(--ink-primary)]"
              >
                Delete {trashItems.length}{' '}
                {trashItems.length === 1 ? 'item' : 'items'} permanently?
              </h3>
              <p className="text-[13.5px] leading-[1.5] text-[var(--ink-secondary)]">
                This removes the selected items from local storage immediately.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handlePurgeAll()}
                className="h-8 cursor-pointer rounded-[7px] bg-[var(--state-danger)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                Delete permanently
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
