'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { formatWordCount } from '@/lib/import/sanitize';

export interface ChapterMetaItem {
  id: string;
  chapterIndex: number;
  title: string;
  wordCount: number;
}

export interface ChapterDrawerProps {
  open: boolean;
  chapters: ChapterMetaItem[];
  activeIndex: number;
  onSelect: (chapterIndex: number) => void;
  onClose: () => void;
}

export function ChapterDrawer({
  open,
  chapters,
  activeIndex,
  onSelect,
  onClose,
}: ChapterDrawerProps) {
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      activeRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, activeIndex]);

  if (!open) return null;

  return (
    <aside
      aria-label="Chapters"
      data-lenis-prevent
      className="chapter-drawer fixed top-[40px] bottom-[52px] left-0 z-[var(--z-sticky)] flex w-[280px] flex-col border-r border-[var(--border-default)] bg-[rgba(22,27,38,0.96)] backdrop-blur-md"
    >
      <div className="flex h-[42px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <span className="tnum text-[11px] font-semibold tracking-[0.07em] text-[var(--ink-muted)] uppercase">
          Chapters ({chapters.length})
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chapters"
          className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-2 pb-16">
        {chapters.map((ch) => {
          const isActive = ch.chapterIndex === activeIndex;
          return (
            <button
              key={ch.id}
              ref={isActive ? activeRef : undefined}
              type="button"
              onClick={() => {
                onSelect(ch.chapterIndex);
                onClose();
              }}
              className={`group relative flex w-full items-start gap-2.5 rounded-md px-3 py-2 text-left transition-colors duration-100 ${
                isActive
                  ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[rgba(29,35,48,0.6)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {isActive ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-[var(--accent-lamp)]"
                />
              ) : null}
              <span className="tnum mt-0.5 w-6 shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                {ch.chapterIndex + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-[1.35]">
                  {ch.title}
                </span>
                <span className="tnum block font-mono text-[11px] text-[var(--ink-muted)]">
                  {formatWordCount(ch.wordCount)}
                </span>
              </span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
