'use client';

import { ViewTransition, type CSSProperties } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bookmark,
  BookOpen,
  Download,
  List,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AppContextMenu, type ContextMenuEntry } from '@/components/ui/ContextMenu';
import { isEligibleAo3Url } from '@/lib/import/chapter-sync';
import { formatWordCount } from '@/lib/import/sanitize';
import { resolveCoverStyle } from '@/lib/library/cover-utils';
import type { LibraryItem } from '@/lib/types';

export interface BookCardProps {
  doc: LibraryItem;
  onToggleBookmark: (doc: LibraryItem) => void;
  onEdit: (doc: LibraryItem) => void;
  onExport: (doc: LibraryItem) => void;
  onDelete: (doc: LibraryItem) => void;
  onCheckUpdates?: (doc: LibraryItem) => void;
}

function getSourceLabel(sourceType: LibraryItem['sourceType']): string {
  switch (sourceType) {
    case 'epub':
      return 'EPUB';
    case 'docx':
      return 'DOCX';
    case 'html':
      return 'HTML';
    case 'md':
      return 'MD';
    case 'txt':
      return 'TXT';
    case 'url':
      return 'Web';
    case 'paste':
      return 'Paste';
  }
}

export function formatShortProgress(doc: LibraryItem): string {
  const pct = Math.round(Math.max(0, Math.min(1, doc.scrollProgress)) * 100);
  if (doc.chapterCount > 1) {
    const ch = Math.min(doc.chapterCount, doc.currentChapterIndex + 1);
    return `Ch. ${ch}/${doc.chapterCount} · ${pct}%`;
  }
  return `${pct}% · ${formatWordCount(doc.wordCount)}`;
}

export function buildBookMenuEntries(
  doc: LibraryItem,
  handlers: {
    onOpenIndex: () => void;
    onContinueReading: () => void;
    onToggleBookmark: () => void;
    onEdit: () => void;
    onTidy: () => void;
    onCheckUpdates?: () => void;
    onExport: () => void;
    onDelete: () => void;
  },
): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [
    {
      kind: 'item',
      id: 'open-index',
      label: 'Open book index',
      icon: List,
      shortcut: '↵',
      onSelect: handlers.onOpenIndex,
    },
    {
      kind: 'item',
      id: 'continue-reading',
      label: 'Continue reading',
      icon: BookOpen,
      onSelect: handlers.onContinueReading,
    },
    {
      kind: 'item',
      id: 'bookmark',
      label: doc.isBookmarked ? 'Remove bookmark' : 'Add bookmark',
      icon: Bookmark,
      checked: doc.isBookmarked,
      onSelect: handlers.onToggleBookmark,
    },
    { kind: 'separator', id: 'sep-1' },
    {
      kind: 'item',
      id: 'edit',
      label: 'Edit details',
      icon: Pencil,
      onSelect: handlers.onEdit,
    },
    {
      kind: 'item',
      id: 'tidy',
      label: 'Tidy Markdown',
      icon: Sparkles,
      onSelect: handlers.onTidy,
    },
  ];

  if (handlers.onCheckUpdates && isEligibleAo3Url(doc.sourceUrl)) {
    entries.push({
      kind: 'item',
      id: 'check-updates',
      label: 'Check for new chapters',
      icon: RefreshCw,
      onSelect: handlers.onCheckUpdates,
    });
  }

  entries.push(
    {
      kind: 'item',
      id: 'export',
      label: 'Export .md',
      icon: Download,
      onSelect: handlers.onExport,
    },
    { kind: 'separator', id: 'sep-2' },
    {
      kind: 'item',
      id: 'delete',
      label: 'Delete',
      icon: Trash2,
      danger: true,
      shortcut: 'Del',
      onSelect: handlers.onDelete,
    },
  );

  return entries;
}

