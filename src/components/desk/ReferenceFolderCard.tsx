'use client';

import type { CSSProperties, KeyboardEvent } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowUpRight,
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
import type { PinCategory, PinnedSite } from '@/lib/types';

export interface ReferenceFolderCardProps {
  pin: PinnedSite;
  onOpen: (pin: PinnedSite) => void;
  onCopyLink: (pin: PinnedSite) => void;
  onEdit: (pin: PinnedSite) => void;
  onMoveTo: (pin: PinnedSite, targetCategory: PinCategory) => void;
  onDelete: (pin: PinnedSite) => void;
}

export function ReferenceFolderCard({
  pin,
  onOpen,
  onCopyLink,
  onEdit,
  onMoveTo,
  onDelete,
}: ReferenceFolderCardProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: pin.id });

  const host = getHost(pin.url);
  const tabColor = getShellVar(pin.accentColor);

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
  };

  const menuEntries: ContextMenuEntry[] = [
    {
      kind: 'item',
      id: 'open',
      label: 'Open site',
      icon: ExternalLink,
      shortcut: 'Enter',
      onSelect: () => onOpen(pin),
    },
    {
      kind: 'item',
      id: 'copy',
      label: 'Copy link',
      icon: Copy,
      shortcut: 'C',
      onSelect: () => onCopyLink(pin),
    },
    { kind: 'separator', id: 'sep-1' },
    {
      kind: 'item',
      id: 'edit',
      label: 'Edit pin',
      icon: Pencil,
      shortcut: 'E',
      onSelect: () => onEdit(pin),
    },
    {
      kind: 'submenu',
      id: 'move-to',
      label: 'Move to',
      icon: FolderInput,
      items: [
        {
          kind: 'item',
          id: 'move-academic',
          label: 'Academic',
          checked: pin.category === 'academic',
          onSelect: () => onMoveTo(pin, 'academic'),
        },
        {
          kind: 'item',
          id: 'move-daily',
          label: 'Daily',
          checked: pin.category === 'daily' || pin.category === 'other',
          onSelect: () => onMoveTo(pin, 'daily'),
        },
        {
          kind: 'item',
          id: 'move-dle',
          label: 'Daily games',
          checked: pin.category === 'dle',
          onSelect: () => onMoveTo(pin, 'dle'),
        },
      ],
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
    <AppContextMenu isCard entries={menuEntries} className="h-[93px]">
      <div
        ref={setNodeRef}
        style={style}
        {...attributes}
        {...listeners}
        role="button"
        tabIndex={0}
        aria-label={`Open ${pin.title}`}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (isDragging) return;
          onOpen(pin);
        }}
        className={`group relative flex h-[93px] w-full cursor-pointer flex-col select-none outline-none transition-[transform,box-shadow] duration-[180ms] ease-[var(--ease-settle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] active:scale-[0.97] active:duration-[120ms] ${
          isDragging ? 'scale-[1.02] opacity-90' : 'hover:-translate-y-[2px]'
        }`}
      >
        {/* Raised 48x9px top-left folder index tab */}
        <div
          aria-hidden="true"
          className="relative h-[9px] w-[48px] rounded-t-[4px] border border-b-0 border-[var(--border-default)] bg-[var(--bg-surface)] transition-colors duration-[180ms] group-hover:border-[var(--border-warm)]"
        >
          <span
            style={{ backgroundColor: tabColor }}
            className="absolute inset-0 rounded-t-[3px] opacity-65"
          />
        </div>

        {/* Folder body (84px tall) */}
        <div className="flex h-[84px] flex-1 flex-col justify-between rounded-[0_8px_8px_8px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2.5 transition-[border-color,box-shadow] duration-[180ms] ease-[var(--ease-settle)] group-hover:border-[var(--border-warm)] group-hover:shadow-[0_8px_18px_rgba(5,8,14,0.38)]">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <SiteFavicon
                url={pin.url}
                title={pin.title}
                iconUrl={pin.iconUrl}
                accentColor={pin.accentColor}
                size={16}
                tone="dark"
              />
              <p
                title={pin.title}
                className="line-clamp-2 min-w-0 text-[14px] leading-[1.28] font-medium text-[var(--ink-primary)]"
              >
                {pin.title}
              </p>
            </div>
            <ArrowUpRight
              size={12}
              strokeWidth={2}
              className="mt-0.5 shrink-0 text-[var(--ink-muted)] transition-colors duration-150 group-hover:text-[var(--accent-lamp)]"
              aria-hidden="true"
            />
          </div>

          <p className="truncate font-mono text-[11px] leading-[1.2] text-[var(--ink-muted)]">
            {host}
          </p>
        </div>
      </div>
    </AppContextMenu>
  );
}
