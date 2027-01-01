'use client';

import { Command } from 'cmdk';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  BellOff,
  BookOpen,
  CheckSquare,
  CloudRain,
  Columns3,
  ExternalLink,
  FileText,
  Fish,
  Globe,
  Keyboard,
  LayoutGrid,
  MessageSquare,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { getHost } from '@/components/desk/pin-utils';
import { SearchEngineIcon } from '@/components/search/SearchEngineIcon';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { db } from '@/lib/db/dexie';
import { mutateLocal } from '@/lib/db/mutations';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import {
  checkBookForUpdatesNow,
  enqueueAutoChecksForLibrary,
  isAo3BackoffActive,
  isEligibleAo3Url,
  selectAutoCheckCandidates,
} from '@/lib/import/chapter-sync';
import { workspaceBus } from '@/lib/mochi/events';
import {
  buildSearchUrl,
  getSearchEngineDef,
  parseSearchInput,
} from '@/lib/search/engines';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import {
  createDefaultMochiState,
  type PinnedSite,
  type SearchEngineId,
} from '@/lib/types';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ITEM_CLASS =
  'relative z-[1] flex h-9 cursor-pointer select-none items-center justify-between gap-3 rounded-[6px] px-2.5 text-[13px] font-medium text-[var(--ink-secondary)] outline-none data-[selected=true]:text-[var(--ink-primary)]';

