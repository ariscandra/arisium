'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatRelativeTime } from '@/components/desk/pin-utils';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';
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
  const [confirmOpen, setConfirmOpen] = useState(false);
  usePauseLenis(confirmOpen);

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
    toast({
      message: `Deleted ${count} ${count === 1 ? 'item' : 'items'} permanently.`,
      durationMs: 3500,
    });
  }

  return (
    <section
      id="trash"
      className="space-y-4 rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-6 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
            RECENTLY DELETED
          </h2>
          <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
            {trashItems.length}
          </span>
        </div>

        {trashItems.length > 0 ? (
          <button
            type="button"
            onClick={() => setConfirmOpen(true)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-transparent px-3 text-[13px] font-medium text-[var(--state-danger)] transition-colors duration-150 hover:bg-[var(--state-danger-bg)] active:scale-[0.97]"
          >
            <Trash2 size={13.5} strokeWidth={1.75} aria-hidden="true" />
            <span>Empty trash permanently</span>
          </button>
        ) : null}
      </div>

      {trashItems.length === 0 ? (
        <p className="text-[13.5px] text-[var(--ink-muted)]">Trash is empty.</p>
      ) : (
        <ul
          data-lenis-prevent
          className="max-h-[260px] divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)]"
        >
          {trashItems.map((entry) => (
            <li
              key={`${entry.entity}:${entry.id}`}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-medium text-[var(--ink-primary)]">
                  {entry.title}
                </p>
                <p className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                  {entry.kindLabel} · {formatRelativeTime(entry.deletedAt)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleRestore(entry)}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
              >
                <RotateCcw size={12.5} strokeWidth={1.75} aria-hidden="true" />
                <span>Restore</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {confirmOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="purge-trash-title"
          className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(8,10,16,0.72)] p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setConfirmOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[420px] space-y-4 rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-6 shadow-[0_20px_48px_rgba(4,7,13,0.65)]">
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
                className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handlePurgeAll()}
                className="h-8 cursor-pointer rounded-[7px] bg-[var(--state-danger)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-opacity duration-150 hover:opacity-90 active:scale-[0.97]"
              >
                Delete permanently
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
