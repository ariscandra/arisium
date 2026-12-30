import { useSyncExternalStore } from 'react';
import { db as defaultDb, type ArisiumDb } from '@/lib/db/dexie';
import { mutateLocalBatch, type AnyBatchMutationItem } from '@/lib/db/mutations';
import { workspaceBus } from '@/lib/mochi/events';
import type { DocumentChapter, LibraryItem } from '@/lib/types';

export const LIBRARY_SYNC_META_KEY = 'arisium:library-sync-meta';
export const AO3_SYNC_BACKOFF_KEY = 'arisium:ao3-sync-backoff';
export const AUTO_CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours
export const MANUAL_CHECK_DEBOUNCE_MS = 60 * 1000; // 60 seconds
export const MAX_AUTO_CHECKS_PER_VISIT = 3;
export const QUEUE_SPACING_BASE_MS = 4_000;
export const QUEUE_SPACING_JITTER_MS = 1_000;
export const DEFAULT_429_BACKOFF_MS = 15 * 60 * 1000; // 15 minutes
const MAX_MULTI_BATCH_ROUNDS = 10;

export type BookRemoteSyncStatus =
  | 'ok'
  | 'complete'
  | 'updates_available'
  | 'locked'
  | 'adult_consent'
  | 'not_found'
  | 'rate_limited'
  | 'error'
  | 'unsupported';

export interface BookSyncMeta {
  lastCheckedAt: number;
  lastSyncedAt?: number;
  lastAddedCount?: number;
  remoteChapterCount?: number;
  expectedChapters?: number | null;
  remoteStatus: BookRemoteSyncStatus;
  lastError?: string;
}

export type LibrarySyncMetaMap = Record<string, BookSyncMeta>;

export interface Ao3BackoffState {
  backoffUntil: number;
  reason: 'rate_limited';
  recordedAt: number;
}

export interface SyncedChapterInput {
  chapterIndex: number;
  title: string;
  contentMarkdown: string;
  rawSnapshot: string;
  wordCount: number;
}

export interface CheckUpdatesApiResponse {
  status:
    | 'up_to_date'
    | 'updates_available'
    | 'synced'
    | 'unsupported'
    | 'locked'
    | 'adult_consent'
    | 'rate_limited'
    | 'not_found'
    | 'error';
  workId: string | null;
  knownChapterCount: number;
  remoteChapterCount: number | null;
  expectedChapters: number | null;
  isComplete: boolean | null;
  newChapters: SyncedChapterInput[];
  hasMoreChapters: boolean;
  nextBatchOffset: number | null;
  retryAfterSeconds?: number;
  message?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const AO3_WORK_PATH_RE = /^\/works\/(\d+)(?:\/chapters\/\d+|\/navigate)?\/?$/;

export function isEligibleAo3Url(sourceUrl: string | null | undefined): boolean {
  if (!sourceUrl) return false;
  try {
    const parsed = new URL(sourceUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'archiveofourown.org' && host !== 'www.archiveofourown.org') {
      return false;
    }
    return AO3_WORK_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLibrarySyncMeta(
  storage: StorageLike | null = getDefaultStorage(),
): LibrarySyncMetaMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(LIBRARY_SYNC_META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as LibrarySyncMetaMap;
  } catch {
    return {};
  }
}

export function writeBookSyncMeta(
  documentId: string,
  meta: BookSyncMeta,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    const current = readLibrarySyncMeta(storage);
    current[documentId] = meta;
    storage.setItem(LIBRARY_SYNC_META_KEY, JSON.stringify(current));
  } catch {
    // Ignore storage quota errors
  }
  bumpStoreVersion();
}

export function readAo3Backoff(
  storage: StorageLike | null = getDefaultStorage(),
): Ao3BackoffState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(AO3_SYNC_BACKOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Ao3BackoffState>;
    if (typeof parsed.backoffUntil !== 'number' || !Number.isFinite(parsed.backoffUntil)) {
      return null;
    }
    return {
      backoffUntil: parsed.backoffUntil,
      reason: 'rate_limited',
      recordedAt: typeof parsed.recordedAt === 'number' ? parsed.recordedAt : 0,
    };
  } catch {
    return null;
  }
}

export function isAo3BackoffActive(
  nowMs = Date.now(),
  storage: StorageLike | null = getDefaultStorage(),
): boolean {
  const state = readAo3Backoff(storage);
  return state !== null && state.backoffUntil > nowMs;
}

