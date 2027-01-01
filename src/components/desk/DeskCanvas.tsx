'use client';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowUpRight,
  Fish,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Upload,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CartridgeCard } from '@/components/desk/CartridgeCard';
import { DeskSearchBar } from '@/components/desk/DeskSearchBar';
import { GlanceStrip } from '@/components/desk/GlanceStrip';
import {
  PinFormPopover,
  type PinFormValues,
} from '@/components/desk/PinFormPopover';
import { ReferenceFolderCard } from '@/components/desk/ReferenceFolderCard';
import {
  SORT_ORDER_GAP,
  computeReorderUpdates,
  copyTextToClipboard,
  getLegacyAccentForShell,
  todayLocalIso,
  visualTypeForCategory,
} from '@/components/desk/pin-utils';
import { useWorkspaceOverlays } from '@/components/shell/WorkspaceOverlayContext';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import {
  RevealGrid,
  invalidateRevealGridCache,
} from '@/components/ui/RevealGrid';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { db } from '@/lib/db/dexie';
import {
  mutateLocal,
  restoreLocal,
  softDeleteLocal,
} from '@/lib/db/mutations';
import { formatShortcut, useHotkey, useIsMac } from '@/lib/hooks/use-hotkey';
import { useToast } from '@/lib/hooks/use-toast';
import { workspaceBus } from '@/lib/mochi/events';
import { shouldCelebrateDailiesToday } from '@/lib/mochi/proactive-bubbles';
import { isSafeHttpUrl } from '@/lib/sync/schemas';
import type { PinCategory, PinnedSite } from '@/lib/types';

type DeskFilter = 'all' | 'academic' | 'daily';

const FILTER_OPTIONS: Array<{ id: DeskFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'academic', label: 'Academic' },
  { id: 'daily', label: 'Daily' },
];

let cachedDeskPins: PinnedSite[] | undefined;
const EMPTY_PINS: PinnedSite[] = [];

