import {
  db as defaultDb,
  getDomainTable,
  type ArisiumDb,
  type OutboxEntry,
} from '@/lib/db/dexie';
import { registerPushScheduler } from '@/lib/db/mutations';
import {
  finalizeSeedAfterInitialPull,
  seedStarterPlaceholdersIfEmpty,
} from '@/lib/db/seed';
import {
  SYNC_PUSH_ORDER,
  type DocumentChapter,
  type LibraryItem,
  type MochiState,
  type MochiThread,
  type Note,
  type PinnedSite,
  type SyncEntityName,
  type SyncEntityPayload,
  type Task,
} from '@/lib/types';

export type SyncStatus =
  | 'idle'
  | 'syncing'
  | 'offline'
  | 'auth_expired'
  | 'error';

export interface SyncSnapshot {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: number;
}

export type SyncNotice =
  | {
      id: string;
      kind: 'auth_expired';
      message: string;
    }
  | {
      id: string;
      kind: 'rejected_rollback';
      entity: SyncEntityName;
      entityId: string;
      message: string;
      draftText: string | null;
    };

export interface SyncPushConflict {
  entity: SyncEntityName;
  entityId: string;
  serverRecord: SyncEntityPayload;
}

export interface SyncPushRejection {
  outboxId: string;
  entity: SyncEntityName;
  entityId: string;
  reason: string;
}

export interface SyncPushResponse {
  acceptedIds: string[];
  conflicts: SyncPushConflict[];
  rejected: SyncPushRejection[];
  serverTime: number;
}

export interface SyncPullPayload {
  pins: PinnedSite[];
  documents: LibraryItem[];
  documentChapters: DocumentChapter[];
  notes: Note[];
  tasks: Task[];
  mochiState: MochiState[];
  mochiThreads: MochiThread[];
}

export interface SyncPullResponse {
  data: SyncPullPayload;
  serverTime: number;
}

const BACKOFF_SCHEDULE_MS = [2_000, 5_000, 15_000, 60_000] as const;
const MAX_BATCH_SIZE = 50;
const FOCUS_PULL_THROTTLE_MS = 30_000;

export function sortOutboxForPush(entries: OutboxEntry[]): OutboxEntry[] {
  return [...entries].sort((a, b) => {
    const orderDiff = SYNC_PUSH_ORDER[a.entity] - SYNC_PUSH_ORDER[b.entity];
    if (orderDiff !== 0) return orderDiff;
    return a.createdAt - b.createdAt;
  });
}

function computeBackoffMs(attempt: number): number {
  const idx = Math.min(Math.max(0, attempt - 1), BACKOFF_SCHEDULE_MS.length - 1);
  const base = BACKOFF_SCHEDULE_MS[idx];
  const jitter = Math.round(base * 0.2 * Math.random());
  return base + jitter;
}

function extractDraftText(payload: SyncEntityPayload): string | null {
  if ('contentMarkdown' in payload && typeof payload.contentMarkdown === 'string') {
    return payload.contentMarkdown;
  }
  if ('description' in payload && typeof payload.description === 'string' && payload.description) {
    return payload.description;
  }
  if ('title' in payload && typeof payload.title === 'string') {
    return payload.title;
  }
  return null;
}

function extractEntityLabel(payload: SyncEntityPayload): string {
  if ('title' in payload && typeof payload.title === 'string' && payload.title.trim()) {
    return payload.title.trim();
  }
  return 'item';
}

export interface SyncEngineOptions {
  db?: ArisiumDb;
  fetchImpl?: typeof fetch;
}

export class SyncEngine {
  private readonly db: ArisiumDb;
  private readonly fetchImpl: typeof fetch;
  private snapshot: SyncSnapshot = {
    status: 'idle',
    pendingCount: 0,
    lastSyncedAt: 0,
  };
  private listeners = new Set<(snap: SyncSnapshot) => void>();
  private noticeListeners = new Set<(notice: SyncNotice) => void>();
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private isPushing = false;
  private isPulling = false;
  private authPaused = false;
  private lastFocusPullAt = 0;
  private started = false;
  private cleanupWindowListeners: (() => void) | null = null;

  constructor(options?: SyncEngineOptions) {
    this.db = options?.db ?? defaultDb;
    this.fetchImpl = options?.fetchImpl ?? ((...args) => fetch(...args));
  }

