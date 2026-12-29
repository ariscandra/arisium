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
