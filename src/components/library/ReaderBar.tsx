'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bookmark,
  Check,
  List,
  Pencil,
  Sparkles,
} from 'lucide-react';
import { useSync } from '@/components/shell/SyncProvider';
import { TypographyPopover } from '@/components/library/TypographyPopover';
import type { ReaderPrefs } from '@/lib/types';

export interface ReaderBarProps {
  title: string;
  chapterCount: number;
  chapterIndex: number;
  progress: number;
  isBookmarked: boolean;
  isEditing: boolean;
  isTidying: boolean;
  prefs: ReaderPrefs;
  onToggleChapters: () => void;
  onChangePrefs: (patch: Partial<ReaderPrefs>) => void;
  onToggleSurface: () => void;
  onStartTidy: () => void;
  onToggleEdit: () => void;
  onToggleBookmark: () => void;
}

export function ReaderBar({
  title,
  chapterCount,
  chapterIndex,
  progress,
  isBookmarked,
  isEditing,
  isTidying,
  prefs,
  onToggleChapters,
  onChangePrefs,
  onToggleSurface,
  onStartTidy,
  onToggleEdit,
  onToggleBookmark,
}: ReaderBarProps) {
  const { sync } = useSync();
  const [typoOpen, setTypoOpen] = useState(false);

  const syncDot = (() => {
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

  const clampedProgress = Math.max(0, Math.min(1, progress));

  return (
    <header className="reader-bar sticky top-0 z-[var(--z-sticky)] mb-6 h-[40px] w-full border-b border-[var(--border-subtle)] bg-[rgba(16,20,29,0.92)] backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-[1360px] items-center justify-between gap-3 px-6">
        {/* Left zone */}
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/library"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
          >
            <ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true" />
            <span>Library</span>
          </Link>

          {chapterCount > 1 ? (
            <button
              type="button"
              onClick={onToggleChapters}
              className="tnum inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-100 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)]"
              title="Toggle chapters"
            >
              <List size={13} strokeWidth={1.75} aria-hidden="true" />
              <span className="font-mono text-[11px]">
                Ch. {chapterIndex + 1} / {chapterCount}
              </span>
            </button>
          ) : null}

          <span
            title={title}
            className="min-w-0 truncate font-serif text-[13.5px] font-medium text-[var(--ink-primary)]"
          >
            {title}
          </span>

          <Link
            href="/settings#sync"
            aria-label={syncDot.tip}
            title={syncDot.tip}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:bg-[var(--bg-surface)]"
          >
            <span className={`h-[6px] w-[6px] rounded-full ${syncDot.cls}`} />
          </Link>
        </div>

        {/* Right zone */}
        <div className="relative flex shrink-0 items-center gap-1.5">
          <div className="relative">
            <button
              type="button"
              onClick={() => setTypoOpen((v) => !v)}
              aria-label="Typography settings"
              aria-expanded={typoOpen}
              className={`inline-flex h-7 items-center rounded px-2 font-serif text-[13px] font-medium transition-colors duration-100 ${
                typoOpen
                  ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Aa
            </button>
            {typoOpen ? (
              <TypographyPopover
                prefs={prefs}
                onChange={onChangePrefs}
                onClose={() => setTypoOpen(false)}
              />
            ) : null}
          </div>

          <button
            type="button"
            onClick={onToggleSurface}
            title="Toggle Night or Sepia reading sheet"
            className="inline-flex h-7 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-[11.5px] font-medium"
          >
            <span
              className={`rounded px-2 py-0.5 transition-colors duration-100 ${
                prefs.surface === 'night'
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              Night
            </span>
            <span
              className={`rounded px-2 py-0.5 transition-colors duration-100 ${
                prefs.surface === 'sepia'
                  ? 'bg-[#E5DAC5] text-[#231E18]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              Sepia
            </span>
          </button>

          <button
            type="button"
            onClick={onStartTidy}
            disabled={isEditing}
            className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[12.5px] font-medium transition-colors duration-100 disabled:opacity-45 ${
              isTidying
                ? 'bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Tidy</span>
          </button>

          <button
            type="button"
            onClick={onToggleEdit}
            className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[12.5px] font-medium transition-colors duration-100 ${
              isEditing
                ? 'bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isEditing ? (
              <>
                <Check size={13} strokeWidth={2} aria-hidden="true" />
                <span>Done editing</span>
              </>
            ) : (
              <>
                <Pencil size={13} strokeWidth={1.75} aria-hidden="true" />
                <span>Edit chapter</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleBookmark}
            aria-label={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
            title={isBookmarked ? 'Remove bookmark' : 'Add bookmark'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded transition-colors duration-100 ${
              isBookmarked
                ? 'text-[var(--accent-lamp)] hover:bg-[var(--accent-lamp-soft)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Bookmark
              size={14}
              strokeWidth={1.75}
              className={isBookmarked ? 'fill-[var(--accent-lamp)]' : ''}
            />
          </button>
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
  );
}