const GROUP_CLASS =
  '[&_[cmdk-group-heading]]:font-pixel [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:leading-[1.2] [&_[cmdk-group-heading]]:font-normal [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-[var(--ink-muted)] [&_[cmdk-group-heading]]:uppercase';

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const isMac = useIsMac();
  const { toast } = useToast();
  const { openShortcutSheet, openImporter } = useWorkspaceOverlays();
  const [search, setSearch] = useState('');

  const indexData = useLiveQuery(async () => {
    const [pins, documents, notes, tasks, mochiState] = await Promise.all([
      db.pins
        .orderBy('sortOrder')
        .filter((item) => item.deletedAt === null)
        .toArray(),
      db.documents.filter((item) => item.deletedAt === null).toArray(),
      db.notes.filter((item) => item.deletedAt === null).toArray(),
      db.tasks.filter((item) => item.deletedAt === null).toArray(),
      db.mochiState.get('singleton'),
    ]);

    documents.sort(
      (a, b) => (b.lastReadAt ?? b.updatedAt) - (a.lastReadAt ?? a.updatedAt),
    );
    notes.sort((a, b) => b.updatedAt - a.updatedAt);
    tasks.sort((a, b) => b.updatedAt - a.updatedAt);

    return { pins, documents, notes, tasks, mochiState };
  }, []);

  const hasQuery = search.trim().length > 0;
  const maxPerGroup = hasQuery ? 20 : 5;

  const defaultEngine: SearchEngineId =
    indexData?.mochiState?.searchEngine ?? 'duckduckgo';
  const customSearchUrl = indexData?.mochiState?.searchCustomUrl ?? null;
  const parsedWebSearch = parseSearchInput(
    search,
    defaultEngine,
    customSearchUrl,
  );
  const webEngineDef = getSearchEngineDef(parsedWebSearch.engine);
  const webSearchTargetUrl = parsedWebSearch.directUrl
    ? parsedWebSearch.directUrl
    : parsedWebSearch.query
      ? buildSearchUrl(
          parsedWebSearch.query,
          parsedWebSearch.engine,
          customSearchUrl,
        )
      : null;

  const allDocuments = indexData?.documents ?? [];
  const resumeDoc =
    allDocuments.find(
      (doc) => doc.scrollProgress > 0 || doc.currentChapterIndex > 0,
    ) ?? null;
  const quietStudyMode = !(indexData?.mochiState?.proactiveNudgesEnabled ?? true);

  const pins = indexData?.pins.slice(0, maxPerGroup) ?? [];
  const documents = allDocuments.slice(0, maxPerGroup);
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

  const handleToggleQuietStudy = () => {
    const nextQuiet = !quietStudyMode;
    runAndClose(() => {
      void mutateLocal('mochiState', 'singleton', (prev, now) => {
        const base = prev ?? createDefaultMochiState(now);
        return {
          ...base,
          proactiveNudgesEnabled: !nextQuiet,
          updatedAt: now,
        };
      });
      toast({
        message: nextQuiet
          ? 'Quiet study mode enabled.'
          : 'Quiet study mode disabled.',
        durationMs: 2800,
      });
    });
  };

  const handleToggleAmbientRain = () => {
    // Dispatch synchronously inside the user-gesture handler for Web Audio activation
    window.dispatchEvent(new CustomEvent('arisium:toggle-rain'));
    setSearch('');
    onOpenChange(false);
  };

  const handleCheckAo3Updates = () => {
    const ao3Docs = allDocuments.filter((doc) => isEligibleAo3Url(doc.sourceUrl));
    runAndClose(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        toast({
          message: 'Offline. Chapter checks resume when online.',
          tone: 'warn',
        });
        return;
      }
      if (isAo3BackoffActive()) {
        toast({
          message: 'AO3 is rate-limiting right now. Try again in 15 min.',
          tone: 'warn',
        });
        return;
      }
      if (ao3Docs.length === 0) {
        toast({ message: 'No AO3 works in your library.' });
        return;
      }
      const candidates = selectAutoCheckCandidates(ao3Docs);
      if (candidates.length > 0) {
        enqueueAutoChecksForLibrary(ao3Docs);
        toast({
          message: `Checking ${candidates.length} AO3 ${
            candidates.length === 1 ? 'work' : 'works'
          } for updates.`,
        });
        return;
      }
      const target = ao3Docs[0];
      void checkBookForUpdatesNow(target.id).then((result) => {
        toast({
          message:
            result.status === 'synced'
              ? `"${target.title}": ${result.message}`
              : result.message,
          tone:
            result.status === 'synced'
              ? 'success'
              : result.status === 'error' || result.status === 'rate_limited'
                ? 'warn'
                : 'default',
          durationMs: 4500,
        });
      });
    });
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
      overlayClassName="fixed inset-0 z-[var(--z-modal)] bg-[var(--bg-modal-scrim)]"
      contentClassName="fixed top-[18vh] left-1/2 z-[var(--z-modal)] w-[min(560px,calc(100vw-32px))] -translate-x-1/2 overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-primary)] shadow-[0_20px_48px_rgba(0,0,0,0.78)] backdrop-blur-xl outline-none"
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
        <GlideHighlightList observeSelectionAttr="data-selected">
        {hasQuery && webSearchTargetUrl ? (
          <Command.Group forceMount heading="WEB SEARCH" className={GROUP_CLASS}>
            <Command.Item
              forceMount
              data-glide-item
              value={`web-search ${search}`}
              onSelect={() =>
                runAndClose(() => {
                  if (!isSafeHttpUrl(webSearchTargetUrl)) return;
                  window.open(
                    webSearchTargetUrl,
                    '_blank',
                    'noopener,noreferrer',
                  );
                })
              }
              className={ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {parsedWebSearch.directUrl ? (
                  <Globe
                    size={14}
                    strokeWidth={1.85}
                    className="shrink-0 text-[var(--accent-lamp)]"
                    aria-hidden="true"
                  />
                ) : (
                  <SearchEngineIcon
                    engine={parsedWebSearch.engine}
                    size={15}
                    className="shrink-0"
                  />
                )}
                <span className="truncate">
                  {parsedWebSearch.directUrl
                    ? `Open ${parsedWebSearch.directUrl}`
                    : `Search ${webEngineDef.label} for "${parsedWebSearch.query}"`}
                </span>
              </span>
              <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                New tab
              </span>
            </Command.Item>
          </Command.Group>
        ) : null}

        <Command.Empty className="px-3 py-6 text-center text-[13px] text-[var(--ink-muted)]">
          No matching items on your desk.
        </Command.Empty>

        <Command.Group heading="ACTIONS" className={GROUP_CLASS}>
          {resumeDoc ? (
            <Command.Item
              data-glide-item
              value={`Continue reading ${resumeDoc.title} action`}
              keywords={['resume', 'book', 'reader', 'chapter', 'library']}
              onSelect={() =>
                runAndClose(() => router.push(`/library/${resumeDoc.id}/read`))
              }
              className={ITEM_CLASS}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <BookOpen
                  size={14}
                  strokeWidth={1.75}
                  className="shrink-0 text-[var(--accent-lamp)]"
                  aria-hidden="true"
                />
                <span className="truncate">
                  Continue reading: {resumeDoc.title}
                </span>
              </span>
              <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                Ch.{' '}
                {Math.min(
                  Math.max(1, resumeDoc.chapterCount),
                  resumeDoc.currentChapterIndex + 1,
                )}{' '}
                · {Math.round(Math.max(0, Math.min(1, resumeDoc.scrollProgress)) * 100)}%
              </span>
            </Command.Item>
          ) : null}

          <Command.Item
            data-glide-item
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
            data-glide-item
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
            data-glide-item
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
            data-glide-item
            value="Import file action"
            keywords={['upload', 'epub', 'docx', 'html', 'markdown', 'book', 'folder']}
            onSelect={() => runAndClose(() => openImporter({ tab: 'file' }))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Upload size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Import file</span>
            </span>
            <kbd className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
              {formatShortcut('alt+i', isMac)}
            </kbd>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Fic idea studio action"
            keywords={['fic', 'fanfic', 'brief', 'idea', 'prompt', 'write', 'outline']}
            onSelect={() => runAndClose(() => router.push('/library/studio'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <PenLine size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Fic idea studio</span>
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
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
            data-glide-item
            value="Feed Mochi action"
            keywords={['treat', 'cat', 'pet', 'fish', 'snack', 'bowl']}
            onSelect={() =>
              runAndClose(() =>
                workspaceBus.emit('mochi:feed-treat', { source: 'button' }),
              )
            }
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Fish
                size={14}
                strokeWidth={1.75}
                className="text-[var(--accent-lamp)]"
                aria-hidden="true"
              />
              <span>Feed Mochi</span>
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Toggle quiet study mode action"
            keywords={['mochi', 'mute', 'nudges', 'bubbles', 'focus', 'silent']}
            onSelect={handleToggleQuietStudy}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <BellOff
                size={14}
                strokeWidth={1.75}
                className="text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <span>Toggle quiet study mode</span>
            </span>
            <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
              {quietStudyMode ? 'On' : 'Off'}
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Toggle ambient rain action"
            keywords={['sound', 'audio', 'soundscape', 'weather', 'noise']}
            onSelect={handleToggleAmbientRain}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <CloudRain
                size={14}
                strokeWidth={1.75}
                className="text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <span>Toggle ambient rain</span>
            </span>
            <kbd className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
              {formatShortcut('alt+r', isMac)}
            </kbd>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Check AO3 chapters for updates action"
            keywords={['sync', 'library', 'fanfic', 'chapters', 'refresh']}
            onSelect={handleCheckAo3Updates}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <RefreshCw
                size={14}
                strokeWidth={1.75}
                className="text-[var(--ink-muted)]"
                aria-hidden="true"
              />
              <span>Check AO3 chapters for updates</span>
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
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
            data-glide-item
            value="Study desk room"
            keywords={['home', 'pins', 'games']}
            onSelect={() => runAndClose(() => router.push('/'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <LayoutGrid size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Study desk</span>
            </span>
            <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
              G then D
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Reading library room"
            keywords={['books', 'fics', 'reader']}
            onSelect={() => runAndClose(() => router.push('/library'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <BookOpen size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Reading library</span>
            </span>
            <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
              G then L
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Notes studio room"
            keywords={['markdown', 'journal', 'writing']}
            onSelect={() => runAndClose(() => router.push('/notes'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <FileText size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Notes studio</span>
            </span>
            <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
              G then N
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
            value="Study board room"
            keywords={['kanban', 'tasks', 'calendar']}
            onSelect={() => runAndClose(() => router.push('/board'))}
            className={ITEM_CLASS}
          >
            <span className="flex items-center gap-2.5">
              <Columns3 size={14} strokeWidth={1.75} className="text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Study board</span>
            </span>
            <span className="tnum shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
              G then B
            </span>
          </Command.Item>

          <Command.Item
            data-glide-item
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
                  data-glide-item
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
                data-glide-item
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
                data-glide-item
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
                data-glide-item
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
        </GlideHighlightList>
      </Command.List>

      <footer className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-[11.5px] text-[var(--ink-muted)]">
        <span className="font-mono">↑↓ Navigate · Enter Open · Esc Close</span>
      </footer>
    </Command.Dialog>
  );
}
