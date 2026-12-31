'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { ClipboardPaste, Globe, Shuffle, Upload, X } from 'lucide-react';
import {
  getRecentCoverAccents,
  importFile,
  parsePasteImport,
  saveImportedBook,
  type ImportedBook,
} from '@/lib/import';
import { startBackgroundUrlImport } from '@/lib/import/background-import';
import {
  countWords,
  formatWordCount,
  renderMarkdownToSafeHtml,
} from '@/lib/import/sanitize';
import { isValidHexColor, normalizeHexColor } from '@/lib/color-utils';
import {
  COVER_ACCENTS,
  COVER_PRESETS,
  isCoverPreset,
  pickRandomCoverAccent,
  resolveCoverStyle,
  type CoverAccent,
} from '@/lib/library/cover-utils';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import { ModalPortal } from '@/components/ui/ModalPortal';
import { workspaceBus } from '@/lib/mochi/events';
import { cleanAiMarkdownOutput } from '@/lib/text/clean-markdown';
import type { LibraryItem } from '@/lib/types';

export type ImporterTab = 'file' | 'paste' | 'url';

export interface ImporterModalProps {
  initialTab?: ImporterTab;
  initialImported?: ImportedBook | null;
  initialPasteText?: string;
  initialPasteHtml?: string;
  onClose: () => void;
  onSaved: (doc: LibraryItem) => void;
}

