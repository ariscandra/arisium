'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { Popover } from '@base-ui/react/popover';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Grid2x2,
  List,
  PenLine,
  Plus,
  Search,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import { BookCard } from '@/components/library/BookCard';
import { BookListRow } from '@/components/library/BookListRow';
import { EditBookPopover } from '@/components/library/EditBookPopover';
import { LibraryTagsPopover } from '@/components/library/LibraryTagsPopover';
import { RoomCanvas } from '@/components/shell/RoomCanvas';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { AppContextMenu, type ContextMenuEntry } from '@/components/ui/ContextMenu';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { ModalPortal } from '@/components/ui/ModalPortal';
import { RevealGrid } from '@/components/ui/RevealGrid';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import {
  classifyFolderFiles,
  collectFilesFromDropDataTransfer,
  exportBookMarkdown,
  importFile,
} from '@/lib/import';
import {
  checkBookForUpdatesNow,
  enqueueAutoChecksForLibrary,
} from '@/lib/import/chapter-sync';
import {
  computeTagFacets,
  filterLibraryDocs,
  type LibraryStatusFilter,
  type TagMatchMode,
} from '@/lib/library/tag-filter';
import {
  formatShortcut,
  isEditableTarget,
  useHotkey,
  useIsMac,
} from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import type { LibraryItem } from '@/lib/types';

type ShelfSort = 'recent_read' | 'recent_added' | 'title' | 'words';
type ViewMode = 'grid' | 'list';

const SORT_OPTIONS: ReadonlyArray<{ id: ShelfSort; label: string }> = [
  { id: 'recent_read', label: 'Recently read' },
  { id: 'recent_added', label: 'Recently added' },
  { id: 'title', label: 'Title A-Z' },
  { id: 'words', label: 'Word count' },
];

const SORT_COLLISION_PADDING = {
  top: 8,
  right: 8,
  bottom: 56,
  left: 8,
};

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

let cachedLibraryDocs: LibraryItem[] | undefined;
const EMPTY_DOCS: LibraryItem[] = [];

function LibraryShelfContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();
  const { importerOpen, openImporter } = useWorkspaceOverlays();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const statusButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Metadata-only shelf query: never touches documentChapters on shelf render.
  const allDocs = useLiveQuery(
    async () => {
      const rows = await db.documents.toArray();
      const activeRows = rows.filter((row) => row.deletedAt === null);
      cachedLibraryDocs = activeRows;
      return activeRows;
    },
    [],
    cachedLibraryDocs,
  );
  const docsLoaded = allDocs !== undefined;
  const docs = allDocs ?? EMPTY_DOCS;

  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [statusFilter, setStatusFilter] = useState<LibraryStatusFilter>('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagMatchMode, setTagMatchMode] = useState<TagMatchMode>('all');
  const [sort, setSort] = useState<ShelfSort>('recent_read');
  const [sortOpen, setSortOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');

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
    if (autoCheckedVisitRef.current || docs.length === 0) return;
    autoCheckedVisitRef.current = true;
    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      enqueueAutoChecksForLibrary(docs);
    }
  }, [docs]);

  // Backwards-compatible ?import=1 trigger opens global importer and cleans URL
  useEffect(() => {
    if (searchParams.get('import') !== '1') return;
    const timer = setTimeout(() => {
      openImporter({ tab: 'file' });
      router.replace('/library', { scroll: false });
    }, 0);
    return () => clearTimeout(timer);
  }, [searchParams, openImporter, router]);

  // Library keyboard shortcuts
  useHotkey('/', () => searchInputRef.current?.focus());
  useHotkey('mod+f', () => searchInputRef.current?.focus(), { allowInInput: true });
  useHotkey('i', () => openImporter({ tab: 'file' }), { enabled: !importerOpen });

  // Ctrl/Cmd+V anywhere on /library outside inputs opens Paste tab directly
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (importerOpen || editingDoc) return;
      if (isEditableTarget(event.target)) return;
      const html = event.clipboardData?.getData('text/html') ?? '';
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!html && !text) return;
      event.preventDefault();
      openImporter({
        tab: 'paste',
        initialPasteHtml: html,
        initialPasteText: text,
      });
    };

    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [importerOpen, editingDoc, openImporter]);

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
      const dt = e.dataTransfer;
      if (!dt) return;
      const droppedFiles = Array.from(dt.files ?? []);
      const hasDirectoryEntry = Array.from(dt.items ?? []).some((item) => {
        const withEntry = item as DataTransferItem & {
          webkitGetAsEntry?: () => { isDirectory?: boolean } | null;
        };
        return Boolean(withEntry.webkitGetAsEntry?.()?.isDirectory);
      });

      if (hasDirectoryEntry || droppedFiles.length > 1) {
        void collectFilesFromDropDataTransfer(dt)
          .then(({ files, rootFolderName }) => {
            if (files.length === 0) {
              toast({
                message: 'No .md or .txt files found in that folder.',
                tone: 'danger',
              });
              return;
            }
            const preview = classifyFolderFiles(
              files,
              rootFolderName ?? undefined,
            );
            openImporter({ tab: 'file', initialFolderPreview: preview });
          })
          .catch((err) => {
            toast({
              message:
                err instanceof Error
                  ? err.message
                  : 'Could not read that folder.',
              tone: 'danger',
            });
          });
        return;
      }

      const file = droppedFiles[0];
      if (!file) return;
      void importFile(file)
        .then((book) => {
          openImporter({ tab: 'file', initialImported: book });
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
  }, [importerOpen, openImporter, toast]);

  const readingCount = useMemo(
    () =>
      docs.filter((d) => d.scrollProgress > 0 && d.scrollProgress < 1).length,
    [docs],
  );
  const bookmarkedCount = useMemo(
    () => docs.filter((d) => d.isBookmarked).length,
    [docs],
  );

  const tagFacets = useMemo(
    () => computeTagFacets(docs, statusFilter, selectedTags),
    [docs, statusFilter, selectedTags],
  );

  const filteredDocs = useMemo(() => {
    const matched = filterLibraryDocs(docs, {
      statusFilter,
      query,
      selectedTags,
      matchMode: tagMatchMode,
    });

    return [...matched].sort((a, b) => {
      if (sort === 'recent_read') {
        const diff = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0);
        return diff !== 0 ? diff : b.createdAt - a.createdAt;
      }
      if (sort === 'recent_added') return b.createdAt - a.createdAt;
      if (sort === 'title') return a.title.localeCompare(b.title);
      return b.wordCount - a.wordCount;
    });
  }, [docs, statusFilter, query, selectedTags, tagMatchMode, sort]);

  const handleToggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  }, []);

  const handleRemoveTag = useCallback((tag: string) => {
    setSelectedTags((prev) => prev.filter((item) => item !== tag));
  }, []);

  const handleClearTags = useCallback(() => {
    setSelectedTags([]);
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setStatusFilter('all');
    setQuery('');
    setSelectedTags([]);
  }, []);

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

  const statusSegments = useMemo(
    () =>
      [
        { id: 'all' as const, label: 'All', count: docs.length },
        { id: 'reading' as const, label: 'Reading', count: readingCount },
        {
          id: 'bookmarked' as const,
          label: 'Bookmarked',
          count: bookmarkedCount,
        },
      ] as const,
    [docs.length, readingCount, bookmarkedCount],
  );

  const handleStatusKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % statusSegments.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + statusSegments.length) % statusSegments.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = statusSegments.length - 1;
    }
    if (nextIndex === -1) return;
    event.preventDefault();
    setStatusFilter(statusSegments[nextIndex].id);
    statusButtonRefs.current[nextIndex]?.focus();
  };

  const activeSortLabel =
    SORT_OPTIONS.find((opt) => opt.id === sort)?.label ?? 'Recently read';

  const hasAnyActiveFilter =
    statusFilter !== 'all' || query.trim().length > 0 || selectedTags.length > 0;

  const emptyCanvasMenu = useMemo<ContextMenuEntry[]>(
    () => [
      {
        kind: 'item',
        id: 'import',
        label: 'Import file',
        icon: Upload,
        shortcut: formatShortcut('alt+i', isMac),
        onSelect: () => openImporter({ tab: 'file' }),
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
        {/* Row 1: Header + Search + Fic studio + Import (uniform h-8 controls) */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap">
          <div className="flex items-baseline gap-3">
            <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
              Reading library
            </h1>
            {docsLoaded ? (
              <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                {docs.length}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 sm:order-3">
            <Link
              href="/library/studio"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
            >
              <PenLine size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Fic studio</span>
            </Link>

            <button
              type="button"
              onClick={() => openImporter({ tab: 'file' })}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>Import</span>
            </button>
          </div>

          <div className="relative w-full sm:order-2 sm:ml-auto sm:w-[196px] lg:w-[232px]">
            <Search
              size={14}
              strokeWidth={1.75}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="text"
              role="searchbox"
              value={query}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search books"
              aria-label="Search library"
              className="h-8 w-full appearance-none rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] pr-8 pl-8 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
            />
            {query.length > 0 ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                className="absolute top-1/2 right-1 inline-flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-120 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : !searchFocused ? (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-[var(--ink-muted)]"
              >
                /
              </kbd>
            ) : null}
          </div>
        </header>

        {/* Row 2: Composable Status bar + Tags popover + OLED Sort + Grid/List toggle */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 lg:flex-nowrap">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="radiogroup"
                aria-label="Filter by reading status"
                className="inline-flex h-8 items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
              >
                {statusSegments.map((segment, index) => {
                  const active = statusFilter === segment.id;
                  return (
                    <button
                      key={segment.id}
                      ref={(node) => {
                        statusButtonRefs.current[index] = node;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => setStatusFilter(segment.id)}
                      onKeyDown={(event) => handleStatusKeyDown(event, index)}
                      className={`tnum inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[5px] border px-2.5 text-[12px] font-medium transition-colors duration-120 ${
                        active
                          ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                          : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <span>{segment.label}</span>
                      {docsLoaded ? (
                        <span className="font-mono text-[11px] opacity-75 max-[380px]:hidden">
                          {segment.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {tagFacets.length > 0 ? (
                <LibraryTagsPopover
                  facets={tagFacets}
                  selectedTags={selectedTags}
                  matchMode={tagMatchMode}
                  onToggleTag={handleToggleTag}
                  onMatchModeChange={setTagMatchMode}
                  onClearTags={handleClearTags}
                />
              ) : null}
            </div>

            <div className="ml-auto flex items-center gap-2">
              <Popover.Root open={sortOpen} onOpenChange={setSortOpen}>
                <Popover.Trigger
                  type="button"
                  aria-label={`Sort books: ${activeSortLabel}`}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <span className="text-[var(--ink-muted)]">Sort:</span>
                  <span className="text-[var(--ink-primary)]">
                    {activeSortLabel}
                  </span>
                  <ChevronDown
                    size={12}
                    strokeWidth={1.75}
                    className={`opacity-75 transition-transform duration-150 ${
                      sortOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </Popover.Trigger>

                <Popover.Portal>
                  <Popover.Positioner
                    side="bottom"
                    align="end"
                    sideOffset={6}
                    collisionPadding={SORT_COLLISION_PADDING}
                    className="z-[var(--z-popover)] outline-none"
                  >
                    <Popover.Popup
                      aria-label="Sort order"
                      className="popover w-[180px] rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-1 text-[var(--ink-primary)] shadow-[0_14px_34px_rgba(0,0,0,0.75)] backdrop-blur-xl outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-[130ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0"
                    >
                      <GlideHighlightList glideRadius="5px">
                        {SORT_OPTIONS.map((option) => {
                          const active = sort === option.id;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              data-glide-item
                              aria-pressed={active}
                              onClick={() => {
                                setSort(option.id);
                                setSortOpen(false);
                              }}
                              className={`relative z-[1] flex h-7 w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2.5 text-left text-[12.5px] font-medium transition-colors duration-100 ${
                                active
                                  ? 'text-[var(--accent-lamp)]'
                                  : 'text-[var(--ink-primary)]'
                              }`}
                            >
                              <span>{option.label}</span>
                              {active ? (
                                <Check
                                  size={13}
                                  strokeWidth={2}
                                  className="shrink-0 text-[var(--accent-lamp)]"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </GlideHighlightList>
                    </Popover.Popup>
                  </Popover.Positioner>
                </Popover.Portal>
              </Popover.Root>

              <TooltipGroup>
                <div className="inline-flex h-8 items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5">
                  <AppTooltip content="Grid view">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Grid view"
                      aria-pressed={viewMode === 'grid'}
                      className={`inline-flex h-[26px] w-[28px] cursor-pointer items-center justify-center rounded-[5px] transition-colors duration-120 ${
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
                      className={`inline-flex h-[26px] w-[28px] cursor-pointer items-center justify-center rounded-[5px] transition-colors duration-120 ${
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

          {/* Row 3: Conditional active tags strip (0px when no tags are selected) */}
          {selectedTags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => handleRemoveTag(tag)}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] px-2 text-[11.5px] font-medium text-[var(--accent-lamp)] transition-colors duration-120 hover:bg-[rgba(242,184,102,0.2)] active:scale-[0.97]"
                >
                  <span>#{tag}</span>
                  <X size={11} strokeWidth={2} aria-hidden="true" />
                </button>
              ))}

              {selectedTags.length >= 2 ? (
                <div
                  role="radiogroup"
                  aria-label="Active tag match mode"
                  className="ml-0.5 inline-flex h-6 items-center gap-0.5 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-[11px]"
                >
                  <span className="px-1.5 text-[var(--ink-muted)]">Match:</span>
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'any', label: 'Any' },
                    ] as const
                  ).map((option) => {
                    const active = tagMatchMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setTagMatchMode(option.id)}
                        className={`h-[18px] cursor-pointer rounded-[3px] px-1.5 font-medium transition-colors duration-100 ${
                          active
                            ? 'bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <div className="ml-auto flex items-center gap-3">
                <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                  {filteredDocs.length} of {docs.length}{' '}
                  {docs.length === 1 ? 'book' : 'books'}
                </span>
                <button
                  type="button"
                  onClick={handleClearTags}
                  className="cursor-pointer text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-120 hover:text-[var(--ink-primary)]"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Shelf body (quiet canvas on cold load before Dexie resolves) */}
        {!docsLoaded ? (
          <div className="min-h-[40vh]" aria-hidden="true" />
        ) : docs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] px-6 py-16 text-center">
            <p className="max-w-[420px] text-[14.5px] leading-[1.55] text-[var(--ink-secondary)]">
              No books on the shelf. Drop an .epub, .docx, .html, or .md file, or paste text.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => openImporter({ tab: 'file' })}
                className="h-8 cursor-pointer rounded-md bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
              >
                Import file
              </button>
              <button
                type="button"
                onClick={() => openImporter({ tab: 'paste' })}
                className="h-8 cursor-pointer rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:text-[var(--ink-primary)] active:scale-[0.97]"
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
            {hasAnyActiveFilter ? (
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="mt-3 inline-flex h-8 cursor-pointer items-center rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] active:scale-[0.97]"
              >
                Clear filters
              </button>
            ) : null}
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
                {filteredDocs.map((doc) => (
                  <BookListRow
                    key={doc.id}
                    doc={doc}
                    lastReadLabel={formatRelativeDate(doc.lastReadAt)}
                    onToggleBookmark={(d) => void handleToggleBookmark(d)}
                    onEdit={(d) => setEditingDoc(d)}
                    onExport={(d) => void handleExport(d)}
                    onDelete={(d) => void handleDelete(d)}
                    onCheckUpdates={(d) => void handleCheckUpdates(d)}
                  />
                ))}
              </GlideHighlightList>
            </div>
          </div>
        )}

        {/* Full-viewport drag-drop overlay (portaled to document.body per NB1) */}
        <ModalPortal open={dragOverlay} pauseScroll={false}>
          <div className="pointer-events-none fixed inset-0 z-[var(--z-modal)] flex items-center justify-center bg-[var(--bg-modal-scrim)] p-4">
            <div className="flex h-full w-full flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-[var(--accent-lamp)]">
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
          </div>
        </ModalPortal>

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
