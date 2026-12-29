'use client';

import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { COVER_ACCENTS, COVER_ACCENT_HEX } from '@/lib/import/sanitize';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';
import { mutateLocal } from '@/lib/db/mutations';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import type { LibraryItem } from '@/lib/types';

export interface EditBookPopoverProps {
  doc: LibraryItem;
  onClose: () => void;
  onSaved?: (updated: LibraryItem) => void;
}

export function EditBookPopover({ doc, onClose, onSaved }: EditBookPopoverProps) {
  usePauseLenis(true);
  const [title, setTitle] = useState(doc.title);
  const [author, setAuthor] = useState(doc.author ?? '');
  const [tagsText, setTagsText] = useState(doc.tags.join(', '));
  const [coverAccent, setCoverAccent] = useState(doc.coverAccent || 'indigo');
  const [error, setError] = useState<string | null>(null);

  useHotkey('esc', onClose, { allowInInput: true });

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a book title.');
      return;
    }

    const tags = Array.from(
      new Set(
        tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ).slice(0, 32);

    const updated = await mutateLocal('documents', doc.id, (prev, now) => {
      if (!prev) return doc;
      return {
        ...prev,
        title: cleanTitle.slice(0, 300),
        author: author.trim() || null,
        tags,
        coverAccent,
        updatedAt: now,
      };
    });

    onSaved?.(updated);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[rgba(16,20,29,0.72)] p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit book details"
        className="popover w-full max-w-[400px] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-5 shadow-[0_20px_48px_rgba(4,7,13,0.6)]"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
            Edit details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <div>
            <label
              htmlFor="edit-book-title"
              className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              Title
            </label>
            <input
              id="edit-book-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              autoFocus
              className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13.5px] text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            />
            {error ? (
              <p className="mt-1 text-[12px] text-[var(--state-danger)]">{error}</p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="edit-book-author"
              className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              Author
            </label>
            <input
              id="edit-book-author"
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Optional"
              className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            />
          </div>

          <div>
            <label
              htmlFor="edit-book-tags"
              className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              Tags
            </label>
            <input
              id="edit-book-tags"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="fiction, essay, reference"
              className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--ink-secondary)]">
              Cover color
            </span>
            <div className="flex items-center gap-2">
              {COVER_ACCENTS.map((accent) => {
                const selected = coverAccent === accent;
                return (
                  <button
                    key={accent}
                    type="button"
                    onClick={() => setCoverAccent(accent)}
                    aria-label={COVER_ACCENT_HEX[accent].label}
                    title={COVER_ACCENT_HEX[accent].label}
                    style={{ backgroundColor: COVER_ACCENT_HEX[accent].body }}
                    className={`h-7 w-7 rounded-md border transition-transform duration-150 hover:scale-105 ${
                      selected
                        ? 'scale-105 border-[var(--accent-lamp)] ring-2 ring-[rgba(239,184,104,0.35)]'
                        : 'border-[rgba(255,255,255,0.12)]'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              Save changes
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
