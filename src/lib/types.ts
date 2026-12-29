export type PinCategory = 'dle' | 'academic' | 'daily' | 'other';
export type PinVisualType = 'cartridge' | 'folder';
export type LibrarySourceType =
  | 'paste'
  | 'md'
  | 'txt'
  | 'docx'
  | 'epub'
  | 'html'
  | 'url';
export type NoteKind = 'learning' | 'journal' | 'scratch';
export type TaskColumnId = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';
export type GcalSyncStatus =
  | 'none'
  | 'pending'
  | 'synced'
  | 'reconnect_needed'
  | 'error';
export type MochiActivityLevel = 'lazy' | 'normal' | 'hyper';

export interface ReaderPrefs {
  surface: 'night' | 'sepia';
  fontFamily: 'literata' | 'sans';
  fontSize: number;
  lineHeight: number;
  measure: number;
  notesDefaultMode: 'write' | 'source';
}

export const DEFAULT_READER_PREFS: ReaderPrefs = {
  surface: 'night',
  fontFamily: 'literata',
  fontSize: 18,
  lineHeight: 1.68,
  measure: 660,
  notesDefaultMode: 'write',
};

export interface BaseEntity {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface PinnedSite extends BaseEntity {
  title: string;
  url: string;
  category: PinCategory;
  visualType: PinVisualType;
  accentColor: string;
  iconUrl: string | null;
  description: string | null;
  sortOrder: number;
  playedDate: string | null;
  lastVisitedAt: number | null;
}

export interface LibraryItem extends BaseEntity {
  title: string;
  author: string | null;
  sourceType: LibrarySourceType;
  sourceUrl: string | null;
  summary: string | null;
  tags: string[];
  coverAccent: string;
  wordCount: number;
  chapterCount: number;
  isBookmarked: boolean;
  currentChapterIndex: number;
  scrollProgress: number;
  lastReadAt: number | null;
}

export interface DocumentChapter extends BaseEntity {
  documentId: string;
  chapterIndex: number;
  title: string;
  contentMarkdown: string;
  rawSnapshot: string | null;
  wordCount: number;
  scrollOffsetPx: number;
}

export interface Note extends BaseEntity {
  title: string;
  kind: NoteKind;
  contentMarkdown: string;
  previousTidyBackup: string | null;
  tags: string[];
  isPinned: boolean;
  wordCount: number;
  lastBrainstormPrompt: string | null;
  lastBrainstormAt: number | null;
}

export interface Task extends BaseEntity {
  title: string;
  description: string | null;
  columnId: TaskColumnId;
  sortOrder: number;
  priority: TaskPriority;
  tags: string[];
  dueAt: number | null;
  isAllDay: boolean;
  syncToCalendar: boolean;
  gcalEventId: string | null;
  gcalSyncStatus: GcalSyncStatus;
  gcalLastError: string | null;
  completedAt: number | null;
}

export interface MochiState extends BaseEntity {
  id: 'singleton';
  energy: number;
  boredom: number;
  affection: number;
  lastTickAt: number;
  lastFedAt: number | null;
  posXRatio: number;
  activityLevel: MochiActivityLevel;
  stayHere: boolean;
  sfxEnabled: boolean;
  proactiveNudgesEnabled: boolean;
  showAmbientGreetings: boolean;
  readerPrefs: ReaderPrefs;
}

export interface MochiThread extends BaseEntity {
  title: string;
  routeContext: string | null;
  messagesJson: unknown[];
}

export type SyncEntityName =
  | 'pins'
  | 'documents'
  | 'documentChapters'
  | 'notes'
  | 'tasks'
  | 'mochiState'
  | 'mochiThreads';

export type SyncEntityPayload =
  | PinnedSite
  | LibraryItem
  | DocumentChapter
  | Note
  | Task
  | MochiState
  | MochiThread;

/**
 * Strict FK dependency order for push batches:
 * library_items (documents) MUST commit before document_chapters.
 */
export const SYNC_PUSH_ORDER: Record<SyncEntityName, number> = {
  pins: 0,
  notes: 1,
  tasks: 2,
  mochiState: 3,
  mochiThreads: 4,
  documents: 5,
  documentChapters: 6,
};
