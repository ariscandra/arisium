'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bookmark } from 'lucide-react';
import {
  buildBookMenuEntries,
  formatShortProgress,
} from '@/components/library/BookCard';
import { AppContextMenu } from '@/components/ui/ContextMenu';
import { formatWordCount } from '@/lib/import/sanitize';
import { resolveCoverStyle } from '@/lib/library/cover-utils';
import type { LibraryItem } from '@/lib/types';

export interface BookListRowProps {
  doc: LibraryItem;
  lastReadLabel: string;
  onToggleBookmark: (doc: LibraryItem) => void;
  onEdit: (doc: LibraryItem) => void;
  onExport: (doc: LibraryItem) => void;
  onDelete: (doc: LibraryItem) => void;
  onCheckUpdates?: (doc: LibraryItem) => void;
}

export function BookListRow({
  doc,
  lastReadLabel,
  onToggleBookmark,
  onEdit,
  onExport,
  onDelete,
  onCheckUpdates,
}: BookListRowProps) {
  const router = useRouter();
  const colors = resolveCoverStyle(doc.coverAccent);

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
    <div role="listitem" data-glide-item className="relative z-[1] rounded-[6px]">
      <AppContextMenu
        isCard
        entries={menuEntries}
        className="relative block rounded-[6px]"
      >
        <Link
          href={`/library/${doc.id}`}
          className="grid grid-cols-[minmax(200px,2fr)_minmax(100px,1fr)_64px_76px_76px_112px_92px] items-center rounded-[6px] text-left transition-colors duration-100 [@media(pointer:coarse)]:pr-10"
        >
          <span
            title={doc.title}
            className="flex min-w-0 items-center gap-2.5 px-3 py-2 font-serif text-[14.5px] font-medium text-[var(--ink-primary)]"
          >
            <span
              style={{ backgroundColor: colors.body }}
              className="h-4 w-1.5 shrink-0 rounded-sm"
              aria-hidden="true"
            />
            <span className="truncate">{doc.title}</span>
            {doc.isBookmarked ? (
              <Bookmark
                size={12}
                className="shrink-0 fill-[var(--accent-lamp)] text-[var(--accent-lamp)]"
                aria-label="Bookmarked"
              />
            ) : null}
          </span>
          <span
            title={doc.author || 'Unknown'}
            className="truncate px-3 py-2 text-[12.5px] text-[var(--ink-secondary)]"
          >
            {doc.author || 'Unknown'}
          </span>
          <span className="px-3 py-2 font-mono text-[11px] text-[var(--ink-muted)] uppercase">
            {doc.sourceType}
          </span>
          <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-secondary)]">
            {doc.chapterCount}
          </span>
          <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-secondary)]">
            {formatWordCount(doc.wordCount)}
          </span>
          <span className="tnum truncate px-3 py-2 font-mono text-[11.5px] text-[var(--ink-secondary)]">
            {formatShortProgress(doc)}
          </span>
          <span className="tnum px-3 py-2 text-right font-mono text-[11.5px] text-[var(--ink-muted)]">
            {lastReadLabel}
          </span>
        </Link>
      </AppContextMenu>
    </div>
  );
}