  getSnapshot(): SyncSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snap: SyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeNotices(listener: (notice: SyncNotice) => void): () => void {
    this.noticeListeners.add(listener);
    return () => {
      this.noticeListeners.delete(listener);
    };
  }

  private emitSnapshot(partial: Partial<SyncSnapshot>) {
    this.snapshot = { ...this.snapshot, ...partial };
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private emitNotice(notice: SyncNotice) {
    for (const listener of this.noticeListeners) {
      listener(notice);
    }
  }

  private async refreshPendingCount() {
    const pendingCount = await this.db._outbox.count();
    const lastMeta = await this.db._syncMeta.get('lastSyncedAt');
    const lastSyncedAt =
      typeof lastMeta?.value === 'number' ? lastMeta.value : this.snapshot.lastSyncedAt;
    this.emitSnapshot({ pendingCount, lastSyncedAt });
  }

  schedulePush(delayMs = 150) {
    if (this.authPaused) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.pushOnce();
    }, delayMs);
  }

  resumeAfterAuth() {
    this.authPaused = false;
    this.emitSnapshot({ status: 'idle' });
    this.schedulePush(50);
    void this.pullOnce();
  }

  async start() {
    if (this.started) return;
    this.started = true;
    registerPushScheduler((delayMs) => this.schedulePush(delayMs));

    await seedStarterPlaceholdersIfEmpty(this.db);
    await this.refreshPendingCount();

    if (typeof window !== 'undefined') {
      const handleOnline = () => {
        if (this.authPaused) return;
        this.emitSnapshot({ status: 'idle' });
        void this.pushOnce().then(() => this.pullOnce());
      };

      const handleOffline = () => {
        this.emitSnapshot({ status: 'offline' });
      };

      const handleFocus = () => {
        if (this.authPaused) return;
        const now = Date.now();
        if (now - this.lastFocusPullAt < FOCUS_PULL_THROTTLE_MS) return;
        this.lastFocusPullAt = now;
        void this.pullOnce();
      };

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      window.addEventListener('focus', handleFocus);
      this.cleanupWindowListeners = () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('focus', handleFocus);
      };

      if (navigator.onLine === false) {
        this.emitSnapshot({ status: 'offline' });
        return;
      }
    }

    await this.pullOnce();
    await this.pushOnce();
  }

  stop() {
    this.started = false;
    registerPushScheduler(null);
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.cleanupWindowListeners?.();
    this.cleanupWindowListeners = null;
  }

  async pushOnce(): Promise<{ pushed: number; pausedAuth: boolean }> {
    if (this.isPushing || this.authPaused) {
      return { pushed: 0, pausedAuth: this.authPaused };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.emitSnapshot({ status: 'offline' });
      await this.refreshPendingCount();
      return { pushed: 0, pausedAuth: false };
    }

    const now = Date.now();
    const ready = await this.db._outbox
      .where('nextRetryAt')
      .belowOrEqual(now)
      .toArray();

    if (ready.length === 0) {
      await this.refreshPendingCount();
      if (this.snapshot.status === 'syncing') {
        this.emitSnapshot({ status: 'idle' });
      }
      return { pushed: 0, pausedAuth: false };
    }

    const batch = sortOutboxForPush(ready).slice(0, MAX_BATCH_SIZE);
    this.isPushing = true;
    this.emitSnapshot({ status: 'syncing' });

    try {
      const response = await this.fetchImpl('/api/sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: batch.map((entry) => ({
            outboxId: entry.id,
            entity: entry.entity,
            entityId: entry.entityId,
            op: entry.op,
            payload: entry.payload,
          })),
        }),
      });

      if (response.status === 401) {
        this.authPaused = true;
        this.emitSnapshot({ status: 'auth_expired' });
        this.emitNotice({
          id: `auth-${Date.now()}`,
          kind: 'auth_expired',
          message: 'Session expired. Edits saved locally.',
        });
        await this.refreshPendingCount();
        return { pushed: 0, pausedAuth: true };
      }

      if (!response.ok) {
        await this.scheduleBackoff(batch);
        this.emitSnapshot({
          status:
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'offline'
              : 'error',
        });
        await this.refreshPendingCount();
        return { pushed: 0, pausedAuth: false };
      }

      const result = (await response.json()) as SyncPushResponse;
      const byOutboxId = new Map(batch.map((entry) => [entry.id, entry]));

      await this.applyPushResponse(result, byOutboxId);
      await this.refreshPendingCount();

      this.emitSnapshot({
        status: 'idle',
        lastSyncedAt: Math.max(this.snapshot.lastSyncedAt, result.serverTime),
      });

      const remaining = await this.db._outbox
        .where('nextRetryAt')
        .belowOrEqual(Date.now())
        .count();
      if (remaining > 0 && !this.authPaused) {
        this.schedulePush(100);
      }

      return { pushed: batch.length, pausedAuth: false };
    } catch {
      await this.scheduleBackoff(batch);
      this.emitSnapshot({
        status:
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'offline'
            : 'error',
      });
      await this.refreshPendingCount();
      return { pushed: 0, pausedAuth: false };
    } finally {
      this.isPushing = false;
    }
  }

  private async applyPushResponse(
    result: SyncPushResponse,
    byOutboxId: Map<string, OutboxEntry>,
  ) {
    const rollbackNotices: SyncNotice[] = [];

    await this.db.transaction(
      'rw',
      [
        this.db.pins,
        this.db.documents,
        this.db.documentChapters,
        this.db.notes,
        this.db.tasks,
        this.db.mochiState,
        this.db.mochiThreads,
        this.db._outbox,
      ],
      async () => {
        for (const outboxId of result.acceptedIds) {
          const sent = byOutboxId.get(outboxId);
          const current = await this.db._outbox.get(outboxId);
          // Only delete if user has not mutated this row again while the request was in flight
          if (current && (!sent || current.updatedAt === sent.updatedAt)) {
            await this.db._outbox.delete(outboxId);
          }
        }

        for (const conflict of result.conflicts) {
          const table = getDomainTable(this.db, conflict.entity);
          const active = await this.db._outbox
            .where('[entity+entityId]')
            .equals([conflict.entity, conflict.entityId])
            .first();

          if (
            conflict.entity === 'documentChapters' &&
            conflict.serverRecord.id !== conflict.entityId
          ) {
            await table.delete(conflict.entityId);
            if (active) {
              await this.db._outbox.delete(active.id);
            }

            const canonicalOutbox = await this.db._outbox
              .where('[entity+entityId]')
              .equals([conflict.entity, conflict.serverRecord.id])
              .first();
            if (
              !canonicalOutbox ||
              canonicalOutbox.payload.updatedAt <= conflict.serverRecord.updatedAt
            ) {
              await table.put(conflict.serverRecord as never);
            }
            continue;
          }

          if (active && active.payload.updatedAt > conflict.serverRecord.updatedAt) {
            continue;
          }
          await table.put(conflict.serverRecord as never);
          if (active) {
            await this.db._outbox.delete(active.id);
          }
        }

        for (const rejection of result.rejected) {
          const sent = byOutboxId.get(rejection.outboxId);
          const current = await this.db._outbox.get(rejection.outboxId);
          const target = current ?? sent;
          if (!target) continue;

          const table = getDomainTable(this.db, target.entity);
          if (target.previousSnapshot) {
            await table.put(target.previousSnapshot as never);
          } else {
            await table.delete(target.entityId);
          }
          await this.db._outbox.delete(target.id);

          const label = extractEntityLabel(target.payload);
          rollbackNotices.push({
            id: `reject-${target.id}`,
            kind: 'rejected_rollback',
            entity: target.entity,
            entityId: target.entityId,
            message: `Could not sync "${label}". ${rejection.reason}`,
            draftText: extractDraftText(target.payload),
          });
        }
      },
    );

    for (const notice of rollbackNotices) {
      this.emitNotice(notice);
    }
  }

  private async scheduleBackoff(batch: OutboxEntry[]) {
    const now = Date.now();
    let earliestNextRetry = Number.POSITIVE_INFINITY;

    await this.db.transaction('rw', this.db._outbox, async () => {
      for (const entry of batch) {
        const current = await this.db._outbox.get(entry.id);
        if (!current) continue;
        const nextAttempts = current.attempts + 1;
        const delayMs = computeBackoffMs(nextAttempts);
        const nextRetryAt = now + delayMs;
        earliestNextRetry = Math.min(earliestNextRetry, nextRetryAt);
        await this.db._outbox.put({
          ...current,
          attempts: nextAttempts,
          nextRetryAt,
        });
      }
    });

    if (Number.isFinite(earliestNextRetry) && this.started && !this.authPaused) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      const waitMs = Math.max(500, earliestNextRetry - Date.now());
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.pushOnce();
      }, waitMs);
    }
  }

  async pullOnce(): Promise<{ pulled: number; pausedAuth: boolean }> {
    if (this.isPulling || this.authPaused) {
      return { pulled: 0, pausedAuth: this.authPaused };
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.emitSnapshot({ status: 'offline' });
      return { pulled: 0, pausedAuth: false };
    }

    this.isPulling = true;
    try {
      const meta = await this.db._syncMeta.get('lastSyncedAt');
      const since = typeof meta?.value === 'number' ? meta.value : 0;

      const response = await this.fetchImpl(`/api/sync/pull?since=${since}`, {
        method: 'GET',
      });

      if (response.status === 401) {
        this.authPaused = true;
        this.emitSnapshot({ status: 'auth_expired' });
        this.emitNotice({
          id: `auth-pull-${Date.now()}`,
          kind: 'auth_expired',
          message: 'Session expired. Edits saved locally.',
        });
        return { pulled: 0, pausedAuth: true };
      }

      if (!response.ok) {
        this.emitSnapshot({ status: 'error' });
        return { pulled: 0, pausedAuth: false };
      }

      const payload = (await response.json()) as SyncPullResponse;
      const pulledCount = await this.applyPullResponse(payload);

      const initialized = await this.db._syncMeta.get('initialized');
      if (initialized?.value !== true) {
        const cloudHadData = pulledCount > 0;
        const { promotedToOutbox } = await finalizeSeedAfterInitialPull(
          this.db,
          cloudHadData,
        );
        if (promotedToOutbox) {
          this.schedulePush(150);
        }
      }

      await this.refreshPendingCount();
      this.emitSnapshot({
        status: 'idle',
        lastSyncedAt: payload.serverTime,
      });

      return { pulled: pulledCount, pausedAuth: false };
    } catch {
      this.emitSnapshot({
        status:
          typeof navigator !== 'undefined' && navigator.onLine === false
            ? 'offline'
            : 'error',
      });
      return { pulled: 0, pausedAuth: false };
    } finally {
      this.isPulling = false;
    }
  }

  private async applyPullResponse(response: SyncPullResponse): Promise<number> {
    let totalPulled = 0;

    await this.db.transaction(
      'rw',
      [
        this.db.pins,
        this.db.documents,
        this.db.documentChapters,
        this.db.notes,
        this.db.tasks,
        this.db.mochiState,
        this.db.mochiThreads,
        this.db._outbox,
        this.db._syncMeta,
      ],
      async () => {
        const outbox = await this.db._outbox.toArray();
        const activeOutboxKeys = new Set(
          outbox.map((entry) => `${entry.entity}:${entry.entityId}`),
        );

        const entities: SyncEntityName[] = [
          'pins',
          'documents',
          'documentChapters',
          'notes',
          'tasks',
          'mochiState',
          'mochiThreads',
        ];

        for (const entity of entities) {
          const rows = response.data[entity] as SyncEntityPayload[];
          if (!rows || rows.length === 0) continue;
          totalPulled += rows.length;

          const table = getDomainTable(this.db, entity);
          const toPut: SyncEntityPayload[] = [];

          for (const remote of rows) {
            // Never clobber an entity currently sitting in _outbox
            if (activeOutboxKeys.has(`${entity}:${remote.id}`)) {
              continue;
            }
            const local = await table.get(remote.id);
            if (local && local.updatedAt > remote.updatedAt) {
              continue;
            }
            toPut.push(remote);
          }

          if (toPut.length > 0) {
            await table.bulkPut(toPut as never[]);
          }
        }

        await this.db._syncMeta.put({
          key: 'lastSyncedAt',
          value: response.serverTime,
        });
      },
    );

    return totalPulled;
  }
}

export const syncEngine = new SyncEngine();
