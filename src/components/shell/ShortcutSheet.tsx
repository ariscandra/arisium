'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ModalPortal } from '@/components/ui/ModalPortal';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';

export interface ShortcutSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface ShortcutRow {
  label: string;
  keys: string[];
  chord?: boolean;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutRow[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Global',
    items: [
      { label: 'Open Command Palette', keys: ['mod+k'] },
      { label: 'Toggle Mochi Chat Drawer', keys: ['mod+j'] },
      { label: 'Quick Capture Popover', keys: ['alt+c'] },
      { label: 'Open Settings', keys: ['mod+,'] },
      { label: 'Flush Save & Trigger Sync', keys: ['mod+s'] },
      { label: 'Toggle ambient rain', keys: ['alt+r'] },
      { label: 'Keyboard Shortcut Cheat Sheet', keys: ['?', 'mod+/'] },
      { label: 'Go to Study Desk', keys: ['G', 'D'], chord: true },
      { label: 'Go to Library', keys: ['G', 'L'], chord: true },
      { label: 'Go to Notes Studio', keys: ['G', 'N'], chord: true },
      { label: 'Go to Study Board', keys: ['G', 'B'], chord: true },
      { label: 'Undo Last Soft-Delete Toast', keys: ['mod+z'] },
      { label: 'Dismiss Topmost Overlay', keys: ['esc'] },
    ],
  },
  {
    title: 'Desk & Board',
    items: [
      { label: 'Pin New Website (Desk)', keys: ['N', 'alt+n'] },
      { label: 'Toggle Played Today (focused)', keys: ['P', 'space'] },
      { label: 'Soft-Delete Focused Pin', keys: ['del', 'backspace'] },
      { label: 'Focus Library Search', keys: ['/', 'mod+f'] },
      { label: 'Open Import Modal (Library)', keys: ['I', 'alt+i'] },
      { label: 'Quick-Add Task to To Do', keys: ['N', 'alt+n'] },
      { label: 'Pick Up / Drop Focused Card', keys: ['space'] },
      { label: 'Move Focused Card', keys: ['M'] },
      { label: 'Set Due Date on Focused Card', keys: ['D'] },
      { label: 'Soft-Delete Focused Card', keys: ['del'] },
    ],
  },
  {
    title: 'Reader',
    items: [
      { label: 'Previous / Next Chapter', keys: ['[', ']'] },
      { label: 'Toggle Chapters Drawer', keys: ['mod+\\'] },
      { label: 'Toggle Night / Sepia Sheet', keys: ['alt+t'] },
      { label: 'Adjust Reading Font Size', keys: ['alt+-', 'alt+='] },
      { label: 'Toggle Edit Chapter', keys: ['E'] },
      { label: 'Toggle focus reading', keys: ['F'] },
    ],
  },
  {
    title: 'Notes Studio',
    items: [
      { label: 'New Note', keys: ['N', 'alt+n'] },
      { label: 'Toggle Left Binder', keys: ['mod+\\'] },
      { label: 'Toggle Write / Source Mode', keys: ['mod+shift+m'] },
      {
        label: 'Bold / Italic',
        keys: ['mod+b', 'mod+i'],
      },
      {
        label: 'Strike / Inline Code',
        keys: ['mod+shift+x', 'mod+e'],
      },
      { label: 'Insert / Edit Link', keys: ['mod+shift+k'] },
      { label: 'Headings 1 / 2 / 3', keys: ['mod+alt+1', 'mod+alt+2', 'mod+alt+3'] },
      { label: 'Open Brainstorm Referrer', keys: ['mod+shift+b'] },
      { label: 'Run AI Tidy Markdown', keys: ['mod+shift+l'] },
    ],
  },
  {
    title: 'Mochi',
    items: [
      { label: 'Send Message', keys: ['enter'] },
      { label: 'New Line in Composer', keys: ['shift+enter'] },
      { label: 'Start Fresh Chat Thread', keys: ['mod+shift+j'] },
    ],
  },
];

function renderKeyBadge(rawKey: string, isMac: boolean) {
  const isLiteral =
    rawKey === '?' ||
    rawKey === '/' ||
    rawKey === '[' ||
    rawKey === ']' ||
    rawKey.length === 1;
  return isLiteral ? rawKey : formatShortcut(rawKey, isMac);
}

export function ShortcutSheet({ open, onOpenChange }: ShortcutSheetProps) {
  return (
    <ModalPortal open={open} pauseScroll={false}>
      <ShortcutSheetDialog onOpenChange={onOpenChange} />
    </ModalPortal>
  );
}

function ShortcutSheetDialog({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const isMac = useIsMac();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onOpenChange]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((group) => ({
      title: group.title,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          group.title.toLowerCase().includes(q) ||
          item.keys.some((key) =>
            renderKeyBadge(key, isMac).toLowerCase().includes(q),
          ),
      ),
    })).filter((group) => group.items.length > 0);
  }, [query, isMac]);

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal)] flex items-start justify-center bg-[var(--bg-modal-scrim)] pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onOpenChange(false);
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-sheet-title"
        className="flex max-h-[min(620px,78vh)] w-[min(680px,calc(100vw-32px))] flex-col overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] text-[var(--ink-primary)] shadow-[0_20px_48px_rgba(0,0,0,0.78)] backdrop-blur-xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h2
            id="shortcut-sheet-title"
            className="text-[16px] leading-[1.35] font-semibold tracking-[-0.008em] text-[var(--ink-primary)]"
          >
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close keyboard shortcuts"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--ink-muted)] transition-colors duration-150 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-[var(--border-subtle)] px-5 py-2.5">
          <div className="flex items-center gap-2 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-2.5">
            <Search
              size={14}
              strokeWidth={1.75}
              className="shrink-0 text-[var(--ink-muted)]"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter shortcuts"
              aria-label="Filter shortcuts"
              className="h-8 w-full bg-transparent text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:outline-none"
            />
          </div>
        </div>

        <div
          data-lenis-prevent
          className="grid flex-1 grid-cols-1 gap-x-8 gap-y-6 overflow-y-auto px-5 py-4 sm:grid-cols-2"
        >
          {filteredGroups.length === 0 ? (
            <p className="col-span-full py-6 text-center text-[13px] text-[var(--ink-muted)]">
              No shortcuts match your filter.
            </p>
          ) : (
            filteredGroups.map((group) => (
              <section key={group.title} className="space-y-2">
                <h3 className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                  {group.title}
                </h3>
                <ul className="space-y-1.5">
                  {group.items.map((item) => (
                    <li
                      key={`${group.title}-${item.label}`}
                      className="flex items-center justify-between gap-2 py-0.5 text-[13px] text-[var(--ink-secondary)]"
                    >
                      <span className="truncate">{item.label}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {item.keys.map((key, index) => (
                          <span
                            key={`${item.label}-${key}`}
                            className="inline-flex items-center gap-1"
                          >
                            {index > 0 ? (
                              <span className="text-[10.5px] text-[var(--ink-muted)]">
                                {item.chord ? 'then' : '/'}
                              </span>
                            ) : null}
                            <kbd className="tnum rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 font-mono text-[11px] font-normal text-[var(--ink-primary)]">
                              {renderKeyBadge(key, isMac)}
                            </kbd>
                          </span>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
