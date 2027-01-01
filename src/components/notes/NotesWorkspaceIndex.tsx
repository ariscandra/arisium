'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowUpRight,
  Download,
  FileText,
  PanelLeftOpen,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import { db } from '@/lib/db/dexie';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import {
  NotesBinder,
  useIsNarrowViewport,
} from '@/components/notes/NotesBinder';
import {
  NOTE_KIND_OPTIONS,
  createBlankNote,
  exportNoteMarkdown,
  extractNoteExcerpt,
  hasAiMark,
} from '@/components/notes/note-utils';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import { RevealGrid } from '@/components/ui/RevealGrid';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { copyTextToClipboard, formatRelativeTime } from '@/components/desk/pin-utils';
import { buildBrainstormPrompt } from '@/lib/mochi/brainstorm';
import { useHotkey, formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import type { Note, NoteKind } from '@/lib/types';

let cachedWorkspaceNotes: Note[] | undefined;
const EMPTY_NOTES: Note[] = [];

export function NotesWorkspaceIndex() {
  const router = useRouter();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();
  const isNarrow = useIsNarrowViewport();
  const [binderOverride, setBinderOverride] = useState<boolean | null>(null);
  const binderCollapsed = binderOverride ?? isNarrow;
  const autoCreatedRef = useRef(false);

  const notes = useLiveQuery(
    async () => {
      const rows = await db.notes
        .orderBy('updatedAt')
        .reverse()
        .filter((note) => note.deletedAt === null)
        .toArray();
      cachedWorkspaceNotes = rows;
      return rows;
    },
    [],
    cachedWorkspaceNotes,
  );
  const notesLoaded = notes !== undefined;
  const noteList = notes ?? EMPTY_NOTES;

  const handleCreateNote = useCallback(async () => {
    const created = await createBlankNote();
    router.push(`/notes/${created.id}`);
  }, [router]);

  // Honor ?new=1 from Quick Capture or external links without suspending on initial route mount.
  useEffect(() => {
    if (autoCreatedRef.current || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('new') !== '1') return;
    autoCreatedRef.current = true;
    void (async () => {
      const created = await createBlankNote();
      router.replace(`/notes/${created.id}`);
    })();
  }, [router]);

  useHotkey('n', () => void handleCreateNote(), { allowInInput: false });
  useHotkey('alt+n', () => void handleCreateNote(), { allowInInput: true });
  useHotkey(
    'mod+\\',
    () => setBinderOverride((prev) => !(prev ?? isNarrow)),
    { allowInInput: true },
  );

  const handleTogglePin = async (note: Note) => {
    await mutateLocal('notes', note.id, (prev, now) => {
      if (!prev) return note;
      return { ...prev, isPinned: !prev.isPinned, updatedAt: now };
    });
  };

  const handleChangeKind = async (note: Note, kind: NoteKind) => {
    if (note.kind === kind) return;
    await mutateLocal('notes', note.id, (prev, now) => {
      if (!prev) return note;
      return { ...prev, kind, updatedAt: now };
    });
  };

  const handleCopyBrainstorm = async (note: Note) => {
    const prompt = buildBrainstormPrompt({
      title: note.title,
      kind: note.kind,
      tags: note.tags,
      content: note.contentMarkdown,
      scope: 'full',
      goal: 'deep_dive',
    });
    const ok = await copyTextToClipboard(prompt);
    await mutateLocal('notes', note.id, (prev, now) => {
      if (!prev) return note;
      return {
        ...prev,
        lastBrainstormPrompt: prompt,
        lastBrainstormAt: now,
        updatedAt: now,
      };
    });
    toast({
      message: ok
        ? 'Prompt copied with note context.'
        : 'Could not access clipboard. Open Brainstorm to copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  };

  const handleDeleteNote = async (note: Note) => {
    await softDeleteLocal('notes', note.id);
    undoToast(`Removed "${note.title || 'Untitled note'}".`, async () => {
      await restoreLocal('notes', note.id);
    });
  };

  const buildMenuEntries = (note: Note): ContextMenuEntry[] => [
    {
      kind: 'item',
      id: 'open',
      label: 'Open note',
      icon: FileText,
      shortcut: '↵',
      onSelect: () => {
        router.push(`/notes/${note.id}`);
      },
    },
    {
      kind: 'item',
      id: 'pin',
      label: note.isPinned ? 'Unpin note' : 'Pin note',
      icon: Pin,
      onSelect: () => handleTogglePin(note),
    },
    { kind: 'separator', id: 'sep-1' },
    {
      kind: 'item',
      id: 'rename',
      label: 'Rename',
      icon: Pencil,
      shortcut: 'F2',
      onSelect: () => {
        router.push(`/notes/${note.id}`);
      },
    },
    {
      kind: 'submenu',
      id: 'change-kind',
      label: 'Change kind',
      icon: Tag,
      items: NOTE_KIND_OPTIONS.map((opt) => ({
        kind: 'item',
        id: `kind-${opt.id}`,
        label: opt.label,
        checked: note.kind === opt.id,
        onSelect: () => handleChangeKind(note, opt.id),
      })),
    },
    {
      kind: 'item',
      id: 'tidy',
      label: 'Tidy Markdown',
      icon: Sparkles,
      onSelect: () => {
        router.push(`/notes/${note.id}?tidy=1`);
      },
    },
    {
      kind: 'item',
      id: 'brainstorm',
      label: 'Copy brainstorm prompt',
      icon: ArrowUpRight,
      onSelect: () => handleCopyBrainstorm(note),
    },
    {
      kind: 'item',
      id: 'export',
      label: 'Export .md',
      icon: Download,
      onSelect: () => {
        exportNoteMarkdown(note);
      },
    },
    { kind: 'separator', id: 'sep-2' },
    {
      kind: 'item',
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      shortcut: 'Del',
      danger: true,
      onSelect: () => handleDeleteNote(note),
    },
  ];

  const sortedNotes = [...noteList].sort(
    (a, b) => Number(b.isPinned) - Number(a.isPinned) || b.updatedAt - a.updatedAt,
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-var(--utility-height)-var(--ledge-height)-48px)] min-h-[520px] w-full max-w-[1040px] overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-desk)]">
      <NotesBinder
        notes={noteList}
        collapsed={binderCollapsed}
        onCollapse={() => setBinderOverride(true)}
        onCreateNote={() => void handleCreateNote()}
      />

      <div
        data-lenis-prevent
        className="flex min-w-0 flex-1 flex-col overflow-y-auto px-5 py-5 pb-[var(--bottom-safe-area)] sm:px-7"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {binderCollapsed ? (
              <TooltipGroup>
                <AppTooltip
                  content="Show binder"
                  shortcut={formatShortcut('mod+\\', isMac)}
                >
                  <button
                    type="button"
                    onClick={() => setBinderOverride(false)}
                    aria-label="Show binder"
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
                  >
                    <PanelLeftOpen size={15} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                </AppTooltip>
              </TooltipGroup>
            ) : null}
            <div>
              <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
                Study notes
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {notesLoaded ? (
              <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                {noteList.length} {noteList.length === 1 ? 'sheet' : 'sheets'}
              </span>
            ) : null}
            {binderCollapsed || isNarrow || (notesLoaded && noteList.length === 0) ? (
              <button
                type="button"
                onClick={() => void handleCreateNote()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[110ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
              >
                <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
                <span>New note</span>
              </button>
            ) : null}
          </div>
        </div>

        {!notesLoaded ? (
          <div className="min-h-[40vh]" aria-hidden="true" />
        ) : sortedNotes.length === 0 ? (
          <section className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-6">
            <p className="text-[14.5px] text-[var(--ink-secondary)]">
              No notes yet. Press N or click New note to start a sheet.
            </p>
          </section>
        ) : (
          <RevealGrid className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
            {sortedNotes.map((note) => {
              const excerpt = extractNoteExcerpt(note.contentMarkdown, note.title, 140);
              const aiMark = hasAiMark(note);
              return (
                <AppContextMenu key={note.id} isCard entries={buildMenuEntries(note)}>
                  <article
                    role="button"
                    tabIndex={0}
                    data-reveal-card
                    style={{ '--reveal-radius': '6px' } as CSSProperties}
                    onClick={() => router.push(`/notes/${note.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        router.push(`/notes/${note.id}`);
                      } else if (e.key === 'Delete') {
                        e.preventDefault();
                        void handleDeleteNote(note);
                      }
                    }}
                    className="reveal-card group relative flex min-h-[142px] cursor-pointer flex-col justify-between overflow-hidden rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-desk)] p-4 transition-[transform,border-color,box-shadow] duration-[180ms] ease-[var(--ease-settle)] hover:-translate-y-[2px] hover:border-[var(--border-warm)] hover:shadow-[0_10px_22px_rgba(0,0,0,0.62)] active:scale-[0.97] active:duration-[120ms]"
                  >
                    {/* Subtle 10px top-right corner fold cue */}
                    <span
                      aria-hidden="true"
                      style={{
                        background:
                          'linear-gradient(225deg, var(--bg-desk) 50%, rgba(184,195,214,0.14) 50%)',
                      }}
                      className="pointer-events-none absolute top-0 right-0 h-[10px] w-[10px]"
                    />

                    <div>
                      <div className="flex items-start justify-between gap-2 pr-2">
                        <h2
                          title={note.title || 'Untitled note'}
                          className="line-clamp-2 font-serif text-[16px] leading-[1.35] font-medium text-[var(--ink-primary)]"
                        >
                          {note.title || 'Untitled note'}
                        </h2>
                        {note.isPinned ? (
                          <Pin
                            size={12}
                            strokeWidth={1.75}
                            className="mt-1 shrink-0 text-[var(--accent-lamp)]"
                            aria-label="Pinned"
                          />
                        ) : null}
                      </div>

                      <div className="my-2 h-px w-full bg-[var(--border-subtle)]" />

                      <p className="line-clamp-2 text-[13.5px] leading-[1.45] text-[var(--ink-secondary)]">
                        {excerpt}
                      </p>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        {note.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="rounded bg-[var(--accent-collar)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-primary)]"
                          >
                            #{tag.replace(/^#+/, '')}
                          </span>
                        ))}
                        {note.tags.length === 0 ? (
                          <span className="rounded bg-[var(--bg-inset)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                            {note.kind}
                          </span>
                        ) : null}
                      </div>

                      <div className="tnum flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] text-[var(--ink-muted)]">
                        <span>{formatRelativeTime(note.updatedAt)}</span>
                        {aiMark ? (
                          <span
                            title="Tidied or brainstorm prompt saved"
                            className="text-[var(--accent-lamp)]"
                            aria-label="Tidied or brainstorm saved"
                          >
                            ✦
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </article>
                </AppContextMenu>
              );
            })}
          </RevealGrid>
        )}
      </div>
    </div>
  );
}
