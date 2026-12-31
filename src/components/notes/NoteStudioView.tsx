'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, X } from 'lucide-react';
import { db } from '@/lib/db/dexie';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import { countWords } from '@/lib/import/sanitize';
import { cleanAiMarkdownOutput } from '@/lib/text/clean-markdown';
import { useHotkey } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import { workspaceBus } from '@/lib/mochi/events';
import { BrainstormPopover } from '@/components/notes/BrainstormPopover';
import { CreateTaskPopover } from '@/components/notes/CreateTaskPopover';
import {
  NotesBinder,
  useIsNarrowViewport,
} from '@/components/notes/NotesBinder';
import { NoteTidyBanner } from '@/components/notes/NoteTidyBanner';
import { StudioUtilityBar } from '@/components/notes/StudioUtilityBar';
import {
  TiptapMarkdownEditor,
  type EditorMode,
  type TiptapEditorHandle,
} from '@/components/notes/TiptapMarkdownEditor';
import {
  createBlankNote,
  exportNoteMarkdown,
  findNextNoteId,
} from '@/components/notes/note-utils';
import {
  DEFAULT_READER_PREFS,
  type MochiState,
  type Note,
  type NoteKind,
} from '@/lib/types';

export interface NoteStudioViewProps {
  noteId: string;
}

const AUTOSAVE_DEBOUNCE_MS = 300;

export interface PendingNoteSave {
  noteId: string;
  title: string;
  content: string;
  tags: string[];
  dirty: boolean;
}

export function resolvePendingFlushSnapshot(
  pending: PendingNoteSave,
  expectedNoteId: string,
  flushedMarkdown?: string,
): { title: string; content: string; tags: string[] } | null {
  if (pending.noteId !== expectedNoteId) return null;
  let content = pending.content;
  let dirty = pending.dirty;
  if (flushedMarkdown !== undefined && flushedMarkdown !== content) {
    content = flushedMarkdown;
    dirty = true;
  }
  if (!dirty) return null;
  return {
    title: pending.title.trim() || 'Untitled note',
    content,
    tags: pending.tags,
  };
}

export interface NoteEditorSessionProps {
  note: Note;
  allNotes: Note[];
  defaultMode: 'write' | 'source';
  autoTidy: boolean;
}

