'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bookmark,
  Check,
  List,
  Maximize2,
  Minimize2,
  Moon,
  Pencil,
  Sparkles,
  SunMedium,
} from 'lucide-react';
import { useSync } from '@/components/shell/SyncProvider';
import { TypographyPopover } from '@/components/library/TypographyPopover';
import { AppTooltip, TooltipGroup } from '@/components/ui/Tooltip';
import { useBackgroundImports } from '@/lib/import/background-import';
import { formatReadingTime } from '@/lib/import/sanitize';
import type { ReaderPrefs } from '@/lib/types';

export interface ReaderBarProps {
  documentId: string;
  title: string;
  chapterCount: number;
  chapterIndex: number;
  chapterWordCount?: number;
  progress: number;
  isBookmarked: boolean;
  isEditing: boolean;
  isTidying: boolean;
  zenMode: boolean;
  zenReveal: boolean;
  prefs: ReaderPrefs;
  onToggleChapters: () => void;
  onChangePrefs: (patch: Partial<ReaderPrefs>) => void;
  onToggleSurface: () => void;
  onStartTidy: () => void;
  onToggleEdit: () => void;
  onToggleBookmark: () => void;
  onToggleZen: () => void;
}

export function ReaderBar({
  documentId,
  title,
  chapterCount,
  chapterIndex,
  chapterWordCount = 0,
  progress,
  isBookmarked,
  isEditing,
  isTidying,
  zenMode,
  zenReveal,
  prefs,
  onToggleChapters,
  onChangePrefs,
  onToggleSurface,
  onStartTidy,
  onToggleEdit,
  onToggleBookmark,
  onToggleZen,
}: ReaderBarProps) {
  const { sync } = useSync();
  const activeImports = useBackgroundImports();
  const [typoOpen, setTypoOpen] = useState(false);
  const [barHovered, setBarHovered] = useState(false);
  const [barFocused, setBarFocused] = useState(false);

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
                : 'Synced',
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

  const clampedProgress = Math.max(0, Math.min(1, progress));
  const remainingText =
    chapterWordCount > 0
      ? (() => {
          const remainingRatio = clampedProgress >= 0.995 ? 0 : 1 - clampedProgress;
          const formatted = formatReadingTime(chapterWordCount, remainingRatio);
          return formatted === '0 min' ? '0 min left' : `~${formatted} left`;
        })()
      : null;
  const zenHidden =
    zenMode && !zenReveal && !barHovered && !barFocused && !typoOpen;

  return (
    <TooltipGroup>
      <header
        onMouseEnter={() => setBarHovered(true)}
        onMouseLeave={() => setBarHovered(false)}
        onFocus={() => setBarFocused(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setBarFocused(false);
          }
        }}
        className={`reader-bar sticky top-0 z-[var(--z-sticky)] mb-6 h-[40px] w-full border-b border-[var(--border-subtle)] bg-[var(--bg-glass-bar)] backdrop-blur-md transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none ${
          zenHidden
            ? 'pointer-events-none -translate-y-2 opacity-0 motion-reduce:translate-y-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-3 px-6">
          {/* Left zone */}
          <div className="flex min-w-0 items-center gap-2">
            <AppTooltip content="Back to book index">
              <Link
                href={`/library/${documentId}`}
                aria-label="Back to book index"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
              >
                <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </AppTooltip>

            {chapterCount > 1 ? (
              <AppTooltip content="Open chapters">
                <button
                  type="button"
                  onClick={onToggleChapters}
                  aria-label="Toggle chapters"
                  className="tnum inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
                >
                  <List size={14} strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-mono text-[11px]">
                    {chapterIndex + 1}/{chapterCount}
                  </span>
                </button>
              </AppTooltip>
            ) : null}

            <span
              title={title}
              className="min-w-0 truncate font-serif text-[13.5px] font-medium text-[var(--ink-primary)]"
            >
              {title}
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

          {/* Right zone */}
          <div className="relative flex shrink-0 items-center gap-1">
            {remainingText ? (
              <span className="tnum mr-1.5 hidden shrink-0 font-mono text-[11px] text-[var(--ink-muted)] sm:inline">
                {remainingText}
              </span>
            ) : null}
            <div className="relative">
              <AppTooltip content="Typography settings">
                <button
                  type="button"
                  onClick={() => setTypoOpen((v) => !v)}
                  aria-label="Typography settings"
                  aria-expanded={typoOpen}
                  className={`inline-flex h-7 cursor-pointer items-center rounded px-2 font-serif text-[13px] font-medium transition-colors duration-100 ${
                    typoOpen
                      ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  Aa
                </button>
              </AppTooltip>
              {typoOpen ? (
                <TypographyPopover
                  prefs={prefs}
                  onChange={onChangePrefs}
                  onClose={() => setTypoOpen(false)}
                />
              ) : null}
            </div>

            <AppTooltip
              content={
                prefs.surface === 'night'
                  ? 'Switch to Sepia paper'
                  : 'Switch to Night obsidian'
              }
            >
              <button
                type="button"
                onClick={onToggleSurface}
                aria-label="Toggle reading surface theme"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
              >
                {prefs.surface === 'night' ? (
                  <Moon size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <SunMedium size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </AppTooltip>

            <AppTooltip content="Tidy chapter formatting">
              <button
                type="button"
                onClick={onStartTidy}
                disabled={isEditing}
                aria-label="Tidy chapter formatting"
                className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-100 disabled:cursor-default disabled:opacity-45 ${
                  isTidying
                    ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Sparkles size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </AppTooltip>

            <AppTooltip
              content={isEditing ? 'Finish editing' : 'Edit chapter'}
              shortcut={isEditing ? undefined : 'E'}
            >
              <button
                type="button"
                onClick={onToggleEdit}
                aria-label={isEditing ? 'Finish editing' : 'Edit chapter'}
                className={`inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded text-[12px] font-medium transition-colors duration-100 ${
                  isEditing
                    ? 'bg-[var(--accent-lamp)] px-2 text-[var(--ink-on-lamp)]'
                    : 'w-7 text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {isEditing ? (
                  <>
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Done</span>
                  </>
                ) : (
                  <Pencil size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </AppTooltip>

            <AppTooltip
              content={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
            >
              <button
                type="button"
                onClick={onToggleBookmark}
                aria-label={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
                className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-100 ${
                  isBookmarked
                    ? 'text-[var(--accent-lamp)] hover:bg-[var(--accent-lamp-soft)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Bookmark
                  size={14}
                  strokeWidth={1.75}
                  className={isBookmarked ? 'fill-[var(--accent-lamp)]' : ''}
                  aria-hidden="true"
                />
              </button>
            </AppTooltip>

            <AppTooltip
              content={zenMode ? 'Exit focus' : 'Focus reading'}
              shortcut="F"
            >
              <button
                type="button"
                onClick={onToggleZen}
                disabled={isEditing}
                aria-pressed={zenMode}
                aria-label={zenMode ? 'Exit focus (F)' : 'Focus reading (F)'}
                className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded transition-colors duration-100 disabled:cursor-default disabled:opacity-45 ${
                  zenMode
                    ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {zenMode ? (
                  <Minimize2 size={14} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Maximize2 size={14} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
            </AppTooltip>
          </div>
        </div>

        {/* 2px reading progress hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 -bottom-[2px] left-0 h-[2px] bg-[var(--border-subtle)]"
        >
          <div
            style={{ transform: `scaleX(${clampedProgress})` }}
            className="h-full w-full origin-left bg-[var(--accent-lamp)]"
          />
        </div>
      </header>
    </TooltipGroup>
  );
}