export function ImporterModal({
  initialTab = 'file',
  initialImported = null,
  initialPasteText = '',
  initialPasteHtml = '',
  onClose,
  onSaved,
}: ImporterModalProps) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tidyAbortRef = useRef<AbortController | null>(null);

  const initialResolved = useMemo<{
    book: ImportedBook | null;
    error: string | null;
  }>(() => {
    if (initialImported) return { book: initialImported, error: null };
    if (initialPasteHtml || initialPasteText) {
      try {
        return {
          book: parsePasteImport(initialPasteHtml, initialPasteText),
          error: null,
        };
      } catch (err) {
        return {
          book: null,
          error: err instanceof Error ? err.message : 'Could not read clipboard text.',
        };
      }
    }
    return { book: null, error: null };
  }, [initialImported, initialPasteHtml, initialPasteText]);

  const [tab, setTab] = useState<ImporterTab>(initialTab);
  const [imported, setImported] = useState<ImportedBook | null>(initialResolved.book);
  const [title, setTitle] = useState(initialResolved.book?.title ?? '');
  const [author, setAuthor] = useState(initialResolved.book?.author ?? '');
  const [tagsText, setTagsText] = useState(
    initialResolved.book?.tags.join(', ') ?? '',
  );
  const [coverAccent, setCoverAccent] = useState(
    initialResolved.book?.coverAccent ?? 'indigo',
  );
  const [hexInput, setHexInput] = useState(
    () => resolveCoverStyle(initialResolved.book?.coverAccent ?? 'indigo').body,
  );
  const [hexError, setHexError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialResolved.error);
  const [isDragging, setIsDragging] = useState(false);

  const recentAccentsRef = useRef<string[]>([]);

  useEffect(() => {
    let active = true;
    void getRecentCoverAccents(3).then((recent) => {
      if (!active) return;
      recentAccentsRef.current = recent;
      if (initialResolved.book) {
        const picked = pickRandomCoverAccent(recent);
        setCoverAccent(picked);
        setHexInput(COVER_PRESETS[picked].body);
      }
    });
    return () => {
      active = false;
    };
  }, [initialResolved.book]);

  // Paste tab state
  const [pastePlain, setPastePlain] = useState(initialPasteText);
  const [pasteHtml, setPasteHtml] = useState(initialPasteHtml);

  // URL tab state
  const [urlInput, setUrlInput] = useState('');

  // Optional pre-save streaming AI Tidy state
  const [tidying, setTidying] = useState(false);
  const [tidiedPreview, setTidiedPreview] = useState<string | null>(null);
  const [tidyAccepted, setTidyAccepted] = useState(false);

  useHotkey('esc', () => {
    if (tidying) {
      tidyAbortRef.current?.abort();
      setTidying(false);
      return;
    }
    onClose();
  }, { allowInInput: true });

  useEffect(() => {
    return () => {
      tidyAbortRef.current?.abort();
    };
  }, []);

  const applyImported = (book: ImportedBook) => {
    const picked = pickRandomCoverAccent(recentAccentsRef.current);
    setImported({ ...book, coverAccent: picked });
    setTitle(book.title);
    setAuthor(book.author ?? '');
    setTagsText(book.tags.join(', '));
    setCoverAccent(picked);
    setHexInput(COVER_PRESETS[picked].body);
    setHexError(null);
    setError(null);
    setTidiedPreview(null);
    setTidyAccepted(false);
  };

  const handleSelectCoverPreset = (accent: CoverAccent) => {
    setCoverAccent(accent);
    setHexInput(COVER_PRESETS[accent].body);
    setHexError(null);
  };

  const handleCoverPickerChange = (rawHex: string) => {
    const normalized = normalizeHexColor(rawHex);
    if (!normalized) return;
    setCoverAccent(normalized);
    setHexInput(normalized);
    setHexError(null);
  };

  const handleCoverHexChange = (rawValue: string) => {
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

  const handleRandomizeCover = () => {
    const next = pickRandomCoverAccent([coverAccent, ...recentAccentsRef.current]);
    handleSelectCoverPreset(next);
  };

  const handleFileList = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setError(null);
    try {
      const book = await importFile(file);
      applyImported(book);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not read that file. Try another format.',
      );
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    void handleFileList(event.dataTransfer.files);
  };

  const handlePasteArea = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const html = event.clipboardData.getData('text/html');
    const plain = event.clipboardData.getData('text/plain');
    if (html || plain) {
      event.preventDefault();
      setPasteHtml(html);
      setPastePlain(plain);
      try {
        const book = parsePasteImport(html, plain);
        applyImported(book);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not parse pasted text.');
      }
    }
  };

  const handleParsePaste = () => {
    setError(null);
    try {
      const book = parsePasteImport(pasteHtml, pastePlain);
      applyImported(book);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paste text or HTML first.');
    }
  };

  const handleFetchUrl = () => {
    const raw = urlInput.trim();
    if (!raw.startsWith('https://')) {
      setError('Enter a full URL starting with https://');
      return;
    }

    setError(null);
    startBackgroundUrlImport(raw, toast);
    onClose();
  };

  const handleStartTidy = async () => {
    if (!imported || tidying) return;
    const targetChapter = imported.chapters[0];
    if (!targetChapter) return;

    setError(null);
    setTidying(true);
    setTidiedPreview('');
    setTidyAccepted(false);

    const controller = new AbortController();
    tidyAbortRef.current = controller;

    try {
      const res = await fetch('/api/ai/tidy-markdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: targetChapter.contentMarkdown }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        setError(
          errBody.error ||
            'Could not reach the tidy service right now. Original text is untouched.',
        );
        setTidiedPreview(null);
        setTidying(false);
        return;
      }

      if (!res.body) {
        setTidying(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setTidiedPreview(acc);
      }
      acc += decoder.decode();
      setTidiedPreview(cleanAiMarkdownOutput(acc));
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setError('Tidy stream ended early. Original text is untouched.');
      }
    } finally {
      setTidying(false);
      tidyAbortRef.current = null;
    }
  };

  const handleStopTidy = () => {
    tidyAbortRef.current?.abort();
    setTidying(false);
  };

  const handleAcceptTidy = () => {
    if (!imported || !tidiedPreview) return;
    const cleaned = cleanAiMarkdownOutput(tidiedPreview).trim();
    if (!cleaned) return;
    const nextChapters = imported.chapters.map((ch, idx) =>
      idx === 0
        ? {
            ...ch,
            contentMarkdown: cleaned,
            rawSnapshot: ch.rawSnapshot ?? ch.contentMarkdown,
            wordCount: countWords(cleaned),
          }
        : ch,
    );
    const totalWordCount = nextChapters.reduce((sum, ch) => sum + ch.wordCount, 0);
    setImported({ ...imported, chapters: nextChapters, totalWordCount });
    setTidiedPreview(null);
    setTidyAccepted(true);
  };

  const handleSave = async () => {
    if (!imported) return;
    if (hexError) return;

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

    const cleanTitle = title.trim() || imported.title;
    const tags = Array.from(
      new Set(
        tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ).slice(0, 32);

    try {
      const saved = await saveImportedBook(imported, {
        title: cleanTitle,
        author: author.trim() || null,
        tags,
        coverAccent: finalCover,
      });

      const firstBody = imported.chapters[0]?.contentMarkdown ?? '';
      const paragraphBreaks = (firstBody.match(/\n\n+/g) ?? []).length;
      const isMessyPlaintext =
        !tidyAccepted &&
        (imported.sourceType === 'txt' || imported.sourceType === 'paste') &&
        firstBody.length > 600 &&
        paragraphBreaks < Math.max(2, Math.floor(firstBody.length / 700));

      workspaceBus.emit('doc:imported', {
        documentId: saved.id,
        title: saved.title,
        isMessyPlaintext,
      });

      const countLabel =
        saved.chapterCount === 1
          ? '1 chapter'
          : `${saved.chapterCount} chapters`;
      toast({
        message: `Added "${saved.title}" (${countLabel}).`,
        tone: 'success',
        durationMs: 7000,
        actions: [
          { label: 'View index', href: `/library/${saved.id}` },
          { label: 'Read now', href: `/library/${saved.id}/read`, primary: true },
        ],
      });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this book.');
    }
  };

  const coverPreview = resolveCoverStyle(coverAccent);

  const previewHtml = useMemo(() => {
    if (!imported?.chapters[0]) return '';
    const source =
      tidiedPreview !== null ? tidiedPreview : imported.chapters[0].contentMarkdown;
    return renderMarkdownToSafeHtml(source.slice(0, 8000));
  }, [imported, tidiedPreview]);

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
        aria-label="Import to library"
        className="flex max-h-[min(680px,calc(100dvh-64px))] w-full max-w-[580px] flex-col overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-[0_22px_52px_rgba(4,7,13,0.65)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2 className="text-[16px] font-semibold text-[var(--ink-primary)]">
            Import to library
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close importer"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] px-5 pt-2.5">
          {(
            [
              { id: 'file', label: 'File', icon: Upload },
              { id: 'paste', label: 'Paste', icon: ClipboardPaste },
              { id: 'url', label: 'URL', icon: Globe },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setError(null);
                }}
                className={`inline-flex h-9 items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium transition-colors duration-150 ${
                  active
                    ? 'border-[var(--accent-lamp)] text-[var(--ink-primary)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                }`}
              >
                <Icon size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div
          data-lenis-prevent
          className="flex-1 space-y-4 overflow-y-auto px-5 py-4"
        >
          {!imported ? (
            <>
              {tab === 'file' ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`flex flex-col items-center justify-center rounded-[10px] border border-dashed px-6 py-10 text-center transition-colors duration-150 ${
                    isDragging
                      ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp-soft)]'
                      : 'border-[var(--border-default)] bg-[var(--bg-inset)]'
                  }`}
                >
                  <Upload
                    size={22}
                    strokeWidth={1.75}
                    className="mb-3 text-[var(--accent-lamp)]"
                    aria-hidden="true"
                  />
                  <p className="text-[14px] font-medium text-[var(--ink-primary)]">
                    Drop a file here to convert on your device
                  </p>
                  <p className="mt-1 text-[12px] text-[var(--ink-muted)]">
                    Supports .epub, .docx, .html, .md, and .txt
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 h-8 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
                  >
                    Choose file
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".epub,.docx,.html,.htm,.md,.markdown,.txt"
                    className="hidden"
                    onChange={(e) => void handleFileList(e.target.files)}
                  />
                </div>
              ) : null}

              {tab === 'paste' ? (
                <div className="space-y-3">
                  <textarea
                    value={pastePlain}
                    onChange={(e) => {
                      setPastePlain(e.target.value);
                      setPasteHtml('');
                    }}
                    onPaste={handlePasteArea}
                    placeholder="Paste text or HTML here"
                    rows={8}
                    className="w-full resize-none rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3 text-[13.5px] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                  />
                  <div className="flex items-center justify-between">
                    <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                      {formatWordCount(countWords(pastePlain))}
                    </span>
                    <button
                      type="button"
                      onClick={handleParsePaste}
                      className="h-8 rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                    >
                      Preview import
                    </button>
                  </div>
                </div>
              ) : null}

              {tab === 'url' ? (
                <div className="space-y-3">
                  <p className="text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]">
                    Supports AO3 works (multi-chapter) and web articles. Runs in the background so you can keep browsing.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (error) {
                          setError(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleFetchUrl();
                        }
                      }}
                      placeholder="https://archiveofourown.org/works/..."
                      className="min-w-0 flex-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                    />
                    <button
                      type="button"
                      onClick={handleFetchUrl}
                      className="h-[38px] shrink-0 rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                    >
                      Import URL
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-4">
              {/* Editable metadata */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="import-title"
                    className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
                  >
                    Title
                  </label>
                  <input
                    id="import-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-1.5 text-[13.5px] text-[var(--ink-primary)] outline-none focus:border-[var(--border-focus)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="import-author"
                    className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
                  >
                    Author
                  </label>
                  <input
                    id="import-author"
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-1.5 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="import-tags"
                    className="mb-1 block text-[12px] font-medium text-[var(--ink-secondary)]"
                  >
                    Tags
                  </label>
                  <input
                    id="import-tags"
                    type="text"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="fiction, essay"
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-1.5 text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[var(--ink-secondary)]">
                    Cover color
                  </span>
                  <div className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                    {imported.chapters.length === 1
                      ? '1 chapter'
                      : `${imported.chapters.length} chapters`}{' '}
                    · {formatWordCount(imported.totalWordCount)}
                  </div>
                </div>

                <div className="grid w-fit grid-cols-7 gap-2">
                  {COVER_ACCENTS.map((accent) => {
                    const preset = COVER_PRESETS[accent];
                    const selected = coverAccent.toLowerCase() === accent;
                    return (
                      <button
                        key={accent}
                        type="button"
                        onClick={() => handleSelectCoverPreset(accent)}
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
                    htmlFor="import-book-color-picker"
                    className="relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[6px] border"
                    style={{
                      backgroundColor: coverPreview.body,
                      borderColor: coverPreview.rim,
                    }}
                    title="Pick custom color"
                  >
                    <input
                      id="import-book-color-picker"
                      type="color"
                      aria-label="Pick custom cover color"
                      value={coverPreview.body}
                      onChange={(e) => handleCoverPickerChange(e.target.value)}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </label>

                  <input
                    id="import-book-hex-input"
                    type="text"
                    maxLength={7}
                    spellCheck={false}
                    autoComplete="off"
                    aria-label="Custom cover hex color"
                    aria-invalid={Boolean(hexError)}
                    value={hexInput}
                    onChange={(e) => handleCoverHexChange(e.target.value)}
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
                      backgroundColor: coverPreview.body,
                      borderColor: coverPreview.rim,
                      color: coverPreview.inkPrimary,
                    }}
                    className="relative inline-flex h-8 min-w-0 flex-1 items-center overflow-hidden rounded-[6px] border pr-2 pl-4 text-[11.5px] font-medium"
                    aria-label="Cover contrast preview"
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: coverPreview.spine }}
                      className="pointer-events-none absolute inset-y-0 left-0 w-[10px] border-r border-[rgba(255,255,255,0.12)]"
                    />
                    <span className="truncate">Preview</span>
                  </span>

                  <button
                    type="button"
                    onClick={handleRandomizeCover}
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

              {/* Optional pre-save Tidy controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
                <div className="flex items-center gap-2 text-[12.5px] text-[var(--ink-secondary)]">
                  <span
                    className={`text-[var(--accent-lamp)] ${
                      tidying ? 'animate-pulse' : ''
                    }`}
                    aria-hidden="true"
                  >
                    ✦
                  </span>
                  <span>
                    {tidying
                      ? 'Tidying Markdown'
                      : tidiedPreview !== null
                        ? 'Preview ready for Chapter 1'
                        : tidyAccepted
                          ? 'Chapter 1 tidied. Raw import kept.'
                          : 'Optional formatting cleanup before saving'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {tidying ? (
                    <button
                      type="button"
                      onClick={handleStopTidy}
                      className="h-7 rounded border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                    >
                      Stop
                    </button>
                  ) : tidiedPreview !== null ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setTidiedPreview(null)}
                        className="h-7 rounded border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        Keep original
                      </button>
                      <button
                        type="button"
                        onClick={handleAcceptTidy}
                        className="h-7 rounded bg-[var(--accent-lamp)] px-2.5 text-[12px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
                      >
                        Accept tidied
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStartTidy()}
                      className="h-7 rounded border border-[var(--border-default)] px-2.5 text-[12px] font-medium text-[var(--ink-primary)] hover:border-[var(--border-warm)]"
                    >
                      Tidy Markdown
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable sanitized preview */}
              <div
                data-lenis-prevent
                className="max-h-[200px] overflow-y-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4"
              >
                <p className="mb-2 font-mono text-[11px] text-[var(--ink-muted)]">
                  {imported.chapters[0]?.title}
                </p>
                <div
                  className="prose-preview font-serif text-[14px] leading-[1.6] text-[var(--ink-secondary)] [&_h1]:mb-2 [&_h1]:text-[16px] [&_h1]:font-semibold [&_h1]:text-[var(--ink-primary)] [&_h2]:mt-3 [&_h2]:mb-1.5 [&_h2]:text-[15px] [&_h2]:font-semibold [&_h2]:text-[var(--ink-primary)] [&_p]:mb-2.5 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-warm)] [&_blockquote]:pl-3 [&_blockquote]:italic"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
              </div>
            </div>
          )}

          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[rgba(232,131,131,0.3)] bg-[var(--state-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--state-danger)]"
            >
              <p className="min-w-0 flex-1">{error}</p>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-5 py-3">
          {imported ? (
            <button
              type="button"
              onClick={() => {
                tidyAbortRef.current?.abort();
                setTidying(false);
                setTidiedPreview(null);
                setImported(null);
                setError(null);
              }}
              className="h-8 rounded-md px-2.5 text-[13px] font-medium text-[var(--ink-muted)] transition-colors duration-150 hover:text-[var(--ink-primary)]"
            >
              Choose another
            </button>
          ) : (
            <span className="text-[12px] text-[var(--ink-muted)]">
              Offline-ready conversion
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-[var(--border-default)] px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              Cancel
            </button>
            {imported ? (
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={tidying}
                className="h-8 rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] disabled:opacity-60 active:scale-[0.97]"
              >
                Save to library
              </button>
            ) : null}
          </div>
        </div>
      </div>
      </div>
    </ModalPortal>
  );
}
