'use client';

import {
  ViewTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  ChevronRight,
  Download,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { EditBookPopover } from '@/components/library/EditBookPopover';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { db } from '@/lib/db/dexie';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import { exportBookMarkdown } from '@/lib/import';
import {
  checkBookForUpdatesNow,
  enqueueAutoCheckForBook,
  isEligibleAo3Url,
  useBookSyncState,
} from '@/lib/import/chapter-sync';
import { formatReadingTime, formatWordCount } from '@/lib/import/sanitize';
import { resolveCoverStyle } from '@/lib/library/cover-utils';
import { useToast } from '@/lib/hooks/use-toast';
import type { LibraryItem } from '@/lib/types';

export interface BookIndexViewProps {
  documentId: string;
}

interface ChapterTocItem {
  id: string;
  chapterIndex: number;
  title: string;
  wordCount: number;
  scrollOffsetPx: number;
  createdAt: number;
}

function getSourceBadge(doc: LibraryItem): string {
  if (isEligibleAo3Url(doc.sourceUrl)) return 'AO3';
  switch (doc.sourceType) {
    case 'epub':
      return 'EPUB';
    case 'docx':
      return 'DOCX';
    case 'html':
      return 'HTML';
    case 'md':
      return 'MD';
    case 'txt':
      return 'TXT';
    case 'url':
      return 'Web';
    case 'paste':
      return 'Paste';
  }
}

function getShortHost(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return null;
  }
}

