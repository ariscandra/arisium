import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ReaderPrefs } from '@/lib/types';

// ── Better Auth Core Tables (Neon Postgres Only) ─────────────────────────────

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_user_id_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('account_user_id_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

// ── Shared Workspace Domain Tables (Neon Postgres <-> Dexie v4 Parity) ───────

export const pinnedSites = pgTable(
  'pinned_sites',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    url: text('url').notNull(),
    category: text('category').notNull().default('dle'),
    visualType: text('visual_type').notNull().default('cartridge'),
    accentColor: text('accent_color').notNull().default('indigo'),
    shellColor: text('shell_color'),
    iconUrl: text('icon_url'),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(1000),
    playedDate: text('played_date'),
    lastVisitedAt: bigint('last_visited_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    index('pinned_sites_user_updated_idx').on(table.userId, table.updatedAt),
    index('pinned_sites_user_cat_sort_idx').on(
      table.userId,
      table.category,
      table.sortOrder,
    ),
  ],
);

export const libraryItems = pgTable(
  'library_items',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    author: text('author'),
    sourceType: text('source_type').notNull(),
    sourceUrl: text('source_url'),
    summary: text('summary'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    coverAccent: text('cover_accent').notNull().default('indigo'),
    wordCount: integer('word_count').notNull().default(0),
    chapterCount: integer('chapter_count').notNull().default(1),
    isBookmarked: boolean('is_bookmarked').notNull().default(false),
    currentChapterIndex: integer('current_chapter_index').notNull().default(0),
    scrollProgress: real('scroll_progress').notNull().default(0),
    lastReadAt: bigint('last_read_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    index('library_items_user_updated_idx').on(table.userId, table.updatedAt),
    index('library_items_user_last_read_idx').on(
      table.userId,
      table.lastReadAt,
    ),
  ],
);

export const documentChapters = pgTable(
  'document_chapters',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id')
      .notNull()
      .references(() => libraryItems.id, { onDelete: 'cascade' }),
    chapterIndex: integer('chapter_index').notNull(),
    title: text('title').notNull(),
    contentMarkdown: text('content_markdown').notNull(),
    rawSnapshot: text('raw_snapshot'),
    wordCount: integer('word_count').notNull().default(0),
    scrollOffsetPx: integer('scroll_offset_px').notNull().default(0),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    uniqueIndex('document_chapters_doc_idx_uniq').on(
      table.documentId,
      table.chapterIndex,
    ),
    index('document_chapters_user_updated_idx').on(
      table.userId,
      table.updatedAt,
    ),
  ],
);

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    kind: text('kind').notNull().default('learning'),
    contentMarkdown: text('content_markdown').notNull().default(''),
    previousTidyBackup: text('previous_tidy_backup'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isPinned: boolean('is_pinned').notNull().default(false),
    wordCount: integer('word_count').notNull().default(0),
    lastBrainstormPrompt: text('last_brainstorm_prompt'),
    lastBrainstormAt: bigint('last_brainstorm_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    index('notes_user_updated_idx').on(table.userId, table.updatedAt),
    index('notes_user_kind_idx').on(table.userId, table.kind),
  ],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    columnId: text('column_id').notNull().default('todo'),
    sortOrder: integer('sort_order').notNull().default(1000),
    priority: text('priority').notNull().default('medium'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    dueAt: bigint('due_at', { mode: 'number' }),
    isAllDay: boolean('is_all_day').notNull().default(true),
    syncToCalendar: boolean('sync_to_calendar').notNull().default(true),
    gcalEventId: text('gcal_event_id'),
    gcalSyncStatus: text('gcal_sync_status').notNull().default('none'),
    gcalLastError: text('gcal_last_error'),
    completedAt: bigint('completed_at', { mode: 'number' }),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    index('tasks_user_col_sort_idx').on(
      table.userId,
      table.columnId,
      table.sortOrder,
    ),
    index('tasks_user_due_idx').on(table.userId, table.dueAt),
    index('tasks_user_updated_idx').on(table.userId, table.updatedAt),
  ],
);

export const mochiState = pgTable(
  'mochi_state',
  {
    id: text('id').primaryKey().default('singleton'),
    userId: text('user_id')
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: 'cascade' }),
    energy: real('energy').notNull().default(85),
    boredom: real('boredom').notNull().default(20),
    affection: real('affection').notNull().default(75),
    lastTickAt: bigint('last_tick_at', { mode: 'number' }).notNull(),
    lastFedAt: bigint('last_fed_at', { mode: 'number' }),
    posXRatio: real('pos_x_ratio').notNull().default(0.55),
    activityLevel: text('activity_level').notNull().default('normal'),
    stayHere: boolean('stay_here').notNull().default(false),
    sfxEnabled: boolean('sfx_enabled').notNull().default(false),
    proactiveNudgesEnabled: boolean('proactive_nudges_enabled')
      .notNull()
      .default(true),
    showAmbientGreetings: boolean('show_ambient_greetings')
      .notNull()
      .default(true),
    readerPrefs: jsonb('reader_prefs').$type<ReaderPrefs>().notNull(),
    searchEngine: text('search_engine').notNull().default('duckduckgo'),
    searchCustomUrl: text('search_custom_url'),
    searchOpenInNewTab: boolean('search_open_in_new_tab').notNull().default(false),
    mochiProactiveBubbles: boolean('mochi_proactive_bubbles').notNull().default(true),
    bowlXRatio: real('bowl_x_ratio').notNull().default(0.78),
    bowlFoodLevel: integer('bowl_food_level').notNull().default(100),
    bowlLastRefillAt: bigint('bowl_last_refill_at', { mode: 'number' }),
    bowlAutoRefillMins: integer('bowl_auto_refill_mins').notNull().default(45),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [index('mochi_state_user_updated_idx').on(table.userId, table.updatedAt)],
);

export const mochiThreads = pgTable(
  'mochi_threads',
  {
    id: uuid('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    routeContext: text('route_context'),
    messagesJson: jsonb('messages_json').$type<unknown[]>().notNull(),
    createdAt: bigint('created_at', { mode: 'number' }).notNull(),
    updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
    deletedAt: bigint('deleted_at', { mode: 'number' }),
  },
  (table) => [
    index('mochi_threads_user_updated_idx').on(table.userId, table.updatedAt),
  ],
);
