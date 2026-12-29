'use client';

import {
  ViewTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  ChapterDrawer,
  type ChapterMetaItem,
} from '@/components/library/ChapterDrawer';
import { ChapterEditor } from '@/components/library/ChapterEditor';
import { ReaderBar } from '@/components/library/ReaderBar';
import { SelectionPopover } from '@/components/library/SelectionPopover';
import { TidyDiffBanner } from '@/components/library/TidyDiffBanner';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import {
  countWords,
  formatWordCount,
  renderMarkdownToSafeHtml,
} from '@/lib/import/sanitize';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import { workspaceBus } from '@/lib/mochi/events';
import {
  DEFAULT_READER_PREFS,
  type DocumentChapter,
  type LibraryItem,
  type MochiState,
  type Note,
  type ReaderPrefs,
} from '@/lib/types';

export interface ReaderViewProps {
  documentId: string;
}

const SCROLL_THROTTLE_MS = 250;

function computeDocProgress(
  chapterIndex: number,
  chapterCount: number,
  chapterRatio: number,
): number {
  const count = Math.max(1, chapterCount);
  const clampedRatio = Math.max(0, Math.min(1, chapterRatio));
  return Math.max(0, Math.min(1, (chapterIndex + clampedRatio) / count));
}

export function ReaderView({ documentId }: ReaderViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast, undoToast } = useToast();

  const sheetRef = useRef<HTMLElement>(null);
  const tidyAbortRef = useRef<AbortController | null>(null);
  const restoredKeyRef = useRef<string | null>(null);
  const autoTidyTriggeredRef = useRef(false);

  // Load 1 LibraryItem metadata row
  const doc = useLiveQuery(
    () => db.documents.get(documentId),
    [documentId],
    undefined as LibraryItem | undefined,
  );

  // Load lightweight chapter metadata list (never retains all chapter bodies in state)
  const chapterMeta = useLiveQuery(
    async (): Promise<ChapterMetaItem[]> => {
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
        }));
    },
    [documentId],
    [] as ChapterMetaItem[],
  );

  // Load ReaderPrefs from singleton MochiState
  const mochiState = useLiveQuery(
    () => db.mochiState.get('singleton'),
    [],
    undefined as MochiState | undefined,
  );

  const prefs: ReaderPrefs = mochiState?.readerPrefs ?? DEFAULT_READER_PREFS;

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const initializedIndexRef = useRef(false);

  useEffect(() => {
    if (doc && !initializedIndexRef.current) {
      initializedIndexRef.current = true;
      setActiveIndex(
        Math.max(0, Math.min(Math.max(0, doc.chapterCount - 1), doc.currentChapterIndex)),
      );
    }
  }, [doc]);

  // Load ONLY the active DocumentChapter row via compound index [documentId+chapterIndex]
  const activeChapter = useLiveQuery(
    async (): Promise<DocumentChapter | null> => {
      const row = await db.documentChapters
        .where('[documentId+chapterIndex]')
        .equals([documentId, activeIndex])
        .first();
      if (!row || row.deletedAt !== null) return null;
      return row;
    },
    [documentId, activeIndex],
    undefined as DocumentChapter | null | undefined,
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [liveProgress, setLiveProgress] = useState(0);

  // On-demand edit state
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  // Streaming AI Tidy state
  const [tidyOpen, setTidyOpen] = useState(false);
  const [tidyStreaming, setTidyStreaming] = useState(false);
  const [tidyText, setTidyText] = useState('');
  const [tidyError, setTidyError] = useState<string | null>(null);

  const latestRef = useRef<{
    doc: LibraryItem | undefined;
    chapter: DocumentChapter | null | undefined;
    chapterCount: number;
    activeIndex: number;
  }>({
    doc,
    chapter: activeChapter,
    chapterCount: Math.max(1, chapterMeta.length || doc?.chapterCount || 1),
    activeIndex,
  });

  useEffect(() => {
    latestRef.current = {
      doc,
      chapter: activeChapter,
      chapterCount: Math.max(1, chapterMeta.length || doc?.chapterCount || 1),
      activeIndex,
    };
  }, [doc, activeChapter, chapterMeta.length, activeIndex]);

  const flushScrollPosition = useCallback(async () => {
    const { doc: currentDoc, chapter: currentCh, chapterCount } = latestRef.current;
    if (!currentDoc || !currentCh || typeof window === 'undefined') return;

    const maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    const offsetPx = Math.max(0, Math.round(window.scrollY));
    const chapterRatio = maxScroll > 0 ? Math.min(1, offsetPx / maxScroll) : 1;
    const docProgress = computeDocProgress(
      currentCh.chapterIndex,
      chapterCount,
      chapterRatio,
    );

    setLiveProgress(chapterRatio);

    await mutateLocal('documentChapters', currentCh.id, (prev, now) => {
      if (!prev) return currentCh;
      return {
        ...prev,
        scrollOffsetPx: offsetPx,
        updatedAt: now,
      };
    });

    await mutateLocal('documents', currentDoc.id, (prev, now) => {
      if (!prev) return currentDoc;
      return {
        ...prev,
        currentChapterIndex: currentCh.chapterIndex,
        scrollProgress: docProgress,
        lastReadAt: now,
        updatedAt: now,
      };
    });
  }, []);

  // Synchronous scroll restoration on mount / chapter change
  useLayoutEffect(() => {
    if (!activeChapter || isEditing) return;
    const key = `${activeChapter.id}`;
    if (restoredKeyRef.current === key) return;
    restoredKeyRef.current = key;

    const targetY = Math.max(0, activeChapter.scrollOffsetPx || 0);
    window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });

    const maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    setLiveProgress(maxScroll > 0 ? Math.min(1, targetY / maxScroll) : 0);
  }, [activeChapter, isEditing]);

  // 250ms throttled scroll listener + visibilitychange + unmount flush
  useEffect(() => {
    let lastSave = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const updateProgressHairline = () => {
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      setLiveProgress(
        maxScroll > 0 ? Math.max(0, Math.min(1, window.scrollY / maxScroll)) : 1,
      );
    };

    const scheduleSave = () => {
      updateProgressHairline();
      const now = Date.now();
      if (now - lastSave >= SCROLL_THROTTLE_MS) {
        lastSave = now;
        void flushScrollPosition();
        return;
      }
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          lastSave = Date.now();
          void flushScrollPosition();
        }, SCROLL_THROTTLE_MS - (now - lastSave));
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushScrollPosition();
      }
    };

    window.addEventListener('scroll', scheduleSave, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('scroll', scheduleSave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void flushScrollPosition();
    };
  }, [flushScrollPosition]);

  // Persist ReaderPrefs to mochiState singleton (initializing if absent)
  const updateReaderPrefs = useCallback(
    async (patch: Partial<ReaderPrefs>) => {
      await mutateLocal('mochiState', 'singleton', (prev, now): MochiState => {
        const base: MochiState = prev ?? {
          id: 'singleton',
          energy: 88,
          boredom: 18,
          affection: 76,
          lastTickAt: now,
          lastFedAt: null,
          posXRatio: 0.55,
          activityLevel: 'normal',
          stayHere: false,
          sfxEnabled: false,
          proactiveNudgesEnabled: true,
          showAmbientGreetings: true,
          readerPrefs: { ...DEFAULT_READER_PREFS },
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        return {
          ...base,
          readerPrefs: { ...base.readerPrefs, ...patch },
          updatedAt: now,
        };
      });
    },
    [],
  );

  const switchChapter = useCallback(
    async (targetIndex: number) => {
      const total = Math.max(1, chapterMeta.length || doc?.chapterCount || 1);
      const bounded = Math.max(0, Math.min(total - 1, targetIndex));
      if (bounded === activeIndex) return;
      if (isEditing) {
        if (activeChapter) {
          const nextWordCount = countWords(editContent);
          await mutateLocal('documentChapters', activeChapter.id, (prev, now) => {
            if (!prev) return activeChapter;
            return {
              ...prev,
              title: editTitle.trim() || prev.title,
              contentMarkdown: editContent,
              wordCount: nextWordCount,
              updatedAt: now,
            };
          });
        }
        setIsEditing(false);
      }
      await flushScrollPosition();
      restoredKeyRef.current = null;
      setTidyOpen(false);
      tidyAbortRef.current?.abort();
      setTidyStreaming(false);
      setActiveIndex(bounded);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
    },
    [
      activeIndex,
      activeChapter,
      chapterMeta.length,
      doc?.chapterCount,
      editContent,
      editTitle,
      flushScrollPosition,
      isEditing,
    ],
  );

  const handleToggleEdit = useCallback(async () => {
    if (!activeChapter || !doc) return;
    if (!isEditing) {
      await flushScrollPosition();
      setEditTitle(activeChapter.title);
      setEditContent(activeChapter.contentMarkdown);
      setTidyOpen(false);
      setIsEditing(true);
      return;
    }

    const nextTitle = editTitle.trim() || activeChapter.title;
    const nextWords = countWords(editContent);
    const wordDelta = nextWords - activeChapter.wordCount;

    await mutateLocal('documentChapters', activeChapter.id, (prev, now) => {
      if (!prev) return activeChapter;
      return {
        ...prev,
        title: nextTitle,
        contentMarkdown: editContent,
        wordCount: nextWords,
        updatedAt: now,
      };
    });

    if (wordDelta !== 0) {
      await mutateLocal('documents', doc.id, (prev, now) => {
        if (!prev) return doc;
        return {
          ...prev,
          wordCount: Math.max(0, prev.wordCount + wordDelta),
          updatedAt: now,
        };
      });
    }

    restoredKeyRef.current = null;
    setIsEditing(false);
    toast({ message: 'Chapter saved.', tone: 'success', durationMs: 2500 });
  }, [activeChapter, doc, editContent, editTitle, flushScrollPosition, isEditing, toast]);

  const handleStartTidy = useCallback(async () => {
    if (!activeChapter || isEditing) return;
    tidyAbortRef.current?.abort();
    const controller = new AbortController();
    tidyAbortRef.current = controller;

    setTidyOpen(true);
    setTidyStreaming(true);
    setTidyText('');
    setTidyError(null);

    try {
      const res = await fetch('/api/ai/tidy-markdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: activeChapter.contentMarkdown }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setTidyError(
          body.error ||
            'Could not reach the tidy service right now. Original chapter is untouched.',
        );
        setTidyStreaming(false);
        return;
      }

      if (!res.body) {
        setTidyStreaming(false);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setTidyText(acc);
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setTidyError('Stream ended early. Original chapter is untouched.');
      }
    } finally {
      setTidyStreaming(false);
      tidyAbortRef.current = null;
    }
  }, [activeChapter, isEditing]);

  // Honor ?tidy=1 query param from Library context menu
  useEffect(() => {
    if (
      searchParams.get('tidy') === '1' &&
      activeChapter &&
      !autoTidyTriggeredRef.current
    ) {
      autoTidyTriggeredRef.current = true;
      router.replace(`/library/${documentId}`, { scroll: false });
      void handleStartTidy();
    }
  }, [searchParams, activeChapter, documentId, router, handleStartTidy]);

  // Listen to Mochi right-click "Tidy active note" & Mochi AI tidyNote tool previews
  useEffect(() => {
    const unsubReqTidy = workspaceBus.on('mochi:request-tidy', () => {
      void handleStartTidy();
    });
    const unsubTidyPreview = workspaceBus.on('mochi:tidy-preview', (payload) => {
      if (
        payload.targetType === 'library_chapter' &&
        activeChapter &&
        (payload.targetId === activeChapter.id || payload.targetId === documentId)
      ) {
        tidyAbortRef.current?.abort();
        setIsEditing(false);
        setTidyError(null);
        setTidyStreaming(false);
        setTidyText(payload.proposedMarkdown);
        setTidyOpen(true);
      }
    });
    return () => {
      unsubReqTidy();
      unsubTidyPreview();
    };
  }, [activeChapter, documentId, handleStartTidy]);

  const handleAcceptTidy = useCallback(async () => {
    if (!activeChapter || !doc) return;
    const cleaned = tidyText.trim();
    if (!cleaned) return;
    const previousMarkdown = activeChapter.contentMarkdown;
    const previousWords = activeChapter.wordCount;
    const nextWords = countWords(cleaned);

    await mutateLocal('documentChapters', activeChapter.id, (prev, now) => {
      if (!prev) return activeChapter;
      return {
        ...prev,
        contentMarkdown: cleaned,
        rawSnapshot: prev.rawSnapshot ?? previousMarkdown,
        wordCount: nextWords,
        updatedAt: now,
      };
    });

    await mutateLocal('documents', doc.id, (prev, now) => {
      if (!prev) return doc;
      return {
        ...prev,
        wordCount: Math.max(0, prev.wordCount + (nextWords - previousWords)),
        updatedAt: now,
      };
    });

    setTidyOpen(false);
    setTidyText('');
    workspaceBus.emit('note:tidied', {
      targetType: 'library_chapter',
      targetId: activeChapter.id,
      title: doc.title,
    });
    undoToast('Markdown tidied.', async () => {
      await mutateLocal('documentChapters', activeChapter.id, (prev, now) => {
        if (!prev) return activeChapter;
        return {
          ...prev,
          contentMarkdown: previousMarkdown,
          wordCount: previousWords,
          updatedAt: now,
        };
      });
    });
  }, [activeChapter, doc, tidyText, undoToast]);

  const handleRestoreRaw = useCallback(async () => {
    if (!activeChapter || !activeChapter.rawSnapshot || !doc) return;
    const raw = activeChapter.rawSnapshot;
    const nextWords = countWords(raw);
    const delta = nextWords - activeChapter.wordCount;

    await mutateLocal('documentChapters', activeChapter.id, (prev, now) => {
      if (!prev) return activeChapter;
      return {
        ...prev,
        contentMarkdown: raw,
        wordCount: nextWords,
        updatedAt: now,
      };
    });

    if (delta !== 0) {
      await mutateLocal('documents', doc.id, (prev, now) => {
        if (!prev) return doc;
        return {
          ...prev,
          wordCount: Math.max(0, prev.wordCount + delta),
          updatedAt: now,
        };
      });
    }

    setTidyOpen(false);
    toast({ message: 'Raw import restored.', tone: 'default' });
  }, [activeChapter, doc, toast]);

  const handleToggleBookmark = useCallback(async () => {
    if (!doc) return;
    await mutateLocal('documents', doc.id, (prev, now) => {
      if (!prev) return doc;
      return { ...prev, isBookmarked: !prev.isBookmarked, updatedAt: now };
    });
  }, [doc]);

  // Selection popover actions
  const handleAskMochi = useCallback(
    (quote: string) => {
      try {
        sessionStorage.setItem(
          'arisium:mochi-quote',
          JSON.stringify({
            quote,
            documentId,
            title: doc?.title ?? 'Book',
            chapterTitle: activeChapter?.title ?? '',
          }),
        );
      } catch {
        // Ignore storage errors
      }
      window.dispatchEvent(new CustomEvent('mochi:quote', { detail: { quote } }));
    },
    [documentId, doc, activeChapter],
  );

  const handleCopyQuote = useCallback(
    async (quote: string) => {
      try {
        await navigator.clipboard.writeText(quote);
        toast({ message: 'Quote copied.', tone: 'success' });
      } catch {
        toast({ message: 'Could not copy quote.', tone: 'danger' });
      }
    },
    [toast],
  );

  const handleAddToNotes = useCallback(
    async (quote: string) => {
      const noteId = crypto.randomUUID();
      const sourceLabel = doc?.title ?? 'Library book';
      const chapterLabel = activeChapter?.title ? ` · ${activeChapter.title}` : '';
      const content = `> ${quote.replace(/\n/g, '\n> ')}\n\nSource: ${sourceLabel}${chapterLabel}\n`;

      await mutateLocal('notes', noteId, (_prev, now): Note => ({
        id: noteId,
        title: `Quote: ${sourceLabel}`.slice(0, 300),
        kind: 'learning',
        contentMarkdown: content,
        previousTidyBackup: null,
        tags: ['quote'],
        isPinned: false,
        wordCount: countWords(content),
        lastBrainstormPrompt: null,
        lastBrainstormAt: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }));

      toast({
        message: 'Quote saved to notes.',
        tone: 'success',
        actionLabel: 'Open note',
        actionHref: `/notes/${noteId}`,
      });
    },
    [doc, activeChapter, toast],
  );

  // Reader keyboard shortcuts
  useHotkey('[', () => void switchChapter(activeIndex - 1));
  useHotkey(']', () => void switchChapter(activeIndex + 1));
  useHotkey('mod+\\', () => setDrawerOpen((v) => !v), { allowInInput: true });
  useHotkey(
    'alt+t',
    () =>
      void updateReaderPrefs({
        surface: prefs.surface === 'night' ? 'sepia' : 'night',
      }),
    { allowInInput: true },
  );
  useHotkey(
    'alt+-',
    () =>
      void updateReaderPrefs({
        fontSize: Math.max(14, prefs.fontSize - 1),
      }),
    { allowInInput: true },
  );
  useHotkey(
    'alt+=',
    () =>
      void updateReaderPrefs({
        fontSize: Math.min(26, prefs.fontSize + 1),
      }),
    { allowInInput: true },
  );
  useHotkey('e', () => void handleToggleEdit());

  useEffect(() => {
    return () => {
      tidyAbortRef.current?.abort();
    };
  }, []);

  const renderedHtml = useMemo(() => {
    if (!activeChapter) return '';
    return renderMarkdownToSafeHtml(activeChapter.contentMarkdown);
  }, [activeChapter]);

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

  const totalChapters = Math.max(1, chapterMeta.length || doc.chapterCount || 1);
  const isSepia = prefs.surface === 'sepia';
  const hasRawBackup = Boolean(
    activeChapter?.rawSnapshot &&
      activeChapter.rawSnapshot !== activeChapter.contentMarkdown,
  );

  return (
    <div className="view-canvas">
      <ReaderBar
        title={doc.title}
        chapterCount={totalChapters}
        chapterIndex={activeIndex}
        progress={liveProgress}
        isBookmarked={doc.isBookmarked}
        isEditing={isEditing}
        isTidying={tidyStreaming}
        prefs={prefs}
        onToggleChapters={() => setDrawerOpen((v) => !v)}
        onChangePrefs={(patch) => void updateReaderPrefs(patch)}
        onToggleSurface={() =>
          void updateReaderPrefs({
            surface: prefs.surface === 'night' ? 'sepia' : 'night',
          })
        }
        onStartTidy={() => void handleStartTidy()}
        onToggleEdit={() => void handleToggleEdit()}
        onToggleBookmark={() => void handleToggleBookmark()}
      />

      <ChapterDrawer
        open={drawerOpen}
        chapters={chapterMeta}
        activeIndex={activeIndex}
        onSelect={(idx) => void switchChapter(idx)}
        onClose={() => setDrawerOpen(false)}
      />

      {tidyOpen ? (
        <TidyDiffBanner
          streaming={tidyStreaming}
          streamedText={tidyText}
          error={tidyError}
          hasRawBackup={hasRawBackup}
          onStop={() => {
            tidyAbortRef.current?.abort();
            setTidyStreaming(false);
          }}
          onAccept={() => void handleAcceptTidy()}
          onKeepOriginal={() => {
            setTidyOpen(false);
            setTidyText('');
            setTidyError(null);
          }}
          onRestoreRaw={() => void handleRestoreRaw()}
        />
      ) : null}

      {isEditing && activeChapter ? (
        <ChapterEditor
          title={editTitle}
          content={editContent}
          onChangeTitle={setEditTitle}
          onChangeContent={setEditContent}
          measure={prefs.measure}
        />
      ) : (
        <ViewTransition
          name={`book-cover-${doc.id}`}
          share="book-morph"
          default="none"
        >
          <article
            ref={sheetRef}
            data-theme={isSepia ? 'sepia' : 'night'}
            style={{
              maxWidth: `${prefs.measure + 96}px`,
              backgroundColor: isSepia ? 'var(--paper-bg)' : 'var(--bg-desk)',
              color: isSepia ? 'var(--paper-ink)' : 'var(--ink-primary)',
              borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-subtle)',
            }}
            className="reader-sheet mx-auto w-full rounded-[10px] border px-[clamp(24px,5vw,48px)] py-10 shadow-[0_10px_28px_rgba(4,7,13,0.35)]"
          >
          <div
            style={{ maxWidth: `${prefs.measure}px` }}
            className="mx-auto"
          >
            {/* Chapter header */}
            <header
              style={{
                borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-subtle)',
              }}
              className="mb-8 border-b pb-5"
            >
              {totalChapters > 1 ? (
                <p
                  style={{
                    color: isSepia ? 'var(--paper-muted)' : 'var(--ink-muted)',
                  }}
                  className="tnum mb-2 font-mono text-[11.5px] uppercase tracking-[0.06em]"
                >
                  Chapter {activeIndex + 1} of {totalChapters}
                </p>
              ) : null}
              <h1 className="font-serif text-[28px] leading-[1.22] font-semibold tracking-[-0.022em]">
                {activeChapter?.title ?? doc.title}
              </h1>
              <div
                style={{
                  color: isSepia ? 'var(--paper-secondary)' : 'var(--ink-secondary)',
                }}
                className="tnum mt-2 flex flex-wrap items-center gap-2 text-[12.5px]"
              >
                {doc.author ? <span>{doc.author}</span> : null}
                {doc.author && activeChapter ? (
                  <span aria-hidden="true">·</span>
                ) : null}
                {activeChapter ? (
                  <span className="font-mono text-[11.5px]">
                    {formatWordCount(activeChapter.wordCount)}
                  </span>
                ) : null}
                {hasRawBackup ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => void handleRestoreRaw()}
                      style={{
                        color: isSepia ? 'var(--paper-accent)' : 'var(--accent-lamp)',
                      }}
                      className="text-[12px] font-medium underline-offset-2 hover:underline"
                    >
                      Restore raw import
                    </button>
                  </>
                ) : null}
              </div>
            </header>

            {/* Prose body */}
            <div
              style={{
                fontFamily:
                  prefs.fontFamily === 'sans'
                    ? 'var(--font-sans)'
                    : 'var(--font-serif)',
                fontSize: `${prefs.fontSize}px`,
                lineHeight: prefs.lineHeight,
              }}
              className={`reader-prose [&_p]:mb-[1.35rem] [&_h1]:mt-8 [&_h1]:mb-3 [&_h1]:font-serif [&_h1]:text-[1.45em] [&_h1]:font-semibold [&_h1]:leading-[1.24] [&_h2]:mt-[1.6em] [&_h2]:mb-[0.5em] [&_h2]:font-serif [&_h2]:text-[1.22em] [&_h2]:font-semibold [&_h2]:leading-[1.3] [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:font-serif [&_h3]:text-[1.05em] [&_h3]:font-medium [&_blockquote]:my-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-4 [&_blockquote]:italic [&_ul]:mb-5 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-5 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mb-1.5 [&_hr]:my-8 [&_pre]:my-5 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:p-4 [&_pre]:font-mono [&_pre]:text-[0.82em] [&_code]:rounded [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.86em] [&_table]:my-5 [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_td]:border-b [&_td]:px-2 [&_td]:py-1.5 ${
                isSepia
                  ? '[&_a]:text-[var(--paper-accent)] [&_a]:underline [&_blockquote]:border-[var(--paper-accent)] [&_blockquote]:text-[var(--paper-secondary)] [&_code]:bg-[var(--paper-surface)] [&_hr]:border-[var(--paper-border)] [&_pre]:bg-[var(--paper-surface)] [&_td]:border-[var(--paper-border)] [&_th]:border-[var(--paper-border)]'
                  : '[&_a]:text-[var(--accent-lamp)] [&_a]:underline [&_blockquote]:border-[var(--border-warm)] [&_blockquote]:text-[var(--ink-secondary)] [&_code]:bg-[var(--bg-inset)] [&_hr]:border-[var(--border-subtle)] [&_pre]:bg-[var(--bg-inset)] [&_td]:border-[var(--border-subtle)] [&_th]:border-[var(--border-subtle)]'
              }`}
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />

            {/* Chapter footer navigation */}
            {totalChapters > 1 ? (
              <footer
                style={{
                  borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-subtle)',
                }}
                className="mt-12 flex items-center justify-between gap-3 border-t pt-6"
              >
                <button
                  type="button"
                  disabled={activeIndex <= 0}
                  onClick={() => void switchChapter(activeIndex - 1)}
                  style={{
                    color: isSepia ? 'var(--paper-ink)' : 'var(--ink-primary)',
                    borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-default)',
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-opacity duration-150 hover:opacity-80 disabled:cursor-default disabled:opacity-35"
                >
                  <ChevronLeft size={14} strokeWidth={1.75} />
                  <span>Previous chapter</span>
                </button>

                <span
                  style={{
                    color: isSepia ? 'var(--paper-muted)' : 'var(--ink-muted)',
                  }}
                  className="tnum font-mono text-[11.5px]"
                >
                  {activeIndex + 1} / {totalChapters}
                </span>

                <button
                  type="button"
                  disabled={activeIndex >= totalChapters - 1}
                  onClick={() => void switchChapter(activeIndex + 1)}
                  style={{
                    color: isSepia ? 'var(--paper-ink)' : 'var(--ink-primary)',
                    borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-default)',
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-[13px] font-medium transition-opacity duration-150 hover:opacity-80 disabled:cursor-default disabled:opacity-35"
                >
                  <span>Next chapter</span>
                  <ChevronRight size={14} strokeWidth={1.75} />
                </button>
              </footer>
            ) : null}
          </div>
          </article>
        </ViewTransition>
      )}

      <SelectionPopover
        containerRef={sheetRef}
        onAskMochi={handleAskMochi}
        onCopyQuote={(q) => void handleCopyQuote(q)}
        onAddToNotes={(q) => void handleAddToNotes(q)}
      />
    </div>
  );
}
