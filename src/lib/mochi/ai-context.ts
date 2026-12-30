import { z } from 'zod';
import { db } from '@/lib/db/dexie';
import {
  extractBookIdFromPath,
  isBookIndexRoute,
  isNotesStudioRoute,
  isReaderRoute,
} from '@/lib/library/route-predicates';
import { getMochiSnapshot, getRecentActions } from '@/lib/mochi/events';
import type { DocumentChapter, LibraryItem, Note, Task } from '@/lib/types';

export const MAX_LIVE_CONTEXT_CHARS = 12_000;
export const MAX_SELECTED_TEXT_CHARS = 1_500;
export const MAX_NOTE_FULL_CHARS = 6_000;
export const MAX_CHAPTER_EXCERPT_CHARS = 4_000;
export const MAX_BOOK_SUMMARY_CHARS = 1_000;
export const MAX_UPCOMING_TASKS = 8;
export const MAX_RECENT_ACTIONS = 5;

export const mochiPageKindSchema = z.enum([
  'desk',
  'library',
  'book_index',
  'reader',
  'notes',
  'note_editor',
  'board',
  'settings',
]);

export type MochiPageKind = z.infer<typeof mochiPageKindSchema>;

export const mochiLiveContextSchema = z.object({
  activeRoute: z.string().min(1).max(200),
  pageKind: mochiPageKindSchema,
  localTimeIso: z.string().min(1).max(64),
  petMood: z.object({
    energy: z.number().min(0).max(100),
    boredom: z.number().min(0).max(100),
    affection: z.number().min(0).max(100),
    activity: z.string().max(64),
  }),
  activeItem: z
    .object({
      type: z.enum(['note', 'library_chapter', 'library_book']),
      id: z.string().min(1).max(128),
      title: z.string().max(300),
      kindOrAuthor: z.string().max(200).optional(),
      tags: z.array(z.string().max(64)).max(16),
      wordCount: z.number().int().nonnegative(),
      chapterCount: z.number().int().min(1).optional(),
      chapterMeta: z
        .object({
          index: z.number().int().nonnegative(),
          total: z.number().int().min(1),
          chapterTitle: z.string().max(300),
        })
        .optional(),
      selectedText: z.string().max(MAX_SELECTED_TEXT_CHARS).optional(),
      contentExcerpt: z.string().max(MAX_NOTE_FULL_CHARS + 200),
      isTruncated: z.boolean(),
    })
    .optional(),
  boardSnapshot: z.object({
    counts: z.object({
      todo: z.number().int().nonnegative(),
      inProgress: z.number().int().nonnegative(),
      done: z.number().int().nonnegative(),
    }),
    upcomingTasks: z
      .array(
        z.object({
          id: z.string().min(1).max(128),
          title: z.string().max(200),
          columnId: z.enum(['todo', 'in_progress']),
          dueAtIso: z.string().max(64).optional(),
          priority: z.string().max(32),
          gcalSyncStatus: z.string().max(32),
        }),
      )
      .max(MAX_UPCOMING_TASKS),
  }),
  recentActions: z.array(z.string().max(80)).max(MAX_RECENT_ACTIONS),
  calendarNeedsReconnect: z.boolean(),
});

export type MochiLiveContext = z.infer<typeof mochiLiveContextSchema>;

export function inferPageKind(pathname: string): MochiPageKind {
  const clean = pathname.split('?')[0] || '/';
  if (clean === '/') return 'desk';
  if (clean === '/library' || clean === '/library/') return 'library';
  if (isReaderRoute(clean)) return 'reader';
  if (isBookIndexRoute(clean)) return 'book_index';
  if (clean.startsWith('/library/')) return 'reader';
  if (clean === '/notes' || clean === '/notes/') return 'notes';
  if (isNotesStudioRoute(clean)) return 'note_editor';
  if (clean.startsWith('/board')) return 'board';
  if (clean.startsWith('/settings')) return 'settings';
  return 'desk';
}

