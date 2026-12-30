'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowUp,
  Bookmark,
  Grid2x2,
  List,
  Plus,
  Search,
  Settings,
  Tag,
  Upload,
} from 'lucide-react';
import { BookCard, formatShortProgress } from '@/components/library/BookCard';
import { EditBookPopover } from '@/components/library/EditBookPopover';
import {
  ImporterModal,
  type ImporterTab,
} from '@/components/library/ImporterModal';
import { RoomCanvas } from '@/components/shell/RoomCanvas';
import { AppContextMenu, type ContextMenuEntry } from '@/components/ui/ContextMenu';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { RevealGrid } from '@/components/ui/RevealGrid';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import { exportBookMarkdown, importFile, type ImportedBook } from '@/lib/import';
import {
  checkBookForUpdatesNow,
  enqueueAutoChecksForLibrary,
} from '@/lib/import/chapter-sync';
import { formatWordCount } from '@/lib/import/sanitize';
import { resolveCoverStyle } from '@/lib/library/cover-utils';
import {
  formatShortcut,
  isEditableTarget,
  useHotkey,
  useIsMac,
} from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import type { LibraryItem } from '@/lib/types';

type ShelfFilter = 'all' | 'reading' | 'bookmarked';
type ShelfSort = 'recent_read' | 'recent_added' | 'title' | 'words';
type ViewMode = 'grid' | 'list';

