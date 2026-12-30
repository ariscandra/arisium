'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { NoteEditorSession } from '@/components/notes/NoteStudioView';
import { db } from '@/lib/db/dexie';
import { DEFAULT_READER_PREFS, type MochiState, type Note } from '@/lib/types';

function extractActiveNoteId(pathname: string): string | null {
  const match = /^\/notes\/([^/]+)(?:\/|$)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : null;
}

export function NotesStudioShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const autoTidy = searchParams.get('tidy') === '1';
  const activeNoteId = extractActiveNoteId(pathname);

  const allNotes = useLiveQuery(
    () =>
      db.notes
        .orderBy('updatedAt')
        .reverse()
        .filter((n) => n.deletedAt === null)
        .toArray(),
    [],
    undefined as Note[] | undefined,
  );

  const mochiState = useLiveQuery(
    () => db.mochiState.get('singleton'),
    [],
    undefined as MochiState | undefined,
  );

  const defaultMode =
    mochiState?.readerPrefs?.notesDefaultMode ??
    DEFAULT_READER_PREFS.notesDefaultMode;

  if (activeNoteId === null) {
    return <>{children}</>;
  }

  if (allNotes === undefined) {
    return <div className="flex h-[calc(100dvh-var(--ledge-height))] w-full bg-[var(--bg-desk)]" />;
  }

  const activeNote = allNotes.find((n) => n.id === activeNoteId) ?? null;

  if (!activeNote) {
    return (
      <div className="flex min-h-[70dvh] flex-col items-center justify-center px-6 text-center">
        <p className="font-serif text-[20px] font-medium text-[var(--ink-primary)]">
          Note not found
        </p>
        <p className="mt-1.5 text-[14px] text-[var(--ink-secondary)]">
          This sheet may have been removed.
        </p>
        <Link
          href="/notes"
          className="mt-4 inline-flex h-8 items-center rounded-[6px] bg-[var(--accent-lamp)] px-3.5 text-[13px] font-semibold text-[var(--ink-on-lamp)] hover:bg-[var(--accent-lamp-hover)]"
        >
          Back to notes
        </Link>
      </div>
    );
  }

  return (
    <NoteEditorSession
      note={activeNote}
      allNotes={allNotes}
      defaultMode={defaultMode}
      autoTidy={autoTidy}
    />
  );
}
