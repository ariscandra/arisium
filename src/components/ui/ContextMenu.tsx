'use client';

import { useState, type ReactNode } from 'react';
import { ContextMenu } from '@base-ui/react/context-menu';
import { Menu } from '@base-ui/react/menu';
import { Check, ChevronRight, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { usePauseLenis } from '@/components/shell/WorkspaceOverlayContext';

export interface ContextMenuItemEntry {
  kind: 'item';
  id: string;
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  onSelect: () => void | Promise<void>;
}

export interface ContextMenuSeparatorEntry {
  kind: 'separator';
  id: string;
}

export interface ContextMenuSubmenuEntry {
  kind: 'submenu';
  id: string;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
  items: ContextMenuEntry[];
}

export type ContextMenuEntry =
  | ContextMenuItemEntry
  | ContextMenuSeparatorEntry
  | ContextMenuSubmenuEntry;

const DESK_COLLISION_PADDING = {
  top: 8,
  right: 8,
  bottom: 60, // 52px DeskLedge + 8px clearance
  left: 8,
};

const POPUP_CLASS =
  'context-menu min-w-[208px] max-w-[248px] rounded-[8px] border border-[var(--border-default)] bg-[rgba(36,43,59,0.94)] p-[5px] text-[var(--ink-primary)] shadow-[0_12px_32px_rgba(4,7,13,0.55)] backdrop-blur-[16px] outline-none origin-[var(--transform-origin)] transition-[opacity,transform] duration-[140ms] ease-[var(--ease-out-snappy)] data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0';

const ITEM_CLASS =
  'flex h-[30px] w-full cursor-pointer select-none items-center justify-between gap-2.5 rounded-[5px] px-2.5 text-left text-[13px] leading-[1.3] font-medium text-[var(--ink-primary)] outline-none data-[disabled]:cursor-default data-[disabled]:opacity-45 data-[highlighted]:bg-[rgba(239,184,104,0.12)] data-[highlighted]:text-[var(--ink-primary)]';

const DANGER_ITEM_CLASS =
  'flex h-[30px] w-full cursor-pointer select-none items-center justify-between gap-2.5 rounded-[5px] px-2.5 text-left text-[13px] leading-[1.3] font-medium text-[var(--state-danger)] outline-none data-[disabled]:cursor-default data-[disabled]:opacity-45 data-[highlighted]:bg-[var(--state-danger-bg)] data-[highlighted]:text-[var(--state-danger)]';

const SEPARATOR_CLASS = 'my-1 h-px bg-[var(--border-subtle)]';

function renderItemRow(entry: ContextMenuItemEntry): ReactNode {
  const Icon = entry.icon;
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {Icon ? (
          <Icon
            size={14}
            strokeWidth={1.75}
            className={
              entry.danger
                ? 'shrink-0 text-[var(--state-danger)]'
                : 'shrink-0 text-[var(--ink-secondary)]'
            }
            aria-hidden="true"
          />
        ) : null}
        <span className="truncate">{entry.label}</span>
      </span>

      <span className="flex shrink-0 items-center gap-1.5">
        {entry.checked ? (
          <Check
            size={13}
            strokeWidth={2}
            className="text-[var(--accent-lamp)]"
            aria-hidden="true"
          />
        ) : null}
        {entry.shortcut ? (
          <kbd className="tnum font-mono text-[11px] font-normal text-[var(--ink-muted)]">
            {entry.shortcut}
          </kbd>
        ) : null}
      </span>
    </>
  );
}

function renderSubmenuTriggerRow(entry: ContextMenuSubmenuEntry): ReactNode {
  const Icon = entry.icon;
  return (
    <>
      <span className="flex min-w-0 items-center gap-2">
        {Icon ? (
          <Icon
            size={14}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--ink-secondary)]"
            aria-hidden="true"
          />
        ) : null}
        <span className="truncate">{entry.label}</span>
      </span>
      <ChevronRight
        size={13}
        strokeWidth={1.75}
        className="shrink-0 text-[var(--ink-muted)]"
        aria-hidden="true"
      />
    </>
  );
}

function renderContextEntries(entries: ContextMenuEntry[]): ReactNode {
  return entries.map((entry) => {
    if (entry.kind === 'separator') {
      return <ContextMenu.Separator key={entry.id} className={SEPARATOR_CLASS} />;
    }

    if (entry.kind === 'submenu') {
      return (
        <ContextMenu.SubmenuRoot key={entry.id}>
          <ContextMenu.SubmenuTrigger
            disabled={entry.disabled}
            className={ITEM_CLASS}
          >
            {renderSubmenuTriggerRow(entry)}
          </ContextMenu.SubmenuTrigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner
              sideOffset={6}
              alignOffset={-5}
              collisionPadding={DESK_COLLISION_PADDING}
              className="z-[var(--z-popover)] outline-none"
            >
              <ContextMenu.Popup className={POPUP_CLASS}>
                {renderContextEntries(entry.items)}
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.SubmenuRoot>
      );
    }

    return (
      <ContextMenu.Item
        key={entry.id}
        disabled={entry.disabled}
        onClick={() => void entry.onSelect()}
        className={entry.danger ? DANGER_ITEM_CLASS : ITEM_CLASS}
      >
        {renderItemRow(entry)}
      </ContextMenu.Item>
    );
  });
}

