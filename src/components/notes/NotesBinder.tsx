'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowUpRight,
  Download,
  FileText,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { formatRelativeTime, copyTextToClipboard } from '@/components/desk/pin-utils';
import { mutateLocal, restoreLocal, softDeleteLocal } from '@/lib/db/mutations';
import { useToast } from '@/lib/hooks/use-toast';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { buildBrainstormPrompt } from '@/lib/mochi/brainstorm';
import {
  NOTE_KIND_OPTIONS,
  exportNoteMarkdown,
  extractNoteExcerpt,
  findNextNoteId,
  hasAiMark,
} from '@/components/notes/note-utils';
import type { Note, NoteKind } from '@/lib/types';

const NARROW_VIEWPORT_QUERY = '(max-width: 1023px)';

function subscribeNarrowViewport(callback: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mql = window.matchMedia(NARROW_VIEWPORT_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getNarrowViewportSnapshot() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia(NARROW_VIEWPORT_QUERY).matches;
}

function getServerNarrowSnapshot() {
  return false;
}

/** SSR-safe narrow-viewport (<1024px) detector for collapsible overlay NotesBinder. */
export function useIsNarrowViewport(): boolean {
  return useSyncExternalStore(
    subscribeNarrowViewport,
    getNarrowViewportSnapshot,
    getServerNarrowSnapshot,
  );
}

export interface NotesBinderProps {
  notes: Note[];
  activeNoteId?: string;
  collapsed: boolean;
  onCollapse: () => void;
  onCreateNote: () => void;
  className?: string;
}

type KindFilter = 'all' | NoteKind;

export function NotesBinder({
  notes,
  activeNoteId,
  collapsed,
  onCollapse,
  onCreateNote,
  className = '',
}: NotesBinderProps) {
  const router = useRouter();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renamingId) {
      window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 0);
    }
  }, [renamingId]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of note.tags) {
        const clean = tag.trim().replace(/^#+/, '');
        if (!clean) continue;
        counts.set(clean, (counts.get(clean) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((note) => {
      if (kindFilter !== 'all' && note.kind !== kindFilter) return false;
      if (tagFilter && !note.tags.some((t) => t.replace(/^#+/, '') === tagFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.contentMarkdown.toLowerCase().includes(q) ||
        note.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [notes, query, kindFilter, tagFilter]);

  const pinnedNotes = useMemo(
    () => filteredNotes.filter((n) => n.isPinned),
    [filteredNotes],
  );
  const recentNotes = useMemo(
    () => filteredNotes.filter((n) => !n.isPinned),
    [filteredNotes],
  );

  const startRename = (note: Note) => {
    setRenamingId(note.id);
    setRenameDraft(note.title);
  };

  const commitRename = async (note: Note) => {
    const nextTitle = renameDraft.trim() || note.title || 'Untitled note';
    setRenamingId(null);
    if (nextTitle === note.title) return;
    await mutateLocal('notes', note.id, (prev, now) => {
      if (!prev) return note;
      return { ...prev, title: nextTitle, updatedAt: now };
    });
  };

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
    if (activeNoteId === note.id) {
      const nextId = await findNextNoteId(note.id);
      router.push(nextId ? `/notes/${nextId}` : '/notes');
    }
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
      onSelect: () => startRename(note),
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

  const renderNoteRow = (note: Note) => {
    const isActive = note.id === activeNoteId;
    const isRenaming = renamingId === note.id;
    const excerpt = extractNoteExcerpt(note.contentMarkdown, note.title, 84);
    const aiMark = hasAiMark(note);

    return (
      <AppContextMenu key={note.id} isCard entries={buildMenuEntries(note)}>
        <div
          role="button"
          tabIndex={0}
          data-glide-item
          onClick={() => {
            if (!isRenaming) router.push(`/notes/${note.id}`);
          }}
          onKeyDown={(e) => {
            if (isRenaming) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              router.push(`/notes/${note.id}`);
            } else if (e.key === 'F2') {
              e.preventDefault();
              startRename(note);
            } else if (e.key === 'Delete') {
              e.preventDefault();
              void handleDeleteNote(note);
            }
          }}
          className={`group relative z-[1] min-h-[54px] cursor-pointer rounded-[6px] px-2.5 py-2 text-left transition-colors duration-[110ms] ${
            isActive
              ? 'bg-[rgba(242,184,102,0.06)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          {isActive ? (
            <span
              aria-hidden="true"
              className="absolute top-2 bottom-2 left-0 w-[2px] rounded-r bg-[var(--accent-lamp)]"
            />
          ) : null}

          {isRenaming ? (
            <input
              ref={renameInputRef}
              type="text"
              value={renameDraft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => void commitRename(note)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void commitRename(note);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenamingId(null);
                }
              }}
              className="h-6 w-full rounded border border-[var(--border-focus)] bg-[var(--bg-inset)] px-1.5 text-[13px] font-medium text-[var(--ink-primary)] focus:outline-none"
            />
          ) : (
            <p
              title={note.title || 'Untitled note'}
              className="truncate text-[13.5px] leading-[1.3] font-medium text-[var(--ink-primary)]"
            >
              {note.title || 'Untitled note'}
            </p>
          )}

          <p className="mt-0.5 truncate text-[12px] leading-[1.35] text-[var(--ink-muted)]">
            {excerpt}
          </p>

          <div className="tnum mt-1 flex items-center justify-between gap-2 font-mono text-[11px] leading-[1.2] text-[var(--ink-muted)]">
            <span>{formatRelativeTime(note.updatedAt)}</span>
            <span className="flex items-center gap-1">
              <span>{note.kind}</span>
              {aiMark ? (
                <span
                  title="Tidied or brainstorm prompt saved"
                  className="text-[var(--accent-lamp)]"
                  aria-label="Tidied or brainstorm saved"
                >
                  ✦
                </span>
              ) : null}
            </span>
          </div>
        </div>
      </AppContextMenu>
    );
  };

  if (collapsed) return null;

  const binderContent = (
    <aside
      aria-label="Notes binder"
      className={`flex h-full min-h-full w-[248px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-inset)] ${className}`}
    >
      {/* Header */}
      <TooltipGroup>
        <div className="flex h-[48px] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3">
          <AppTooltip content="New note" shortcut="N">
            <button
              type="button"
              onClick={onCreateNote}
              className="inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-2.5 text-[12.5px] font-semibold text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[110ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
            >
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>New note</span>
            </button>
          </AppTooltip>

          <AppTooltip
            content="Hide binder"
            shortcut={formatShortcut('mod+\\', isMac)}
          >
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Hide binder"
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors duration-[110ms] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
            >
              <PanelLeftClose size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </AppTooltip>
        </div>
      </TooltipGroup>

      {/* Search & filters */}
      <div className="shrink-0 space-y-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
        <div className="relative">
          <Search
            size={13}
            strokeWidth={1.75}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-muted)]"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes"
            aria-label="Search notes"
            className="h-7 w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-desk)] pr-7 pl-7 text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X size={12} strokeWidth={1.75} />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(['all', 'learning', 'journal', 'scratch'] as const).map((kind) => {
            const active = kindFilter === kind;
            const label = kind === 'all' ? 'All' : kind.charAt(0).toUpperCase() + kind.slice(1);
            return (
              <button
                key={kind}
                type="button"
                onClick={() => setKindFilter(kind)}
                className={`rounded-[5px] px-2 py-0.5 text-[11.5px] font-medium transition-colors duration-[100ms] ${
                  active
                    ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'text-[var(--ink-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-secondary)]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {allTags.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            {allTags.slice(0, 8).map((tag) => {
              const active = tagFilter === tag;
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setTagFilter(active ? null : tag)}
                  className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors duration-[100ms] ${
                    active
                      ? 'bg-[var(--accent-collar-hover)] text-[var(--ink-primary)]'
                      : 'bg-[rgba(56,72,104,0.45)] text-[var(--ink-secondary)] hover:bg-[var(--accent-collar)]'
                  }`}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Note list */}
      <div
        data-lenis-prevent
        className="flex-1 overflow-y-auto px-2 py-2.5 pb-[var(--bottom-safe-area)]"
      >
        <GlideHighlightList className="space-y-4">
          {pinnedNotes.length > 0 ? (
            <section className="space-y-1">
              <h2 className="font-pixel px-2 text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                Pinned
              </h2>
              {pinnedNotes.map(renderNoteRow)}
            </section>
          ) : null}

          {recentNotes.length > 0 ? (
            <section className="space-y-1">
              <h2 className="font-pixel px-2 text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                Recent
              </h2>
              {recentNotes.map(renderNoteRow)}
            </section>
          ) : null}

          {filteredNotes.length === 0 ? (
            <p className="px-2 py-4 text-[12.5px] leading-[1.45] text-[var(--ink-muted)]">
              {notes.length === 0
                ? 'No notes yet. Press N or click New note to start a sheet.'
                : 'No matching notes.'}
            </p>
          ) : null}
        </GlideHighlightList>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop rail */}
      <div className="hidden min-h-0 self-stretch lg:flex">{binderContent}</div>

      {/* Overlay drawer below 1024px */}
      <div className="fixed inset-0 z-[35] flex lg:hidden">
        <div
          aria-hidden="true"
          onClick={onCollapse}
          className="absolute inset-0 bg-[rgba(0,0,0,0.72)]"
        />
        <div className="relative z-10 h-full shadow-[0_12px_36px_rgba(0,0,0,0.78)]">
          {binderContent}
        </div>
      </div>
    </>
  );
}
