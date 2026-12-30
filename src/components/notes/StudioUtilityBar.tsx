'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Download,
  MoreHorizontal,
  PanelLeftOpen,
  Pin,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useSync } from '@/components/shell/SyncProvider';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { formatWordCount } from '@/lib/import/sanitize';
import { useBackgroundImports } from '@/lib/import/background-import';
import { formatShortcut, useIsMac } from '@/lib/hooks/use-hotkey';
import { NOTE_KIND_OPTIONS } from '@/components/notes/note-utils';
import type { EditorMode } from '@/components/notes/TiptapMarkdownEditor';
import type { NoteKind } from '@/lib/types';

export interface StudioUtilityBarProps {
  binderCollapsed: boolean;
  onExpandBinder: () => void;
  kind: NoteKind;
  onChangeKind: (kind: NoteKind) => void;
  wordCount: number;
  mode: EditorMode;
  onChangeMode: (mode: EditorMode) => void;
  isPinned: boolean;
  isTidying: boolean;
  hasPreTidyBackup: boolean;
  brainstormOpen: boolean;
  onStartTidy: () => void;
  onToggleBrainstorm: () => void;
  onExportMd: () => void;
  onRestoreBackup: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
  brainstormAnchorRef?: React.RefObject<HTMLButtonElement | null>;
}

const MODES: ReadonlyArray<{ id: EditorMode; label: string }> = [
  { id: 'write', label: 'Write' },
  { id: 'source', label: 'Source' },
  { id: 'read', label: 'Read' },
] as const;