function renderCoarseMenuEntries(entries: ContextMenuEntry[]): ReactNode {
  return entries.map((entry) => {
    if (entry.kind === 'separator') {
      return <Menu.Separator key={entry.id} className={SEPARATOR_CLASS} />;
    }

    if (entry.kind === 'submenu') {
      return (
        <Menu.SubmenuRoot key={entry.id}>
          <Menu.SubmenuTrigger disabled={entry.disabled} className={ITEM_CLASS}>
            {renderSubmenuTriggerRow(entry)}
          </Menu.SubmenuTrigger>
          <Menu.Portal>
            <Menu.Positioner
              sideOffset={6}
              alignOffset={-5}
              collisionPadding={DESK_COLLISION_PADDING}
              className="z-[var(--z-popover)] outline-none"
            >
              <Menu.Popup className={POPUP_CLASS}>
                {renderCoarseMenuEntries(entry.items)}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.SubmenuRoot>
      );
    }

    return (
      <Menu.Item
        key={entry.id}
        disabled={entry.disabled}
        onClick={() => void entry.onSelect()}
        className={entry.danger ? DANGER_ITEM_CLASS : ITEM_CLASS}
      >
        {renderItemRow(entry)}
      </Menu.Item>
    );
  });
}

function CoarseOverflowMenu({ entries }: { entries: ContextMenuEntry[] }) {
  const [open, setOpen] = useState(false);
  usePauseLenis(open);

  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Menu.Trigger
        aria-label="Open actions menu"
        title="Actions"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        className="coarse-only absolute top-2 right-1.5 z-20 h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[rgba(16,20,29,0.72)] text-[var(--ink-secondary)] transition-[background-color,transform,color] duration-[120ms] ease-[var(--ease-out-snappy)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
      >
        <MoreHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={DESK_COLLISION_PADDING}
          className="z-[var(--z-popover)] outline-none"
        >
          <Menu.Popup className={POPUP_CLASS}>
            {renderCoarseMenuEntries(entries)}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function isNativeMenuTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], .ProseMirror, .reader-sheet',
    ),
  );
}

function isNestedCardMenuTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('[data-context-menu-card="true"]'));
}

export interface AppContextMenuProps {
  entries: ContextMenuEntry[];
  disabled?: boolean;
  /**
   * When true (for empty canvas wrappers), yields right-clicks inside inputs,
   * editors, reading prose, and nested card triggers so native copy/paste and
   * entity-specific context menus continue to work cleanly.
   */
  ignoreEditableAndProse?: boolean;
  /** Marks trigger subtree so outer canvas menus yield to this card's menu and exposes coarse-pointer overflow button. */
  isCard?: boolean;
  /** Exposes a 28x28px coarse-pointer overflow button on cards (defaults to `isCard`). */
  showCoarseButton?: boolean;
  className?: string;
  children: ReactNode;
}

export function AppContextMenu({
  entries,
  disabled = false,
  ignoreEditableAndProse = false,
  isCard = false,
  showCoarseButton,
  className,
  children,
}: AppContextMenuProps) {
  const [open, setOpen] = useState(false);
  usePauseLenis(open);

  if (disabled || entries.length === 0) {
    return className ? <div className={className}>{children}</div> : <>{children}</>;
  }

  const renderCoarseButton = showCoarseButton ?? isCard;
  const hasPositionClass = Boolean(
    className && /\b(relative|absolute|fixed|sticky)\b/.test(className),
  );
  const triggerClass =
    renderCoarseButton && !hasPositionClass
      ? className
        ? `relative ${className}`
        : 'relative'
      : className;

  return (
    <ContextMenu.Root open={open} onOpenChange={setOpen}>
      <ContextMenu.Trigger
        data-context-menu-card={isCard ? 'true' : undefined}
        className={triggerClass}
        onContextMenu={(event) => {
          if (!ignoreEditableAndProse) {
            event.stopPropagation();
            return;
          }

          const baseEvent = event as typeof event & {
            preventBaseUIHandler?: () => void;
          };

          if (isNativeMenuTarget(event.target)) {
            baseEvent.preventBaseUIHandler?.();
            event.stopPropagation();
            event.nativeEvent.stopPropagation();
            return;
          }

          if (isNestedCardMenuTarget(event.target)) {
            baseEvent.preventBaseUIHandler?.();
            event.stopPropagation();
          }
        }}
      >
        {children}
        {renderCoarseButton ? <CoarseOverflowMenu entries={entries} /> : null}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner
          collisionPadding={DESK_COLLISION_PADDING}
          className="z-[var(--z-popover)] outline-none"
        >
          <ContextMenu.Popup className={POPUP_CLASS}>
            {renderContextEntries(entries)}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