export function DeskCanvas() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isMac = useIsMac();
  const { toast, undoToast } = useToast();
  const { openCommandPalette, openImporter } = useWorkspaceOverlays();

  const [todayIso, setTodayIso] = useState(() => todayLocalIso());
  const [deskFilter, setDeskFilter] = useState<DeskFilter>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [formFocusHex, setFormFocusHex] = useState(false);
  const [formInitialCategory, setFormInitialCategory] =
    useState<PinCategory>('dle');
  const [editingPin, setEditingPin] = useState<PinnedSite | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  // Keep local calendar date fresh across midnight and tab resumes.
  useEffect(() => {
    const syncDate = () => {
      const next = todayLocalIso();
      setTodayIso((prev) => (prev === next ? prev : next));
    };
    const interval = setInterval(syncDate, 60_000);
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, []);

  const pinParamOpen = searchParams.get('pin') === '1';
  const isFormOpen = formOpen || pinParamOpen;
  const activeEditingPin = pinParamOpen ? null : editingPin;
  const activeInitialCategory = pinParamOpen ? 'dle' : formInitialCategory;

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setFormFocusHex(false);
    if (pinParamOpen) {
      router.replace('/', { scroll: false });
    }
  }, [pinParamOpen, router]);

  const allPins = useLiveQuery(
    async () => {
      const rows = await db.pins
        .orderBy('sortOrder')
        .filter((pin) => pin.deletedAt === null)
        .toArray();
      cachedDeskPins = rows;
      return rows;
    },
    [],
    cachedDeskPins,
  );

  const pinsLoaded = allPins !== undefined;
  const pins = allPins ?? EMPTY_PINS;

  const gamePins = useMemo(
    () => pins.filter((pin) => pin.category === 'dle'),
    [pins],
  );

  const deskPins = useMemo(
    () => pins.filter((pin) => pin.category !== 'dle'),
    [pins],
  );

  const visibleDeskPins = useMemo(() => {
    if (deskFilter === 'academic') {
      return deskPins.filter((pin) => pin.category === 'academic');
    }
    if (deskFilter === 'daily') {
      return deskPins.filter(
        (pin) => pin.category === 'daily' || pin.category === 'other',
      );
    }
    return deskPins;
  }, [deskPins, deskFilter]);

  const playedTodayCount = useMemo(
    () => gamePins.filter((pin) => pin.playedDate === todayIso).length,
    [gamePins, todayIso],
  );

  const nextUnplayedGame = useMemo(
    () => gamePins.find((pin) => pin.playedDate !== todayIso) ?? null,
    [gamePins, todayIso],
  );

  const openAddForm = useCallback((initialCategory: PinCategory = 'dle') => {
    setEditingPin(null);
    setFormFocusHex(false);
    setFormInitialCategory(initialCategory);
    setFormOpen(true);
  }, []);

  const openEditForm = useCallback((pin: PinnedSite) => {
    setEditingPin(pin);
    setFormFocusHex(false);
    setFormInitialCategory(pin.category);
    setFormOpen(true);
  }, []);

  const openEditCustomColorForm = useCallback((pin: PinnedSite) => {
    setEditingPin(pin);
    setFormFocusHex(true);
    setFormInitialCategory(pin.category);
    setFormOpen(true);
  }, []);

  const handleChangeShellColor = useCallback(
    (pin: PinnedSite, shellColor: string) => {
      void mutateLocal('pins', pin.id, (prev, now) => {
        const base = prev ?? pin;
        return {
          ...base,
          shellColor,
          accentColor: getLegacyAccentForShell(shellColor, base.accentColor),
          updatedAt: now,
        };
      });
    },
    [],
  );

  useHotkey('n', () => openAddForm('dle'), { enabled: !isFormOpen });
  useHotkey('alt+n', () => openAddForm('dle'), {
    enabled: !isFormOpen,
    allowInInput: true,
  });

  const handleOpenPin = useCallback((pin: PinnedSite) => {
    if (!isSafeHttpUrl(pin.url)) return;
    window.open(pin.url, '_blank', 'noopener,noreferrer');
    void mutateLocal('pins', pin.id, (prev, now) => {
      if (!prev) {
        return { ...pin, lastVisitedAt: now, updatedAt: now };
      }
      return { ...prev, lastVisitedAt: now, updatedAt: now };
    });
  }, []);

  const handleTogglePlayed = useCallback(
    (pin: PinnedSite) => {
      const today = todayLocalIso();
      const markingPlayed = pin.playedDate !== today;
      const completesAllDailies =
        markingPlayed &&
        pin.category === 'dle' &&
        gamePins.length > 0 &&
        gamePins.every((item) => item.id === pin.id || item.playedDate === today);

      void mutateLocal('pins', pin.id, (prev, now) => {
        const base = prev ?? pin;
        const nextPlayedDate = base.playedDate === today ? null : today;
        return { ...base, playedDate: nextPlayedDate, updatedAt: now };
      });

      if (completesAllDailies && shouldCelebrateDailiesToday(today)) {
        workspaceBus.emit('desk:dailies-complete', {
          count: gamePins.length,
        });
      }
    },
    [gamePins],
  );

  const handleCopyLink = useCallback(
    async (pin: PinnedSite) => {
      const ok = await copyTextToClipboard(pin.url);
      if (ok) {
        toast({ message: `Copied link for "${pin.title}".`, durationMs: 3000 });
      } else {
        toast({
          message: 'Could not copy link to clipboard.',
          tone: 'warn',
          durationMs: 3500,
        });
      }
    },
    [toast],
  );

  const handleMoveToCategory = useCallback(
    (pin: PinnedSite, targetCategory: PinCategory) => {
      if (pin.category === targetCategory) return;
      const targetVisual = visualTypeForCategory(targetCategory);
      const targetPool = targetCategory === 'dle' ? gamePins : deskPins;
      const maxSort = targetPool.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );

      void mutateLocal('pins', pin.id, (prev, now) => {
        const base = prev ?? pin;
        return {
          ...base,
          category: targetCategory,
          visualType: targetVisual,
          sortOrder: maxSort + SORT_ORDER_GAP,
          updatedAt: now,
        };
      });
    },
    [gamePins, deskPins],
  );

  const handleDeletePin = useCallback(
    (pin: PinnedSite) => {
      void softDeleteLocal('pins', pin.id);
      undoToast(`Removed "${pin.title}".`, () => {
        void restoreLocal('pins', pin.id);
      });
    },
    [undoToast],
  );

  const handleFormSubmit = useCallback(
    (values: PinFormValues, currentEditing: PinnedSite | null) => {
      const visualType = visualTypeForCategory(values.category);

      if (currentEditing) {
        const categoryChanged =
          (currentEditing.category === 'dle') !== (values.category === 'dle');
        const targetPool = values.category === 'dle' ? gamePins : deskPins;
        const nextSortOrder = categoryChanged
          ? targetPool.reduce((max, item) => Math.max(max, item.sortOrder), 0) +
            SORT_ORDER_GAP
          : currentEditing.sortOrder;

        void mutateLocal('pins', currentEditing.id, (prev, now) => {
          const base = prev ?? currentEditing;
          return {
            ...base,
            title: values.title,
            url: values.url,
            category: values.category,
            visualType,
            accentColor: values.accentColor,
            shellColor: values.shellColor,
            description: values.description,
            sortOrder: nextSortOrder,
            updatedAt: now,
          };
        });
        return;
      }

      const targetPool = values.category === 'dle' ? gamePins : deskPins;
      const maxSort = targetPool.reduce(
        (max, item) => Math.max(max, item.sortOrder),
        0,
      );
      const id = crypto.randomUUID();

      void mutateLocal('pins', id, (_prev, now) => ({
        id,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        title: values.title,
        url: values.url,
        category: values.category,
        visualType,
        accentColor: values.accentColor,
        shellColor: values.shellColor,
        iconUrl: null,
        description: values.description,
        sortOrder: maxSort + SORT_ORDER_GAP,
        playedDate: null,
        lastVisitedAt: null,
      }));
    },
    [gamePins, deskPins],
  );

  const applyReorderUpdates = useCallback(
    (updates: Array<{ id: string; sortOrder: number }>) => {
      for (const update of updates) {
        void mutateLocal('pins', update.id, (prev, now) => {
          if (!prev) {
            throw new Error(`Pin ${update.id} missing during reorder`);
          }
          return { ...prev, sortOrder: update.sortOrder, updatedAt: now };
        });
      }
    },
    [],
  );

  const handleGamesDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) {
        invalidateRevealGridCache();
        return;
      }
      const fromIndex = gamePins.findIndex((pin) => pin.id === active.id);
      const toIndex = gamePins.findIndex((pin) => pin.id === over.id);
      applyReorderUpdates(computeReorderUpdates(gamePins, fromIndex, toIndex));
      invalidateRevealGridCache();
    },
    [gamePins, applyReorderUpdates],
  );

  const handleDeskDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) {
        invalidateRevealGridCache();
        return;
      }
      const fromIndex = deskPins.findIndex((pin) => pin.id === active.id);
      const toIndex = deskPins.findIndex((pin) => pin.id === over.id);
      applyReorderUpdates(computeReorderUpdates(deskPins, fromIndex, toIndex));
      invalidateRevealGridCache();
    },
    [deskPins, applyReorderUpdates],
  );

  const canvasMenuEntries: ContextMenuEntry[] = useMemo(
    () => [
      {
        kind: 'item',
        id: 'pin-website',
        label: 'Pin website',
        icon: Plus,
        shortcut: formatShortcut('alt+c', isMac),
        onSelect: () => openAddForm('dle'),
      },
      {
        kind: 'item',
        id: 'open-palette',
        label: 'Open command palette',
        icon: Search,
        shortcut: formatShortcut('mod+k', isMac),
        onSelect: openCommandPalette,
      },
      {
        kind: 'item',
        id: 'open-mochi',
        label: 'Open Mochi chat',
        icon: MessageSquare,
        shortcut: formatShortcut('mod+j', isMac),
        onSelect: () => {
          workspaceBus.emit('mochi:toggle-chat', {
            open: true,
            source: 'context-menu',
          });
        },
      },
      { kind: 'separator', id: 'sep-1' },
      {
        kind: 'item',
        id: 'drop-treat',
        label: 'Drop treat for Mochi',
        icon: Fish,
        onSelect: () => {
          workspaceBus.emit('mochi:feed-treat', { source: 'canvas-menu' });
        },
      },
      {
        kind: 'item',
        id: 'settings',
        label: 'Desk settings',
        icon: Settings,
        shortcut: formatShortcut('mod+,', isMac),
        onSelect: () => router.push('/settings'),
      },
    ],
    [isMac, openAddForm, openCommandPalette, router],
  );

  return (
    <AppContextMenu
      ignoreEditableAndProse
      entries={canvasMenuEntries}
      className="min-h-[calc(100dvh-var(--utility-height)-var(--ledge-height)-24px)]"
    >
      <div className="mx-auto w-full max-w-[960px] space-y-6">
        {/* Header Row */}
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
            Study desk
          </h1>

          <TooltipGroup>
            <div className="flex items-center gap-2">
              <AppTooltip content="Import file to library">
                <button
                  type="button"
                  aria-label="Import file to library"
                  onClick={() => openImporter({ tab: 'file' })}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                >
                  <Upload size={15} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </AppTooltip>

              <AppTooltip content="Pin website" shortcut="N">
                <button
                  type="button"
                  aria-label="Pin website"
                  onClick={() => openAddForm('dle')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--accent-lamp)] px-3 text-[13px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-150 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97]"
                >
                  <Plus size={15} strokeWidth={2} aria-hidden="true" />
                  <span>Pin site</span>
                </button>
              </AppTooltip>
            </div>
          </TooltipGroup>
        </header>

        {/* Centered New-Tab Unified Web Search Bar (R3) */}
        <DeskSearchBar />

        {/* Quiet 1-row Glance Strip (collapses when empty) */}
        <GlanceStrip />

        {/* Section A: DAILY GAMES (Cartridges) */}
        <section aria-labelledby="daily-games-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2
                id="daily-games-heading"
                className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase"
              >
                DAILY GAMES
              </h2>
              {!pinsLoaded ? null : gamePins.length > 0 && playedTodayCount === gamePins.length ? (
                <span className="tnum inline-flex items-center rounded-full border border-[var(--state-success)]/40 bg-[var(--state-success-bg)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--state-success)]">
                  All {gamePins.length} cleared today
                </span>
              ) : (
                <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                  {gamePins.length} · {playedTodayCount} played today
                </span>
              )}
            </div>

            <TooltipGroup>
              <div className="flex items-center gap-1.5">
                {nextUnplayedGame ? (
                  <AppTooltip content={`Open ${nextUnplayedGame.title}`}>
                    <button
                      type="button"
                      aria-label={`Open next daily: ${nextUnplayedGame.title}`}
                      onClick={() => handleOpenPin(nextUnplayedGame)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
                    >
                      <span>Open next</span>
                      <ArrowUpRight
                        size={12}
                        strokeWidth={1.85}
                        aria-hidden="true"
                      />
                    </button>
                  </AppTooltip>
                ) : null}

                <AppTooltip content="Add daily game">
                  <button
                    type="button"
                    aria-label="Add daily game"
                    onClick={() => openAddForm('dle')}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97]"
                  >
                    <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </AppTooltip>
              </div>
            </TooltipGroup>
          </div>

          {!pinsLoaded ? (
            <div className="min-h-[120px]" aria-hidden="true" />
          ) : gamePins.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] px-4 py-6 text-[13.5px] text-[var(--ink-secondary)]">
              No daily games pinned yet. Add a link to place a cartridge on your desk.
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleGamesDragEnd}
            >
              <SortableContext
                items={gamePins.map((pin) => pin.id)}
                strategy={rectSortingStrategy}
              >
                <RevealGrid className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-[14px]">
                  {gamePins.map((pin) => (
                    <CartridgeCard
                      key={pin.id}
                      pin={pin}
                      todayIso={todayIso}
                      onOpen={handleOpenPin}
                      onTogglePlayed={handleTogglePlayed}
                      onEdit={openEditForm}
                      onEditCustomColor={openEditCustomColorForm}
                      onChangeShellColor={handleChangeShellColor}
                      onCopyLink={handleCopyLink}
                      onMoveToDailyDesk={(target) =>
                        handleMoveToCategory(target, 'daily')
                      }
                      onDelete={handleDeletePin}
                    />
                  ))}
                </RevealGrid>
              </SortableContext>
            </DndContext>
          )}
        </section>

        {/* Section B: ACADEMIC & DAILY DESK (Reference Folders) */}
        <section aria-labelledby="daily-desk-heading" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h2
                id="daily-desk-heading"
                className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase"
              >
                ACADEMIC &amp; DAILY DESK
              </h2>
              {pinsLoaded ? (
                <span className="tnum font-mono text-[11.5px] text-[var(--ink-muted)]">
                  {visibleDeskPins.length}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Filter desk sites"
                className="flex items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
              >
                {FILTER_OPTIONS.map((option) => {
                  const active = deskFilter === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDeskFilter(option.id)}
                      className={`h-6 cursor-pointer rounded-[5px] px-2.5 text-[12px] font-medium transition-colors duration-150 active:scale-[0.97] ${
                        active
                          ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                          : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>

              <TooltipGroup>
                <AppTooltip content="Add desk site">
                  <button
                    type="button"
                    aria-label="Add desk site"
                    onClick={() =>
                      openAddForm(deskFilter === 'daily' ? 'daily' : 'academic')
                    }
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ink-secondary)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </AppTooltip>
              </TooltipGroup>
            </div>
          </div>

          {!pinsLoaded ? (
            <div className="min-h-[120px]" aria-hidden="true" />
          ) : visibleDeskPins.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] px-4 py-6 text-[13.5px] text-[var(--ink-secondary)]">
              {deskFilter === 'all'
                ? 'No sites pinned yet. Add an academic portal or daily link to place a folder on your desk.'
                : 'No sites match this filter.'}
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDeskDragEnd}
            >
              <SortableContext
                items={visibleDeskPins.map((pin) => pin.id)}
                strategy={rectSortingStrategy}
              >
                <RevealGrid className="grid grid-cols-[repeat(auto-fill,minmax(188px,1fr))] gap-[14px]">
                  {visibleDeskPins.map((pin) => (
                    <ReferenceFolderCard
                      key={pin.id}
                      pin={pin}
                      onOpen={handleOpenPin}
                      onCopyLink={handleCopyLink}
                      onEdit={openEditForm}
                      onEditCustomColor={openEditCustomColorForm}
                      onChangeShellColor={handleChangeShellColor}
                      onMoveTo={handleMoveToCategory}
                      onDelete={handleDeletePin}
                    />
                  ))}
                </RevealGrid>
              </SortableContext>
            </DndContext>
          )}
        </section>
      </div>

      <PinFormPopover
        open={isFormOpen}
        editingPin={activeEditingPin}
        initialCategory={activeInitialCategory}
        focusHexOnOpen={!pinParamOpen && formFocusHex}
        onClose={closeForm}
        onSubmit={handleFormSubmit}
      />
    </AppContextMenu>
  );
}