export function StudioUtilityBar({
  binderCollapsed,
  onExpandBinder,
  kind,
  onChangeKind,
  wordCount,
  mode,
  onChangeMode,
  isPinned,
  isTidying,
  hasPreTidyBackup,
  brainstormOpen,
  onStartTidy,
  onToggleBrainstorm,
  onExportMd,
  onRestoreBackup,
  onTogglePin,
  onDelete,
  brainstormAnchorRef,
}: StudioUtilityBarProps) {
  const { sync } = useSync();
  const activeImports = useBackgroundImports();
  const isMac = useIsMac();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const syncDot = (() => {
    const base = (() => {
      switch (sync.status) {
        case 'offline':
          return { cls: 'bg-[var(--state-warn)]', tip: 'Offline · saved locally' };
        case 'auth_expired':
          return { cls: 'bg-[var(--state-warn)]', tip: 'Session expired' };
        case 'error':
          return { cls: 'bg-[var(--state-danger)]', tip: 'Sync retry needed' };
        case 'syncing':
          return { cls: 'bg-[var(--accent-lamp)]', tip: 'Syncing' };
        default:
          return {
            cls: 'bg-[var(--state-success)]',
            tip:
              sync.pendingCount > 0
                ? `Saved locally · ${sync.pendingCount}`
                : 'Saved locally · Synced',
          };
      }
    })();

    if (activeImports.length > 0) {
      const hosts = activeImports.map((j) => j.hostLabel).join(', ');
      return {
        cls: 'bg-[var(--accent-lamp)] animate-pulse',
        tip: `${base.tip} · Importing ${hosts}`,
      };
    }

    return base;
  })();

  const modeIndex = Math.max(
    0,
    MODES.findIndex((m) => m.id === mode),
  );

  return (
    <TooltipGroup>
      <header className="studio-toolbar sticky top-0 z-[var(--z-sticky)] flex h-[40px] w-full shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-glass-bar)] px-3 backdrop-blur-md sm:px-4">
        {/* Left zone */}
        <div className="flex min-w-0 items-center gap-2">
          {binderCollapsed ? (
            <AppTooltip
              content="Show binder"
              shortcut={formatShortcut('mod+\\', isMac)}
            >
              <button
                type="button"
                onClick={onExpandBinder}
                aria-label="Show binder"
                className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-secondary)] transition-colors duration-[110ms] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
              >
                <PanelLeftOpen size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </AppTooltip>
          ) : null}

          <select
            aria-label="Note kind"
            value={kind}
            onChange={(e) => onChangeKind(e.target.value as NoteKind)}
            className="h-7 shrink-0 cursor-pointer rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--ink-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          >
            {NOTE_KIND_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id} className="bg-[var(--bg-elevated)]">
                {opt.label}
              </option>
            ))}
          </select>

          <span className="tnum hidden shrink-0 font-mono text-[11.5px] text-[var(--ink-muted)] sm:inline">
            {formatWordCount(wordCount)}
          </span>

          <AppTooltip content={syncDot.tip}>
            <Link
              href="/settings#sync"
              aria-label={syncDot.tip}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-[var(--bg-surface)]"
            >
              <span className={`h-[6px] w-[6px] rounded-full ${syncDot.cls}`} />
            </Link>
          </AppTooltip>
        </div>

        {/* Center zone: tri-mode segmented control */}
        <AppTooltip
          content="Switch editor mode"
          shortcut={formatShortcut('mod+shift+m', isMac)}
        >
          <div
            role="tablist"
            aria-label="Editor mode"
            className="relative grid h-[28px] shrink-0 grid-cols-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-[2px]"
          >
            <span
              aria-hidden="true"
              style={{ transform: `translateX(${modeIndex * 100}%)` }}
              className="pointer-events-none absolute top-[2px] bottom-[2px] left-[2px] w-[calc((100%-4px)/3)] rounded-[4px] bg-[var(--bg-surface)] shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-transform duration-[200ms] ease-[var(--ease-in-out-move)]"
            />
            {MODES.map((item) => {
              const active = item.id === mode;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeMode(item.id)}
                  className={`relative z-10 inline-flex h-full min-w-[54px] cursor-pointer items-center justify-center rounded-[4px] px-2.5 text-[12px] font-medium transition-colors duration-[110ms] ${
                    active
                      ? 'text-[var(--ink-primary)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </AppTooltip>

        {/* Right zone */}
        <div className="flex shrink-0 items-center gap-1.5">
          <AppTooltip
            content="Tidy Markdown"
            shortcut={formatShortcut('mod+shift+l', isMac)}
          >
            <button
              type="button"
              onClick={onStartTidy}
              aria-label="Tidy Markdown"
              className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] transition-colors duration-[110ms] ${
                isTidying
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </AppTooltip>

          <AppTooltip
            content="Brainstorm prompt"
            shortcut={formatShortcut('mod+shift+b', isMac)}
          >
            <button
              ref={brainstormAnchorRef}
              type="button"
              onClick={onToggleBrainstorm}
              aria-label="Open brainstorm prompt"
              aria-expanded={brainstormOpen}
              className={`inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[6px] border px-2 text-[12.5px] font-medium transition-colors duration-[110ms] md:px-2.5 ${
                brainstormOpen
                  ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : kind === 'learning'
                    ? 'border-[var(--border-warm)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                    : 'border-[var(--border-subtle)] bg-transparent text-[var(--ink-secondary)] hover:border-[var(--border-default)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <span className="hidden md:inline">Brainstorm</span>
              <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </AppTooltip>

          <div ref={menuRef} className="relative">
            <AppTooltip content="More note actions">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="More note actions"
                aria-expanded={menuOpen}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ink-secondary)] transition-colors duration-[110ms] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
              >
                <MoreHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </AppTooltip>

            {menuOpen ? (
              <div className="popover absolute top-[34px] right-0 z-[var(--z-popover)] min-w-[208px] rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-glass-elevated)] p-[5px] shadow-[0_12px_32px_rgba(0,0,0,0.75)] backdrop-blur-[16px]">
                <GlideHighlightList glideRadius="5px">
                  <button
                    type="button"
                    data-glide-item
                    onClick={() => {
                      setMenuOpen(false);
                      onExportMd();
                    }}
                    className="relative z-[1] flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[5px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)]"
                  >
                    <Download size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
                    <span>Export .md</span>
                  </button>

                  {hasPreTidyBackup ? (
                    <button
                      type="button"
                      data-glide-item
                      onClick={() => {
                        setMenuOpen(false);
                        onRestoreBackup();
                      }}
                      className="relative z-[1] flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[5px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)]"
                    >
                      <RotateCcw size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
                      <span>Restore pre-tidy backup</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-glide-item
                    onClick={() => {
                      setMenuOpen(false);
                      onTogglePin();
                    }}
                    className="relative z-[1] flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[5px] px-2.5 text-left text-[13px] font-medium text-[var(--ink-primary)]"
                  >
                    <Pin size={14} strokeWidth={1.75} className="text-[var(--ink-secondary)]" aria-hidden="true" />
                    <span>{isPinned ? 'Unpin note' : 'Pin note'}</span>
                  </button>

                  <div className="my-1 h-px bg-[var(--border-subtle)]" />

                  <button
                    type="button"
                    data-glide-item
                    data-glide-danger="true"
                    onClick={() => {
                      setMenuOpen(false);
                      onDelete();
                    }}
                    className="relative z-[1] flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[5px] px-2.5 text-left text-[13px] font-medium text-[var(--state-danger)]"
                  >
                    <Trash2 size={14} strokeWidth={1.75} className="text-[var(--state-danger)]" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </GlideHighlightList>
              </div>
            ) : null}
          </div>
        </div>
      </header>
    </TooltipGroup>
  );
}
