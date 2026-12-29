import { z } from 'zod';

export function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(isSafeHttpUrl, {
    message: 'URL must start with http:// or https://',
  });

const nullableSafeHttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(isSafeHttpUrl, {
    message: 'URL must start with http:// or https://',
  })
  .nullable();

const epochMsSchema = z.number().int().nonnegative();
const nullableEpochMsSchema = epochMsSchema.nullable();
const uuidSchema = z.string().uuid();

const baseEntityFields = {
  id: uuidSchema,
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
  deletedAt: nullableEpochMsSchema,
};

export const readerPrefsSchema = z.object({
  surface: z.enum(['night', 'sepia']),
  fontFamily: z.enum(['literata', 'sans']),
  fontSize: z.number().min(12).max(28),
  lineHeight: z.number().min(1.2).max(2.2),
  measure: z.number().min(480).max(960),
  notesDefaultMode: z.enum(['write', 'source']),
});

export const pinnedSiteSchema = z.object({
  ...baseEntityFields,
  title: z.string().trim().min(1).max(200),
  url: safeHttpUrlSchema,
  category: z.enum(['dle', 'academic', 'daily', 'other']),
  visualType: z.enum(['cartridge', 'folder']),
  accentColor: z.string().trim().min(1).max(32),
  iconUrl: nullableSafeHttpUrlSchema,
  description: z.string().max(500).nullable(),
  sortOrder: z.number().int(),
  playedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'playedDate must use YYYY-MM-DD')
    .nullable(),
  lastVisitedAt: nullableEpochMsSchema,
});

export const libraryItemSchema = z.object({
  ...baseEntityFields,
  title: z.string().trim().min(1).max(300),
  author: z.string().max(200).nullable(),
  sourceType: z.enum(['paste', 'md', 'txt', 'docx', 'epub', 'html', 'url']),
  sourceUrl: nullableSafeHttpUrlSchema,
  summary: z.string().max(2000).nullable(),
  tags: z.array(z.string().max(64)).max(32),
  coverAccent: z.string().trim().min(1).max(32),
  wordCount: z.number().int().nonnegative(),
  chapterCount: z.number().int().min(1),
  isBookmarked: z.boolean(),
  currentChapterIndex: z.number().int().nonnegative(),
  scrollProgress: z.number().min(0).max(1),
  lastReadAt: nullableEpochMsSchema,
});

export const documentChapterSchema = z.object({
  ...baseEntityFields,
  documentId: uuidSchema,
  chapterIndex: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(300),
  contentMarkdown: z.string().max(1_500_000),
  rawSnapshot: z.string().max(1_500_000).nullable(),
  wordCount: z.number().int().nonnegative(),
  scrollOffsetPx: z.number().int().nonnegative(),
});

export const noteSchema = z.object({
  ...baseEntityFields,
  title: z.string().trim().min(1).max(300),
  kind: z.enum(['learning', 'journal', 'scratch']),
  contentMarkdown: z.string().max(1_000_000),
  previousTidyBackup: z.string().max(1_000_000).nullable(),
  tags: z.array(z.string().max(64)).max(32),
  isPinned: z.boolean(),
  wordCount: z.number().int().nonnegative(),
  lastBrainstormPrompt: z.string().max(50_000).nullable(),
  lastBrainstormAt: nullableEpochMsSchema,
});

export const taskSchema = z.object({
  ...baseEntityFields,
  title: z.string().trim().min(1).max(300),
  description: z.string().max(5000).nullable(),
  columnId: z.enum(['todo', 'in_progress', 'done']),
  sortOrder: z.number().int(),
  priority: z.enum(['low', 'medium', 'high']),
  tags: z.array(z.string().max(64)).max(32),
  dueAt: nullableEpochMsSchema,
  isAllDay: z.boolean(),
  syncToCalendar: z.boolean(),
  gcalEventId: z.string().max(256).nullable(),
  gcalSyncStatus: z.enum([
    'none',
    'pending',
    'synced',
    'reconnect_needed',
    'error',
  ]),
  gcalLastError: z.string().max(500).nullable(),
  completedAt: nullableEpochMsSchema,
});

export const mochiStateSchema = z.object({
  id: z.literal('singleton'),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
  deletedAt: nullableEpochMsSchema,
  energy: z.number().min(0).max(100),
  boredom: z.number().min(0).max(100),
  affection: z.number().min(0).max(100),
  lastTickAt: epochMsSchema,
  lastFedAt: nullableEpochMsSchema,
  posXRatio: z.number().min(0).max(1),
  activityLevel: z.enum(['lazy', 'normal', 'hyper']),
  stayHere: z.boolean(),
  sfxEnabled: z.boolean(),
  proactiveNudgesEnabled: z.boolean(),
  showAmbientGreetings: z.boolean(),
  readerPrefs: readerPrefsSchema,
});

export const mochiThreadSchema = z.object({
  ...baseEntityFields,
  title: z.string().trim().min(1).max(200),
  routeContext: z.string().max(200).nullable(),
  messagesJson: z.array(z.unknown()).max(80),
});

export const syncEntityNameSchema = z.enum([
  'pins',
  'documents',
  'documentChapters',
  'notes',
  'tasks',
  'mochiState',
  'mochiThreads',
]);

export const syncOperationEnvelopeSchema = z.object({
  outboxId: z.string().min(1).max(128),
  entity: syncEntityNameSchema,
  entityId: z.string().min(1).max(128),
  op: z.enum(['upsert', 'delete']),
  payload: z.unknown(),
});

export const syncPushBatchSchema = z.object({
  operations: z.array(syncOperationEnvelopeSchema).max(50),
});

export const ENTITY_SCHEMAS = {
  pins: pinnedSiteSchema,
  documents: libraryItemSchema,
  documentChapters: documentChapterSchema,
  notes: noteSchema,
  tasks: taskSchema,
  mochiState: mochiStateSchema,
  mochiThreads: mochiThreadSchema,
} as const;
