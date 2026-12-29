import {
  db as defaultDb,
  getDomainTable,
  type ArisiumDb,
  type EntityTypeMap,
} from '@/lib/db/dexie';
import type { SyncEntityName } from '@/lib/types';

type PushScheduler = (delayMs: number) => void;

let registeredPushScheduler: PushScheduler | null = null;

export function registerPushScheduler(scheduler: PushScheduler | null) {
  registeredPushScheduler = scheduler;
}

export interface MutateOptions {
  db?: ArisiumDb;
  schedulePush?: PushScheduler;
}

function getDebounceMs(entity: SyncEntityName): number {
  return entity === 'notes' || entity === 'documentChapters' ? 400 : 150;
}

/**
 * Frame-0 optimistic local write:
 * Atomically updates the domain table and coalesces a single `_outbox` entry
 * keyed by `[entity+entityId]`, preserving the earliest pre-sync snapshot for 4xx rollback.
 */
export async function mutateLocal<K extends SyncEntityName>(
  entity: K,
  id: EntityTypeMap[K]['id'],
  updater: (prev: EntityTypeMap[K] | undefined, now: number) => EntityTypeMap[K],
  op: 'upsert' | 'delete' = 'upsert',
  options?: MutateOptions,
): Promise<EntityTypeMap[K]> {
  const targetDb = options?.db ?? defaultDb;
  const table = getDomainTable(targetDb, entity);

  const saved = await targetDb.transaction('rw', [table, targetDb._outbox], async () => {
    const prev = await table.get(id);
    const now = Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1);
    const next = updater(prev, now);
    await table.put(next);

    const existingOutbox = await targetDb._outbox
      .where('[entity+entityId]')
      .equals([entity, id])
      .first();

    const previousSnapshot = existingOutbox
      ? existingOutbox.previousSnapshot
      : (prev ?? null);

    await targetDb._outbox.put({
      id: existingOutbox?.id ?? crypto.randomUUID(),
      entity,
      entityId: id,
      op,
      payload: next,
      previousSnapshot,
      attempts: 0,
      nextRetryAt: 0,
      createdAt: existingOutbox?.createdAt ?? now,
      updatedAt: now,
    });

    return next;
  });

  const scheduler = options?.schedulePush ?? registeredPushScheduler;
  scheduler?.(getDebounceMs(entity));

  return saved;
}

export async function softDeleteLocal<K extends SyncEntityName>(
  entity: K,
  id: EntityTypeMap[K]['id'],
  options?: MutateOptions,
): Promise<EntityTypeMap[K] | null> {
  const targetDb = options?.db ?? defaultDb;
  const existing = await getDomainTable(targetDb, entity).get(id);
  if (!existing) return null;

  return mutateLocal(
    entity,
    id,
    (prev, now) => {
      if (!prev) {
        throw new Error(`Entity ${entity}:${id} disappeared during delete`);
      }
      return {
        ...prev,
        updatedAt: now,
        deletedAt: now,
      };
    },
    'delete',
    options,
  );
}

export async function restoreLocal<K extends SyncEntityName>(
  entity: K,
  id: EntityTypeMap[K]['id'],
  options?: MutateOptions,
): Promise<EntityTypeMap[K] | null> {
  const targetDb = options?.db ?? defaultDb;
  const existing = await getDomainTable(targetDb, entity).get(id);
  if (!existing) return null;

  return mutateLocal(
    entity,
    id,
    (prev, now) => {
      if (!prev) {
        throw new Error(`Entity ${entity}:${id} disappeared during restore`);
      }
      return {
        ...prev,
        updatedAt: now,
        deletedAt: null,
      };
    },
    'upsert',
    options,
  );
}
