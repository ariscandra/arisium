'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { GlideHighlightList } from '@/components/ui/GlideHighlightList';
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
      className="chapter-drawer fixed top-[40px] bottom-[var(--ledge-height)] left-0 z-[var(--z-sticky)] flex w-[280px] flex-col border-r border-[var(--border-default)] bg-[var(--bg-glass-elevated)] backdrop-blur-md"
    >
      <div className="flex h-[42px] shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <span className="font-pixel tnum text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
          Chapters ({chapters.length})
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chapters"
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--ink-muted)] transition-colors duration-100 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>

      <GlideHighlightList
        as="nav"
        restOnActive={false}
        className="flex-1 overflow-y-auto px-2 py-2 pb-16"
      >
        {chapters.map((ch) => {
          const isActive = ch.chapterIndex === activeIndex;
          return (
            <button
              key={ch.id}
              ref={isActive ? activeRef : undefined}
              type="button"
              data-glide-item
              onClick={() => {
                onSelect(ch.chapterIndex);
                onClose();
              }}
              className={`group relative z-[1] flex w-full cursor-pointer items-start gap-2.5 rounded-md px-3 py-2 text-left transition-colors duration-100 ${
                isActive
                  ? 'bg-[rgba(242,184,102,0.06)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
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
      </GlideHighlightList>
    </aside>
  );
}