export function BookCard({
  doc,
  onToggleBookmark,
  onEdit,
  onExport,
  onDelete,
  onCheckUpdates,
}: BookCardProps) {
  const router = useRouter();
  const cover = resolveCoverStyle(doc.coverAccent);
  const pct = Math.round(Math.max(0, Math.min(1, doc.scrollProgress)) * 100);
  const ribbonActive = doc.isBookmarked || (doc.scrollProgress > 0 && doc.scrollProgress < 1);

  const menuEntries = buildBookMenuEntries(doc, {
    onOpenIndex: () => router.push(`/library/${doc.id}`),
    onContinueReading: () => router.push(`/library/${doc.id}/read`),
    onToggleBookmark: () => onToggleBookmark(doc),
    onEdit: () => onEdit(doc),
    onTidy: () => router.push(`/library/${doc.id}/read?tidy=1`),
    onCheckUpdates: onCheckUpdates ? () => onCheckUpdates(doc) : undefined,
    onExport: () => onExport(doc),
    onDelete: () => onDelete(doc),
  });

  return (
    <AppContextMenu isCard entries={menuEntries} className="w-full max-w-[224px]">
      <ViewTransition
        name={`book-cover-${doc.id}`}
        share="book-morph"
        default="none"
      >
        <Link
          href={`/library/${doc.id}`}
          data-reveal-card
          style={
            {
              backgroundColor: cover.body,
              borderColor: cover.id === 'custom' ? cover.rim : 'rgba(255,255,255,0.09)',
              '--reveal-radius': '3px 7px 7px 3px',
            } as CSSProperties
          }
          className="reveal-card group relative flex h-[228px] w-full max-w-[224px] flex-col overflow-hidden rounded-r-[7px] rounded-l-[3px] border shadow-[0_8px_18px_rgba(0,0,0,0.62)] transition-[transform,border-color,box-shadow] duration-[180ms] ease-[var(--ease-settle)] hover:-translate-y-[3px] hover:border-[var(--border-warm)] hover:shadow-[0_14px_26px_rgba(0,0,0,0.72)] active:scale-[0.97] active:duration-[120ms]"
        >
        {/* Left 14px cloth spine + 1px highlight crease */}
        <span
          aria-hidden="true"
          style={{ backgroundColor: cover.spine }}
          className="pointer-events-none absolute inset-y-0 left-0 w-[14px] border-r border-[rgba(255,255,255,0.10)]"
        />

        {/* Right 3px layered paper-edge strip */}
        <span
          aria-hidden="true"
          style={{
            backgroundImage:
              'repeating-linear-gradient(90deg, rgba(244,239,230,0.82) 0px, rgba(244,239,230,0.82) 1px, rgba(190,180,164,0.75) 1px, rgba(190,180,164,0.75) 2px)',
          }}
          className="pointer-events-none absolute inset-y-[3px] right-0 w-[3px] rounded-r-[2px]"
        />

        {/* Top-right 10x24px notched bookmark ribbon */}
        <span
          aria-hidden="true"
          style={{
            clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%)',
            backgroundColor: ribbonActive ? 'var(--accent-lamp)' : 'var(--accent-collar)',
          }}
          className="pointer-events-none absolute top-0 right-[14px] h-[24px] w-[10px] opacity-95 transition-transform duration-[180ms] ease-[var(--ease-settle)] group-hover:translate-y-[2px]"
        />

        {/* Cover text */}
        <div className="relative flex flex-1 flex-col justify-between py-4 pr-4 pl-[24px]">
          <div className="pt-3">
            <h3
              title={doc.title}
              style={{ color: cover.inkPrimary }}
              className="line-clamp-3 font-serif text-[17px] leading-[1.28] font-medium tracking-[-0.01em]"
            >
              {doc.title}
            </h3>
            <p
              style={{ color: cover.inkSecondary }}
              className="mt-1.5 truncate text-[12px] leading-[1.35]"
            >
              {doc.author || getSourceLabel(doc.sourceType)}
            </p>
          </div>

          <div className="space-y-1.5">
            <div
              style={{ color: cover.inkSecondary }}
              className="tnum flex items-center justify-between gap-1 font-mono text-[11px] leading-[1.2]"
            >
              <span className="truncate">{formatShortProgress(doc)}</span>
            </div>
            {doc.chapterCount > 1 ? (
              <p
                style={{ color: cover.inkMuted }}
                className="tnum truncate font-mono text-[10.5px]"
              >
                {formatWordCount(doc.wordCount)}
              </p>
            ) : null}
          </div>
        </div>

        {/* 2px bottom progress hairline */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-[3px] bottom-0 left-[14px] h-[2px] bg-[rgba(0,0,0,0.55)]"
        >
          <span
            style={{ transform: `scaleX(${pct / 100})` }}
            className="block h-full w-full origin-left bg-[var(--accent-lamp)]"
          />
        </span>
        </Link>
      </ViewTransition>
    </AppContextMenu>
  );
}