export function NoteEditorSession({
  note,
  allNotes,
  defaultMode,
  autoTidy,
}: NoteEditorSessionProps) {
  const router = useRouter();
  const { toast, undoToast } = useToast();

  const isNarrow = useIsNarrowViewport();
  const [binderOverride, setBinderOverride] = useState<boolean | null>(null);
  const binderCollapsed = binderOverride ?? isNarrow;
  const [mode, setMode] = useState<EditorMode>(defaultMode);
  const [title, setTitle] = useState(note.title);
  const [content, setContent] = useState(note.contentMarkdown);
  const [tags, setTags] = useState<string[]>(note.tags);
  const [externalRevision, setExternalRevision] = useState(0);
  const [tagDraft, setTagDraft] = useState('');
  const [addingTag, setAddingTag] = useState(false);
  const [selection, setSelection] = useState('');
  const [focusTrigger, setFocusTrigger] = useState(0);

  const [brainstormOpen, setBrainstormOpen] = useState(false);
  const [createTaskText, setCreateTaskText] = useState<string | null>(null);

  const [tidyOpen, setTidyOpen] = useState(false);
  const [tidyStreaming, setTidyStreaming] = useState(false);
  const [tidyText, setTidyText] = useState('');
  const [tidyError, setTidyError] = useState<string | null>(null);

  const brainstormBtnRef = useRef<HTMLButtonElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);
  const tidyAbortRef = useRef<AbortController | null>(null);
  const autoTidyRanRef = useRef(false);
  const editorHandleRef = useRef<TiptapEditorHandle | null>(null);
  const modeRef = useRef<EditorMode>(defaultMode);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteRef = useRef<Note>(note);
  const contentRef = useRef<string>(note.contentMarkdown);
  const lastLocalSaveAtRef = useRef<number>(note.updatedAt);
  const pendingRef = useRef<PendingNoteSave>({
    noteId: note.id,
    title: note.title,
    content: note.contentMarkdown,
    tags: note.tags,
    dirty: false,
  });

  const noteId = note.id;

  useEffect(() => {
    contentRef.current = content;
    modeRef.current = mode;
  }, [content, mode]);

  // Apply genuine external updates (e.g. remote cloud sync) without echoing local saves
  // and without overwriting noteRef before [noteId] cleanup flushes the outgoing note.
  useEffect(() => {
    if (note.id !== noteRef.current.id) return;
    noteRef.current = note;
    if (
      note.updatedAt > lastLocalSaveAtRef.current &&
      !pendingRef.current.dirty &&
      note.contentMarkdown !== contentRef.current
    ) {
      queueMicrotask(() => {
        if (
          noteRef.current.id !== note.id ||
          note.updatedAt <= lastLocalSaveAtRef.current ||
          pendingRef.current.dirty ||
          note.contentMarkdown === contentRef.current
        ) {
          return;
        }
        lastLocalSaveAtRef.current = note.updatedAt;
        contentRef.current = note.contentMarkdown;
        pendingRef.current.title = note.title;
        pendingRef.current.content = note.contentMarkdown;
        pendingRef.current.tags = note.tags;
        setTitle(note.title);
        setContent(note.contentMarkdown);
        setTags(note.tags);
        setExternalRevision((v) => v + 1);
      });
    }
  }, [note]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const latestEditorMd =
      pendingRef.current.dirty || modeRef.current === 'source'
        ? editorHandleRef.current?.flush()
        : undefined;
    const snapshot = resolvePendingFlushSnapshot(
      pendingRef.current,
      noteId,
      latestEditorMd,
    );
    if (!snapshot) return;

    pendingRef.current.dirty = false;
    contentRef.current = snapshot.content;
    pendingRef.current.content = snapshot.content;

    const nextWords = countWords(snapshot.content);
    const saved = await mutateLocal('notes', noteId, (prev, now) => {
      const base = prev ?? noteRef.current;
      if (noteRef.current.id === noteId) {
        lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, now);
      }
      return {
        ...base,
        title: snapshot.title,
        contentMarkdown: snapshot.content,
        tags: snapshot.tags,
        wordCount: nextWords,
        updatedAt: now,
      };
    });
    if (noteRef.current.id === noteId) {
      lastLocalSaveAtRef.current = Math.max(
        lastLocalSaveAtRef.current,
        saved.updatedAt,
      );
    }
  }, [noteId]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void flushSave();
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [flushSave]);

  // Coordinated flush-then-swap on note switch or unmount (zero child-before-parent race).
  useEffect(() => {
    const isSwitch = noteRef.current.id !== note.id;
    if (isSwitch) {
      const incoming = note;
      const nextDefaultMode = defaultMode;
      noteRef.current = incoming;
      lastLocalSaveAtRef.current = incoming.updatedAt;
      contentRef.current = incoming.contentMarkdown;
      pendingRef.current = {
        noteId: incoming.id,
        title: incoming.title,
        content: incoming.contentMarkdown,
        tags: incoming.tags,
        dirty: false,
      };
      autoTidyRanRef.current = false;
      editorHandleRef.current?.switchDocument(
        incoming.id,
        incoming.contentMarkdown,
      );
      queueMicrotask(() => {
        if (noteRef.current.id !== incoming.id) return;
        setMode(nextDefaultMode);
        setTitle(incoming.title);
        setContent(incoming.contentMarkdown);
        setTags(incoming.tags);
        setTagDraft('');
        setAddingTag(false);
        setSelection('');
        setTidyOpen(false);
        setTidyStreaming(false);
        setTidyText('');
        setTidyError(null);
        setBrainstormOpen(false);
        setCreateTaskText(null);
      });
    }

    const pendingBox = pendingRef;
    const editorHandleBox = editorHandleRef;
    const cleanupNoteId = noteId;
    const baseNoteForCleanup = noteRef.current;

    return () => {
      tidyAbortRef.current?.abort();
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const flushedMd =
        pendingBox.current.dirty || modeRef.current === 'source'
          ? editorHandleBox.current?.flush()
          : undefined;
      const snapshot = resolvePendingFlushSnapshot(
        pendingBox.current,
        cleanupNoteId,
        flushedMd,
      );
      if (snapshot) {
        pendingBox.current.dirty = false;
        void mutateLocal('notes', cleanupNoteId, (prev, now) => {
          const base = prev ?? baseNoteForCleanup;
          if (noteRef.current.id === cleanupNoteId) {
            lastLocalSaveAtRef.current = Math.max(
              lastLocalSaveAtRef.current,
              now,
            );
          }
          return {
            ...base,
            title: snapshot.title,
            contentMarkdown: snapshot.content,
            tags: snapshot.tags,
            wordCount: countWords(snapshot.content),
            updatedAt: now,
          };
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally run only when switching noteId
  }, [noteId]);

  // Flush on page hide / tab close.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flushSave();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [flushSave]);

  const handleTitleChange = (next: string) => {
    setTitle(next);
    pendingRef.current.title = next;
    pendingRef.current.dirty = true;
    scheduleSave();
  };

  const handleContentChange = (next: string) => {
    setContent(next);
    contentRef.current = next;
    pendingRef.current.content = next;
    pendingRef.current.dirty = true;
    scheduleSave();
  };

  const commitAddTag = () => {
    const clean = tagDraft.trim().replace(/^#+/, '').toLowerCase();
    setTagDraft('');
    setAddingTag(false);
    if (!clean || tags.includes(clean)) return;
    const nextTags = [...tags, clean];
    setTags(nextTags);
    pendingRef.current.tags = nextTags;
    pendingRef.current.dirty = true;
    void flushSave();
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const nextTags = tags.filter((t) => t !== tagToRemove);
    setTags(nextTags);
    pendingRef.current.tags = nextTags;
    pendingRef.current.dirty = true;
    void flushSave();
  };

  const handleChangeKind = async (kind: NoteKind) => {
    await flushSave();
    await mutateLocal('notes', noteId, (prev, now) => {
      if (!prev) return note;
      return { ...prev, kind, updatedAt: now };
    });
  };

  const handleTogglePin = async () => {
    await mutateLocal('notes', noteId, (prev, now) => {
      if (!prev) return note;
      return { ...prev, isPinned: !prev.isPinned, updatedAt: now };
    });
  };

  const handleCreateNote = useCallback(async () => {
    await flushSave();
    const created = await createBlankNote();
    router.push(`/notes/${created.id}`);
  }, [flushSave, router]);

  const handleDeleteNote = useCallback(async () => {
    await softDeleteLocal('notes', noteId);
    const nextId = await findNextNoteId(noteId);
    router.push(nextId ? `/notes/${nextId}` : '/notes');
    undoToast(`Removed "${title.trim() || 'Untitled note'}".`, async () => {
      await restoreLocal('notes', noteId);
    });
  }, [noteId, title, router, undoToast]);

  const handleStartTidy = useCallback(async () => {
    const sourceMd = editorHandleRef.current?.flush() ?? content;
    if (!sourceMd.trim()) {
      toast({ message: 'Write some text before tidying Markdown.', tone: 'default' });
      return;
    }

    tidyAbortRef.current?.abort();
    const controller = new AbortController();
    tidyAbortRef.current = controller;

    setTidyOpen(true);
    setTidyStreaming(true);
    setTidyText('');
    setTidyError(null);

    let accumulated = '';

    try {
      const res = await fetch('/api/ai/tidy-markdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markdown: sourceMd, mode: 'default' }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setTidyError(
          body.error ||
            'Could not reach the tidy service right now. Your original note is untouched.',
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
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        setTidyText(accumulated);
      }
      accumulated += decoder.decode();
      setTidyText(cleanAiMarkdownOutput(accumulated));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        if (accumulated) {
          setTidyText(cleanAiMarkdownOutput(accumulated));
        }
      } else {
        setTidyError(
          'Could not reach the tidy service right now. Your original note is untouched.',
        );
      }
    } finally {
      setTidyStreaming(false);
    }
  }, [content, toast]);

  useEffect(() => {
    if (!autoTidy) {
      autoTidyRanRef.current = false;
      return;
    }
    if (!autoTidyRanRef.current) {
      autoTidyRanRef.current = true;
      const timer = window.setTimeout(() => {
        if (noteRef.current.id === noteId) {
          void handleStartTidy();
        }
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [autoTidy, noteId, handleStartTidy]);

  // Listen to Mochi right-click actions & Mochi AI tidyNote tool previews
  useEffect(() => {
    const unsubReqTidy = workspaceBus.on('mochi:request-tidy', () => {
      void handleStartTidy();
    });
    const unsubReqBrainstorm = workspaceBus.on('mochi:request-brainstorm', () => {
      setBrainstormOpen(true);
    });
    const unsubTidyPreview = workspaceBus.on('mochi:tidy-preview', (payload) => {
      if (payload.targetType === 'note' && payload.targetId === noteId) {
        tidyAbortRef.current?.abort();
        setTidyError(null);
        setTidyStreaming(false);
        setTidyText(cleanAiMarkdownOutput(payload.proposedMarkdown));
        setTidyOpen(true);
      }
    });
    return () => {
      unsubReqTidy();
      unsubReqBrainstorm();
      unsubTidyPreview();
    };
  }, [noteId, handleStartTidy]);

  const handleAcceptTidy = async () => {
    const nextMd = cleanAiMarkdownOutput(tidyText).trim();
    if (!nextMd) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const prevMd = content;
    const prevWords = countWords(prevMd);
    const nextWords = countWords(nextMd);

    setContent(nextMd);
    contentRef.current = nextMd;
    pendingRef.current.content = nextMd;
    pendingRef.current.dirty = false;
    setExternalRevision((v) => v + 1);

    const saved = await mutateLocal('notes', noteId, (prev, now) => {
      const base = prev ?? noteRef.current;
      lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, now);
      return {
        ...base,
        contentMarkdown: nextMd,
        previousTidyBackup: prevMd,
        wordCount: nextWords,
        updatedAt: now,
      };
    });
    lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, saved.updatedAt);

    setTidyOpen(false);
    setTidyText('');
    workspaceBus.emit('note:tidied', {
      targetType: 'note',
      targetId: noteId,
      title: title.trim() || 'Untitled note',
    });

    undoToast('Markdown tidied.', async () => {
      setContent(prevMd);
      contentRef.current = prevMd;
      pendingRef.current.content = prevMd;
      pendingRef.current.dirty = false;
      setExternalRevision((v) => v + 1);
      const restored = await mutateLocal('notes', noteId, (prev, now) => {
        const base = prev ?? noteRef.current;
        lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, now);
        return {
          ...base,
          contentMarkdown: prevMd,
          wordCount: prevWords,
          updatedAt: now,
        };
      });
      lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, restored.updatedAt);
    });
  };

  const handleRestoreBackup = async () => {
    if (!note.previousTidyBackup) return;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const backup = note.previousTidyBackup;
    const backupWords = countWords(backup);

    setContent(backup);
    contentRef.current = backup;
    pendingRef.current.content = backup;
    pendingRef.current.dirty = false;
    setExternalRevision((v) => v + 1);

    const saved = await mutateLocal('notes', noteId, (prev, now) => {
      const base = prev ?? noteRef.current;
      lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, now);
      return {
        ...base,
        contentMarkdown: backup,
        wordCount: backupWords,
        updatedAt: now,
      };
    });
    lastLocalSaveAtRef.current = Math.max(lastLocalSaveAtRef.current, saved.updatedAt);

    setTidyOpen(false);
    toast({ message: 'Pre-tidy backup restored.', tone: 'default' });
  };

  const handleSaveBrainstormPrompt = async (prompt: string) => {
    await mutateLocal('notes', noteId, (prev, now) => {
      if (!prev) return note;
      return {
        ...prev,
        lastBrainstormPrompt: prompt,
        lastBrainstormAt: now,
        updatedAt: now,
      };
    });
  };

  const handleAskMochi = (quote: string) => {
    try {
      sessionStorage.setItem(
        'arisium:mochi-quote',
        JSON.stringify({
          quote,
          noteId,
          title: title.trim() || 'Untitled note',
        }),
      );
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent('mochi:quote', { detail: { quote, noteId } }),
    );
  };

  // Studio keyboard shortcuts
  useHotkey('n', () => void handleCreateNote(), { allowInInput: false });
  useHotkey('alt+n', () => void handleCreateNote(), { allowInInput: true });
  useHotkey(
    'mod+\\',
    () => setBinderOverride((prev) => !(prev ?? isNarrow)),
    { allowInInput: true },
  );
  useHotkey(
    'mod+shift+m',
    () => setMode((prev) => (prev === 'source' ? 'write' : 'source')),
    { allowInInput: true },
  );
  useHotkey(
    'mod+shift+b',
    () => setBrainstormOpen((v) => !v),
    { allowInInput: true },
  );
  useHotkey('mod+shift+l', () => void handleStartTidy(), { allowInInput: true });
  useHotkey(
    'mod+s',
    () => {
      void flushSave();
    },
    { allowInInput: true, preventDefault: true },
  );

  const liveWordCount = countWords(content);

  const backlinks = useMemo(() => {
    const needle = `(/notes/${noteId})`;
    return allNotes.filter(
      (other) =>
        other.id !== noteId &&
        other.deletedAt === null &&
        other.contentMarkdown.includes(needle),
    );
  }, [allNotes, noteId]);

  return (
    <div className="flex h-[calc(100dvh-var(--ledge-height))] w-full overflow-hidden bg-[var(--bg-desk)]">
      <NotesBinder
        notes={allNotes}
        activeNoteId={noteId}
        collapsed={binderCollapsed}
        onCollapse={() => setBinderOverride(true)}
        onCreateNote={() => void handleCreateNote()}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <StudioUtilityBar
          binderCollapsed={binderCollapsed}
          onExpandBinder={() => setBinderOverride(false)}
          kind={note.kind}
          onChangeKind={(k) => void handleChangeKind(k)}
          wordCount={liveWordCount}
          mode={mode}
          onChangeMode={setMode}
          isPinned={note.isPinned}
          isTidying={tidyOpen && tidyStreaming}
          hasPreTidyBackup={Boolean(note.previousTidyBackup)}
          brainstormOpen={brainstormOpen}
          onStartTidy={() => void handleStartTidy()}
          onToggleBrainstorm={() => setBrainstormOpen((v) => !v)}
          onExportMd={() =>
            exportNoteMarkdown({
              title: title.trim() || 'Untitled note',
              kind: note.kind,
              tags,
              contentMarkdown: content,
              wordCount: liveWordCount,
            })
          }
          onRestoreBackup={() => void handleRestoreBackup()}
          onTogglePin={() => void handleTogglePin()}
          onDelete={() => void handleDeleteNote()}
          brainstormAnchorRef={brainstormBtnRef}
        />

        {tidyOpen ? (
          <NoteTidyBanner
            originalMarkdown={content}
            streamedText={tidyText}
            streaming={tidyStreaming}
            error={tidyError}
            hasBackup={Boolean(note.previousTidyBackup)}
            onStop={() => {
              tidyAbortRef.current?.abort();
              setTidyStreaming(false);
            }}
            onAccept={() => void handleAcceptTidy()}
            onKeepOriginal={() => {
              tidyAbortRef.current?.abort();
              setTidyOpen(false);
              setTidyText('');
              setTidyError(null);
            }}
            onRestoreBackup={() => void handleRestoreBackup()}
          />
        ) : null}

        <div
          data-lenis-prevent
          className="flex-1 overflow-y-auto pb-[var(--bottom-safe-area)]"
        >
          {/* Document Header inside centered 680px measure */}
          <div className="mx-auto w-full max-w-[760px] px-6 pt-8 sm:px-10">
            <input
              type="text"
              value={title}
              readOnly={mode === 'read'}
              onChange={(e) => handleTitleChange(e.target.value)}
              onBlur={() => void flushSave()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setFocusTrigger((v) => v + 1);
                }
              }}
              placeholder="Untitled note"
              aria-label="Note title"
              className="w-full bg-transparent font-serif text-[28px] leading-[1.22] font-semibold tracking-[-0.022em] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />

            {/* Inline tag strip */}
            <div className="mt-2.5 mb-2 flex flex-wrap items-center gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--accent-collar)] px-2 py-0.5 font-mono text-[11.5px] text-[var(--ink-primary)]"
                >
                  <span>#{tag}</span>
                  {mode !== 'read' ? (
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="rounded-sm text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                    >
                      <X size={11} strokeWidth={2} aria-hidden="true" />
                    </button>
                  ) : null}
                </span>
              ))}

              {mode !== 'read' ? (
                addingTag ? (
                  <input
                    ref={tagInputRef}
                    type="text"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onBlur={commitAddTag}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        commitAddTag();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setTagDraft('');
                        setAddingTag(false);
                      }
                    }}
                    placeholder="tag"
                    aria-label="New tag name"
                    className="h-6 w-[110px] rounded-[5px] border border-[var(--border-focus)] bg-[var(--bg-inset)] px-2 font-mono text-[11.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAddingTag(true);
                      window.setTimeout(() => tagInputRef.current?.focus(), 0);
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-dashed border-[var(--border-default)] px-2 text-[11.5px] font-medium text-[var(--ink-muted)] transition-colors duration-[100ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-secondary)]"
                  >
                    <Plus size={11} strokeWidth={2} aria-hidden="true" />
                    <span>Add tag</span>
                  </button>
                )
              ) : null}
            </div>
          </div>

          <TiptapMarkdownEditor
            value={content}
            onChange={handleContentChange}
            mode={mode}
            externalRevision={externalRevision}
            measurePx={680}
            onSelectionChange={setSelection}
            onAskMochi={handleAskMochi}
            onCreateTask={(selected) => setCreateTaskText(selected)}
            onSlashTidy={() => void handleStartTidy()}
            onSlashBrainstorm={() => setBrainstormOpen(true)}
            linkableNotes={allNotes}
            currentNoteId={noteId}
            onNavigateInternalLink={(href) => {
              void flushSave().then(() => router.push(href));
            }}
            onBlur={() => void flushSave()}
            handleRef={editorHandleRef}
            focusTrigger={focusTrigger}
          />

          {backlinks.length > 0 ? (
            <footer
              aria-label="Backlinks"
              className="mx-auto mt-2 w-full max-w-[760px] px-6 pb-8 sm:px-10"
            >
              <div className="flex items-center gap-2 overflow-x-auto border-t border-[var(--border-subtle)] pt-3">
                <span className="shrink-0 text-[11.5px] font-medium whitespace-nowrap text-[var(--ink-muted)]">
                  Referenced by
                </span>
                <div className="flex min-w-0 items-center gap-1.5">
                  {backlinks.map((ref) => (
                    <Link
                      key={ref.id}
                      href={`/notes/${ref.id}`}
                      onClick={() => void flushSave()}
                      className="inline-flex h-6 max-w-[180px] shrink-0 items-center rounded-[5px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:bg-[var(--accent-lamp-soft)] hover:text-[var(--accent-lamp)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                    >
                      <span className="truncate">
                        {ref.title.trim() || 'Untitled note'}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            </footer>
          ) : null}
        </div>
      </div>

      <BrainstormPopover
        open={brainstormOpen}
        onClose={() => setBrainstormOpen(false)}
        title={title}
        kind={note.kind}
        tags={tags}
        content={content}
        selection={selection}
        onSavePrompt={handleSaveBrainstormPrompt}
      />

      <CreateTaskPopover
        open={createTaskText !== null}
        initialTitle={createTaskText ?? ''}
        onClose={() => setCreateTaskText(null)}
      />
    </div>
  );
}

export function NoteStudioView({ noteId }: NoteStudioViewProps) {
  const searchParams = useSearchParams();
  const autoTidy = searchParams.get('tidy') === '1';

  const note = useLiveQuery(
    () => db.notes.get(noteId),
    [noteId],
    undefined as Note | undefined,
  );

  const allNotes = useLiveQuery(
    () =>
      db.notes
        .orderBy('updatedAt')
        .reverse()
        .filter((n) => n.deletedAt === null)
        .toArray(),
    [],
    [] as Note[],
  );

  const mochiState = useLiveQuery(
    () => db.mochiState.get('singleton'),
    [],
    undefined as MochiState | undefined,
  );

  const defaultMode =
    mochiState?.readerPrefs?.notesDefaultMode ??
    DEFAULT_READER_PREFS.notesDefaultMode;

  if (note === undefined) {
    return (
      <div className="min-h-dvh bg-[var(--bg-desk)]" />
    );
  }

  if (!note || note.deletedAt !== null) {
    return (
      <div className="flex min-h-[70dvh] flex-col items-center justify-center px-6 text-center">
        <p className="font-serif text-[20px] font-medium text-[var(--ink-primary)]">
          Note not found
        </p>
        <p className="mt-1.5 text-[14px] text-[var(--ink-secondary)]">
          This sheet may have been removed.
        </p>
        <Link
          href="/notes"
          className="mt-4 inline-flex h-8 items-center rounded-[6px] bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
        >
          Back to notes
        </Link>
      </div>
    );
  }

  return (
    <NoteEditorSession
      key={note.id}
      note={note}
      allNotes={allNotes}
      defaultMode={defaultMode}
      autoTidy={autoTidy}
    />
  );
}
