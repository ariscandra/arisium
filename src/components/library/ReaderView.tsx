'use client';

import {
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
import { useLenis } from 'lenis/react';
import { ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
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
  formatReadingTime,
  formatWordCount,
  renderMarkdownToSafeHtml,
} from '@/lib/import/sanitize';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import {
  canAcceptScrollWrite,
  canFlushScrollSnapshot,
  readLocalPositionMirror,
  resolveTargetScrollOffset,
  writeLocalPositionMirror,
  type ReaderScrollSnapshot,
} from '@/lib/library/reading-position';
import { isReaderRoute } from '@/lib/library/route-predicates';
import { workspaceBus } from '@/lib/mochi/events';
import {
  cleanAiMarkdownOutput,
  decodeTextEntities,
} from '@/lib/text/clean-markdown';
import {
  DEFAULT_READER_PREFS,
  createDefaultMochiState,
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

const SCROLL_INTERACTION_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'PageDown',
  'PageUp',
  ' ',
  'Spacebar',
  'Home',
  'End',
]);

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
  const lenis = useLenis();

  const sheetRef = useRef<HTMLElement>(null);
  const tidyAbortRef = useRef<AbortController | null>(null);
  const restoredKeyRef = useRef<string | null>(null);
  const autoTidyTriggeredRef = useRef(false);
  const hasRestoredCurrentChapterRef = useRef(false);
  const isSwitchingChapterRef = useRef(false);
  const userInteractedRef = useRef(false);
  const lastValidScrollRef = useRef<ReaderScrollSnapshot | null>(null);
  const lastRestoredYRef = useRef<number | null>(null);
  const isEditingRef = useRef(false);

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

  const [manualIndex, setActiveIndex] = useState<number | null>(null);
  const [initialChapterParam] = useState<string | null>(() =>
    searchParams.get('chapter'),
  );
  const strippedChapterParamRef = useRef(false);
  const chapterQueryParam = searchParams.get('chapter');
  const tidyQueryParam = searchParams.get('tidy');

  const maxIndex = doc ? Math.max(0, doc.chapterCount - 1) : 0;
  const parsedInitialChapter =
    initialChapterParam && /^[1-9]\d*$/.test(initialChapterParam.trim())
      ? Number.parseInt(initialChapterParam.trim(), 10) - 1
      : null;
  const activeIndex =
    manualIndex !== null
      ? Math.max(0, Math.min(maxIndex, manualIndex))
      : doc
        ? Math.max(
            0,
            Math.min(maxIndex, parsedInitialChapter ?? doc.currentChapterIndex),
          )
        : 0;

  useEffect(() => {
    if (!doc || strippedChapterParamRef.current) return;
    if (!chapterQueryParam || !/^[1-9]\d*$/.test(chapterQueryParam.trim())) {
      return;
    }
    strippedChapterParamRef.current = true;
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete('chapter');
    const nextQs = nextParams.toString();
    router.replace(
      nextQs ? `/library/${documentId}/read?${nextQs}` : `/library/${documentId}/read`,
      { scroll: false },
    );
  }, [doc, chapterQueryParam, documentId, router, searchParams]);

  // Load ONLY the active DocumentChapter row via compound index [documentId+chapterIndex],
  // gated on `doc` so Chapter 0 is never fetched or restored before `doc.currentChapterIndex` resolves.
  const docId = doc?.id;
  const activeChapter = useLiveQuery(
    async (): Promise<DocumentChapter | null | undefined> => {
      if (!docId) return undefined;
      const row = await db.documentChapters
        .where('[documentId+chapterIndex]')
        .equals([documentId, activeIndex])
        .first();
      if (!row || row.deletedAt !== null) return null;
      return row;
    },
    [documentId, docId, activeIndex],
    undefined as DocumentChapter | null | undefined,
  );

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [liveProgress, setLiveProgress] = useState(0);
  const [zenMode, setZenMode] = useState(false);
  const [zenPointerTop, setZenPointerTop] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);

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

  useLayoutEffect(() => {
    latestRef.current = {
      doc,
      chapter: activeChapter,
      chapterCount: Math.max(1, chapterMeta.length || doc?.chapterCount || 1),
      activeIndex,
    };
  }, [doc, activeChapter, chapterMeta.length, activeIndex]);

  useEffect(() => {
    isEditingRef.current = isEditing;
  }, [isEditing]);

  const jumpScroll = useCallback(
    (targetY: number) => {
      const clamped = Math.max(0, Math.round(targetY));
      if (lenis) {
        lenis.resize();
        lenis.scrollTo(clamped, { immediate: true, force: true });
      }
      window.scrollTo({ top: clamped, behavior: 'instant' as ScrollBehavior });
      if (lenis) {
        lenis.reset();
      }
    },
    [lenis],
  );

  const jumpScrollRef = useRef(jumpScroll);
  useLayoutEffect(() => {
    jumpScrollRef.current = jumpScroll;
  }, [jumpScroll]);

  const flushScrollSnapshot = useCallback(
    async (
      snapshot: ReaderScrollSnapshot | null,
      fallbackChapter?: DocumentChapter | null,
    ) => {
      const { doc: currentDoc, chapter: currentCh, chapterCount } = latestRef.current;
      if (!currentDoc || !snapshot) return;

      const { chapterId, chapterIndex, offsetPx, maxScroll } = snapshot;
      const chapterRatio = maxScroll > 0 ? Math.min(1, offsetPx / maxScroll) : 0;
      const docProgress = computeDocProgress(
        chapterIndex,
        chapterCount,
        chapterRatio,
      );

      writeLocalPositionMirror(chapterId, {
        offsetPx,
        ratio: chapterRatio,
        maxScroll,
        updatedAt: Date.now(),
      });

      const resolvedFallback =
        fallbackChapter ??
        (currentCh && currentCh.id === chapterId ? currentCh : null) ??
        (await db.documentChapters.get(chapterId)) ??
        null;

      if (!resolvedFallback) return;

      const savedChapter = await mutateLocal(
        'documentChapters',
        chapterId,
        (prev, now) => ({
          ...(prev ?? resolvedFallback),
          scrollOffsetPx: offsetPx,
          updatedAt: now,
        }),
      );

      writeLocalPositionMirror(chapterId, {
        offsetPx,
        ratio: chapterRatio,
        maxScroll,
        updatedAt: savedChapter.updatedAt,
      });

      await mutateLocal('documents', currentDoc.id, (prev, now) => {
        if (!prev) return currentDoc;
        return {
          ...prev,
          currentChapterIndex: chapterIndex,
          scrollProgress: docProgress,
          lastReadAt: now,
          updatedAt: now,
        };
      });
    },
    [],
  );

  const activeChapterId = activeChapter?.id ?? null;
  const activeChapterIndex = activeChapter?.chapterIndex ?? null;

  // Synchronous scroll restoration on mount / chapter change with interruptible rAF + font-ready verify
  useLayoutEffect(() => {
    if (
      !docId ||
      !activeChapterId ||
      activeChapterIndex !== activeIndex ||
      isEditing
    ) {
      return;
    }

    const chapter = latestRef.current.chapter;
    if (!chapter || chapter.id !== activeChapterId) return;

    const key = activeChapterId;
    if (restoredKeyRef.current === key) return;

    restoredKeyRef.current = key;
    hasRestoredCurrentChapterRef.current = false;
    userInteractedRef.current = false;

    let cancelled = false;
    let rafId: number | null = null;

    const applyRestore = () => {
      if (cancelled || userInteractedRef.current) return;
      if (!sheetRef.current || !sheetRef.current.isConnected) return;
      const currentMaxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const mirror = readLocalPositionMirror(chapter.id);
      const targetY = resolveTargetScrollOffset({
        dbOffsetPx: chapter.scrollOffsetPx || 0,
        dbUpdatedAt: chapter.updatedAt || 0,
        mirror,
        currentMaxScroll,
      });

      jumpScrollRef.current(targetY);
      lastRestoredYRef.current = targetY;

      const ratio =
        currentMaxScroll > 0
          ? Math.max(0, Math.min(1, targetY / currentMaxScroll))
          : 0;
      lastValidScrollRef.current = {
        chapterId: chapter.id,
        chapterIndex: chapter.chapterIndex,
        offsetPx: targetY,
        maxScroll: currentMaxScroll,
      };
      setLiveProgress(ratio);
    };

    const markUserInteracted = () => {
      userInteractedRef.current = true;
      hasRestoredCurrentChapterRef.current = true;
      isSwitchingChapterRef.current = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      removeInteractionListeners();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_INTERACTION_KEYS.has(event.key)) {
        markUserInteracted();
      }
    };

    const removeInteractionListeners = () => {
      window.removeEventListener('wheel', markUserInteracted);
      window.removeEventListener('touchstart', markUserInteracted);
      window.removeEventListener('pointerdown', markUserInteracted);
      window.removeEventListener('keydown', onKeyDown);
    };

    window.addEventListener('wheel', markUserInteracted, { passive: true, once: true });
    window.addEventListener('touchstart', markUserInteracted, { passive: true, once: true });
    window.addEventListener('pointerdown', markUserInteracted, { passive: true, once: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });

    applyRestore();

    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      if (cancelled) return;
      if (!userInteractedRef.current) {
        applyRestore();
      }
      hasRestoredCurrentChapterRef.current = true;
      isSwitchingChapterRef.current = false;
    });

    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (cancelled || userInteractedRef.current) return;
        const wasUnlocked = hasRestoredCurrentChapterRef.current;
        hasRestoredCurrentChapterRef.current = false;
        applyRestore();
        hasRestoredCurrentChapterRef.current = wasUnlocked || true;
        isSwitchingChapterRef.current = false;
      });
    }

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      removeInteractionListeners();
      // Reset restored key if torn down before unlock (e.g., React 19 StrictMode remount)
      if (!hasRestoredCurrentChapterRef.current && restoredKeyRef.current === key) {
        restoredKeyRef.current = null;
      }
    };
  }, [docId, activeChapterId, activeChapterIndex, activeIndex, isEditing]);

  // 250ms throttled scroll listener + sync localStorage mirror + pagehide / visibilitychange / unmount flush.
  // Uses useLayoutEffect so scroll listener teardown runs synchronously BEFORE route DOM commit shrinks scrollHeight.
  useLayoutEffect(() => {
    let lastSave = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const persistVerifiedSnapshot = (useMirrorOnlyFirst = true) => {
      const currentCh = latestRef.current.chapter;
      const snapshot = lastValidScrollRef.current;
      if (
        !canFlushScrollSnapshot(
          snapshot,
          {
            hasRestoredCurrentChapter: hasRestoredCurrentChapterRef.current,
            isSwitchingChapter: isSwitchingChapterRef.current,
          },
          currentCh?.id,
        )
      ) {
        return;
      }

      if (useMirrorOnlyFirst) {
        const ratio =
          snapshot.maxScroll > 0
            ? Math.max(0, Math.min(1, snapshot.offsetPx / snapshot.maxScroll))
            : 0;
        writeLocalPositionMirror(snapshot.chapterId, {
          offsetPx: snapshot.offsetPx,
          ratio,
          maxScroll: snapshot.maxScroll,
          updatedAt: Date.now(),
        });
      }

      void flushScrollSnapshot(snapshot, currentCh ?? null);
    };

    const scheduleSave = () => {
      if (!sheetRef.current || !sheetRef.current.isConnected) return;
      if (
        typeof window !== 'undefined' &&
        !isReaderRoute(window.location.pathname)
      ) {
        return;
      }

      const currentCh = latestRef.current.chapter;
      if (
        !canAcceptScrollWrite(
          {
            hasRestoredCurrentChapter: hasRestoredCurrentChapterRef.current,
            isSwitchingChapter: isSwitchingChapterRef.current,
            isEditing: isEditingRef.current,
            activeChapterId: currentCh?.id ?? null,
            activeChapterIndex: latestRef.current.activeIndex,
          },
          currentCh?.id ?? null,
        ) ||
        !currentCh
      ) {
        return;
      }

      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight,
      );
      const offsetPx = Math.max(0, Math.round(window.scrollY));
      const prevSnap = lastValidScrollRef.current;

      // Ignore transient route-shrink clamp events where document height collapses mid-navigation
      if (
        prevSnap &&
        prevSnap.chapterId === currentCh.id &&
        prevSnap.maxScroll > 0 &&
        maxScroll > 0 &&
        maxScroll < prevSnap.maxScroll * 0.4 &&
        offsetPx >= maxScroll - 2
      ) {
        return;
      }

      const ratio =
        maxScroll > 0 ? Math.max(0, Math.min(1, offsetPx / maxScroll)) : 0;

      if (
        lastRestoredYRef.current !== null &&
        Math.abs(offsetPx - lastRestoredYRef.current) > 2
      ) {
        userInteractedRef.current = true;
      }

      setLiveProgress(ratio);

      const snapshot: ReaderScrollSnapshot = {
        chapterId: currentCh.id,
        chapterIndex: currentCh.chapterIndex,
        offsetPx,
        maxScroll,
      };
      lastValidScrollRef.current = snapshot;

      writeLocalPositionMirror(currentCh.id, {
        offsetPx,
        ratio,
        maxScroll,
        updatedAt: Date.now(),
      });

      const now = Date.now();
      if (now - lastSave >= SCROLL_THROTTLE_MS) {
        lastSave = now;
        void flushScrollSnapshot(snapshot, currentCh);
        return;
      }
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          lastSave = Date.now();
          persistVerifiedSnapshot(false);
        }, SCROLL_THROTTLE_MS - (now - lastSave));
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistVerifiedSnapshot(true);
      }
    };

    const onPageHide = () => {
      persistVerifiedSnapshot(true);
    };

    window.addEventListener('scroll', scheduleSave, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('scroll', scheduleSave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      // Unmount flush reads strictly from lastValidScrollRef — never post-navigation window.scrollY
      persistVerifiedSnapshot(true);
    };
  }, [flushScrollSnapshot]);

  // Persist ReaderPrefs to mochiState singleton (initializing if absent)
  const updateReaderPrefs = useCallback(
    async (patch: Partial<ReaderPrefs>) => {
      await mutateLocal('mochiState', 'singleton', (prev, now): MochiState => {
        const base: MochiState = prev ?? createDefaultMochiState(now);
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
        isEditingRef.current = false;
        setIsEditing(false);
      }

      const outgoingSnapshot = lastValidScrollRef.current;
      if (
        canFlushScrollSnapshot(
          outgoingSnapshot,
          {
            hasRestoredCurrentChapter: hasRestoredCurrentChapterRef.current,
            isSwitchingChapter: isSwitchingChapterRef.current,
          },
          activeChapter?.id,
        )
      ) {
        await flushScrollSnapshot(outgoingSnapshot, activeChapter ?? null);
      }

      isSwitchingChapterRef.current = true;
      hasRestoredCurrentChapterRef.current = false;
      restoredKeyRef.current = null;
      lastValidScrollRef.current = null;
      setTidyOpen(false);
      tidyAbortRef.current?.abort();
      setTidyStreaming(false);
      setActiveIndex(bounded);
    },
    [
      activeIndex,
      activeChapter,
      chapterMeta.length,
      doc?.chapterCount,
      editContent,
      editTitle,
      flushScrollSnapshot,
      isEditing,
    ],
  );

  const handleToggleEdit = useCallback(async () => {
    if (!activeChapter || !doc) return;
    if (!isEditing) {
      const currentSnapshot = lastValidScrollRef.current;
      if (
        canFlushScrollSnapshot(
          currentSnapshot,
          {
            hasRestoredCurrentChapter: hasRestoredCurrentChapterRef.current,
            isSwitchingChapter: isSwitchingChapterRef.current,
          },
          activeChapter.id,
        )
      ) {
        await flushScrollSnapshot(currentSnapshot, activeChapter);
      }
      setEditTitle(activeChapter.title);
      setEditContent(activeChapter.contentMarkdown);
      setTidyOpen(false);
      setZenMode(false);
      isEditingRef.current = true;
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

    hasRestoredCurrentChapterRef.current = false;
    restoredKeyRef.current = null;
    isEditingRef.current = false;
    setIsEditing(false);
    toast({ message: 'Chapter saved.', tone: 'success', durationMs: 2500 });
  }, [activeChapter, doc, editContent, editTitle, flushScrollSnapshot, isEditing, toast]);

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
      acc += decoder.decode();
      if (acc) {
        setTidyText(cleanAiMarkdownOutput(acc));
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

  // Honor ?tidy=1 query param from Library context menu (waiting until target chapter is loaded)
  useEffect(() => {
    if (
      tidyQueryParam === '1' &&
      !chapterQueryParam &&
      activeChapter &&
      activeChapter.chapterIndex === activeIndex &&
      !autoTidyTriggeredRef.current
    ) {
      autoTidyTriggeredRef.current = true;
      router.replace(`/library/${documentId}/read`, { scroll: false });
      void handleStartTidy();
    }
  }, [
    tidyQueryParam,
    chapterQueryParam,
    activeChapter,
    activeIndex,
    documentId,
    router,
    handleStartTidy,
  ]);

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
        isEditingRef.current = false;
        setIsEditing(false);
        setTidyError(null);
        setTidyStreaming(false);
        setTidyText(cleanAiMarkdownOutput(payload.proposedMarkdown));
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
    const cleaned = cleanAiMarkdownOutput(tidyText).trim();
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
  const toggleZen = useCallback(() => {
    setZenMode((prev) => !prev);
    setZenPointerTop(false);
  }, []);

  const exitZen = useCallback(() => {
    setZenMode(false);
    setZenPointerTop(false);
  }, []);

  useHotkey('e', () => void handleToggleEdit());
  useHotkey('f', () => {
    if (!isEditing) {
      toggleZen();
    }
  });
  useHotkey(
    'esc',
    () => {
      if (drawerOpen) {
        setDrawerOpen(false);
        return;
      }
      if (
        typeof document !== 'undefined' &&
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      if (zenMode) {
        exitZen();
      }
    },
    { enabled: drawerOpen || zenMode, allowInInput: false },
  );

  // Sync ephemeral Zen focus mode with root data attribute & event bus
  useEffect(() => {
    if (zenMode) {
      document.documentElement.dataset.readerZen = 'true';
    } else {
      delete document.documentElement.dataset.readerZen;
    }
    workspaceBus.emit('reader:zen-mode', { active: zenMode });
  }, [zenMode]);

  // Always clear Zen focus attribute & bus state on unmount
  useEffect(() => {
    return () => {
      delete document.documentElement.dataset.readerZen;
      workspaceBus.emit('reader:zen-mode', { active: false });
    };
  }, []);

  // Reveal ReaderBar when pointer enters top 48px during Zen mode
  useEffect(() => {
    if (!zenMode) return;
    const onMouseMove = (event: MouseEvent) => {
      setZenPointerTop(event.clientY <= 48);
    };
    const onMouseLeave = () => {
      setZenPointerTop(false);
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [zenMode]);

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
    userInteractedRef.current = true;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (lenis) {
      lenis.scrollTo(0, { immediate: prefersReduced });
      return;
    }
    window.scrollTo({
      top: 0,
      behavior: prefersReduced ? ('instant' as ScrollBehavior) : 'smooth',
    });
  }, [lenis]);

  useEffect(() => {
    return () => {
      tidyAbortRef.current?.abort();
    };
  }, []);

  const renderedHtml = useMemo(() => {
    if (!activeChapter) return '';
    const displayMarkdown = decodeTextEntities(activeChapter.contentMarkdown, {
      mode: 'markdown',
    });
    return renderMarkdownToSafeHtml(displayMarkdown);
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
        documentId={documentId}
        title={doc.title}
        chapterCount={totalChapters}
        chapterIndex={activeIndex}
        chapterWordCount={activeChapter?.wordCount ?? 0}
        progress={liveProgress}
        isBookmarked={doc.isBookmarked}
        isEditing={isEditing}
        isTidying={tidyStreaming}
        zenMode={zenMode}
        zenReveal={zenMode && zenPointerTop}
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
        onToggleZen={() => {
          if (!isEditing) toggleZen();
        }}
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
            setTidyText((prev) => cleanAiMarkdownOutput(prev));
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
      ) : activeChapter === undefined ? (
        <div
          aria-hidden="true"
          style={{ maxWidth: `${prefs.measure + 96}px` }}
          className="mx-auto min-h-[70dvh] w-full"
        />
      ) : (
        <article
          ref={sheetRef}
          data-theme={isSepia ? 'sepia' : 'night'}
          style={{
            maxWidth: `${prefs.measure + 96}px`,
            backgroundColor: isSepia ? 'var(--paper-bg)' : 'var(--bg-desk)',
            color: isSepia ? 'var(--paper-ink)' : 'var(--ink-primary)',
            borderColor: isSepia ? 'var(--paper-border)' : 'var(--border-subtle)',
          }}
          className="reader-sheet mx-auto w-full rounded-[10px] border px-[clamp(24px,5vw,48px)] py-10 shadow-[0_18px_48px_rgba(0,0,0,0.72)]"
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
                  <span className="tnum font-mono text-[11.5px]">
                    {formatWordCount(activeChapter.wordCount)}
                    {activeChapter.wordCount > 0
                      ? ` · ~${formatReadingTime(activeChapter.wordCount)} read`
                      : ''}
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
      )}

      <SelectionPopover
        containerRef={sheetRef}
        bookTitle={doc.title}
        onAskMochi={handleAskMochi}
        onCopyQuote={(q) => void handleCopyQuote(q)}
        onAddToNotes={(q) => void handleAddToNotes(q)}
      />

      {zenMode ? (
        <button
          type="button"
          onClick={exitZen}
          aria-label="Exit focus reading"
          className="fixed right-4 bottom-4 z-[var(--z-sticky)] inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-glass-elevated)] px-2.5 font-mono text-[11px] text-[var(--ink-muted)] opacity-20 backdrop-blur-md transition-[opacity,color,border-color] duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] hover:opacity-100 focus-visible:opacity-100"
        >
          <span>F</span>
          <span aria-hidden="true">·</span>
          <span>Exit focus</span>
        </button>
      ) : null}

      <button
        type="button"
        aria-label="Back to top"
        title="Back to top"
        aria-hidden={!(showBackToTop && !zenMode && !isEditing && !drawerOpen)}
        tabIndex={showBackToTop && !zenMode && !isEditing && !drawerOpen ? 0 : -1}
        onClick={handleBackToTop}
        className={`fixed bottom-[calc(var(--ledge-height)+16px)] left-4 z-[var(--z-sticky)] inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-secondary)] backdrop-blur-md transition-[opacity,color,border-color,transform] duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97] ${
          showBackToTop && !zenMode && !isEditing && !drawerOpen
            ? 'opacity-100'
            : 'pointer-events-none opacity-0'
        }`}
      >
        <ArrowUp size={15} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
