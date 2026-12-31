'use client';

import { useState, type FormEvent } from 'react';
import { Shuffle, X } from 'lucide-react';
import { ModalPortal } from '@/components/ui/ModalPortal';
import { isValidHexColor, normalizeHexColor } from '@/lib/color-utils';
import { mutateLocal } from '@/lib/db/mutations';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import {
  COVER_ACCENTS,
  COVER_PRESETS,
  isCoverPreset,
  pickRandomCoverAccent,
  resolveCoverStyle,
  type CoverAccent,
} from '@/lib/library/cover-utils';
import type { LibraryItem } from '@/lib/types';

export interface EditBookPopoverProps {
  doc: LibraryItem;
  onClose: () => void;
  onSaved?: (updated: LibraryItem) => void;
}

export function EditBookPopover({ doc, onClose, onSaved }: EditBookPopoverProps) {
  const initialAccent = doc.coverAccent?.trim() || 'indigo';
  const initialResolved = resolveCoverStyle(initialAccent);

  const [title, setTitle] = useState(doc.title);
  const [author, setAuthor] = useState(doc.author ?? '');
  const [tagsText, setTagsText] = useState(doc.tags.join(', '));
  const [coverAccent, setCoverAccent] = useState(initialAccent);
  const [hexInput, setHexInput] = useState(initialResolved.body);
  const [hexError, setHexError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useHotkey('esc', onClose, { allowInInput: true });

  const preview = resolveCoverStyle(coverAccent);

  const handleSelectPreset = (accent: CoverAccent) => {
    setCoverAccent(accent);
    setHexInput(COVER_PRESETS[accent].body);
    setHexError(null);
  };

  const handleColorPickerChange = (rawHex: string) => {
    const normalized = normalizeHexColor(rawHex);
    if (!normalized) return;
    setCoverAccent(normalized);
    setHexInput(normalized);
    setHexError(null);
  };

  const handleHexInputChange = (rawValue: string) => {
    setHexInput(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) {
      setHexError('Enter a 6-digit hex color like #3B5B6E.');
      return;
    }
    const normalized = normalizeHexColor(trimmed);
    if (normalized) {
      setCoverAccent(normalized);
      setHexError(null);
    } else {
      setHexError('Enter a 6-digit hex color like #3B5B6E.');
    }
  };

  const handleRandomize = () => {
    const next = pickRandomCoverAccent([coverAccent]);
    handleSelectPreset(next);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a book title.');
      return;
    }

    if (hexError) {
      return;
    }

    let finalCover = coverAccent.trim();
    if (!isCoverPreset(finalCover.toLowerCase())) {
      const normalized = normalizeHexColor(finalCover);
      if (!normalized || !isValidHexColor(normalized)) {
        setHexError('Enter a 6-digit hex color like #3B5B6E.');
        return;
      }
      finalCover = normalized;
    } else {
      finalCover = finalCover.toLowerCase();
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
        coverAccent: finalCover,
        updatedAt: now,
      };
    });

    onSaved?.(updated);
    onClose();
  };

  return (
    <ModalPortal open>
      <div
        className="fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[var(--bg-modal-scrim)] p-4"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit book details"
        className="popover w-full max-w-[432px] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-5 shadow-[0_20px_48px_rgba(4,7,13,0.6)]"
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

          <div className="space-y-2">
            <span className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              Cover color
            </span>
            <div className="grid w-fit grid-cols-7 gap-2">
              {COVER_ACCENTS.map((accent) => {
                const preset = COVER_PRESETS[accent];
                const selected = coverAccent.toLowerCase() === accent;
                return (
                  <button
                    key={accent}
                    type="button"
                    onClick={() => handleSelectPreset(accent)}
                    aria-label={preset.label}
                    aria-pressed={selected}
                    title={preset.label}
                    style={{ backgroundColor: preset.body }}
                    className={`h-7 w-7 cursor-pointer rounded-md border transition-transform duration-150 hover:scale-105 active:scale-[0.94] ${
                      selected
                        ? 'scale-105 border-[var(--accent-lamp)] ring-2 ring-[var(--accent-lamp)] ring-offset-2 ring-offset-[var(--bg-elevated)]'
                        : 'border-[rgba(255,255,255,0.14)]'
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <label
                htmlFor="edit-book-color-picker"
                className="relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[6px] border"
                style={{
                  backgroundColor: preview.body,
                  borderColor: preview.rim,
                }}
                title="Pick custom color"
              >
                <input
                  id="edit-book-color-picker"
                  type="color"
                  aria-label="Pick custom cover color"
                  value={preview.body}
                  onChange={(e) => handleColorPickerChange(e.target.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>

              <input
                id="edit-book-hex-input"
                type="text"
                maxLength={7}
                spellCheck={false}
                autoComplete="off"
                aria-label="Custom cover hex color"
                aria-invalid={Boolean(hexError)}
                value={hexInput}
                onChange={(e) => handleHexInputChange(e.target.value)}
                onBlur={() => {
                  const normalized = normalizeHexColor(hexInput);
                  if (normalized) {
                    setHexInput(normalized);
                    setHexError(null);
                  }
                }}
                placeholder="#3B5B6E"
                className="tnum h-8 w-[108px] rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5 font-mono text-[12px] text-[var(--ink-primary)] uppercase placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
              />

              <span
                style={{
                  backgroundColor: preview.body,
                  borderColor: preview.rim,
                  color: preview.inkPrimary,
                }}
                className="relative inline-flex h-8 min-w-0 flex-1 items-center overflow-hidden rounded-[6px] border pr-2 pl-4 text-[11.5px] font-medium"
                aria-label="Cover contrast preview"
              >
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: preview.spine }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-[10px] border-r border-[rgba(255,255,255,0.12)]"
                />
                <span className="truncate">Preview</span>
              </span>

              <button
                type="button"
                onClick={handleRandomize}
                aria-label="Randomize cover color"
                title="Randomize cover color"
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.95]"
              >
                <Shuffle size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            {hexError ? (
              <p className="text-[12px] text-[var(--state-danger)]">{hexError}</p>
            ) : null}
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
    </ModalPortal>
  );
}
