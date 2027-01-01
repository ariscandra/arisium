'use client';

import { useSyncExternalStore } from 'react';
import {
  getRecentCoverAccents,
  saveImportedBook,
  type ImportedBook,
} from '@/lib/import';
import { pickRandomCoverAccent } from '@/lib/library/cover-utils';
import { workspaceBus } from '@/lib/mochi/events';
import type { ToastItem } from '@/components/shell/SyncProvider';

export interface BackgroundImportJob {
  id: string;
  url: string;
  hostLabel: string;
  startedAt: number;
}

type ToastFn = (toast: Omit<ToastItem, 'id'> & { id?: string }) => string;

let activeJobs: BackgroundImportJob[] = [];
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBackgroundImports(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBackgroundImportsSnapshot(): BackgroundImportJob[] {
  return activeJobs;
}

const EMPTY_JOBS: BackgroundImportJob[] = [];

export function useBackgroundImports(): BackgroundImportJob[] {
  return useSyncExternalStore(
    subscribeBackgroundImports,
    getBackgroundImportsSnapshot,
    () => EMPTY_JOBS,
  );
}

function getShortHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return 'URL';
  }
}

function buildImportErrorMessage(status: number, serverError?: string): string {
  if (serverError) return serverError;
  if (status === 404) {
    return 'That page could not be found (HTTP 404). Check the URL and try again.';
  }
  if (status === 429) {
    return 'The source site is rate-limiting requests right now. Wait a minute or drop the .html/.epub in the File tab.';
  }
  if (status === 403) {
    return 'The source site blocked automated access. Download the .html or .epub and drop it in the File tab.';
  }
  return `Import failed (HTTP ${status}). Download the .html or .epub and drop it in the File tab.`;
}

/**
 * Runs a URL/AO3 import outside modal lifecycle so the user can roam freely
 * across rooms while the server fetches and parses chapters, then cues completion via toast.
 */
export function startBackgroundUrlImport(rawUrl: string, pushToast: ToastFn): string {
  const id = crypto.randomUUID();
  const hostLabel = getShortHost(rawUrl);

  activeJobs = [
    ...activeJobs,
    {
      id,
      url: rawUrl,
      hostLabel,
      startedAt: Date.now(),
    },
  ];
  emitChange();

  pushToast({
    id: `import-start-${id}`,
    message: `Importing from ${hostLabel} in the background.`,
    tone: 'default',
    durationMs: 3200,
  });

  void (async () => {
    try {
      const res = await fetch('/api/import/url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl }),
      });

      const rawText = await res.text();
      let parsed: (ImportedBook & { error?: string }) | null = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText) as ImportedBook & { error?: string };
        } catch {
          parsed = null;
        }
      }

      if (!res.ok) {
        pushToast({
          id: `import-err-${id}`,
          message: buildImportErrorMessage(res.status, parsed?.error),
          tone: 'danger',
          durationMs: 8000,
          actionLabel: 'File tab',
          onAction: () => workspaceBus.emit('ui:open-importer', { tab: 'file' }),
        });
        return;
      }

      if (!parsed || !Array.isArray(parsed.chapters) || parsed.chapters.length === 0) {
        pushToast({
          id: `import-err-${id}`,
          message:
            'Received an unexpected response from the importer. Drop the .html or .epub in the File tab.',
          tone: 'danger',
          durationMs: 8000,
          actionLabel: 'File tab',
          onAction: () => workspaceBus.emit('ui:open-importer', { tab: 'file' }),
        });
        return;
      }

      const recentAccents = await getRecentCoverAccents(3);
      const nextCoverAccent = pickRandomCoverAccent(recentAccents);
      const saved = await saveImportedBook(
        { ...parsed, coverAccent: nextCoverAccent },
        { coverAccent: nextCoverAccent },
      );

      workspaceBus.emit('doc:imported', {
        documentId: saved.id,
        title: saved.title,
        isMessyPlaintext: false,
      });

      const countLabel =
        saved.chapterCount === 1
          ? '1 chapter'
          : `${saved.chapterCount} chapters`;

      pushToast({
        id: `import-done-${saved.id}`,
        message: `Imported "${saved.title}" (${countLabel}).`,
        tone: 'success',
        durationMs: 7000,
        actions: [
          { label: 'View index', href: `/library/${saved.id}` },
          { label: 'Read now', href: `/library/${saved.id}/read`, primary: true },
        ],
      });
    } catch {
      pushToast({
        id: `import-err-${id}`,
        message:
          'Could not reach the server to import that URL. Check your connection or drop a file in the File tab.',
        tone: 'danger',
        durationMs: 8000,
        actionLabel: 'File tab',
        onAction: () => workspaceBus.emit('ui:open-importer', { tab: 'file' }),
      });
    } finally {
      activeJobs = activeJobs.filter((job) => job.id !== id);
      emitChange();
    }
  })();

  return id;
}