function formatRelativeDate(epoch: number | null): string {
  if (!epoch) return 'Unread';
  const diffMs = Date.now() - epoch;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(epoch).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function LibraryShelfContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Metadata-only shelf query: never touches documentChapters on shelf render!
  const allDocs = useLiveQuery(
    async () => {
      const rows = await db.documents.toArray();
      return rows.filter((row) => row.deletedAt === null);
    },
    [],
    [] as LibraryItem[],
  );

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ShelfFilter>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [sort, setSort] = useState<ShelfSort>('recent_read');
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

  const [importerOpen, setImporterOpen] = useState(false);
  const [importerTab, setImporterTab] = useState<ImporterTab>('file');
  const [droppedBook, setDroppedBook] = useState<ImportedBook | null>(null);
  const [pasteSeed, setPasteSeed] = useState<{ html: string; text: string }>({
    html: '',
    text: '',
  });
  const [editingDoc, setEditingDoc] = useState<LibraryItem | null>(null);
  const [dragOverlay, setDragOverlay] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const dragDepthRef = useRef(0);
  const autoCheckedVisitRef = useRef(false);

  // Deep-scroll Back to top visibility
  useEffect(() => {
    const onScroll = () => {
      setShowBackToTop(window.scrollY > 900);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleBackToTop = useCallback(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? ('instant' as ScrollBehavior) : 'smooth',
    });
  }, []);

  // Lazy AO3 chapter auto-check once per /library visit when online
  useEffect(() => {
    if (autoCheckedVisitRef.current || allDocs.length === 0) return;
    autoCheckedVisitRef.current = true;
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      enqueueAutoChecksForLibrary(allDocs);
    }
  }, [allDocs]);

  const openImporter = useCallback((tab: ImporterTab = 'file') => {
    setDroppedBook(null);
    setPasteSeed({ html: '', text: '' });
    setImporterTab(tab);
    setImporterOpen(true);
  }, []);

  // Auto-open importer when navigating to /library?import=1
  useEffect(() => {
    if (searchParams.get('import') !== '1') return;
    const timer = setTimeout(() => {
      openImporter('file');
      router.replace('/library', { scroll: false });
    }, 0);
    return () => clearTimeout(timer);
  }, [searchParams, openImporter, router]);

  // Library keyboard shortcuts
  useHotkey('/', () => searchInputRef.current?.focus());
  useHotkey('mod+f', () => searchInputRef.current?.focus(), { allowInInput: true });
  useHotkey('i', () => openImporter('file'));
  useHotkey('alt+i', () => openImporter('file'), { allowInInput: true });

  // Ctrl/Cmd+V anywhere on /library outside inputs opens Paste tab directly
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (importerOpen || editingDoc) return;
      if (isEditableTarget(event.target)) return;
      const html = event.clipboardData?.getData('text/html') ?? '';
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!html && !text) return;
      event.preventDefault();
      setDroppedBook(null);
      setPasteSeed({ html, text });
      setImporterTab('paste');
      setImporterOpen(true);
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [importerOpen, editingDoc]);

  // Full-viewport drag-drop overlay
  useEffect(() => {
    const hasFiles = (e: globalThis.DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const onDragEnter = (e: globalThis.DragEvent) => {
      if (!hasFiles(e) || importerOpen) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDragOverlay(true);
    };

    const onDragOver = (e: globalThis.DragEvent) => {
      if (!hasFiles(e) || importerOpen) return;
      e.preventDefault();
    };

    const onDragLeave = (e: globalThis.DragEvent) => {
      if (!hasFiles(e) || importerOpen) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDragOverlay(false);
    };

    const onDrop = (e: globalThis.DragEvent) => {
      if (!hasFiles(e) || importerOpen) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragOverlay(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      void importFile(file)
        .then((book) => {
          setDroppedBook(book);
          setImporterTab('file');
          setImporterOpen(true);
        })
        .catch((err) => {
          toast({
            message:
              err instanceof Error ? err.message : 'Could not import that file.',
            tone: 'danger',
          });
        });
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [importerOpen, toast]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const doc of allDocs) {
      for (const t of doc.tags) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allDocs]);

  const readingCount = useMemo(
    () => allDocs.filter((d) => d.scrollProgress > 0 && d.scrollProgress < 1).length,
    [allDocs],
  );
  const bookmarkedCount = useMemo(
    () => allDocs.filter((d) => d.isBookmarked).length,
    [allDocs],
  );

  const filteredDocs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = allDocs.filter((doc) => {
      if (filter === 'reading' && !(doc.scrollProgress > 0 && doc.scrollProgress < 1)) {
        return false;
      }
      if (filter === 'bookmarked' && !doc.isBookmarked) {
        return false;
      }
      if (selectedTag && !doc.tags.includes(selectedTag)) {
        return false;
      }
      if (!needle) return true;
      const inTitle = doc.title.toLowerCase().includes(needle);
      const inAuthor = (doc.author ?? '').toLowerCase().includes(needle);
      const inTags = doc.tags.some((t) => t.toLowerCase().includes(needle));
      return inTitle || inAuthor || inTags;
    });

    return [...list].sort((a, b) => {
      if (sort === 'recent_read') {
        const diff = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
        return diff !== 0 ? diff : b.createdAt - a.createdAt;
      }
      if (sort === 'recent_added') return b.createdAt - a.createdAt;
      if (sort === 'title') return a.title.localeCompare(b.title);
      return b.wordCount - a.wordCount;
    });
  }, [allDocs, filter, selectedTag, query, sort]);

  const handleToggleBookmark = useCallback(async (doc: LibraryItem) => {
    await mutateLocal('documents', doc.id, (prev, now) => {
      if (!prev) return doc;
      return { ...prev, isBookmarked: !prev.isBookmarked, updatedAt: now };
    });
  }, []);

  const handleExport = useCallback(
    async (doc: LibraryItem) => {
      try {
        await exportBookMarkdown(doc);
        toast({ message: `Exported "${doc.title}".`, tone: 'success' });
      } catch {
        toast({ message: 'Could not export this book.', tone: 'danger' });
      }
    },
    [toast],
  );

  const handleDelete = useCallback(
    async (doc: LibraryItem) => {
      await softDeleteLocal('documents', doc.id);
      undoToast(`Removed "${doc.title}".`, async () => {
        await restoreLocal('documents', doc.id);
      });
    },
    [undoToast],
  );

  const handleCheckUpdates = useCallback(
    async (doc: LibraryItem) => {
      const result = await checkBookForUpdatesNow(doc.id);
      toast({
        message:
          result.status === 'synced'
            ? `"${doc.title}": ${result.message}`
            : result.message,
        tone:
          result.status === 'synced'
            ? 'success'
            : result.status === 'error' || result.status === 'rate_limited'
              ? 'warn'
              : 'default',
        durationMs: 5000,
      });
    },
    [toast],
  );

  const emptyCanvasMenu = useMemo<ContextMenuEntry[]>(
    () => [
      {
        kind: 'item',
        id: 'import',
        label: 'Import file',
        icon: Upload,
        shortcut: formatShortcut('alt+i', isMac),
        onSelect: () => openImporter('file'),
      },
      {
        kind: 'item',
        id: 'palette',
        label: 'Open command palette',
        icon: Search,
        shortcut: formatShortcut('mod+k', isMac),
        onSelect: () => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'k',
              ctrlKey: !isMac,
              metaKey: isMac,
              bubbles: true,
            }),
          );
        },
      },
      { kind: 'separator', id: 'sep-1' },
      {
        kind: 'item',
        id: 'settings',
        label: 'Desk settings',
        icon: Settings,
        shortcut: formatShortcut('mod+,', isMac),
        onSelect: () => router.push('/settings'),
      },
    ],
    [isMac, openImporter, router],
  );

  return (
    <AppContextMenu
      ignoreEditableAndProse
      entries={emptyCanvasMenu}
      className="min-h-[calc(100dvh-160px)]"
    >
      <div className="view-canvas mx-auto w-full max-w-[1000px] space-y-5">
        {/* Header row */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
              Reading library
            </h1>
            <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
              {allDocs.length}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search
                size={14}
                strokeWidth={1.75}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search books"
                aria-label="Search library"
                className="h-8 w-[220px] rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] pr-3 pl-8 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
              />
            </div>

            <button
              type="button"
              onClick={() => openImporter('file')}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>Import</span>
            </button>
          </div>
        </header>

        {/* Filters, sort, view mode */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All', count: allDocs.length },
                { id: 'reading', label: 'Reading', count: readingCount },
                { id: 'bookmarked', label: 'Bookmarked', count: bookmarkedCount },
              ] as const
            ).map((pill) => {
              const active = filter === pill.id && !selectedTag;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => {
                    setFilter(pill.id);
                    setSelectedTag(null);
                  }}
                  className={`tnum inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors duration-150 ${
                    active
                      ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="font-mono text-[11px] opacity-80">{pill.count}</span>
                </button>
              );
            })}

            {allTags.length > 0 ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setTagMenuOpen((v) => !v)}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition-colors duration-150 ${
                    selectedTag
                      ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Tag size={12} strokeWidth={1.75} aria-hidden="true" />
                  <span>{selectedTag ?? 'Tags'}</span>
                </button>

                {tagMenuOpen ? (
                  <div
                    role="menu"
                    className="absolute top-9 left-0 z-[var(--z-popover)] min-w-[160px] rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1 shadow-[0_12px_28px_rgba(0,0,0,0.72)] backdrop-blur-xl"
                  >
                    <GlideHighlightList glideRadius="5px">
                      <button
                        type="button"
                        data-glide-item
                        onClick={() => {
                          setSelectedTag(null);
                          setTagMenuOpen(false);
                        }}
                        className="relative z-[1] flex h-7 w-full cursor-pointer items-center rounded px-2 text-left text-[12.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        All tags
                      </button>
                      {allTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          data-glide-item
                          onClick={() => {
                            setSelectedTag(tag);
                            setFilter('all');
                            setTagMenuOpen(false);
                          }}
                          className={`relative z-[1] flex h-7 w-full cursor-pointer items-center rounded px-2 text-left text-[12.5px] ${
                            selectedTag === tag
                              ? 'bg-[rgba(242,184,102,0.06)] text-[var(--accent-lamp)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {tag}
                        </button>
                      ))}
                    </GlideHighlightList>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as ShelfSort)}
              aria-label="Sort books"
              className="h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--ink-secondary)] outline-none focus:border-[var(--border-focus)]"
            >
              <option value="recent_read">Recently read</option>
              <option value="recent_added">Recently added</option>
              <option value="title">Title A-Z</option>
              <option value="words">Word count</option>
            </select>

            <TooltipGroup>
              <div className="inline-flex h-8 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5">
                <AppTooltip content="Grid view">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Grid view"
                    aria-pressed={viewMode === 'grid'}
                    className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded ${
                      viewMode === 'grid'
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Grid2x2 size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </AppTooltip>
                <AppTooltip content="List view">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="List view"
                    aria-pressed={viewMode === 'list'}
                    className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded ${
                      viewMode === 'list'
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <List size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </AppTooltip>
              </div>
            </TooltipGroup>
          </div>
        </div>

        {/* Empty shelf state */}
        {allDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] px-6 py-16 text-center">
            <p className="max-w-[420px] text-[14.5px] leading-[1.55] text-[var(--ink-secondary)]">
              No books on the shelf. Drop an .epub, .docx, .html, or .md file, or paste text.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => openImporter('file')}
                className="h-8 rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
              >
                Import file
              </button>
              <button
                type="button"
                onClick={() => openImporter('paste')}
                className="h-8 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                Paste text
              </button>
            </div>
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-6 py-12 text-center">
            <p className="text-[13.5px] text-[var(--ink-secondary)]">
              No books match the current filter.
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <RevealGrid className="grid grid-cols-[repeat(auto-fill,minmax(172px,1fr))] gap-4">
            {filteredDocs.map((doc) => (
              <BookCard
                key={doc.id}
                doc={doc}
                onToggleBookmark={(d) => void handleToggleBookmark(d)}
                onEdit={(d) => setEditingDoc(d)}
                onExport={(d) => void handleExport(d)}
                onDelete={(d) => void handleDelete(d)}
                onCheckUpdates={(d) => void handleCheckUpdates(d)}
              />
            ))}
          </RevealGrid>
        ) : (
          <div
            data-lenis-prevent
            className="overflow-x-auto rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] backdrop-blur-md"
          >
            <div className="min-w-[640px]">
              <div className="font-pixel grid grid-cols-[minmax(200px,2fr)_minmax(100px,1fr)_64px_76px_76px_112px_92px] items-center border-b border-[var(--border-subtle)] text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                <span className="px-4 py-2.5">Title</span>
                <span className="px-3 py-2.5">Author</span>
                <span className="px-3 py-2.5">Source</span>
                <span className="px-3 py-2.5 text-right">Chapters</span>
                <span className="px-3 py-2.5 text-right">Words</span>
                <span className="px-3 py-2.5">Progress</span>
                <span className="px-4 py-2.5 text-right">Last read</span>
              </div>
              <GlideHighlightList
                role="list"
                aria-label="Library books"
                glideRadius="6px"
                className="p-1"
              >
                {filteredDocs.map((doc) => {
                  const colors = resolveCoverStyle(doc.coverAccent);
                  return (
                    <Link
                      key={doc.id}
                      href={`/library/${doc.id}`}
                      role="listitem"
                      data-glide-item
                      className="relative z-[1] grid grid-cols-[minmax(200px,2fr)_minmax(100px,1fr)_64px_76px_76px_112px_92px] items-center rounded-[6px] text-left transition-colors duration-100"
                    >
                      <span className="flex min-w-0 items-center gap-2.5 px-3 py-2 font-serif text-[14.5px] font-medium text-[var(--ink-primary)]">
                        <span
                          style={{ backgroundColor: colors.body }}
                          className="h-4 w-1.5 shrink-0 rounded-sm"
                          aria-hidden="true"
                        />
                        <span className="truncate">{doc.title}</span>
                        {doc.isBookmarked ? (
                          <Bookmark
                            size={12}
                            className="shrink-0 fill-[var(--accent-lamp)] text-[var(--accent-lamp)]"
                            aria-label="Bookmarked"
                          />
                        ) : null}
                      </span>
                      <span className="truncate px-3 py-2 text-[12.5px] text-[var(--ink-secondary)]">
                        {doc.author || 'Unknown'}
                      </span>
                      <span className="px-3 py-2 font-mono text-[11px] uppercase text-[var(--ink-muted)]">
                        {doc.sourceType}
                      </span>
                      <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-secondary)]">
                        {doc.chapterCount}
                      </span>
                      <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-secondary)]">
                        {formatWordCount(doc.wordCount)}
                      </span>
                      <span className="tnum truncate px-3 py-2 font-mono text-[11.5px] text-[var(--ink-secondary)]">
                        {formatShortProgress(doc)}
                      </span>
                      <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-muted)]">
                        {formatRelativeDate(doc.lastReadAt)}
                      </span>
                    </Link>
                  );
                })}
              </GlideHighlightList>
            </div>
          </div>
        )}

        {/* Full-viewport drag-drop overlay */}
        {dragOverlay ? (
          <div className="pointer-events-none fixed inset-4 z-[var(--z-modal)] flex flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-[var(--accent-lamp)] bg-[rgba(0,0,0,0.80)] backdrop-blur-sm">
            <Upload
              size={28}
              strokeWidth={1.75}
              className="mb-3 text-[var(--accent-lamp)]"
              aria-hidden="true"
            />
            <p className="font-serif text-[20px] font-medium text-[var(--ink-primary)]">
              Drop file to add to library
            </p>
            <p className="mt-1 text-[13px] text-[var(--ink-secondary)]">
              Supports .epub, .docx, .html, .md, and .txt
            </p>
          </div>
        ) : null}

        {importerOpen ? (
          <ImporterModal
            initialTab={importerTab}
            initialImported={droppedBook}
            initialPasteHtml={pasteSeed.html}
            initialPasteText={pasteSeed.text}
            onClose={() => setImporterOpen(false)}
            onSaved={() => setImporterOpen(false)}
          />
        ) : null}

        {editingDoc ? (
          <EditBookPopover
            key={editingDoc.id}
            doc={editingDoc}
            onClose={() => setEditingDoc(null)}
          />
        ) : null}

        <button
          type="button"
          aria-label="Back to top"
          title="Back to top"
          aria-hidden={!showBackToTop}
          tabIndex={showBackToTop ? 0 : -1}
          onClick={handleBackToTop}
          className={`fixed bottom-[calc(var(--ledge-height)+16px)] left-4 z-[var(--z-sticky)] inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-secondary)] backdrop-blur-md transition-[opacity,color,border-color,transform] duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97] ${
            showBackToTop ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <ArrowUp size={15} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </AppContextMenu>
  );
}

export default function LibraryPage() {
  return (
    <RoomCanvas>
      <Suspense fallback={null}>
        <LibraryShelfContent />
      </Suspense>
    </RoomCanvas>
  );
}