function formatCompactWords(words: number): string {
  const n = Math.max(0, Math.round(words));
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${n}`;
}

function formatRelativeCheckTime(epochMs: number): string {
  const diffMs = Math.max(0, Date.now() - epochMs);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(epochMs).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function BookIndexView({ documentId }: BookIndexViewProps) {
  const router = useRouter();
  const { toast, undoToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [manualStatusNote, setManualStatusNote] = useState<string | null>(null);
  const autoCheckedDocRef = useRef<string | null>(null);

  const doc = useLiveQuery(
    () => db.documents.get(documentId),
    [documentId],
    undefined as LibraryItem | undefined,
  );

  // Metadata-only TOC query: never retains chapter markdown bodies in React state
  const chapters = useLiveQuery(
    async (): Promise<ChapterTocItem[]> => {
      const rows = await db.documentChapters
        .where('documentId')
        .equals(documentId)
        .toArray();
      return rows
        .filter((r) => r.deletedAt === null)
        .sort((a, b) => a.chapterIndex - b.chapterIndex)
        .map((r) => ({
          id: r.id,
          chapterIndex: r.chapterIndex,
          title: r.title,
          wordCount: r.wordCount,
          scrollOffsetPx: r.scrollOffsetPx,
          createdAt: r.createdAt,
        }));
    },
    [documentId],
    [] as ChapterTocItem[],
  );

  const syncState = useBookSyncState(documentId);
  const isAo3 = isEligibleAo3Url(doc?.sourceUrl);

  // Lazy auto-check on mount when online
  useEffect(() => {
    if (!doc || doc.deletedAt !== null) return;
    if (!isEligibleAo3Url(doc.sourceUrl)) return;
    if (autoCheckedDocRef.current === doc.id) return;
    autoCheckedDocRef.current = doc.id;
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      enqueueAutoCheckForBook(doc);
    }
  }, [doc]);

  const handleCheckUpdates = useCallback(async () => {
    if (!doc || syncState.checking) return;
    setManualStatusNote(null);
    const result = await checkBookForUpdatesNow(doc.id);
    if (result.status === 'synced') {
      setManualStatusNote(result.message);
      toast({
        message: result.message,
        tone: 'success',
        durationMs: 5000,
      });
    } else if (result.status === 'up_to_date') {
      setManualStatusNote('Already up to date.');
    } else if (result.status === 'debounced') {
      setManualStatusNote(result.message);
    } else {
      setManualStatusNote(result.message);
    }
  }, [doc, syncState.checking, toast]);

  const handleToggleBookmark = useCallback(async () => {
    if (!doc) return;
    await mutateLocal('documents', doc.id, (prev, now) => {
      if (!prev) return doc;
      return { ...prev, isBookmarked: !prev.isBookmarked, updatedAt: now };
    });
  }, [doc]);

  const handleExport = useCallback(async () => {
    if (!doc) return;
    try {
      await exportBookMarkdown(doc);
      toast({ message: `Exported "${doc.title}".`, tone: 'success' });
    } catch {
      toast({ message: 'Could not export this book.', tone: 'danger' });
    }
  }, [doc, toast]);

  const handleDelete = useCallback(async () => {
    if (!doc) return;
    await softDeleteLocal('documents', doc.id);
    undoToast(`Removed "${doc.title}".`, async () => {
      await restoreLocal('documents', doc.id);
    });
    router.push('/library');
  }, [doc, router, undoToast]);

  const cover = useMemo(
    () => resolveCoverStyle(doc?.coverAccent),
    [doc?.coverAccent],
  );

  if (doc === undefined) {
    return null;
  }

  if (!doc || doc.deletedAt !== null) {
    return (
      <div className="mx-auto max-w-[480px] rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-8 text-center">
        <h1 className="font-serif text-[20px] font-medium text-[var(--ink-primary)]">
          Book not found
        </h1>
        <p className="mt-2 text-[13.5px] text-[var(--ink-secondary)]">
          This item may have been removed from your local library.
        </p>
        <Link
          href="/library"
          className="mt-4 inline-flex h-8 items-center rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
        >
          Back to library
        </Link>
      </div>
    );
  }

  const totalChapters = Math.max(1, chapters.length || doc.chapterCount || 1);
  const currentChapterNum = Math.min(totalChapters, doc.currentChapterIndex + 1);
  const pct = Math.round(Math.max(0, Math.min(1, doc.scrollProgress)) * 100);
  const ribbonActive =
    doc.isBookmarked || (doc.scrollProgress > 0 && doc.scrollProgress < 1);
  const sourceHost = getShortHost(doc.sourceUrl);
  const sessionNewCount = syncState.sessionNewIds.size;

  const isComplete =
    syncState.meta?.remoteStatus === 'complete' ||
    (syncState.meta?.expectedChapters != null &&
      syncState.meta?.remoteChapterCount != null &&
      syncState.meta.remoteChapterCount >= syncState.meta.expectedChapters);

  const summaryNeedsToggle = Boolean(doc.summary && doc.summary.length > 260);

  const syncLine = (() => {
    if (!isAo3) return null;
    if (manualStatusNote) return manualStatusNote;
    if (syncState.checking) return 'Checking AO3 for new chapters';
    if (syncState.meta?.lastError) return syncState.meta.lastError;
    if (syncState.meta?.lastCheckedAt) {
      const countText =
        totalChapters === 1 ? '1 chapter' : `${totalChapters} chapters`;
      return `Checked ${formatRelativeCheckTime(syncState.meta.lastCheckedAt)} · ${countText}`;
    }
    return null;
  })();

  return (
    <div className="mx-auto w-full max-w-[1000px] space-y-6">
      {/* Breadcrumb & actions row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/library"
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Library</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {isAo3 ? (
            <button
              type="button"
              disabled={syncState.checking}
              onClick={() => void handleCheckUpdates()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-[12.5px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] disabled:cursor-default disabled:opacity-70 active:scale-[0.97]"
            >
              {syncState.checking ? (
                <>
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--accent-lamp)] animate-pulse"
                    aria-hidden="true"
                  />
                  <span>Checking</span>
                </>
              ) : (
                <>
                  <RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span>Check for new chapters</span>
                </>
              )}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <Pencil size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Edit details</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExport()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <Download size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Export .md</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDelete()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--state-danger)] hover:text-[var(--state-danger)] active:scale-[0.97]"
          >
            <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Delete</span>
          </button>
        </div>
      </div>

      {/* 2-Column Cloth-Cover Hero Card */}
      <section className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] p-5 backdrop-blur-md md:p-6">
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[200px_1fr]">
          {/* Cloth-spine cover hero */}
          <div className="mx-auto md:mx-0">
            <ViewTransition
              name={`book-cover-${doc.id}`}
              share="book-morph"
              default="none"
            >
              <div
                style={{
                  backgroundColor: cover.body,
                  borderColor: cover.rim,
                }}
                className="relative flex h-[256px] w-[176px] flex-col overflow-hidden rounded-r-[8px] rounded-l-[3px] border shadow-[0_14px_30px_rgba(0,0,0,0.68)] md:w-[200px]"
              >
                {/* Left 14px cloth spine + 1px highlight crease */}
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: cover.spine }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-[14px] border-r border-[rgba(255,255,255,0.12)]"
                />

                {/* Right 3px layered paper-edge strip */}
                <span
                  aria-hidden="true"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(90deg, rgba(244,239,230,0.82) 0px, rgba(244,239,230,0.82) 1px, rgba(190,180,164,0.75) 1px, rgba(190,180,164,0.75) 2px)',
                  }}
                  className="pointer-events-none absolute inset-y-[3px] right-0 w-[3px] rounded-r-[2px]"
                />

                {/* Top-right 10x24px notched bookmark ribbon */}
                <span
                  aria-hidden="true"
                  style={{
                    clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%)',
                    backgroundColor: ribbonActive
                      ? 'var(--accent-lamp)'
                      : 'var(--accent-collar)',
                  }}
                  className="pointer-events-none absolute top-0 right-[14px] h-[24px] w-[10px] opacity-95"
                />

                <div className="relative flex flex-1 flex-col justify-between py-5 pr-4 pl-[26px]">
                  <div className="pt-3">
                    <p
                      title={doc.title}
                      style={{ color: cover.inkPrimary }}
                      className="line-clamp-4 font-serif text-[18px] leading-[1.28] font-medium tracking-[-0.01em]"
                    >
                      {doc.title}
                    </p>
                    <p
                      style={{ color: cover.inkSecondary }}
                      className="mt-2 truncate text-[12px] leading-[1.35]"
                    >
                      {doc.author || getSourceBadge(doc)}
                    </p>
                  </div>

                  <div
                    style={{ color: cover.inkMuted }}
                    className="tnum font-mono text-[11px] leading-[1.25]"
                  >
                    {totalChapters === 1
                      ? formatWordCount(doc.wordCount)
                      : `Ch. ${currentChapterNum}/${totalChapters} · ${pct}%`}
                  </div>
                </div>

                {/* 2px bottom progress hairline */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-[3px] bottom-0 left-[14px] h-[2px] bg-[rgba(0,0,0,0.55)]"
                >
                  <span
                    style={{ transform: `scaleX(${pct / 100})` }}
                    className="block h-full w-full origin-left bg-[var(--accent-lamp)]"
                  />
                </span>
              </div>
            </ViewTransition>
          </div>

          {/* Metadata, Summary, Progress & CTA */}
          <div className="min-w-0 space-y-3.5">
            {/* Eyebrow pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-secondary)]">
                {getSourceBadge(doc)}
              </span>

              {isAo3 ? (
                isComplete ? (
                  <span className="rounded-[4px] border border-[rgba(126,184,142,0.28)] bg-[var(--state-success-bg)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--state-success)]">
                    Complete
                  </span>
                ) : (
                  <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                    Ongoing
                  </span>
                )
              ) : null}

              {sessionNewCount > 0 ? (
                <span className="tnum rounded-[4px] border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--accent-lamp)]">
                  +{sessionNewCount} new
                </span>
              ) : null}
            </div>

            <div>
              <h1 className="font-serif text-[26px] leading-[1.2] font-medium tracking-[-0.018em] text-[var(--ink-primary)] md:text-[30px]">
                {doc.title}
              </h1>

              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[13.5px] text-[var(--ink-secondary)]">
                {doc.author ? <span>{doc.author}</span> : null}
                {doc.author && sourceHost ? (
                  <span className="text-[var(--ink-muted)]" aria-hidden="true">
                    ·
                  </span>
                ) : null}
                {doc.sourceUrl && sourceHost ? (
                  <a
                    href={doc.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[12.5px] text-[var(--ink-muted)] transition-colors duration-150 hover:text-[var(--accent-lamp)]"
                  >
                    <span>{sourceHost}</span>
                    <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </div>

            {doc.tags.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {doc.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[11.5px] text-[var(--ink-secondary)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}

            {doc.summary ? (
              <div className="space-y-1">
                <p
                  className={`text-[13.5px] leading-[1.58] text-[var(--ink-secondary)] ${
                    summaryExpanded ? '' : 'line-clamp-4'
                  }`}
                >
                  {doc.summary}
                </p>
                {summaryNeedsToggle ? (
                  <button
                    type="button"
                    onClick={() => setSummaryExpanded((v) => !v)}
                    className="cursor-pointer text-[12px] font-medium text-[var(--accent-lamp)] hover:text-[var(--accent-lamp-hover)]"
                  >
                    {summaryExpanded ? 'Show less' : 'Show more'}
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* Reading metrics & progress bar */}
            <div className="space-y-1.5 pt-0.5">
              <p className="tnum font-mono text-[12px] text-[var(--ink-muted)]">
                {totalChapters > 1
                  ? `Ch. ${currentChapterNum}/${totalChapters} · ${pct}% · ${formatWordCount(doc.wordCount)}`
                  : `${pct}% · ${formatWordCount(doc.wordCount)}`}
                {doc.wordCount > 0
                  ? ` · ~${formatReadingTime(doc.wordCount)} read`
                  : ''}
              </p>
              <div
                aria-hidden="true"
                className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--bg-inset)]"
              >
                <div
                  style={{ transform: `scaleX(${pct / 100})` }}
                  className="h-full w-full origin-left rounded-full bg-[var(--accent-lamp)]"
                />
              </div>
            </div>

            {syncLine ? (
              <p className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                {syncLine}
              </p>
            ) : null}

            {/* Primary CTA + Bookmark toggle */}
            <div className="flex items-center gap-2.5 pt-1">
              <Link
                href={`/library/${doc.id}/read`}
                className="inline-flex h-9 items-center rounded-md bg-[var(--accent-lamp)] px-4 text-[13.5px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
              >
                {doc.scrollProgress > 0
                  ? totalChapters > 1
                    ? `Continue Ch. ${currentChapterNum}`
                    : 'Continue reading'
                  : 'Start reading'}
              </Link>

              <button
                type="button"
                aria-pressed={doc.isBookmarked}
                aria-label={doc.isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
                title={doc.isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
                onClick={() => void handleToggleBookmark()}
                className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border transition-colors duration-150 active:scale-[0.97] ${
                  doc.isBookmarked
                    ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Bookmark
                  size={15}
                  strokeWidth={1.75}
                  className={doc.isBookmarked ? 'fill-[var(--accent-lamp)]' : ''}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Chapter Table of Contents */}
      <section className="space-y-2.5" aria-label="Chapters">
        <div className="flex items-center gap-2">
          <h2 className="font-pixel text-[10px] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
            CHAPTERS
          </h2>
          <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
            {chapters.length || doc.chapterCount}
          </span>
        </div>

        <div className="overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] backdrop-blur-md">
          {chapters.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
              No chapters stored locally yet.
            </div>
          ) : (
            <GlideHighlightList
              role="list"
              aria-label="Chapter list"
              glideRadius="6px"
              className="p-1"
            >
              {chapters.map((ch) => {
                const isCurrent = ch.chapterIndex === doc.currentChapterIndex;
                const isNew = syncState.sessionNewIds.has(ch.id);

                return (
                  <Link
                    key={ch.id}
                    href={`/library/${doc.id}/read?chapter=${ch.chapterIndex + 1}`}
                    role="listitem"
                    data-glide-item
                    className="group relative z-[1] grid min-h-[44px] grid-cols-[44px_1fr_auto_auto] items-center gap-3 rounded-[6px] border-b border-[var(--border-subtle)] px-4 py-2.5 last:border-b-0"
                  >
                    {isCurrent ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-2 bottom-2 left-0 w-[4px] rounded-r bg-[var(--accent-lamp)]"
                      />
                    ) : null}

                    <span
                      className={`tnum font-mono text-[11.5px] ${
                        isCurrent
                          ? 'font-medium text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {String(ch.chapterIndex + 1).padStart(2, '0')}
                    </span>

                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        title={ch.title}
                        className="truncate font-serif text-[14px] text-[var(--ink-primary)]"
                      >
                        {ch.title}
                      </span>
                      {isNew ? (
                        <span className="shrink-0 rounded-[4px] bg-[var(--accent-lamp-soft)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent-lamp)] uppercase">
                          New
                        </span>
                      ) : null}
                    </span>

                    <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                      {formatCompactWords(ch.wordCount)}
                      {ch.wordCount > 0
                        ? ` · ~${formatReadingTime(ch.wordCount)}`
                        : ''}
                    </span>

                    <span className="flex items-center justify-end">
                      {isCurrent && doc.scrollProgress > 0 ? (
                        <span className="font-mono text-[11px] text-[var(--accent-lamp)]">
                          Current
                        </span>
                      ) : (
                        <ChevronRight
                          size={14}
                          strokeWidth={1.75}
                          className="text-[var(--ink-muted)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                  </Link>
                );
              })}
            </GlideHighlightList>
          )}
        </div>
      </section>

      {editing ? (
        <EditBookPopover
          key={doc.id}
          doc={doc}
          onClose={() => setEditing(false)}
        />
      ) : null}
    </div>
  );
}
