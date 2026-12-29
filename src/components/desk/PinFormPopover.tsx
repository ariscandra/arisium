'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_SHELL_COLOR,
  SHELL_SWATCHES,
  suggestTitleFromUrl,
  visualTypeForCategory,
} from '@/components/desk/pin-utils';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import type { PinCategory, PinnedSite } from '@/lib/types';

export interface PinFormValues {
  url: string;
  title: string;
  category: PinCategory;
  accentColor: string;
  description: string | null;
}

export interface PinFormPopoverProps {
  open: boolean;
  editingPin: PinnedSite | null;
  initialCategory?: PinCategory;
  onClose: () => void;
  onSubmit: (values: PinFormValues, editingPin: PinnedSite | null) => void;
}

const SECTION_OPTIONS: Array<{
  category: PinCategory;
  label: string;
}> = [
  { category: 'dle', label: 'Daily game' },
  { category: 'academic', label: 'Academic' },
  { category: 'daily', label: 'Daily site' },
];

export function PinFormPopover({
  open,
  editingPin,
  initialCategory = 'dle',
  onClose,
  onSubmit,
}: PinFormPopoverProps) {
  if (!open) return null;

  return (
    <PinFormDialog
      key={editingPin?.id ?? `new-${initialCategory}`}
      editingPin={editingPin}
      initialCategory={initialCategory}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

function PinFormDialog({
  editingPin,
  initialCategory,
  onClose,
  onSubmit,
}: Omit<PinFormPopoverProps, 'open'> & { initialCategory: PinCategory }) {
  usePauseLenis(true);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(() => editingPin?.url ?? '');
  const [title, setTitle] = useState(() => editingPin?.title ?? '');
  const [titleTouched, setTitleTouched] = useState(() => Boolean(editingPin));
  const [category, setCategory] = useState<PinCategory>(() => {
    const base = editingPin ? editingPin.category : initialCategory;
    return base === 'other' ? 'daily' : base;
  });
  const [accentColor, setAccentColor] = useState<string>(
    () => editingPin?.accentColor || DEFAULT_SHELL_COLOR,
  );
  const [description, setDescription] = useState(
    () => editingPin?.description ?? '',
  );
  const [urlError, setUrlError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      urlInputRef.current?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);
    if (urlError) setUrlError(null);
    if (!titleTouched && nextUrl.trim().length > 0) {
      const suggestion = suggestTitleFromUrl(nextUrl.trim());
      if (suggestion) {
        setTitle(suggestion);
      }
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedUrl = url.trim();
    const trimmedTitle = title.trim();

    let hasError = false;
    if (!isSafeHttpUrl(trimmedUrl)) {
      setUrlError('Enter a full URL starting with https://');
      hasError = true;
    }
    if (!trimmedTitle) {
      setTitleError('Enter a title for this pin.');
      hasError = true;
    }
    if (hasError) return;

    onSubmit(
      {
        url: trimmedUrl,
        title: trimmedTitle,
        category,
        accentColor,
        description: description.trim() || null,
      },
      editingPin,
    );
    onClose();
  };

  const visualLabel =
    visualTypeForCategory(category) === 'cartridge' ? 'cartridge' : 'folder';

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-start justify-center bg-[rgba(10,13,20,0.62)] pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pin-form-title"
        className="popover w-[min(400px,calc(100vw-32px))] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-5 shadow-[0_20px_48px_rgba(4,7,13,0.65)]"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2
            id="pin-form-title"
            className="text-[16px] leading-[1.35] font-semibold tracking-[-0.008em] text-[var(--ink-primary)]"
          >
            {editingPin ? 'Edit pin' : 'Pin website'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pin form"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div className="space-y-1">
            <label
              htmlFor="pin-url-input"
              className="block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              URL
            </label>
            <input
              ref={urlInputRef}
              id="pin-url-input"
              type="url"
              value={url}
              onChange={(event) => handleUrlChange(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text').trim();
                if (!titleTouched && pasted) {
                  const suggestion = suggestTitleFromUrl(pasted);
                  if (suggestion) {
                    setTitle(suggestion);
                  }
                }
              }}
              placeholder="https://wordle.nytimes.com"
              className="h-9 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
            />
            {urlError ? (
              <p className="text-[12px] text-[var(--state-danger)]">{urlError}</p>
            ) : null}
          </div>

          <div className="space-y-1">
            <label
              htmlFor="pin-title-input"
              className="block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              Title
            </label>
            <input
              id="pin-title-input"
              type="text"
              value={title}
              onChange={(event) => {
                setTitleTouched(true);
                setTitle(event.target.value);
                if (titleError) setTitleError(null);
              }}
              placeholder="Wordle"
              className="h-9 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
            />
            {titleError ? (
              <p className="text-[12px] text-[var(--state-danger)]">{titleError}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              Section
            </span>
            <div
              role="group"
              aria-label="Pin section"
              className="grid grid-cols-3 gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-1"
            >
              {SECTION_OPTIONS.map((option) => {
                const active = category === option.category;
                return (
                  <button
                    key={option.category}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(option.category)}
                    className={`h-7 rounded-[6px] text-[12.5px] font-medium transition-colors duration-150 active:scale-[0.97] ${
                      active
                        ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-[inset_0_0_0_1px_var(--border-warm)]'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="text-[11.5px] text-[var(--ink-muted)]">
              Placed as a desk {visualLabel}.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[12px] font-medium text-[var(--ink-secondary)]">
              Shell color
            </span>
            <div className="flex items-center gap-2">
              {SHELL_SWATCHES.map((swatch) => {
                const active = accentColor === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={swatch.label}
                    aria-pressed={active}
                    title={swatch.label}
                    onClick={() => setAccentColor(swatch.id)}
                    style={{ backgroundColor: swatch.cssVar }}
                    className={`h-7 w-7 cursor-pointer rounded-full border transition-transform duration-150 active:scale-[0.94] ${
                      active
                        ? 'scale-105 border-[var(--accent-lamp)] ring-2 ring-[var(--accent-lamp)] ring-offset-2 ring-offset-[var(--bg-elevated)]'
                        : 'border-[rgba(255,255,255,0.18)] hover:scale-105'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="pin-note-input"
              className="block text-[12px] font-medium text-[var(--ink-secondary)]"
            >
              Note (optional)
            </label>
            <input
              id="pin-note-input"
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Short reminder or context"
              className="h-9 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 rounded-[7px] bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              {editingPin ? 'Save changes' : 'Add pin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