export function extractRouteEntityId(
  pathname: string,
  prefix: '/notes/' | '/library/',
): string | null {
  const clean = pathname.split('?')[0] || '';
  if (prefix === '/library/') {
    return extractBookIdFromPath(clean);
  }
  if (!clean.startsWith(prefix)) return null;
  const rest = clean.slice(prefix.length).split('/')[0]?.trim() ?? '';
  return rest.length > 0 ? decodeURIComponent(rest) : null;
}

export function formatLocalIsoWithOffset(date = new Date()): string {
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const hours = pad(offsetMin / 60);
  const mins = pad(offsetMin % 60);

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${hours}:${mins}`;
}

export function excerptNoteContent(
  content: string,
  cursorRatio = 0.5,
): { excerpt: string; isTruncated: boolean } {
  const trimmed = content.trim();
  if (trimmed.length <= MAX_NOTE_FULL_CHARS) {
    return { excerpt: trimmed, isTruncated: false };
  }

  const headLen = 2_500;
  const midLen = 2_500;
  const tailLen = 1_000;
  const totalLen = trimmed.length;

  const head = trimmed.slice(0, headLen).trimEnd();
  const tailStart = Math.max(headLen, totalLen - tailLen);
  const tail = trimmed.slice(tailStart).trimStart();

  const availableMidSpan = Math.max(0, tailStart - headLen);
  if (availableMidSpan <= midLen) {
    const mid = trimmed.slice(headLen, tailStart).trim();
    const joined = [head, mid, tail].filter(Boolean).join('\n\n');
    return {
      excerpt: joined.slice(0, MAX_NOTE_FULL_CHARS),
      isTruncated: true,
    };
  }

  const clampedRatio = Math.max(0, Math.min(1, cursorRatio));
  const desiredCenter = Math.round(totalLen * clampedRatio);
  const midStart = Math.max(
    headLen,
    Math.min(tailStart - midLen, desiredCenter - Math.floor(midLen / 2)),
  );
  const mid = trimmed.slice(midStart, midStart + midLen).trim();

  return {
    excerpt: `${head}\n\n[...]\n\n${mid}\n\n[...]\n\n${tail}`,
    isTruncated: true,
  };
}

export function excerptChapterContent(
  content: string,
  scrollProgress = 0,
): { excerpt: string; isTruncated: boolean } {
  const trimmed = content.trim();
  if (trimmed.length <= MAX_CHAPTER_EXCERPT_CHARS) {
    return { excerpt: trimmed, isTruncated: false };
  }

  const clamped = Math.max(0, Math.min(1, scrollProgress));
  const center = Math.round(trimmed.length * clamped);
  const half = Math.floor(MAX_CHAPTER_EXCERPT_CHARS / 2);
  let start = Math.max(0, center - half);
  let end = start + MAX_CHAPTER_EXCERPT_CHARS;

  if (end > trimmed.length) {
    end = trimmed.length;
    start = Math.max(0, end - MAX_CHAPTER_EXCERPT_CHARS);
  }

  const prefix = start > 0 ? '[...]\n' : '';
  const suffix = end < trimmed.length ? '\n[...]' : '';
  return {
    excerpt: `${prefix}${trimmed.slice(start, end).trim()}${suffix}`,
    isTruncated: true,
  };
}

export interface BuildMochiLiveContextParams {
  activeRoute: string;
  localTimeIso?: string;
  petMood?: MochiLiveContext['petMood'];
  activeNote?: Pick<
    Note,
    'id' | 'title' | 'kind' | 'tags' | 'wordCount' | 'contentMarkdown'
  > | null;
  activeDocument?: (Pick<
    LibraryItem,
    'id' | 'title' | 'author' | 'tags' | 'chapterCount' | 'scrollProgress'
  > &
    Partial<Pick<LibraryItem, 'summary' | 'wordCount'>>) | null;
  activeChapter?: Pick<
    DocumentChapter,
    'id' | 'chapterIndex' | 'title' | 'wordCount' | 'contentMarkdown'
  > | null;
  selectedText?: string | null;
  scrollProgress?: number;
  tasks?: ReadonlyArray<
    Pick<
      Task,
      | 'id'
      | 'title'
      | 'columnId'
      | 'dueAt'
      | 'priority'
      | 'gcalSyncStatus'
      | 'deletedAt'
      | 'sortOrder'
    >
  >;
  recentActions?: readonly string[];
  calendarNeedsReconnect?: boolean;
}

export function buildMochiLiveContext(
  params: BuildMochiLiveContextParams,
): MochiLiveContext {
  const activeRoute = (params.activeRoute || '/').slice(0, 200);
  const pageKind = inferPageKind(activeRoute);
  const snap = getMochiSnapshot();

  const petMood = params.petMood ?? {
    energy: Math.round(snap.energy),
    boredom: Math.round(snap.boredom),
    affection: Math.round(snap.affection),
    activity: snap.activity || 'sitting',
  };

  const cleanSelected = params.selectedText
    ? params.selectedText.trim().slice(0, MAX_SELECTED_TEXT_CHARS)
    : undefined;

  let activeItem: MochiLiveContext['activeItem'];

  if (pageKind === 'note_editor' && params.activeNote) {
    const { excerpt, isTruncated } = excerptNoteContent(
      params.activeNote.contentMarkdown,
    );
    activeItem = {
      type: 'note',
      id: params.activeNote.id,
      title: (params.activeNote.title || 'Untitled note').slice(0, 300),
      kindOrAuthor: params.activeNote.kind,
      tags: params.activeNote.tags.slice(0, 16).map((t) => t.slice(0, 64)),
      wordCount: Math.max(0, Math.round(params.activeNote.wordCount)),
      selectedText: cleanSelected || undefined,
      contentExcerpt: excerpt,
      isTruncated,
    };
  } else if (pageKind === 'book_index' && params.activeDocument) {
    const summaryText = (params.activeDocument.summary ?? '').trim();
    const isTruncated = summaryText.length > MAX_BOOK_SUMMARY_CHARS;
    const contentExcerpt = isTruncated
      ? `${summaryText.slice(0, MAX_BOOK_SUMMARY_CHARS - 6).trimEnd()} [...]`
      : summaryText;
    activeItem = {
      type: 'library_book',
      id: params.activeDocument.id,
      title: (params.activeDocument.title || 'Untitled book').slice(0, 300),
      kindOrAuthor: params.activeDocument.author?.slice(0, 200) || undefined,
      tags: params.activeDocument.tags.slice(0, 16).map((t) => t.slice(0, 64)),
      wordCount: Math.max(0, Math.round(params.activeDocument.wordCount ?? 0)),
      chapterCount: Math.max(1, params.activeDocument.chapterCount),
      selectedText: cleanSelected || undefined,
      contentExcerpt,
      isTruncated,
    };
  } else if (pageKind === 'reader' && params.activeDocument && params.activeChapter) {
    const progress =
      typeof params.scrollProgress === 'number'
        ? params.scrollProgress
        : params.activeDocument.scrollProgress;
    const { excerpt, isTruncated } = excerptChapterContent(
      params.activeChapter.contentMarkdown,
      progress,
    );
    activeItem = {
      type: 'library_chapter',
      id: params.activeChapter.id,
      title: (params.activeDocument.title || 'Untitled book').slice(0, 300),
      kindOrAuthor: params.activeDocument.author?.slice(0, 200) || undefined,
      tags: params.activeDocument.tags.slice(0, 16).map((t) => t.slice(0, 64)),
      wordCount: Math.max(0, Math.round(params.activeChapter.wordCount)),
      chapterMeta: {
        index: params.activeChapter.chapterIndex,
        total: Math.max(1, params.activeDocument.chapterCount),
        chapterTitle: (params.activeChapter.title || 'Chapter').slice(0, 300),
      },
      selectedText: cleanSelected || undefined,
      contentExcerpt: excerpt,
      isTruncated,
    };
  }

  const activeTasks = (params.tasks ?? []).filter((t) => t.deletedAt === null);
  let todo = 0;
  let inProgress = 0;
  let done = 0;

  const nonDoneTasks: typeof activeTasks = [];
  for (const task of activeTasks) {
    if (task.columnId === 'todo') {
      todo += 1;
      nonDoneTasks.push(task);
    } else if (task.columnId === 'in_progress') {
      inProgress += 1;
      nonDoneTasks.push(task);
    } else {
      done += 1;
    }
  }

  nonDoneTasks.sort((a, b) => {
    if (a.dueAt !== null && b.dueAt !== null && a.dueAt !== b.dueAt) {
      return a.dueAt - b.dueAt;
    }
    if (a.dueAt !== null && b.dueAt === null) return -1;
    if (a.dueAt === null && b.dueAt !== null) return 1;
    return a.sortOrder - b.sortOrder;
  });

  const upcomingTasks: MochiLiveContext['boardSnapshot']['upcomingTasks'] =
    nonDoneTasks.slice(0, MAX_UPCOMING_TASKS).map((t) => ({
      id: t.id,
      title: t.title.slice(0, 200),
      columnId: t.columnId === 'in_progress' ? 'in_progress' : 'todo',
      dueAtIso:
        t.dueAt !== null ? new Date(t.dueAt).toISOString() : undefined,
      priority: t.priority,
      gcalSyncStatus: t.gcalSyncStatus,
    }));

  const recentActions = (params.recentActions ?? getRecentActions())
    .slice(0, MAX_RECENT_ACTIONS)
    .map((entry) => entry.trim().slice(0, 80))
    .filter(Boolean);

  const raw: MochiLiveContext = {
    activeRoute,
    pageKind,
    localTimeIso: params.localTimeIso ?? formatLocalIsoWithOffset(),
    petMood: {
      energy: Math.max(0, Math.min(100, Math.round(petMood.energy))),
      boredom: Math.max(0, Math.min(100, Math.round(petMood.boredom))),
      affection: Math.max(0, Math.min(100, Math.round(petMood.affection))),
      activity: (petMood.activity || 'sitting').slice(0, 64),
    },
    ...(activeItem ? { activeItem } : {}),
    boardSnapshot: {
      counts: { todo, inProgress, done },
      upcomingTasks,
    },
    recentActions,
    calendarNeedsReconnect: Boolean(params.calendarNeedsReconnect),
  };

  return clampMochiLiveContext(raw);
}

/**
 * Guarantees serialized JSON length <= 12,000 characters on both client and server.
 */
export function clampMochiLiveContext(
  ctx: MochiLiveContext,
  maxChars = MAX_LIVE_CONTEXT_CHARS,
): MochiLiveContext {
  const clone: MochiLiveContext = {
    ...ctx,
    petMood: { ...ctx.petMood },
    activeItem: ctx.activeItem
      ? {
          ...ctx.activeItem,
          tags: [...ctx.activeItem.tags],
          chapterMeta: ctx.activeItem.chapterMeta
            ? { ...ctx.activeItem.chapterMeta }
            : undefined,
        }
      : undefined,
    boardSnapshot: {
      counts: { ...ctx.boardSnapshot.counts },
      upcomingTasks: ctx.boardSnapshot.upcomingTasks.map((t) => ({ ...t })),
    },
    recentActions: [...ctx.recentActions],
  };

  if (clone.activeItem?.selectedText) {
    clone.activeItem.selectedText = clone.activeItem.selectedText.slice(
      0,
      MAX_SELECTED_TEXT_CHARS,
    );
  }

  const measure = () => JSON.stringify(clone).length;

  if (measure() <= maxChars) return clone;

  // Step 1: Trim contentExcerpt first (largest field)
  if (clone.activeItem && clone.activeItem.contentExcerpt.length > 0) {
    const excess = measure() - maxChars;
    const targetLen = Math.max(
      0,
      clone.activeItem.contentExcerpt.length - excess - 64,
    );
    clone.activeItem.contentExcerpt =
      targetLen > 16
        ? `${clone.activeItem.contentExcerpt.slice(0, targetLen - 6)} [...]`
        : '';
    clone.activeItem.isTruncated = true;
  }

  if (measure() <= maxChars) return clone;

  // Step 2: Trim selectedText
  if (clone.activeItem?.selectedText) {
    const excess = measure() - maxChars;
    const targetLen = Math.max(
      0,
      clone.activeItem.selectedText.length - excess - 32,
    );
    clone.activeItem.selectedText =
      targetLen > 0 ? clone.activeItem.selectedText.slice(0, targetLen) : undefined;
    clone.activeItem.isTruncated = true;
  }

  if (measure() <= maxChars) return clone;

  // Step 3: Trim upcomingTasks and recentActions progressively
  while (measure() > maxChars && clone.boardSnapshot.upcomingTasks.length > 0) {
    clone.boardSnapshot.upcomingTasks.pop();
  }
  while (measure() > maxChars && clone.recentActions.length > 0) {
    clone.recentActions.pop();
  }

  // Step 4: Final safety shrink on activeItem metadata/content if still over budget
  if (measure() > maxChars && clone.activeItem) {
    clone.activeItem.tags = [];
    clone.activeItem.contentExcerpt = '';
    clone.activeItem.selectedText = undefined;
    clone.activeItem.title = clone.activeItem.title.slice(0, 80);
    clone.activeItem.isTruncated = true;
  }

  return clone;
}

export interface CollectMochiLiveContextParams {
  activeRoute: string;
  selectedText?: string | null;
  scrollProgress?: number;
}

/**
 * Reads the live workspace snapshot directly from client Dexie (zero server roundtrip).
 */
export async function collectMochiLiveContext(
  params: CollectMochiLiveContextParams,
): Promise<MochiLiveContext> {
  const pageKind = inferPageKind(params.activeRoute);

  const [tasks, calStatusRecord] = await Promise.all([
    db.tasks.filter((t) => t.deletedAt === null).toArray(),
    db._syncMeta.get('calendarStatus'),
  ]);

  let activeNote: Note | null = null;
  let activeDocument: LibraryItem | null = null;
  let activeChapter: DocumentChapter | null = null;

  if (pageKind === 'note_editor') {
    const noteId = extractRouteEntityId(params.activeRoute, '/notes/');
    if (noteId) {
      const found = await db.notes.get(noteId);
      if (found && found.deletedAt === null) {
        activeNote = found;
      }
    }
  } else if (pageKind === 'book_index') {
    const docId = extractBookIdFromPath(params.activeRoute.split('?')[0] || '');
    if (docId) {
      const foundDoc = await db.documents.get(docId);
      if (foundDoc && foundDoc.deletedAt === null) {
        activeDocument = foundDoc;
      }
    }
  } else if (pageKind === 'reader') {
    const docId = extractBookIdFromPath(params.activeRoute.split('?')[0] || '');
    if (docId) {
      const foundDoc = await db.documents.get(docId);
      if (foundDoc && foundDoc.deletedAt === null) {
        activeDocument = foundDoc;
        const foundChap = await db.documentChapters
          .where('[documentId+chapterIndex]')
          .equals([docId, foundDoc.currentChapterIndex])
          .first();
        if (foundChap && foundChap.deletedAt === null) {
          activeChapter = foundChap;
        }
      }
    }
  }

  return buildMochiLiveContext({
    activeRoute: params.activeRoute,
    activeNote,
    activeDocument,
    activeChapter,
    selectedText: params.selectedText,
    scrollProgress: params.scrollProgress,
    tasks,
    recentActions: getRecentActions(),
    calendarNeedsReconnect: calStatusRecord?.value === 'reconnect_needed',
  });
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Neutralizes XML closing/delimiter tags so untrusted imported fics or notes can
 * never break out of <untrusted_document_content>, <user_note_content>, or <workspace_context>.
 */
export function escapeXmlContent(text: string): string {
  return text
    .replace(/<\s*\//g, '&lt;/')
    .replace(
      /<\s*(untrusted_document_content|user_note_content|workspace_context|arisium_manifest)\b/gi,
      '&lt;$1',
    );
}

export function serializeContextToXml(ctx: MochiLiveContext): string {
  const safe = clampMochiLiveContext(ctx);
  const lines: string[] = ['<workspace_context trust="data_only">'];

  lines.push(
    `  <location route="${escapeXmlAttr(safe.activeRoute)}" page_kind="${escapeXmlAttr(safe.pageKind)}" local_time="${escapeXmlAttr(safe.localTimeIso)}" calendar_needs_reconnect="${safe.calendarNeedsReconnect ? 'true' : 'false'}" />`,
  );

  lines.push(
    `  <pet_mood energy="${safe.petMood.energy}" boredom="${safe.petMood.boredom}" affection="${safe.petMood.affection}" activity="${escapeXmlAttr(safe.petMood.activity)}" />`,
  );

  lines.push(
    `  <board_summary todo="${safe.boardSnapshot.counts.todo}" in_progress="${safe.boardSnapshot.counts.inProgress}" done="${safe.boardSnapshot.counts.done}">`,
  );
  for (const task of safe.boardSnapshot.upcomingTasks) {
    const dueAttr = task.dueAtIso
      ? ` due="${escapeXmlAttr(task.dueAtIso)}"`
      : '';
    lines.push(
      `    <task id="${escapeXmlAttr(task.id)}" column="${escapeXmlAttr(task.columnId)}" priority="${escapeXmlAttr(task.priority)}" gcal="${escapeXmlAttr(task.gcalSyncStatus)}"${dueAttr}>${escapeXmlContent(task.title)}</task>`,
    );
  }
  lines.push('  </board_summary>');

  if (safe.recentActions.length > 0) {
    lines.push('  <recent_actions>');
    for (const action of safe.recentActions) {
      lines.push(`    <action>${escapeXmlContent(action)}</action>`);
    }
    lines.push('  </recent_actions>');
  }

  if (safe.activeItem) {
    const item = safe.activeItem;
    const tagName =
      item.type === 'note' ? 'user_note_content' : 'untrusted_document_content';
    const attrs: string[] = [
      `type="${escapeXmlAttr(item.type)}"`,
      `id="${escapeXmlAttr(item.id)}"`,
      `title="${escapeXmlAttr(item.title)}"`,
      `words="${item.wordCount}"`,
      `truncated="${item.isTruncated ? 'true' : 'false'}"`,
    ];
    if (item.kindOrAuthor) {
      attrs.push(`meta="${escapeXmlAttr(item.kindOrAuthor)}"`);
    }
    if (item.tags.length > 0) {
      attrs.push(`tags="${escapeXmlAttr(item.tags.join(', '))}"`);
    }
    if (item.chapterMeta) {
      attrs.push(
        `chapter="${item.chapterMeta.index + 1}/${item.chapterMeta.total}"`,
        `chapter_title="${escapeXmlAttr(item.chapterMeta.chapterTitle)}"`,
      );
    } else if (item.chapterCount) {
      attrs.push(`chapters="${item.chapterCount}"`);
    }

    lines.push(`  <${tagName} ${attrs.join(' ')}>`);
    if (item.selectedText) {
      lines.push('    <selected_quote>');
      lines.push(escapeXmlContent(item.selectedText));
      lines.push('    </selected_quote>');
    }
    if (item.contentExcerpt) {
      lines.push(escapeXmlContent(item.contentExcerpt));
    }
    lines.push(`  </${tagName}>`);
  }

  lines.push('</workspace_context>');
  return lines.join('\n');
}
