import { Dexie, type EntityTable, type Table } from 'dexie';
import type {
  DocumentChapter,
  LibraryItem,
  MochiState,
  MochiThread,
  Note,
  PinnedSite,
  SyncEntityName,
  SyncEntityPayload,
  Task,
} from '@/lib/types';

export interface OutboxEntry {
  id: string;
  entity: SyncEntityName;
  entityId: string;
  op: 'upsert' | 'delete';
  payload: SyncEntityPayload;
  previousSnapshot: SyncEntityPayload | null;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
}

export type SyncMetaKey =
  | 'lastSyncedAt'
  | 'initialized'
  | 'seedState'
  | 'calendarStatus';

export interface SyncMetaRecord {
  key: SyncMetaKey;
  value: string | number | boolean;
}

export class ArisiumDb extends Dexie {
  pins!: EntityTable<PinnedSite, 'id'>;
  documents!: EntityTable<LibraryItem, 'id'>;
  documentChapters!: EntityTable<DocumentChapter, 'id'>;
  notes!: EntityTable<Note, 'id'>;
  tasks!: EntityTable<Task, 'id'>;
  mochiState!: EntityTable<MochiState, 'id'>;
  mochiThreads!: EntityTable<MochiThread, 'id'>;
  _outbox!: EntityTable<OutboxEntry, 'id'>;
  _syncMeta!: EntityTable<SyncMetaRecord, 'key'>;

  constructor(name = 'arisium-workspace') {
    super(name);
    this.version(1).stores({
      pins: 'id, category, sortOrder, updatedAt, deletedAt',
      documents: 'id, isBookmarked, lastReadAt, updatedAt, *tags',
      documentChapters: 'id, [documentId+chapterIndex], documentId, updatedAt',
      notes: 'id, kind, isPinned, updatedAt, *tags',
      tasks: 'id, [columnId+sortOrder], dueAt, gcalSyncStatus, updatedAt',
      mochiState: 'id, updatedAt',
      mochiThreads: 'id, updatedAt',
      _outbox: 'id, [entity+entityId], nextRetryAt, createdAt',
      _syncMeta: 'key',
    });

    this.version(2)
      .stores({
        pins: 'id, category, sortOrder, updatedAt, deletedAt',
        documents: 'id, isBookmarked, lastReadAt, updatedAt, *tags',
        documentChapters: 'id, [documentId+chapterIndex], documentId, updatedAt',
        notes: 'id, kind, isPinned, updatedAt, *tags',
        tasks: 'id, [columnId+sortOrder], dueAt, gcalSyncStatus, updatedAt',
        mochiState: 'id, updatedAt',
        mochiThreads: 'id, updatedAt',
        _outbox: 'id, [entity+entityId], nextRetryAt, createdAt',
        _syncMeta: 'key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('pins')
          .toCollection()
          .modify((pin: Partial<PinnedSite>) => {
            if (pin.shellColor === undefined) {
              pin.shellColor = null;
            }
          });

        await tx
          .table('mochiState')
          .toCollection()
          .modify((state: Partial<MochiState>) => {
            if (state.searchEngine === undefined) state.searchEngine = 'duckduckgo';
            if (state.searchCustomUrl === undefined) state.searchCustomUrl = null;
            if (state.searchOpenInNewTab === undefined) state.searchOpenInNewTab = false;
            if (state.mochiProactiveBubbles === undefined) state.mochiProactiveBubbles = true;
            if (state.bowlXRatio === undefined) state.bowlXRatio = 0.78;
            if (state.bowlFoodLevel === undefined) state.bowlFoodLevel = 100;
            if (state.bowlLastRefillAt === undefined) state.bowlLastRefillAt = null;
            if (state.bowlAutoRefillMins === undefined) state.bowlAutoRefillMins = 45;
          });
      });
  }
}

export function createArisiumDb(name?: string): ArisiumDb {
  return new ArisiumDb(name);
}

export const db = new ArisiumDb();

export interface EntityTypeMap {
  pins: PinnedSite;
  documents: LibraryItem;
  documentChapters: DocumentChapter;
  notes: Note;
  tasks: Task;
  mochiState: MochiState;
  mochiThreads: MochiThread;
}

export function getDomainTable<K extends SyncEntityName>(
  targetDb: ArisiumDb,
  entity: K,
): Table<EntityTypeMap[K], string> {
  return targetDb[entity] as unknown as Table<EntityTypeMap[K], string>;
}
