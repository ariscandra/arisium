'use client';

import { Command } from 'cmdk';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BookOpen,
  CheckSquare,
  Columns3,
  ExternalLink,
  FileText,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { getHost } from '@/components/desk/pin-utils';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { workspaceBus } from '@/lib/mochi/events';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import type { PinnedSite } from '@/lib/types';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ITEM_CLASS =
  'flex h-9 cursor-pointer select-none items-center justify-between gap-3 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--ink-secondary)] outline-none data-[selected=true]:bg-[rgba(239,184,104,0.12)] data-[selected=true]:text-[var(--ink-primary)]';

const GROUP_CLASS =
  '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:text-[var(--ink-muted)] [&_[cmdk-group-heading]]:uppercase';

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const isMac = useIsMac();
  const { openShortcutSheet } = useWorkspaceOverlays();
  const [search, setSearch] = useState('');

  const indexData = useLiveQuery(async () => {
    const [pins, documents, notes, tasks] = await Promise.all([
      db.pins
        .orderBy('sortOrder')
        .filter((item) => item.deletedAt === null)
        .toArray(),
      db.documents.filter((item) => item.deletedAt === null).toArray(),
      db.notes.filter((item) => item.deletedAt === null).toArray(),
      db.tasks.filter((item) => item.deletedAt === null).toArray(),
    ]);

    documents.sort(
      (a, b) => (b.lastReadAt ?? b.updatedAt) - (a.lastReadAt ?? a.updatedAt),
    );
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    tasks.sort((a, b) => b.updatedAt - a.updatedAt);

    return { pins, documents, notes, tasks };
  }, []);

  const hasQuery = search.trim().length > 0;
  const maxPerGroup = hasQuery ? 20 : 5;

  const pins = indexData?.pins.slice(0, maxPerGroup) ?? [];
  const documents = indexData?.documents.slice(0, maxPerGroup) ?? [];
  const notes = indexData?.notes.slice(0, maxPerGroup) ?? [];
  const tasks = indexData?.tasks.slice(0, maxPerGroup) ?? [];

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSearch('');
    }
    onOpenChange(nextOpen);
  };

  const runAndClose = (action: () => void) => {
    setSearch('');
    onOpenChange(false);
    action();
  };

  const handleOpenPin = (pin: PinnedSite) => {
    runAndClose(() => {
      if (!isSafeHttpUrl(pin.url)) return;
      window.open(pin.url, '_blank', 'noopener,noreferrer');
      void mutateLocal('pins', pin.id, (prev, now) => {
        if (!prev) {
          return { ...pin, lastVisitedAt: now, updatedAt: now };
        }
        return { ...prev, lastVisitedAt: now, updatedAt: now };
      });
    });
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={handleOpenChange}
      label="Command palette"
      loop
      overlayClassName="fixed inset-0 z-[var(--z-modal)] bg-[rgba(10,13,20,0.62)] backdrop-blur-[2px]"
      contentClassName="fixed top-[18vh] left-1/2 z-[var(--z-modal)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-[0_20px_48px_rgba(4,7,13,0.65)] outline-none"
    >
      <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5">
        <Search
          size={15}
          strokeWidth={1.75}
          className="shrink-0 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder="Search pins, books, notes, tasks, or actions"
          className="h-12 w-full bg-transparent text-[14px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
        />
        <kbd className="tnum shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
          Esc
        </kbd>
      </div>

      <Command.List
        data-lenis-prevent
        className="max-h-[min(380px,55vh)] overflow-y-auto px-2 pb-2"
      >
        <Command.Empty className="px-3 py-8 text-center text-[13px] text-[var(--ink-muted)]">
          No matching items on your desk.
        </Command.Empty>

        <Command.Group heading="ACTIONS" className={GROUP_CLASS}>
          <Command.Item
            value="New note action"
            keywords={['create', 'write', 'sheet']}
            onSelect={() => runAndClose(() => router.push('/notes?new=1'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <FileText size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>New note</span>
            </span>
          </Command.Item>

          <Command.Item
            value="New task action"
            keywords={['todo', 'kanban', 'board']}
            onSelect={() => runAndClose(() => router.push('/board?new=1'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <CheckSquare size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>New task</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Pin website action"
            keywords={['add', 'bookmark', 'game', 'cartridge', 'folder']}
            onSelect={() => runAndClose(() => router.push('/?pin=1'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Plus size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Pin website</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Import file action"
            keywords={['upload', 'epub', 'docx', 'html', 'markdown', 'book']}
            onSelect={() => runAndClose(() => router.push('/library?import=1'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Upload size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Import file</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Open Mochi chat action"
            keywords={['assistant', 'ai', 'pet', 'cat', 'brainstorm', 'tidy']}
            onSelect={() =>
              runAndClose(() =>
                workspaceBus.emit('mochi:toggle-chat', {
                  open: true,
                  source: 'command-palette',
                }),
              )
            }
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <MessageSquare size={14} strokeWidth={1.75} className="text-[var(--accent-lamp)]" aria-hidden="true" />
              <span>Open Mochi chat</span>
            </span>
            <kbd className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
              {formatShortcut('mod+j', isMac)}
            </kbd>
          </Command.Item>

          <Command.Item
            value="Shortcut sheet action"
            keywords={['keyboard', 'hotkeys', 'keys', 'help']}
            onSelect={() => runAndClose(openShortcutSheet)}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Keyboard size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Shortcut sheet</span>
            </span>
            <kbd className="tnum font-mono text-[11px] text-[var(--ink-muted)]">?</kbd>
          </Command.Item>
        </Command.Group>

        <Command.Group heading="ROOMS" className={GROUP_CLASS}>
          <Command.Item
            value="Study desk room"
            keywords={['home', 'pins', 'games']}
            onSelect={() => runAndClose(() => router.push('/'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <LayoutGrid size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Study desk</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Reading library room"
            keywords={['books', 'fics', 'reader']}
            onSelect={() => runAndClose(() => router.push('/library'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <BookOpen size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Reading library</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Notes studio room"
            keywords={['markdown', 'journal', 'writing']}
            onSelect={() => runAndClose(() => router.push('/notes'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <FileText size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Notes studio</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Study board room"
            keywords={['kanban', 'tasks', 'calendar']}
            onSelect={() => runAndClose(() => router.push('/board'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Columns3 size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Study board</span>
            </span>
          </Command.Item>

          <Command.Item
            value="Settings room"
            keywords={['preferences', 'sync', 'backup', 'calendar']}
            onSelect={() => runAndClose(() => router.push('/settings'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Settings size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Settings</span>
            </span>
          </Command.Item>
        </Command.Group>

        {pins.length > 0 ? (
          <Command.Group heading="DESK PINS" className={GROUP_CLASS}>
            {pins.map((pin) => {
              const host = getHost(pin.url);
              return (
                <Command.Item
                  key={pin.id}
                  value={`pin ${pin.id} ${pin.title} ${host}`}
                  keywords={[pin.category, host]}
                  onSelect={() => handleOpenPin(pin)}
                  className={ITEM_CLASS}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <ExternalLink
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                    <span className="truncate">{pin.title}</span>
                  </span>
                  <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                    {host}
                  </span>
                </Command.Item>
              );
            })}
          </Command.Group>
        ) : null}

        {documents.length > 0 ? (
          <Command.Group heading="LIBRARY" className={GROUP_CLASS}>
            {documents.map((doc) => (
              <Command.Item
                key={doc.id}
                value={`library ${doc.id} ${doc.title} ${doc.author ?? ''}`}
                keywords={doc.tags}
                onSelect={() =>
                  runAndClose(() => router.push(`/library/${doc.id}`))
                }
                className={ITEM_CLASS}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <BookOpen
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{doc.title}</span>
                </span>
                <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                  {Math.round(doc.scrollProgress * 100)}%
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {notes.length > 0 ? (
          <Command.Group heading="NOTES" className={GROUP_CLASS}>
            {notes.map((note) => (
              <Command.Item
                key={note.id}
                value={`note ${note.id} ${note.title} ${note.contentMarkdown.slice(0, 300)}`}
                keywords={[note.kind, ...note.tags]}
                onSelect={() => runAndClose(() => router.push(`/notes/${note.id}`))}
                className={ITEM_CLASS}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <FileText
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{note.title}</span>
                </span>
                <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                  {note.kind}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {tasks.length > 0 ? (
          <Command.Group heading="TASKS" className={GROUP_CLASS}>
            {tasks.map((task) => (
              <Command.Item
                key={task.id}
                value={`task ${task.id} ${task.title} ${task.columnId}`}
                keywords={task.tags}
                onSelect={() =>
                  runAndClose(() => router.push(`/board?focus=${task.id}`))
                }
                className={ITEM_CLASS}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <CheckSquare
                    size={14}
                    strokeWidth={1.75}
                    className="shrink-0 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{task.title}</span>
                </span>
                <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                  {task.columnId === 'in_progress'
                    ? 'In progress'
                    : task.columnId === 'done'
                      ? 'Done'
                      : 'To do'}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}
      </Command.List>

      <footer className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-[11.5px] text-[var(--ink-muted)]">
        <span className="font-mono">↑↓ Navigate · Enter Open · Esc Close</span>
      </footer>
    </Command.Dialog>
  );
}
