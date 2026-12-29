'use client';

import type { CSSProperties, KeyboardEvent } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderInput,
  Pencil,
  Trash2,
} from 'lucide-react';
import { SiteFavicon } from '@/components/desk/SiteFavicon';
import { getHost, getShellVar } from '@/components/desk/pin-utils';
import {
  AppContextMenu,
  type ContextMenuEntry,
} from '@/components/ui/ContextMenu';
import type { PinnedSite } from '@/lib/types';

export interface CartridgeCardProps {
  pin: PinnedSite;
  todayIso: string;
  onOpen: (pin: PinnedSite) => void;
  onTogglePlayed: (pin: PinnedSite) => void;
  onEdit: (pin: PinnedSite) => void;
  onCopyLink: (pin: PinnedSite) => void;
  onMoveToDailyDesk: (pin: PinnedSite) => void;
  onDelete: (pin: PinnedSite) => void;
}

export function CartridgeCard({
  pin,
  todayIso,
  onOpen,
  onTogglePlayed,
  onEdit,
  onCopyLink,
  onMoveToDailyDesk,
  onDelete,
}: CartridgeCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: pin.id });

  const isPlayedToday = pin.playedDate === todayIso;
  const host = getHost(pin.url);

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    backgroundColor: getShellVar(pin.accentColor),
    zIndex: isDragging ? 30 : undefined,
  };

  const menuEntries: ContextMenuEntry[] = [
    {
      kind: 'item',
      id: 'open',
      label: 'Open game',
      icon: ExternalLink,
      shortcut: 'Enter',
      onSelect: () => onOpen(pin),
    },
    {
      kind: 'item',
      id: 'toggle-played',
      label: isPlayedToday ? 'Clear played today' : 'Mark played today',
      icon: CheckCircle2,
      shortcut: 'P',
      onSelect: () => onTogglePlayed(pin),
    },
    { kind: 'separator', id: 'sep-1' },
    {
      kind: 'item',
      id: 'edit',
      label: 'Edit cartridge',
      icon: Pencil,
      shortcut: 'E',
      onSelect: () => onEdit(pin),
    },
    {
      kind: 'item',
      id: 'copy',
      label: 'Copy link',
      icon: Copy,
      shortcut: 'C',
      onSelect: () => onCopyLink(pin),
    },
    {
      kind: 'item',
      id: 'move',
      label: 'Move to daily desk',
      icon: FolderInput,
      onSelect: () => onMoveToDailyDesk(pin),
    },
    { kind: 'separator', id: 'sep-2' },
    {
      kind: 'item',
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      shortcut: 'Del',
      danger: true,
      onSelect: () => onDelete(pin),
    },
  ];

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;

    const key = event.key.toLowerCase();
    if (key === 'p' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onTogglePlayed(pin);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      onDelete(pin);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      onOpen(pin);
      return;
    }

    listeners?.onKeyDown?.(event);
  };

  return (
    <AppContextMenu isCard entries={menuEntries} className="h-[146px]">
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...listeners}
        role="button"
        tabIndex={0}
        aria-label={`${pin.title}, ${isPlayedToday ? 'played today' : 'not played today'}`}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (isDragging) return;
          onOpen(pin);
        }}
        className={`group relative flex h-[146px] w-full cursor-pointer flex-col justify-between rounded-[8px_18px_8px_8px] border border-[rgba(255,255,255,0.08)] p-[10px] text-left select-none outline-none transition-[transform,border-color,box-shadow] duration-[180ms] ease-[var(--ease-settle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] active:duration-[120ms] ${
          isDragging
            ? 'scale-[1.02] border-[var(--border-warm)] shadow-[0_14px_28px_rgba(4,6,12,0.55)] opacity-90'
            : 'hover:-translate-y-1 hover:border-[var(--border-warm)] hover:shadow-[0_10px_22px_rgba(5,8,14,0.45)]'
        }`}
      >
        {/* Top cartridge margin: accessible 24x24px LED hit target + 3 subtle 2px grip grooves */}
        <div className="flex items-center justify-between pr-2">
          <button
            type="button"
            aria-pressed={isPlayedToday}
            aria-label={
              isPlayedToday
                ? `Clear played today for ${pin.title}`
                : `Mark ${pin.title} played today`
            }
            title={
              isPlayedToday
                ? 'Marked played today (click to clear)'
                : 'Mark played today'
            }
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              onTogglePlayed(pin);
            }}
            onKeyDown={(event) => {
              if (event.key === ' ' || event.key === 'Enter') {
                event.stopPropagation();
              }
            }}
            className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-[rgba(16,20,29,0.28)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] active:scale-[0.94]"
          >
            <span
              className={`h-[7px] w-[7px] rounded-full transition-shadow duration-150 ${
                isPlayedToday
                  ? 'bg-[var(--state-success)] shadow-[0_0_6px_rgba(126,198,153,0.45)]'
                  : 'bg-[#10141D] shadow-[inset_0_1px_1px_rgba(0,0,0,0.65)]'
              }`}
            />
          </button>

          <div
            aria-hidden="true"
            className="flex flex-col gap-[3px] transition-transform duration-[180ms] ease-[var(--ease-settle)] group-hover:-translate-x-[2px]"
          >
            <span className="h-[2px] w-7 rounded-full bg-[rgba(16,20,29,0.34)]" />
            <span className="h-[2px] w-7 rounded-full bg-[rgba(16,20,29,0.34)]" />
            <span className="h-[2px] w-7 rounded-full bg-[rgba(16,20,29,0.34)]" />
          </div>
        </div>

        {/* Recessed matte sticker label */}
        <div className="flex flex-col justify-between gap-2 rounded-[4px] bg-[var(--label-paper)] px-2.5 py-2 text-[var(--label-ink)] shadow-[inset_0_1px_2px_rgba(27,24,21,0.12)]">
          <div className="flex items-start gap-2">
            <SiteFavicon
              url={pin.url}
              title={pin.title}
              iconUrl={pin.iconUrl}
              accentColor={pin.accentColor}
              size={18}
              tone="paper"
            />
            <p
              title={pin.title}
              className="line-clamp-2 min-w-0 text-[13.5px] leading-[1.28] font-semibold text-[var(--label-ink)]"
            >
              {pin.title}
            </p>
          </div>
          <p className="truncate font-mono text-[11px] leading-[1.2] text-[var(--label-muted)]">
            {host}
          </p>
        </div>
      </div>
    </AppContextMenu>
  );
}
