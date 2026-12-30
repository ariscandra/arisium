'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import {
  DEFAULT_SHELL_COLOR,
  OLED_SHELL_SWATCHES,
  getLegacyAccentForShell,
  normalizeHexColor,
  resolvePinShellValue,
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
  shellColor: string | null;
  description: string | null;
}

export interface PinFormPopoverProps {
  open: boolean;
  editingPin: PinnedSite | null;
  initialCategory?: PinCategory;
  focusHexOnOpen?: boolean;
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
  focusHexOnOpen = false,
  onClose,
  onSubmit,
}: PinFormPopoverProps) {
  if (!open) return null;

  return (
    <PinFormDialog
      key={`${editingPin?.id ?? `new-${initialCategory}`}-${focusHexOnOpen ? 'hex' : 'url'}`}
      editingPin={editingPin}
      initialCategory={initialCategory}
      focusHexOnOpen={focusHexOnOpen}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

function PinFormDialog({
  editingPin,
  initialCategory,
  focusHexOnOpen,
  onClose,
  onSubmit,
}: Omit<PinFormPopoverProps, 'open'> & {
  initialCategory: PinCategory;
  focusHexOnOpen: boolean;
}) {
  usePauseLenis(true);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);

  const initialResolved = editingPin
    ? resolvePinShellValue(editingPin.shellColor, editingPin.accentColor)
    : resolvePinShellValue(
        initialCategory === 'dle' ? DEFAULT_SHELL_COLOR : 'obsidian',
      );
  const initialShellValue =
    initialResolved.id === 'custom' ? initialResolved.fill : initialResolved.id;

  const [url, setUrl] = useState(() => editingPin?.url ?? '');
  const [title, setTitle] = useState(() => editingPin?.title ?? '');
  const [titleTouched, setTitleTouched] = useState(() => Boolean(editingPin));
  const [category, setCategory] = useState<PinCategory>(() => {
    const base = editingPin ? editingPin.category : initialCategory;
    return base === 'other' ? 'daily' : base;
  });
  const [shellColor, setShellColor] = useState<string>(initialShellValue);
  const [hexInput, setHexInput] = useState<string>(initialResolved.fill);
  const [hexError, setHexError] = useState<string | null>(null);
  const [description, setDescription] = useState(
    () => editingPin?.description ?? '',
  );
  const [urlError, setUrlError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (focusHexOnOpen) {
        hexInputRef.current?.focus();
        hexInputRef.current?.select();
      } else {
        urlInputRef.current?.focus();
      }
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
  }, [focusHexOnOpen, onClose]);

  const preview = resolvePinShellValue(shellColor, editingPin?.accentColor);

  const handleSelectSwatch = (swatchId: string, swatchFill: string) => {
    setShellColor(swatchId);
    setHexInput(swatchFill);
    setHexError(null);
  };

  const handleColorPickerChange = (rawHex: string) => {
    const normalized = normalizeHexColor(rawHex);
    if (!normalized) return;
    setShellColor(normalized);
    setHexInput(normalized);
    setHexError(null);
  };

  const handleHexInputChange = (raw: string) => {
    setHexInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setHexError('Enter a 6-digit hex color like #3B5B6E.');
      return;
    }
    const normalized = normalizeHexColor(trimmed);
    if (normalized) {
      setShellColor(normalized);
      setHexError(null);
    } else {
      setHexError('Enter a 6-digit hex color like #3B5B6E.');
    }
  };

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
    if (hexError) {
      hasError = true;
    }
    if (hasError) return;

    const normalizedHex = normalizeHexColor(hexInput);
    const finalShell =
      OLED_SHELL_SWATCHES.some((s) => s.id === shellColor)
        ? shellColor
        : (normalizedHex ?? shellColor);

    const legacyAccent = getLegacyAccentForShell(
      finalShell,
      editingPin?.accentColor ?? 'indigo',
    );

    onSubmit(
      {
        url: trimmedUrl,
        title: trimmedTitle,
        category,
        accentColor: legacyAccent,
        shellColor: finalShell,
        description: description.trim() || null,
      },
      editingPin,
    );
    onClose();
  };

  const visualLabel =
    visualTypeForCategory(category) === 'cartridge' ? 'cartridge' : 'folder';

  const swatchLabel =
    OLED_SHELL_SWATCHES.find((s) => s.id === shellColor)?.label ?? preview.fill;

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-start justify-center bg-[rgba(0,0,0,0.72)] pt-[10vh] backdrop-blur-[2px]"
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
        className="popover w-[min(420px,calc(100vw-32px))] rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-5 shadow-[0_20px_48px_rgba(0,0,0,0.72)]"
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
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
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
                    className={`h-7 cursor-pointer rounded-[6px] text-[12.5px] font-medium transition-colors duration-150 active:scale-[0.97] ${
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

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                Shell color
              </span>
              <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                {swatchLabel}
              </span>
            </div>

            <div className="grid grid-cols-5 gap-2 sm:grid-cols-10 sm:gap-1.5">
              {OLED_SHELL_SWATCHES.map((swatch) => {
                const active = shellColor === swatch.id;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={swatch.label}
                    aria-pressed={active}
                    title={swatch.label}
                    onClick={() => handleSelectSwatch(swatch.id, swatch.fill)}
                    style={{
                      backgroundColor: swatch.fill,
                      borderColor: active ? 'var(--accent-lamp)' : swatch.rim,
                    }}
                    className={`h-7 w-7 cursor-pointer rounded-full border transition-transform duration-150 active:scale-[0.94] ${
                      active
                        ? 'scale-105 ring-2 ring-[var(--accent-lamp)] ring-offset-2 ring-offset-[var(--bg-elevated)]'
                        : 'hover:scale-105'
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <label
                htmlFor="pin-color-picker"
                className="relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[6px] border"
                style={{
                  backgroundColor: preview.fill,
                  borderColor: preview.rim,
                }}
                title="Pick custom color"
              >
                <input
                  id="pin-color-picker"
                  type="color"
                  aria-label="Pick custom shell color"
                  value={preview.fill}
                  onChange={(event) => handleColorPickerChange(event.target.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>

              <input
                ref={hexInputRef}
                id="pin-hex-input"
                type="text"
                maxLength={7}
                spellCheck={false}
                autoComplete="off"
                aria-label="Custom hex color"
                aria-invalid={Boolean(hexError)}
                value={hexInput}
                onChange={(event) => handleHexInputChange(event.target.value)}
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
                  backgroundColor: preview.fill,
                  borderColor: preview.rim,
                  color: preview.inkOnShell,
                  boxShadow: `inset 0 -2px 0 ${preview.shadow}`,
                }}
                className="inline-flex h-8 min-w-0 flex-1 items-center justify-between gap-2 rounded-[6px] border px-2.5 text-[11.5px] font-medium"
                aria-label="Shell contrast preview"
              >
                <span className="truncate">Preview</span>
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: preview.ledWellBg }}
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                />
              </span>
            </div>

            {hexError ? (
              <p className="text-[12px] text-[var(--state-danger)]">{hexError}</p>
            ) : null}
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
              className="h-8 cursor-pointer rounded-[7px] border border-[var(--border-default)] bg-transparent px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 cursor-pointer rounded-[7px] bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              {editingPin ? 'Save changes' : 'Add pin'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
