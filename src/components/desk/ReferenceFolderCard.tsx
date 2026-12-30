'use client';

import type { CSSProperties, KeyboardEvent } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowUpRight,
  Copy,
  ExternalLink,
  FolderInput,
  Palette,
  Pencil,
  Trash2,
} from 'lucide-react';
import { SiteFavicon } from '@/components/desk/SiteFavicon';
import {
  OLED_SHELL_SWATCHES,
  getCanonicalShellPreset,
  getHost,
  resolvePinShell,
} from '@/components/desk/pin-utils';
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
  onEditCustomColor: (pin: PinnedSite) => void;
  onChangeShellColor: (pin: PinnedSite, shellColor: string) => void;
  onMoveTo: (pin: PinnedSite, targetCategory: PinCategory) => void;
  onDelete: (pin: PinnedSite) => void;
}

export function ReferenceFolderCard({
  pin,
  onOpen,
  onCopyLink,
  onEdit,
  onEditCustomColor,
  onChangeShellColor,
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
  const shell = resolvePinShell(pin);
  const activePreset =
    shell.id === 'custom'
      ? null
      : getCanonicalShellPreset(pin.shellColor, pin.accentColor);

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
      id: 'shell-color',
      label: 'Shell color',
      icon: Palette,
      items: [
        ...OLED_SHELL_SWATCHES.map((swatch) => ({
          kind: 'item' as const,
          id: `shell-${swatch.id}`,
          label: swatch.label,
          swatchColor: swatch.fill,
          swatchRim: swatch.rim,
          checked: activePreset === swatch.id,
          onSelect: () => onChangeShellColor(pin, swatch.id),
        })),
        { kind: 'separator' as const, id: 'sep-shell-custom' },
        {
          kind: 'item' as const,
          id: 'shell-custom',
          label: 'Custom color...',
          icon: Palette,
          checked: shell.id === 'custom',
          onSelect: () => onEditCustomColor(pin),
        },
      ],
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
        {/* Raised 48x10px top-left folder index tab */}
        <div
          aria-hidden="true"
          style={{
            backgroundColor: shell.fill,
            borderColor: shell.rim,
          }}
          className="relative h-[10px] w-[48px] rounded-t-[4px] border border-b-0 transition-colors duration-[180ms] group-hover:brightness-110"
        />

        {/* Folder body (83px tall) */}
        <div
          data-reveal-card
          data-reveal-dragging={isDragging ? 'true' : undefined}
          style={
            {
              borderTopColor: shell.rim,
              '--reveal-radius': '0 8px 8px 8px',
            } as CSSProperties
          }
          className="reveal-card flex h-[83px] flex-1 flex-col justify-between rounded-[0_8px_8px_8px] border border-t-[2px] border-[var(--border-default)] bg-[var(--bg-glass)] px-3 py-2.5 backdrop-blur-md transition-[border-color,box-shadow] duration-[180ms] ease-[var(--ease-settle)] group-hover:border-[var(--border-warm)] group-hover:shadow-[0_8px_18px_rgba(0,0,0,0.62)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              <SiteFavicon
                url={pin.url}
                title={pin.title}
                iconUrl={pin.iconUrl}
                accentColor={shell.fill}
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
