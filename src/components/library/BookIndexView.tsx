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
  FileText,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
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
import { cleanPlainText } from '@/lib/text/clean-markdown';
import type { DocumentChapter, LibraryItem } from '@/lib/types';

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

interface ChapterTextMatch {
  id: string;
  chapterIndex: number;
  title: string;
  matchCount: number;
  prefix: string;
  match: string;
  suffix: string;
  hasLeadingEllipsis: boolean;
  hasTrailingEllipsis: boolean;
}

const CHAPTER_FILTER_MIN_COUNT = 6;
const CHAPTER_NUM_QUERY_RE = /^(?:(?:ch(?:apter)?\.?\s*)|#)?0*(\d+)$/i;

const cachedDocById = new Map<string, LibraryItem>();
const cachedChaptersByDocId = new Map<string, ChapterTocItem[]>();
const EMPTY_CHAPTERS: ChapterTocItem[] = [];

function markdownToPlainText(markdown: string): string {
  if (!markdown) return '';
  const stripped = markdown
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*~`]+/g, '')
    .replace(/(^|[^\w])_+([^_\n]+?)_+(?=[^\w]|$)/g, '$1$2')
    .replace(/[\r\n]+/g, ' ');
  return cleanPlainText(stripped);
}

function buildChapterTextMatches(
  rows: DocumentChapter[],
  query: string,
): ChapterTextMatch[] {
  const lowerQuery = query.toLowerCase();
  const sorted = rows
    .filter((row) => row.deletedAt === null)
    .sort((a, b) => a.chapterIndex - b.chapterIndex);
  const matches: ChapterTextMatch[] = [];

  for (const row of sorted) {
    const plain = markdownToPlainText(row.contentMarkdown);
    const lowerPlain = plain.toLowerCase();
    const firstIdx = lowerPlain.indexOf(lowerQuery);
    if (firstIdx === -1) continue;

    let matchCount = 1;
    let cursor = firstIdx + lowerQuery.length;
    while (cursor < lowerPlain.length) {
      const nextIdx = lowerPlain.indexOf(lowerQuery, cursor);
      if (nextIdx === -1) break;
      matchCount += 1;
      cursor = nextIdx + lowerQuery.length;
    }

    let start = Math.max(0, firstIdx - 44);
    let end = Math.min(plain.length, firstIdx + lowerQuery.length + 76);
    if (start > 0) {
      const nextSpace = plain.indexOf(' ', start);
      if (nextSpace !== -1 && nextSpace < firstIdx) start = nextSpace + 1;
    }
    if (end < plain.length) {
      const prevSpace = plain.lastIndexOf(' ', end);
      if (prevSpace > firstIdx + lowerQuery.length) end = prevSpace;
    }

    matches.push({
      id: row.id,
      chapterIndex: row.chapterIndex,
      title: row.title,
      matchCount,
      prefix: plain.slice(start, firstIdx),
      match: plain.slice(firstIdx, firstIdx + lowerQuery.length),
      suffix: plain.slice(firstIdx + lowerQuery.length, end),
      hasLeadingEllipsis: start > 0,
      hasTrailingEllipsis: end < plain.length,
    });
  }

  return matches;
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
  const [summaryOverflows, setSummaryOverflows] = useState(false);
  const [manualStatusNote, setManualStatusNote] = useState<string | null>(null);
  const [chapterQuery, setChapterQuery] = useState('');
  const [searchTextMode, setSearchTextMode] = useState(false);
  const [textSearchState, setTextSearchState] = useState<{
    key: string;
    results: ChapterTextMatch[];
  } | null>(null);
  const autoCheckedDocRef = useRef<string | null>(null);
  const chapterFilterInputRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);

  const doc = useLiveQuery(
    async (): Promise<LibraryItem | null> => {
      const row = await db.documents.get(documentId);
      if (row) {
        cachedDocById.set(documentId, row);
        return row;
      }
      cachedDocById.delete(documentId);
      return null;
    },
    [documentId],
    cachedDocById.get(documentId),
  );

  // Metadata-only TOC query: never retains chapter markdown bodies in React state
  const chapters = useLiveQuery(
    async (): Promise<ChapterTocItem[]> => {
      const rows = await db.documentChapters
        .where('documentId')
        .equals(documentId)
        .toArray();
      const next = rows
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
      cachedChaptersByDocId.set(documentId, next);
      return next;
    },
    [documentId],
    cachedChaptersByDocId.get(documentId),
  );
  const chaptersLoaded = chapters !== undefined;
  const chapterList = chapters ?? EMPTY_CHAPTERS;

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

  const showChapterControls = chapterList.length >= CHAPTER_FILTER_MIN_COUNT;
  const trimmedChapterQuery = chapterQuery.trim();
  const activeTextSearchKey =
    showChapterControls && searchTextMode && trimmedChapterQuery.length >= 2
      ? `${documentId}\0${chapterList.length}\0${trimmedChapterQuery.toLowerCase()}`
      : null;

  // On-demand chapter text search: only reads markdown bodies when explicitly enabled with 2+ chars
  useEffect(() => {
    if (!activeTextSearchKey) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const rows = await db.documentChapters
            .where('documentId')
            .equals(documentId)
            .toArray();
          if (cancelled) return;
          const results = buildChapterTextMatches(rows, trimmedChapterQuery);
          if (!cancelled) {
            setTextSearchState({ key: activeTextSearchKey, results });
          }
        } catch {
          if (!cancelled) {
            setTextSearchState({ key: activeTextSearchKey, results: [] });
          }
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTextSearchKey, documentId, trimmedChapterQuery]);

  const filteredChapters = useMemo(() => {
    if (!showChapterControls || searchTextMode || !trimmedChapterQuery) {
      return chapterList;
    }
    const lower = trimmedChapterQuery.toLowerCase();
    const numMatch = lower.match(CHAPTER_NUM_QUERY_RE);
    const targetChapterNum = numMatch ? Number.parseInt(numMatch[1], 10) : null;
    return chapterList.filter((ch) => {
      if (targetChapterNum !== null && ch.chapterIndex + 1 === targetChapterNum) {
        return true;
      }
      return ch.title.toLowerCase().includes(lower);
    });
  }, [chapterList, searchTextMode, showChapterControls, trimmedChapterQuery]);

  const isSearchingText =
    activeTextSearchKey !== null && textSearchState?.key !== activeTextSearchKey;
  const activeTextMatches =
    activeTextSearchKey !== null && textSearchState?.key === activeTextSearchKey
      ? textSearchState.results
      : null;
  const totalTextMatchCount = useMemo(
    () =>
      activeTextMatches
        ? activeTextMatches.reduce((sum, item) => sum + item.matchCount, 0)
        : 0,
    [activeTextMatches],
  );

  const clearChapterFilter = useCallback(() => {
    setChapterQuery('');
    chapterFilterInputRef.current?.focus();
  }, []);

  const docSummary = doc?.summary ?? '';
  useEffect(() => {
    const el = summaryRef.current;
    if (!el || !docSummary) return;

    const measure = () => {
      if (summaryExpanded) return;
      setSummaryOverflows(el.scrollHeight > el.clientHeight + 1);
    };

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }

    const rafId = window.requestAnimationFrame(measure);
    return () => window.cancelAnimationFrame(rafId);
  }, [docSummary, summaryExpanded]);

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

  const totalChapters = Math.max(1, chapterList.length || doc.chapterCount || 1);
  const currentChapterNum = Math.min(totalChapters, doc.currentChapterIndex + 1);
  const pct = Math.round(Math.max(0, Math.min(1, doc.scrollProgress)) * 100);
  const hasReadingProgress =
    doc.scrollProgress > 0 || chapterList.some((ch) => ch.scrollOffsetPx > 0);
  const ribbonActive =
    doc.isBookmarked || (hasReadingProgress && doc.scrollProgress < 1);
  const sourceHost = getShortHost(doc.sourceUrl);
  const sessionNewCount = syncState.sessionNewIds.size;

  const isComplete =
    syncState.meta?.remoteStatus === 'complete' ||
    (syncState.meta?.expectedChapters != null &&
      syncState.meta?.remoteChapterCount != null &&
      syncState.meta.remoteChapterCount >= syncState.meta.expectedChapters);

  const summaryNeedsToggle = Boolean(
    doc.summary && (summaryExpanded || summaryOverflows),
  );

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
                  ref={summaryRef}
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
                className="tnum inline-flex h-9 items-center rounded-md bg-[var(--accent-lamp)] px-4 text-[13.5px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
              >
                {hasReadingProgress
                  ? totalChapters > 1
                    ? `Continue chapter ${currentChapterNum} · ${pct}%`
                    : `Continue reading · ${pct}%`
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-pixel text-[10px] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
              CHAPTERS
            </h2>
            <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
              {chapterList.length || doc.chapterCount}
            </span>
          </div>

          {showChapterControls ? (
            <span
              aria-live="polite"
              className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]"
            >
              {searchTextMode
                ? trimmedChapterQuery.length < 2
                  ? 'Type at least 2 characters to search chapter text.'
                  : isSearchingText
                    ? 'Searching...'
                    : `${totalTextMatchCount} ${totalTextMatchCount === 1 ? 'match' : 'matches'} in ${activeTextMatches?.length ?? 0} ${(activeTextMatches?.length ?? 0) === 1 ? 'chapter' : 'chapters'}`
                : trimmedChapterQuery
                  ? `${filteredChapters.length} of ${chapterList.length} chapters`
                  : null}
            </span>
          ) : null}
        </div>

        <div className="overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] backdrop-blur-md">
          {showChapterControls ? (
            <div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--border-subtle)] bg-[rgba(6,6,9,0.48)] px-4 py-3 sm:flex-nowrap">
              <div className="relative flex h-9 min-w-0 flex-1 items-center rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--border-warm)] focus-within:shadow-[0_0_0_2px_rgba(242,184,102,0.10)]">
                <Search
                  size={14}
                  strokeWidth={1.75}
                  className="pointer-events-none ml-3 shrink-0 text-[var(--ink-muted)]"
                  aria-hidden="true"
                />
                <input
                  ref={chapterFilterInputRef}
                  type="text"
                  value={chapterQuery}
                  onChange={(event) => setChapterQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && chapterQuery) {
                      event.preventDefault();
                      setChapterQuery('');
                    }
                  }}
                  placeholder={
                    searchTextMode ? 'Search chapter text' : 'Filter chapters'
                  }
                  aria-label={
                    searchTextMode ? 'Search chapter text' : 'Filter chapters'
                  }
                  className="h-full min-w-0 flex-1 appearance-none bg-transparent px-2.5 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                />
                {chapterQuery ? (
                  <button
                    type="button"
                    aria-label="Clear filter"
                    title="Clear filter"
                    onClick={clearChapterFilter}
                    className="mr-1.5 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[rgba(255,255,255,0.08)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
                  >
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <button
                type="button"
                aria-pressed={searchTextMode}
                onClick={() => {
                  setSearchTextMode((prev) => !prev);
                  chapterFilterInputRef.current?.focus();
                }}
                className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-[7px] border px-3.5 text-[12.5px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] ${
                  searchTextMode
                    ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <FileText size={13.5} strokeWidth={1.75} aria-hidden="true" />
                <span>Search text</span>
              </button>
            </div>
          ) : null}

          {!chaptersLoaded ? (
            <div className="min-h-[120px]" aria-hidden="true" />
          ) : chapterList.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13px] text-[var(--ink-muted)]">
              No chapters stored locally yet.
            </div>
          ) : activeTextSearchKey !== null ? (
            isSearchingText ? (
              <div className="px-4 py-8 text-center font-mono text-[12px] text-[var(--ink-muted)]">
                Searching...
              </div>
            ) : !activeTextMatches || activeTextMatches.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 px-4 py-8 text-center">
                <p className="text-[13px] text-[var(--ink-muted)]">
                  No chapter text matched &ldquo;{trimmedChapterQuery}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={clearChapterFilter}
                  className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
                >
                  Clear filter
                </button>
              </div>
            ) : (
              <GlideHighlightList
                key="chapter-text-results"
                role="list"
                aria-label="Chapter text matches"
                glideRadius="6px"
                className="p-1"
              >
                {activeTextMatches.map((item) => {
                  const isCurrent = item.chapterIndex === doc.currentChapterIndex;
                  const isNew = syncState.sessionNewIds.has(item.id);
                  return (
                    <Link
                      key={item.id}
                      href={`/library/${doc.id}/read?chapter=${item.chapterIndex + 1}`}
                      role="listitem"
                      data-glide-item
                      className="group relative z-[1] grid min-h-[54px] grid-cols-[44px_1fr_auto_auto] items-center gap-3 rounded-[6px] border-b border-[var(--border-subtle)] px-4 py-2.5 last:border-b-0"
                    >
                      {isCurrent ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute top-2 bottom-2 left-0 w-[4px] rounded-r bg-[var(--accent-lamp)]"
                        />
                      ) : null}

                      <span
                        className={`tnum inline-flex items-center gap-1.5 font-mono text-[11.5px] ${
                          isCurrent
                            ? 'font-medium text-[var(--accent-lamp)]'
                            : 'text-[var(--ink-muted)]'
                        }`}
                      >
                        <span>
                          {String(item.chapterIndex + 1).padStart(2, '0')}
                        </span>
                      </span>

                      <span className="min-w-0 space-y-0.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            title={item.title}
                            className="truncate font-serif text-[14px] text-[var(--ink-primary)]"
                          >
                            {item.title}
                          </span>
                          {isNew ? (
                            <span className="shrink-0 rounded-[4px] bg-[var(--accent-lamp-soft)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent-lamp)] uppercase">
                              New
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate text-[12px] text-[var(--ink-secondary)]">
                          {item.hasLeadingEllipsis ? '...' : ''}
                          {item.prefix}
                          <mark className="rounded-[2px] bg-[var(--accent-lamp-soft)] px-0.5 text-[var(--accent-lamp)]">
                            {item.match}
                          </mark>
                          {item.suffix}
                          {item.hasTrailingEllipsis ? '...' : ''}
                        </span>
                      </span>

                      <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                        {item.matchCount}{' '}
                        {item.matchCount === 1 ? 'match' : 'matches'}
                      </span>

                      <span className="flex items-center justify-end">
                        <ChevronRight
                          size={14}
                          strokeWidth={1.75}
                          className="text-[var(--ink-muted)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                          aria-hidden="true"
                        />
                      </span>
                    </Link>
                  );
                })}
              </GlideHighlightList>
            )
          ) : filteredChapters.length === 0 ? (
            <div className="flex flex-col items-center gap-2.5 px-4 py-8 text-center">
              <p className="text-[13px] text-[var(--ink-muted)]">
                No chapters matched &ldquo;{trimmedChapterQuery}&rdquo;.
              </p>
              <button
                type="button"
                onClick={clearChapterFilter}
                className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
              >
                Clear filter
              </button>
            </div>
          ) : (
            <GlideHighlightList
              key="chapter-toc-list"
              role="list"
              aria-label="Chapter list"
              glideRadius="6px"
              className="p-1"
            >
              {filteredChapters.map((ch) => {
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
                      className={`tnum inline-flex items-center gap-1.5 font-mono text-[11.5px] ${
                        isCurrent
                          ? 'font-medium text-[var(--accent-lamp)]'
                          : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      <span>{String(ch.chapterIndex + 1).padStart(2, '0')}</span>
                      {!isCurrent && ch.scrollOffsetPx > 0 ? (
                        <span
                          role="img"
                          aria-label="Saved reading position"
                          className="h-1 w-1 shrink-0 rounded-full bg-[var(--accent-lamp-deep)]"
                        />
                      ) : null}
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
                      {isCurrent && ch.scrollOffsetPx > 0 ? (
                        <span className="font-mono text-[11px] text-[var(--accent-lamp)]">
                          In progress
                        </span>
                      ) : isCurrent &&
                        (hasReadingProgress || doc.lastReadAt !== null) ? (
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
