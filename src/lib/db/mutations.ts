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

export interface BatchMutationItem<K extends SyncEntityName = SyncEntityName> {
  entity: K;
  id: EntityTypeMap[K]['id'];
  op?: 'upsert' | 'delete';
  updater: (prev: EntityTypeMap[K] | undefined, now: number) => EntityTypeMap[K];
}

export type AnyBatchMutationItem = {
  [K in SyncEntityName]: BatchMutationItem<K>;
}[SyncEntityName];

interface InFlightOutboxEntry {
  outboxId: string;
  entity: SyncEntityName;
  entityId: string;
  op: 'upsert' | 'delete';
  record: EntityTypeMap[SyncEntityName];
  previousSnapshot: EntityTypeMap[SyncEntityName] | null;
  createdAt: number;
}

async function applyBatchItem(
  targetDb: ArisiumDb,
  item: AnyBatchMutationItem,
  inFlight: Map<string, InFlightOutboxEntry>,
): Promise<EntityTypeMap[SyncEntityName]> {
  const table = getDomainTable(targetDb, item.entity);
  const key = `${item.entity}:${item.id}`;
  const existingInFlight = inFlight.get(key);
  const prev = existingInFlight
    ? existingInFlight.record
    : await table.get(item.id);
  const now = Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1);
  const runUpdater = item.updater as (
    prev: EntityTypeMap[SyncEntityName] | undefined,
    now: number,
  ) => EntityTypeMap[SyncEntityName];
  const next = runUpdater(prev, now);

  let previousSnapshot: EntityTypeMap[SyncEntityName] | null;
  let createdAt: number;
  let outboxId: string;

  if (existingInFlight) {
    previousSnapshot = existingInFlight.previousSnapshot;
    createdAt = existingInFlight.createdAt;
    outboxId = existingInFlight.outboxId;
  } else {
    const existingOutbox = await targetDb._outbox
      .where('[entity+entityId]')
      .equals([item.entity, item.id])
      .first();
    previousSnapshot = existingOutbox
      ? (existingOutbox.previousSnapshot as EntityTypeMap[SyncEntityName] | null)
      : (prev ?? null);
    createdAt = existingOutbox?.createdAt ?? now;
    outboxId = existingOutbox?.id ?? crypto.randomUUID();
  }

  await table.put(next);
  inFlight.set(key, {
    outboxId,
    entity: item.entity,
    entityId: item.id,
    op: item.op ?? 'upsert',
    record: next,
    previousSnapshot,
    createdAt,
  });

  return next;
}

/**
 * Atomic heterogeneous local write batch:
 * Executes all domain table puts and `_outbox` coalescing inside ONE Dexie transaction,
 * deduplicating repeated `(entity, id)` entries while preserving the earliest `previousSnapshot`.
 */
export async function mutateLocalBatch(
  items: readonly AnyBatchMutationItem[],
  options?: MutateOptions,
): Promise<EntityTypeMap[SyncEntityName][]> {
  if (items.length === 0) return [];

  const targetDb = options?.db ?? defaultDb;
  const uniqueEntities = [...new Set(items.map((item) => item.entity))];
  const uniqueTables = uniqueEntities.map((entity) => getDomainTable(targetDb, entity));

  const results = await targetDb.transaction(
    'rw',
    [...uniqueTables, targetDb._outbox],
    async () => {
      const inFlight = new Map<string, InFlightOutboxEntry>();
      const saved: EntityTypeMap[SyncEntityName][] = [];

      for (const item of items) {
        saved.push(await applyBatchItem(targetDb, item, inFlight));
      }

      for (const entry of inFlight.values()) {
        await targetDb._outbox.put({
          id: entry.outboxId,
          entity: entry.entity,
          entityId: entry.entityId,
          op: entry.op,
          payload: entry.record,
          previousSnapshot: entry.previousSnapshot,
          attempts: 0,
          nextRetryAt: 0,
          createdAt: entry.createdAt,
          updatedAt: entry.record.updatedAt,
        });
      }

      return saved;
    },
  );

  const scheduler = options?.schedulePush ?? registeredPushScheduler;
  const debounceMs = Math.max(...items.map((item) => getDebounceMs(item.entity)));
  scheduler?.(debounceMs);

  return results;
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