export function recordAo3Backoff(
  retryAfterSeconds?: number,
  nowMs = Date.now(),
  storage: StorageLike | null = getDefaultStorage(),
): Ao3BackoffState {
  const retryMs =
    typeof retryAfterSeconds === 'number' &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : 0;
  const durationMs = Math.max(DEFAULT_429_BACKOFF_MS, retryMs);
  const next: Ao3BackoffState = {
    backoffUntil: nowMs + durationMs,
    reason: 'rate_limited',
    recordedAt: nowMs,
  };
  if (storage) {
    try {
      storage.setItem(AO3_SYNC_BACKOFF_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  bumpStoreVersion();
  return next;
}

export function shouldTriggerAo3Backoff(
  response: Pick<CheckUpdatesApiResponse, 'status' | 'retryAfterSeconds'>,
): boolean {
  return (
    response.status === 'rate_limited' ||
    (typeof response.retryAfterSeconds === 'number' &&
      Number.isFinite(response.retryAfterSeconds) &&
      response.retryAfterSeconds > 0)
  );
}

/**
 * Selects up to `maxCount` stale AO3 books eligible for background auto-check,
 * prioritized by bookmarked & most recently read.
 */
export function selectAutoCheckCandidates(
  docs: readonly LibraryItem[],
  options?: {
    nowMs?: number;
    storage?: StorageLike | null;
    maxCount?: number;
  },
): LibraryItem[] {
  const nowMs = options?.nowMs ?? Date.now();
  const storage = options?.storage ?? getDefaultStorage();
  const maxCount = options?.maxCount ?? MAX_AUTO_CHECKS_PER_VISIT;

  if (isAo3BackoffActive(nowMs, storage)) {
    return [];
  }

  const metaMap = readLibrarySyncMeta(storage);
  const eligible = docs.filter((doc) => {
    if (doc.deletedAt !== null) return false;
    if (!isEligibleAo3Url(doc.sourceUrl)) return false;
    const meta = metaMap[doc.id];
    if (meta?.remoteStatus === 'complete') return false;
    if (meta && nowMs - meta.lastCheckedAt < AUTO_CHECK_COOLDOWN_MS) return false;
    return true;
  });

  eligible.sort((a, b) => {
    const aRecent = a.lastReadAt ?? 0;
    const bRecent = b.lastReadAt ?? 0;
    if (bRecent !== aRecent) return bRecent - aRecent;
    if (a.isBookmarked !== b.isBookmarked) return a.isBookmarked ? -1 : 1;
    return b.createdAt - a.createdAt;
  });

  return eligible.slice(0, maxCount);
}

/**
 * Deterministic RFC 4122 version-5 / variant-1 UUID derived from (documentId, chapterIndex).
 * Prevents cross-device duplicate chapter IDs before sync push reaches Postgres.
 */
export async function deriveChapterUuid(
  documentId: string,
  chapterIndex: number,
): Promise<string> {
  const bytes = new TextEncoder().encode(`arisium:chapter:${documentId}:${chapterIndex}`);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Reactive store for BookIndexView & BookCard UI state
let storeVersion = 0;
const storeListeners = new Set<() => void>();
const activeCheckingIds = new Set<string>();
const manualDebounceAt = new Map<string, number>();
const sessionNewChapterIds = new Map<string, Set<string>>();

function bumpStoreVersion(): void {
  storeVersion += 1;
  for (const listener of storeListeners) {
    listener();
  }
}

export function subscribeChapterSync(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function getChapterSyncVersion(): number {
  return storeVersion;
}

export function isBookSyncChecking(documentId: string): boolean {
  return activeCheckingIds.has(documentId);
}

export function getSessionNewChapterIds(documentId: string): ReadonlySet<string> {
  return sessionNewChapterIds.get(documentId) ?? EMPTY_SET;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export interface BookSyncUiSnapshot {
  version: number;
  checking: boolean;
  meta: BookSyncMeta | null;
  backoffUntil: number | null;
  sessionNewIds: ReadonlySet<string>;
}

export function useBookSyncState(documentId: string): BookSyncUiSnapshot {
  const version = useSyncExternalStore(
    subscribeChapterSync,
    getChapterSyncVersion,
    () => 0,
  );
  const metaMap = readLibrarySyncMeta();
  const backoff = readAo3Backoff();
  return {
    version,
    checking: activeCheckingIds.has(documentId),
    meta: metaMap[documentId] ?? null,
    backoffUntil: backoff ? backoff.backoffUntil : null,
    sessionNewIds: getSessionNewChapterIds(documentId),
  };
}

export interface AppendChaptersResult {
  addedCount: number;
  newTotal: number;
  firstNewChapterIndex: number;
  addedChapterIds: string[];
  updatedDoc: LibraryItem | null;
}

/**
 * Losslessly appends newly synced chapters to an existing local book in ONE atomic Dexie batch.
 * Never mutates chapters with `chapterIndex < nextIndex`; rescales `scrollProgress` proportionally;
 * preserves `currentChapterIndex` and all existing `scrollOffsetPx` values.
 */
export async function appendChaptersToBook(
  docId: string,
  newChapters: readonly SyncedChapterInput[],
  options?: {
    db?: ArisiumDb;
    emitEvent?: boolean;
  },
): Promise<AppendChaptersResult> {
  const targetDb = options?.db ?? defaultDb;
  const emitEvent = options?.emitEvent ?? true;

  if (newChapters.length === 0) {
    return {
      addedCount: 0,
      newTotal: 0,
      firstNewChapterIndex: 0,
      addedChapterIds: [],
      updatedDoc: null,
    };
  }

  const doc = await targetDb.documents.get(docId);
  if (!doc || doc.deletedAt !== null) {
    return {
      addedCount: 0,
      newTotal: 0,
      firstNewChapterIndex: 0,
      addedChapterIds: [],
      updatedDoc: null,
    };
  }

  const allChapters = await targetDb.documentChapters
    .where('documentId')
    .equals(docId)
    .toArray();
  const activeChapters = allChapters
    .filter((ch) => ch.deletedAt === null)
    .sort((a, b) => a.chapterIndex - b.chapterIndex);

  const existingCount = activeChapters.length;
  const nextIndex =
    existingCount > 0 ? activeChapters[existingCount - 1].chapterIndex + 1 : 0;

  const prepared = await Promise.all(
    newChapters.map(async (ch, offset) => {
      const targetIndex = nextIndex + offset;
      const chapterId = await deriveChapterUuid(docId, targetIndex);
      return {
        id: chapterId,
        chapterIndex: targetIndex,
        title: (ch.title || `Chapter ${targetIndex + 1}`).trim().slice(0, 300),
        contentMarkdown: ch.contentMarkdown,
        rawSnapshot: ch.rawSnapshot ?? ch.contentMarkdown,
        wordCount: Math.max(0, Math.round(ch.wordCount)),
      };
    }),
  );

  const addedWords = prepared.reduce((sum, ch) => sum + ch.wordCount, 0);
  const nextChapterCount = existingCount + prepared.length;
  const nextWordCount = Math.max(0, doc.wordCount + addedWords);
  const nextScrollProgress =
    nextChapterCount > 0
      ? Math.max(0, Math.min(1, doc.scrollProgress * (existingCount / nextChapterCount)))
      : 0;

  const batchItems: AnyBatchMutationItem[] = [
    {
      entity: 'documents',
      id: doc.id,
      updater: (prev, now): LibraryItem => {
        const base = prev ?? doc;
        return {
          ...base,
          chapterCount: nextChapterCount,
          wordCount: nextWordCount,
          scrollProgress: nextScrollProgress,
          updatedAt: now,
        };
      },
    },
    ...prepared.map(
      (ch): AnyBatchMutationItem => ({
        entity: 'documentChapters',
        id: ch.id,
        updater: (_prev, now): DocumentChapter => ({
          id: ch.id,
          documentId: doc.id,
          chapterIndex: ch.chapterIndex,
          title: ch.title,
          contentMarkdown: ch.contentMarkdown,
          rawSnapshot: ch.rawSnapshot,
          wordCount: ch.wordCount,
          scrollOffsetPx: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      }),
    ),
  ];

  const saved = await mutateLocalBatch(batchItems, { db: targetDb });
  const updatedDoc = (saved[0] as LibraryItem | undefined) ?? null;

  const existingNewSet = sessionNewChapterIds.get(docId) ?? new Set<string>();
  for (const ch of prepared) {
    existingNewSet.add(ch.id);
  }
  sessionNewChapterIds.set(docId, existingNewSet);
  bumpStoreVersion();

  if (emitEvent && updatedDoc) {
    workspaceBus.emit('library:chapters-synced', {
      documentId: updatedDoc.id,
      title: updatedDoc.title,
      addedCount: prepared.length,
      newTotal: nextChapterCount,
      firstNewChapterIndex: nextIndex,
    });
  }

  return {
    addedCount: prepared.length,
    newTotal: nextChapterCount,
    firstNewChapterIndex: nextIndex,
    addedChapterIds: prepared.map((ch) => ch.id),
    updatedDoc,
  };
}

export interface BookUpdateCheckResult {
  status:
    | 'synced'
    | 'up_to_date'
    | 'debounced'
    | 'backoff'
    | 'offline'
    | 'unsupported'
    | 'locked'
    | 'adult_consent'
    | 'rate_limited'
    | 'not_found'
    | 'error';
  addedCount: number;
  newTotal: number | null;
  hasMoreChapters: boolean;
  message: string;
}

export interface CheckBookDeps {
  db?: ArisiumDb;
  fetchImpl?: typeof fetch;
  storage?: StorageLike | null;
  now?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatSyncMessage(
  status: BookUpdateCheckResult['status'],
  addedCount: number,
  hasMoreChapters: boolean,
  serverMessage?: string,
): string {
  switch (status) {
    case 'synced': {
      const noun = addedCount === 1 ? 'chapter' : 'chapters';
      return hasMoreChapters
        ? `Added ${addedCount} new ${noun}. More chapters remain; check again shortly.`
        : `Added ${addedCount} new ${noun}.`;
    }
    case 'up_to_date':
      return 'Already up to date.';
    case 'debounced':
      return 'Checked just now. Wait a minute before checking again.';
    case 'backoff':
    case 'rate_limited':
      return 'AO3 is rate-limiting right now. Try again in 15 min.';
    case 'locked':
      return 'This work requires an AO3 login to fetch updates. Drop a fresh .epub or .html file.';
    case 'adult_consent':
      return 'AO3 requested adult content confirmation. Drop a fresh .epub or .html file.';
    case 'not_found':
      return 'This work could not be found on AO3.';
    case 'offline':
      return 'Offline. Chapter checks resume when online.';
    case 'unsupported':
      return 'Automatic chapter checks currently support AO3 works only.';
    default:
      return serverMessage || 'Could not check AO3 right now. Existing chapters are untouched.';
  }
}

export async function runBookUpdateCheck(
  documentId: string,
  options?: {
    manual?: boolean;
    deps?: CheckBookDeps;
  },
): Promise<BookUpdateCheckResult> {
  const manual = options?.manual ?? false;
  const targetDb = options?.deps?.db ?? defaultDb;
  const fetchImpl = options?.deps?.fetchImpl ?? fetch;
  const storage = options?.deps?.storage !== undefined ? options.deps.storage : getDefaultStorage();
  const nowFn = options?.deps?.now ?? Date.now;
  const sleepFn = options?.deps?.sleepFn ?? defaultSleep;
  const nowMs = nowFn();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      status: 'offline',
      addedCount: 0,
      newTotal: null,
      hasMoreChapters: false,
      message: formatSyncMessage('offline', 0, false),
    };
  }

  if (manual) {
    const lastManual = manualDebounceAt.get(documentId) ?? 0;
    if (nowMs - lastManual < MANUAL_CHECK_DEBOUNCE_MS) {
      return {
        status: 'debounced',
        addedCount: 0,
        newTotal: null,
        hasMoreChapters: false,
        message: formatSyncMessage('debounced', 0, false),
      };
    }
  }

  if (isAo3BackoffActive(nowMs, storage)) {
    return {
      status: 'backoff',
      addedCount: 0,
      newTotal: null,
      hasMoreChapters: false,
      message: formatSyncMessage('backoff', 0, false),
    };
  }

  const doc = await targetDb.documents.get(documentId);
  if (!doc || doc.deletedAt !== null || !isEligibleAo3Url(doc.sourceUrl)) {
    return {
      status: 'unsupported',
      addedCount: 0,
      newTotal: null,
      hasMoreChapters: false,
      message: formatSyncMessage('unsupported', 0, false),
    };
  }

  if (manual) {
    manualDebounceAt.set(documentId, nowMs);
  }
  activeCheckingIds.add(documentId);
  bumpStoreVersion();

  try {
    let totalAdded = 0;
    let latestTotal: number | null = null;
    let hasMoreChapters = false;
    let nextBatchOffset: number | undefined;
    let lastServerMessage: string | undefined;
    let finalRemoteStatus: BookRemoteSyncStatus = 'ok';
    let finalReturnStatus: BookUpdateCheckResult['status'] = 'up_to_date';
    let expectedChapters: number | null | undefined;

    for (let round = 0; round < MAX_MULTI_BATCH_ROUNDS; round += 1) {
      if (round > 0) {
        await sleepFn(2_000);
      }

      const activeChapters = (
        await targetDb.documentChapters.where('documentId').equals(documentId).toArray()
      ).filter((ch) => ch.deletedAt === null);
      const knownChapterCount = activeChapters.length;

      const res = await fetchImpl('/api/library/check-updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: doc.sourceUrl,
          knownChapterCount,
          pullNewChapters: true,
          ...(nextBatchOffset !== undefined ? { batchOffset: nextBatchOffset } : {}),
        }),
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        lastServerMessage = errPayload.error;
        finalRemoteStatus = 'error';
        finalReturnStatus = totalAdded > 0 ? 'synced' : 'error';
        break;
      }

      const data = (await res.json()) as CheckUpdatesApiResponse;
      lastServerMessage = data.message;
      if (data.remoteChapterCount !== null) {
        latestTotal = data.remoteChapterCount;
      }
      if (data.expectedChapters !== null) {
        expectedChapters = data.expectedChapters;
      }

      // Trigger global 15m backoff whenever rate_limited OR retryAfterSeconds is present on ANY response.
      const rateLimitedResponse = shouldTriggerAo3Backoff(data);
      if (rateLimitedResponse) {
        recordAo3Backoff(data.retryAfterSeconds, nowFn(), storage);
      }

      if (data.newChapters.length > 0) {
        const appended = await appendChaptersToBook(documentId, data.newChapters, {
          db: targetDb,
        });
        totalAdded += appended.addedCount;
        latestTotal = appended.newTotal;
      }

      if (data.status === 'synced') {
        hasMoreChapters = data.hasMoreChapters;
        finalReturnStatus = totalAdded > 0 ? 'synced' : 'up_to_date';
        finalRemoteStatus = data.isComplete ? 'complete' : 'ok';

        if (
          data.hasMoreChapters &&
          data.nextBatchOffset !== null &&
          !rateLimitedResponse
        ) {
          nextBatchOffset = data.nextBatchOffset;
          continue;
        }
        break;
      }

      if (data.status === 'up_to_date') {
        finalReturnStatus = totalAdded > 0 ? 'synced' : 'up_to_date';
        finalRemoteStatus = data.isComplete ? 'complete' : 'ok';
        hasMoreChapters = false;
        break;
      }

      if (data.status === 'rate_limited') {
        finalRemoteStatus = 'rate_limited';
        finalReturnStatus = totalAdded > 0 ? 'synced' : 'rate_limited';
        hasMoreChapters = totalAdded > 0 ? true : data.hasMoreChapters;
        break;
      }

      if (
        data.status === 'locked' ||
        data.status === 'adult_consent' ||
        data.status === 'not_found' ||
        data.status === 'unsupported'
      ) {
        finalRemoteStatus = data.status;
        finalReturnStatus = totalAdded > 0 ? 'synced' : data.status;
        break;
      }

      finalRemoteStatus = 'error';
      finalReturnStatus = totalAdded > 0 ? 'synced' : 'error';
      break;
    }

    const existingMeta = readLibrarySyncMeta(storage)[documentId];
    const checkedAt = nowFn();
    writeBookSyncMeta(
      documentId,
      {
        lastCheckedAt: checkedAt,
        lastSyncedAt: totalAdded > 0 ? checkedAt : existingMeta?.lastSyncedAt,
        lastAddedCount: totalAdded > 0 ? totalAdded : existingMeta?.lastAddedCount,
        remoteChapterCount: latestTotal ?? existingMeta?.remoteChapterCount,
        expectedChapters:
          expectedChapters !== undefined
            ? expectedChapters
            : existingMeta?.expectedChapters,
        remoteStatus: finalRemoteStatus,
        lastError:
          finalReturnStatus === 'error' ||
          finalReturnStatus === 'rate_limited' ||
          finalReturnStatus === 'locked' ||
          finalReturnStatus === 'adult_consent' ||
          finalReturnStatus === 'not_found'
            ? formatSyncMessage(finalReturnStatus, totalAdded, hasMoreChapters, lastServerMessage)
            : undefined,
      },
      storage,
    );

    return {
      status: finalReturnStatus,
      addedCount: totalAdded,
      newTotal: latestTotal,
      hasMoreChapters,
      message: formatSyncMessage(
        finalReturnStatus,
        totalAdded,
        hasMoreChapters,
        lastServerMessage,
      ),
    };
  } catch {
    const existingMeta = readLibrarySyncMeta(storage)[documentId];
    writeBookSyncMeta(
      documentId,
      {
        lastCheckedAt: nowFn(),
        lastSyncedAt: existingMeta?.lastSyncedAt,
        lastAddedCount: existingMeta?.lastAddedCount,
        remoteChapterCount: existingMeta?.remoteChapterCount,
        expectedChapters: existingMeta?.expectedChapters,
        remoteStatus: 'error',
        lastError: formatSyncMessage('error', 0, false),
      },
      storage,
    );
    return {
      status: 'error',
      addedCount: 0,
      newTotal: null,
      hasMoreChapters: false,
      message: formatSyncMessage('error', 0, false),
    };
  } finally {
    activeCheckingIds.delete(documentId);
    bumpStoreVersion();
  }
}

// Single-flight FIFO auto-check queue (concurrency = 1, 4s + 0-1s jitter between works)
const fifoQueue: string[] = [];
const queuedSet = new Set<string>();
let queueRunning = false;
let lastQueueRunAt = 0;

async function drainAutoQueue(): Promise<void> {
  if (queueRunning) return;
  queueRunning = true;

  try {
    while (fifoQueue.length > 0) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        fifoQueue.length = 0;
        queuedSet.clear();
        break;
      }
      if (isAo3BackoffActive()) {
        fifoQueue.length = 0;
        queuedSet.clear();
        break;
      }

      const docId = fifoQueue.shift();
      if (!docId) continue;
      queuedSet.delete(docId);

      const now = Date.now();
      const spacing =
        QUEUE_SPACING_BASE_MS + Math.floor(Math.random() * QUEUE_SPACING_JITTER_MS);
      if (lastQueueRunAt > 0 && now - lastQueueRunAt < spacing) {
        await defaultSleep(spacing - (now - lastQueueRunAt));
      }

      if (isAo3BackoffActive()) {
        fifoQueue.length = 0;
        queuedSet.clear();
        break;
      }

      lastQueueRunAt = Date.now();
      await runBookUpdateCheck(docId, { manual: false });
    }
  } finally {
    queueRunning = false;
  }
}

export function enqueueAutoCheckForBook(doc: LibraryItem): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const candidates = selectAutoCheckCandidates([doc], { maxCount: 1 });
  if (candidates.length === 0) return;
  if (queuedSet.has(doc.id) || activeCheckingIds.has(doc.id)) return;
  queuedSet.add(doc.id);
  fifoQueue.push(doc.id);
  void drainAutoQueue();
}

export function enqueueAutoChecksForLibrary(docs: readonly LibraryItem[]): void {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const candidates = selectAutoCheckCandidates(docs, {
    maxCount: MAX_AUTO_CHECKS_PER_VISIT,
  });
  let added = false;
  for (const doc of candidates) {
    if (queuedSet.has(doc.id) || activeCheckingIds.has(doc.id)) continue;
    queuedSet.add(doc.id);
    fifoQueue.push(doc.id);
    added = true;
  }
  if (added) {
    void drainAutoQueue();
  }
}

export function checkBookForUpdatesNow(documentId: string): Promise<BookUpdateCheckResult> {
  return runBookUpdateCheck(documentId, { manual: true });
}

export function resetChapterSyncStateForTest(): void {
  fifoQueue.length = 0;
  queuedSet.clear();
  activeCheckingIds.clear();
  manualDebounceAt.clear();
  sessionNewChapterIds.clear();
  queueRunning = false;
  lastQueueRunAt = 0;
  bumpStoreVersion();
}
